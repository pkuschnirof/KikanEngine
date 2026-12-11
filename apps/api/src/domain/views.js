// Motor de VISTAS generativas (puro, sin persistencia).
//
// Una Vista es una definicion DECLARATIVA que junta datos de 1+ tablas del sistema y los
// proyecta como una grilla consultable (columnas + filas), con paginacion del lado servidor.
// Es agnostica ERP/CRM: no sabe de negocio, solo de tablas y columnas. La usa la consola
// (grilla), el ETL/RAG (lectura) y Forge (la crea/consulta por el backend) -> ORQUESTABLE.
//
// Este modulo es el NUCLEO: introspeccion de tablas, validacion de una definicion y ejecucion
// (resolucion de joins indexados + filtros + orden + paginacion). La persistencia y el
// auto-registro como funcionalidad de subdominio viven en config/views.js.
//
// Contrato de una definicion de vista:
//   { slug, title_i18n, description_i18n, domain, module,
//     base: "<tabla>",
//     joins: [ { alias, table, on:{ local, foreign }, single? } ],
//     columns: [ { key, source:"base"|"<alias>", label_i18n?, agg?:"count"|"sum", field?, type? }
//               | { pivot:true, source:"<alias>", pivot_on, agg:"count"|"sum", field?,
//                   fixed_values?:[...], values_from?:{ table, field }, value_labels?, label_i18n? } ],
//     filters: [ { key | keys:[...], source, op, param?, const? } ],   // keys[] = busqueda OR multi-columna
//     sort: { key, source, dir:"asc"|"desc" } }
//
// AGREGACIONES sobre un join:
//   agg:"count" -> cuenta las filas relacionadas.
//   agg:"sum"   -> suma un campo numerico (field) de las filas relacionadas.
// PIVOT (columnas dinamicas): una columna pivot:true expande en N columnas de salida, una por
// cada valor distinto del campo discriminador (pivot_on) en las filas relacionadas. El conjunto
// de valores = fixed_values (en orden) + los distintos hallados en values_from (otra tabla) y en
// la data, ordenados alfabeticamente. Cada celda es la agg (count|sum) del subconjunto de filas
// con ese valor. Es lo que permite servir el "stock consolidado" (SUM del ledger por ubicacion)
// como una vista declarativa; generico (tambien CRM: total facturado por cliente, etc.).
//
// ASCII puro. Errores como ForgeError (DomainError {code,what,why,fix}).
import { DomainError } from './errors.js';

// Tablas que una vista PUEDE consultar. Whitelist deliberada: las tablas de negocio / datos
// maestros / read-model, NO las internas del motor (run_tasks, run_events, config_audit, ...).
// Exponer una tabla nueva a las vistas = sumarla aca (decision explicita, no automatica). Las
// COLUMNAS se infieren en vivo de las filas (agnostico: un atributo nuevo aparece solo).
export const SAFE_TABLES = [
  { table: 'products', label_i18n: { es: 'Productos', en: 'Products' } },
  { table: 'product_presentations', label_i18n: { es: 'Presentaciones', en: 'Presentations' } },
  { table: 'locations', label_i18n: { es: 'Ubicaciones', en: 'Locations' } },
  { table: 'recipes', label_i18n: { es: 'Recetas', en: 'Recipes' } },
  { table: 'recipe_items', label_i18n: { es: 'Componentes de receta', en: 'Recipe items' } },
  { table: 'consumption_history', label_i18n: { es: 'Historial de consumo', en: 'Consumption history' } },
  { table: 'price_lists', label_i18n: { es: 'Listas de precio', en: 'Price lists' } },
  { table: 'price_list_versions', label_i18n: { es: 'Versiones de lista', en: 'Price list versions' } },
  { table: 'price_list_items', label_i18n: { es: 'Precios', en: 'Price items' } },
  { table: 'stock_snapshots', label_i18n: { es: 'Fotos de stock', en: 'Stock snapshots' } },
  { table: 'stock_movements', label_i18n: { es: 'Movimientos de stock', en: 'Stock movements' } },
];
const SAFE_SET = new Set(SAFE_TABLES.map((t) => t.table));

export function isSafeTable(table) { return SAFE_SET.has(table); }

export const FILTER_OPS = ['eq', 'ne', 'contains', 'gt', 'gte', 'lt', 'lte', 'in', 'between', 'truthy', 'falsy'];
export const AGGS = ['count', 'sum'];

// Infiere el tipo de una columna a partir de un valor (para la paleta del disenador).
function inferType(v) {
  if (v === null || v === undefined) return 'text';
  if (typeof v === 'number') return 'number';
  if (typeof v === 'boolean') return 'bool';
  if (typeof v === 'object') return 'json';
  // 0/1 numericos guardados como number caen arriba; strings ISO se dejan como text.
  return 'text';
}

// Columnas de una tabla: union de claves sobre una muestra de filas (agnostico). Si la tabla
// esta vacia, devuelve al menos {id}. Ordena con id primero y el resto alfabetico estable.
export function columnsOf(store, table) {
  if (!isSafeTable(table)) return [];
  const rows = store.all(table);
  const types = new Map();
  const sample = rows.slice(0, 200);
  for (const row of sample) {
    for (const [k, v] of Object.entries(row)) {
      if (!types.has(k) || types.get(k) === 'text') types.set(k, inferType(v));
    }
  }
  if (!types.has('id')) types.set('id', 'number');
  const keys = [...types.keys()].sort((a, b) => (a === 'id' ? -1 : b === 'id' ? 1 : a.localeCompare(b)));
  return keys.map((k) => ({ key: k, type: types.get(k) }));
}

// Catalogo de tablas consultables + sus columnas + conteo vivo. Lo consume el disenador de
// vistas (y Forge) para armar una definicion sin adivinar nombres de campo.
export function tableCatalog(store) {
  return SAFE_TABLES.map((t) => ({
    table: t.table,
    label_i18n: t.label_i18n,
    count: store.all(t.table).length,
    columns: columnsOf(store, t.table),
  }));
}

const SLUG_RE = /^[a-z][a-z0-9_]*$/;

function normI18n(value, fallback) {
  if (value == null) return fallback ? { es: String(fallback) } : { es: '' };
  if (typeof value === 'string') return { es: value };
  if (typeof value === 'object') return value;
  return { es: '' };
}

// Valida una definicion de vista contra el store (tablas/columnas reales). Lanza DomainError
// (ForgeError) con code/what/why/fix. Devuelve la definicion NORMALIZADA lista para persistir.
export function validateViewDef(store, input = {}) {
  const slug = String(input.slug || '').trim();
  if (!SLUG_RE.test(slug)) {
    throw new DomainError('E_VALIDATION', 'Slug invalido', `"${input.slug}" no cumple el formato de identificador.`, 'Use minusculas, numeros y guion bajo, empezando por letra (ej: "catalogo_stock").', 400);
  }
  const base = String(input.base || '').trim();
  if (!isSafeTable(base)) {
    throw new DomainError('E_VALIDATION', 'Tabla base invalida', `La tabla base "${input.base}" no existe o no es consultable por una vista.`, 'Elija una tabla del catalogo de tablas (/admin/views/tables).', 400);
  }
  // Joins: alias unico, tabla safe, on.local (campo del base) + on.foreign (campo del join).
  const aliases = new Set();
  const joins = [];
  for (const j of Array.isArray(input.joins) ? input.joins : []) {
    const alias = String(j.alias || '').trim();
    if (!SLUG_RE.test(alias)) {
      throw new DomainError('E_VALIDATION', 'Alias de join invalido', `El alias "${j.alias}" no cumple el formato de identificador.`, 'Use un alias como "receta" o "ubicacion".', 400);
    }
    if (alias === 'base' || aliases.has(alias)) {
      throw new DomainError('E_VALIDATION', 'Alias duplicado', `El alias "${alias}" esta repetido o es reservado ("base").`, 'Cada join necesita un alias unico distinto de "base".', 400);
    }
    if (!isSafeTable(j.table)) {
      throw new DomainError('E_VALIDATION', 'Tabla de join invalida', `La tabla "${j.table}" del join "${alias}" no es consultable.`, 'Elija una tabla del catalogo de tablas.', 400);
    }
    const local = String(j.on?.local || '').trim();
    const foreign = String(j.on?.foreign || '').trim();
    if (!local || !foreign) {
      throw new DomainError('E_VALIDATION', 'Join sin condicion', `El join "${alias}" necesita on.local (campo del base) y on.foreign (campo de ${j.table}).`, 'Defina la condicion de union, ej: { local:"id", foreign:"product_id" }.', 400);
    }
    aliases.add(alias);
    joins.push({ alias, table: j.table, on: { local, foreign }, single: j.single !== false });
  }
  // Columnas: al menos una; source valido (base o un alias declarado). Agregaciones (count|sum)
  // y las columnas PIVOT solo aplican a un join (nunca al base).
  const columns = [];
  for (const c of Array.isArray(input.columns) ? input.columns : []) {
    const source = String(c.source || 'base').trim();
    if (source !== 'base' && !aliases.has(source)) {
      throw new DomainError('E_VALIDATION', 'Columna con origen invalido', `La columna referencia el origen "${source}", que no es "base" ni un join declarado.`, 'Use source:"base" o el alias de un join.', 400);
    }

    // --- Columna PIVOT: expande en N columnas por valor de pivot_on sobre las filas del join. ---
    if (c.pivot) {
      if (source === 'base') {
        throw new DomainError('E_VALIDATION', 'Pivot sobre base', 'Una columna pivot expande filas RELACIONADAS: apuntela a un alias de join, no al base.', 'Use source:"<alias de join>".', 400);
      }
      const pivotOn = String(c.pivot_on || '').trim();
      if (!pivotOn) {
        throw new DomainError('E_VALIDATION', 'Pivot sin campo discriminador', 'Una columna pivot necesita pivot_on (el campo cuyos valores distintos se vuelven columnas).', 'Indique pivot_on, ej: "location_kind".', 400);
      }
      const agg = AGGS.includes(c.agg) ? c.agg : 'count';
      const field = String(c.field || '').trim();
      if (agg === 'sum' && !field) {
        throw new DomainError('E_VALIDATION', 'Pivot sum sin field', 'Un pivot con agg:"sum" necesita field (el campo numerico a sumar).', 'Indique field, ej: "qty".', 400);
      }
      let valuesFrom = null;
      if (c.values_from) {
        const vt = String(c.values_from.table || '').trim();
        const vf = String(c.values_from.field || '').trim();
        if (!isSafeTable(vt) || !vf) {
          throw new DomainError('E_VALIDATION', 'values_from invalido', `values_from debe referenciar una tabla consultable y un campo (recibido table="${c.values_from.table}", field="${c.values_from.field}").`, 'Use { table:"locations", field:"kind" }.', 400);
        }
        valuesFrom = { table: vt, field: vf };
      }
      const fixedValues = Array.isArray(c.fixed_values)
        ? c.fixed_values.map((v) => String(v)).filter((v) => v !== '')
        : [];
      const valueLabels = (c.value_labels && typeof c.value_labels === 'object') ? c.value_labels : {};
      columns.push({
        pivot: true, source, pivot_on: pivotOn, agg, field: field || null,
        fixed_values: fixedValues, values_from: valuesFrom, value_labels: valueLabels,
        label_i18n: normI18n(c.label_i18n, c.label || pivotOn),
        type: 'number',
      });
      continue;
    }

    // --- Columna normal (o agregacion count|sum sobre un join). ---
    const key = String(c.key || '').trim();
    const agg = AGGS.includes(c.agg) ? c.agg : null;
    if (agg && source === 'base') {
      throw new DomainError('E_VALIDATION', 'Agregacion sobre base', `agg:"${agg}" solo aplica a un join (agregar filas relacionadas), no al base.`, 'Quite agg o apuntela a un alias de join.', 400);
    }
    const field = agg === 'sum' ? String(c.field || key || '').trim() : null;
    if (agg === 'sum' && !field) {
      throw new DomainError('E_VALIDATION', 'Suma sin field', 'agg:"sum" necesita field (el campo numerico a sumar de las filas relacionadas).', 'Indique field, ej: "qty".', 400);
    }
    if (!agg && !key) {
      throw new DomainError('E_VALIDATION', 'Columna sin campo', 'Una columna necesita "key" (el campo a mostrar) salvo que sea una agregacion.', 'Indique key o use agg:"count"/"sum".', 400);
    }
    columns.push({
      key: agg ? (key || agg) : key,
      source, agg, field,
      label_i18n: normI18n(c.label_i18n, c.label || (agg ? 'Total' : key)),
      type: c.type || null,
    });
  }
  if (!columns.length) {
    throw new DomainError('E_VALIDATION', 'Vista sin columnas', 'Una vista necesita al menos una columna para mostrar.', 'Agregue columnas del base o de un join.', 400);
  }
  // Filtros: op valido; source valido; param o const (si ninguno, el filtro queda inerte).
  const filters = [];
  for (const f of Array.isArray(input.filters) ? input.filters : []) {
    const source = String(f.source || 'base').trim();
    if (source !== 'base' && !aliases.has(source)) {
      throw new DomainError('E_VALIDATION', 'Filtro con origen invalido', `El filtro referencia el origen "${source}".`, 'Use source:"base" o un alias de join.', 400);
    }
    const op = FILTER_OPS.includes(f.op) ? f.op : 'eq';
    // Multi-columna (OR): un filtro puede apuntar a VARIAS columnas (ej. una busqueda q que
    // matchea name O code). keys[] tiene prioridad sobre key; una sola es equivalente a key.
    // El primer campo queda tambien en `key` (retrocompatible: orden, consumidores que leen key).
    let keys = null;
    if (Array.isArray(f.keys)) {
      keys = f.keys.map((k) => String(k || '').trim()).filter(Boolean);
      if (!keys.length) keys = null;
    }
    const key = keys ? keys[0] : String(f.key || '').trim();
    if (!key) {
      throw new DomainError('E_VALIDATION', 'Filtro sin campo', 'Un filtro necesita "key" (el campo sobre el que filtra) o "keys" para buscar en varias columnas.', 'Indique el campo del filtro.', 400);
    }
    filters.push({
      key,
      keys: keys && keys.length > 1 ? keys : null,
      source, op,
      param: f.param ? String(f.param) : null,
      const: f.const !== undefined ? f.const : null,
    });
  }
  let sort = null;
  if (input.sort && input.sort.key) {
    const source = String(input.sort.source || 'base').trim();
    if (source !== 'base' && !aliases.has(source)) {
      throw new DomainError('E_VALIDATION', 'Orden con origen invalido', `El orden referencia el origen "${source}".`, 'Use source:"base" o un alias de join.', 400);
    }
    sort = { key: String(input.sort.key), source, dir: input.sort.dir === 'desc' ? 'desc' : 'asc' };
  }
  return {
    slug,
    title_i18n: normI18n(input.title_i18n, input.title || slug),
    description_i18n: normI18n(input.description_i18n, input.description || ''),
    domain: (input.domain === 'crm' || input.domain === 'erp') ? input.domain : 'erp',
    module: (typeof input.module === 'string' && SLUG_RE.test(input.module)) ? input.module : null,
    base, joins, columns, filters, sort,
  };
}

// --- Ejecucion ---
function coerce(value, sample) {
  // Coerciona el valor de un param al tipo de la muestra de la columna, para que eq numerico
  // funcione con querystrings ("5" -> 5). Si no hay muestra, deja el string.
  if (typeof sample === 'number' && value !== '' && value != null && !Number.isNaN(Number(value))) return Number(value);
  if (typeof sample === 'boolean') return value === true || value === 'true' || value === '1' || value === 1;
  return value;
}

function passesFilter(op, cell, expected) {
  switch (op) {
    case 'truthy': return !!cell;
    case 'falsy': return !cell;
    case 'eq': return cell === expected || String(cell) === String(expected);
    case 'ne': return !(cell === expected || String(cell) === String(expected));
    case 'contains': return String(cell ?? '').toLowerCase().includes(String(expected ?? '').toLowerCase());
    case 'gt': return Number(cell) > Number(expected);
    case 'gte': return Number(cell) >= Number(expected);
    case 'lt': return Number(cell) < Number(expected);
    case 'lte': return Number(cell) <= Number(expected);
    case 'in': {
      const arr = Array.isArray(expected) ? expected : String(expected).split(',').map((x) => x.trim());
      return arr.some((x) => String(x) === String(cell));
    }
    case 'between': {
      const arr = Array.isArray(expected) ? expected : String(expected).split(',').map((x) => x.trim());
      if (arr.length !== 2) return true;
      return Number(cell) >= Number(arr[0]) && Number(cell) <= Number(arr[1]);
    }
    default: return true;
  }
}

// Etiqueta legible de un valor de pivot cuando no trae value_labels (ej "location_kind"="deposito"
// -> "Deposito"). Generico: capitaliza y reemplaza guiones bajos por espacios.
function humanize(v) {
  const s = String(v ?? '');
  if (!s) return s;
  return s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ');
}

// Salida de una columna NO pivot: base -> su key; join -> "<alias>.<key|agg>".
function normalOutKey(col) {
  return col.source === 'base' ? col.key : `${col.source}.${col.key}`;
}

// Ejecuta una vista y devuelve el envelope { columns, data, meta }. params = valores de los
// filtros que declaran `param` (querystring). Paginacion server-side (limit def 50, tope 500).
export function runView(store, def, { params = {}, limit = 50, offset = 0 } = {}) {
  const lim = Math.min(Math.max(1, Number(limit) || 50), 500);
  const off = Math.max(0, Number(offset) || 0);

  // Indexa cada join una sola vez: Map(valorForeign -> [filas]) -> lookup O(1) por fila base.
  const joinIndex = new Map();
  for (const j of def.joins) {
    const idx = new Map();
    for (const row of store.all(j.table)) {
      const fk = row[j.on.foreign];
      if (fk === undefined) continue;
      const k = String(fk);
      if (!idx.has(k)) idx.set(k, []);
      idx.get(k).push(row);
    }
    joinIndex.set(j.alias, { def: j, idx });
  }

  const resolveJoin = (alias, baseRow) => {
    const ji = joinIndex.get(alias);
    if (!ji) return [];
    const lv = baseRow[ji.def.on.local];
    return ji.idx.get(String(lv)) || [];
  };

  // --- Plan de PIVOT: para cada columna pivot, el conjunto ORDENADO de valores-columna.
  // Orden = fixed_values (tal cual) + los extras (de values_from + los hallados en la data del
  // join) ordenados alfabeticamente. Mismo criterio que /stock (fijos primero, extras sorted).
  // Por cada columna: el conjunto ordenado de valores y su salida (valor, clave y etiqueta i18n).
  const pivotPlans = new Map();
  for (const col of def.columns) {
    if (!col.pivot) continue;
    const join = joinIndex.get(col.source);
    const fixed = (col.fixed_values || []).map((v) => String(v));
    const fixedSet = new Set(fixed);
    const extras = new Set();
    if (col.values_from) {
      for (const row of store.all(col.values_from.table)) {
        const v = row[col.values_from.field];
        if (v != null && v !== '' && !fixedSet.has(String(v))) extras.add(String(v));
      }
    }
    if (join) {
      for (const rows of join.idx.values()) {
        for (const row of rows) {
          const v = row[col.pivot_on];
          if (v != null && v !== '' && !fixedSet.has(String(v))) extras.add(String(v));
        }
      }
    }
    const values = [...fixed, ...[...extras].sort()];
    const out = values.map((v) => ({
      value: v,
      key: `${col.source}.${col.pivot_on}.${v}`,
      label_i18n: (col.value_labels && col.value_labels[v]) ? normI18n(col.value_labels[v]) : { es: humanize(v) },
    }));
    pivotPlans.set(col, { values, out });
  }

  const cellValue = (col, baseRow, joinCache) => {
    if (col.source === 'base') return baseRow[col.key];
    const rows = joinCache[col.source] || (joinCache[col.source] = resolveJoin(col.source, baseRow));
    if (col.agg === 'count') return rows.length;
    if (col.agg === 'sum') { let s = 0; for (const r of rows) s += Number(r[col.field] || 0); return s; }
    return rows.length ? rows[0][col.key] : null;
  };

  // Muestra por columna para coercionar params (toma la primera fila base que la tenga).
  const sampleRow = store.all(def.base)[0] || {};

  const projected = [];
  for (const baseRow of store.all(def.base)) {
    const joinCache = {};
    // Filtros (AND). Un filtro con param no provisto Y sin const -> inerte (se saltea).
    let ok = true;
    for (const f of def.filters) {
      let expected;
      if (f.param) {
        if (!(f.param in params) || params[f.param] === '' || params[f.param] == null) continue; // inerte
        expected = params[f.param];
      } else if (f.const !== null && f.const !== undefined) {
        expected = f.const;
      } else if (f.op !== 'truthy' && f.op !== 'falsy') {
        continue; // sin valor ni const y no es unario -> inerte
      }
      // Multi-columna: pasa si CUALQUIERA de las columnas matchea (OR). key unica -> [key].
      const cols = (f.keys && f.keys.length) ? f.keys : [f.key];
      let matched = false;
      for (const col of cols) {
        const cell = f.source === 'base' ? baseRow[col] : (resolveJoin(f.source, baseRow)[0]?.[col] ?? null);
        const exp = f.source === 'base' ? coerce(expected, sampleRow[col]) : expected;
        if (passesFilter(f.op, cell, exp)) { matched = true; break; }
      }
      if (!matched) { ok = false; break; }
    }
    if (!ok) continue;
    const rec = { _id: baseRow.id };
    for (const col of def.columns) {
      if (col.pivot) {
        // Agrupa las filas relacionadas por pivot_on y computa la agg por cada valor-columna.
        const rows = joinCache[col.source] || (joinCache[col.source] = resolveJoin(col.source, baseRow));
        const byVal = new Map();
        for (const r of rows) {
          const v = String(r[col.pivot_on]);
          const cur = byVal.get(v) || 0;
          byVal.set(v, cur + (col.agg === 'sum' ? Number(r[col.field] || 0) : 1));
        }
        for (const o of pivotPlans.get(col).out) rec[o.key] = byVal.get(o.value) || 0;
        continue;
      }
      rec[normalOutKey(col)] = cellValue(col, baseRow, joinCache);
    }
    projected.push(rec);
  }

  if (def.sort) {
    const s = def.sort;
    const sortKey = s.source === 'base' ? s.key : `${s.source}.${s.key}`;
    projected.sort((a, b) => {
      const av = a[sortKey]; const bv = b[sortKey];
      let cmp;
      if (typeof av === 'number' && typeof bv === 'number') cmp = av - bv;
      else cmp = String(av ?? '').localeCompare(String(bv ?? ''));
      return s.dir === 'desc' ? -cmp : cmp;
    });
  } else {
    projected.sort((a, b) => (a._id || 0) - (b._id || 0)); // orden estable por id
  }

  const total = projected.length;
  const page = projected.slice(off, off + lim);
  // Columnas de salida: las normales tal cual; las pivot EXPANDIDAS en una columna por valor
  // (marcadas con pivot_group + pivot_value para que el consumidor sepa que son celdas de pivot).
  const columns = [];
  for (const col of def.columns) {
    if (col.pivot) {
      for (const o of pivotPlans.get(col).out) {
        columns.push({
          key: o.key, source: col.source, agg: col.agg, type: 'number',
          label_i18n: o.label_i18n, pivot_group: col.label_i18n, pivot_value: o.value, pivot_on: col.pivot_on,
        });
      }
      continue;
    }
    columns.push({ key: normalOutKey(col), source: col.source, agg: col.agg || null, label_i18n: col.label_i18n, type: col.type });
  }
  return {
    columns,
    data: page.map((rec) => { const { _id, ...rest } = rec; return rest; }),
    meta: { total, count: page.length, limit: lim, offset: off, has_more: off + page.length < total },
  };
}
