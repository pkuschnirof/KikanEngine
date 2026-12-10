import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';

// Disenador de VISTAS generativas (consola, solo administrador). Una Vista junta datos de 1+
// tablas del sistema en una grilla consultable (columnas + filas) con paginacion server-side.
// Es DECLARATIVA y agnostica ERP/CRM. Se guarda como config (definitions/views/<slug>.json) y,
// por su domain/module, se AUTO-REGISTRA como funcionalidad de ese subdominio.
//
// ORQUESTABLE: este disenador y Forge (por HTTP) usan el MISMO backend (/admin/views + preview).
// El candado vive en el server: un no-admin recibe el ForgeError del backend (honesto).

const slugify = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
const i18nEs = (m) => (m && (m.es || m.en || Object.values(m)[0])) || '';

function Err({ e }) {
  if (!e) return null;
  return <div className="err-note" style={{ marginBottom: 10 }}>{e.body?.error?.why || e.body?.error?.what || e.message}</div>;
}

export default function Views() {
  const [views, setViews] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [editing, setEditing] = useState(null); // null=lista, {slug}|{new:true}=disenador

  async function reload() {
    setLoading(true);
    try { const d = await api.admin.views(); setViews(d.views || []); setErr(null); }
    catch (e) { setErr(e); }
    finally { setLoading(false); }
  }
  useEffect(() => { reload(); }, []);

  async function remove(slug) {
    setErr(null);
    try { await api.admin.deleteView(slug); await reload(); }
    catch (e) { setErr(e); }
  }

  if (editing) {
    return <ViewDesigner slug={editing.slug || null} onBack={() => { setEditing(null); reload(); }} />;
  }

  return (
    <div {...nac('view.vistas', 'region')}>
      <div className="notice">{t('Una vista junta datos de una o mas tablas en una grilla consultable. Es declarativa: elegis la tabla base, con que se une, que columnas mostrar, filtros y orden. Al guardarla con su dominio y modulo, se registra sola como funcionalidad de ese subdominio.')}</div>
      <Err e={err} />
      <div style={{ margin: '12px 0' }}>
        <button className="btn-primary" onClick={() => setEditing({ new: true })} {...nac('vistas.new', 'action', 'open')}>{t('＋ Nueva vista')}</button>
      </div>
      {loading ? <div className="muted">{t('Cargando...')}</div> : (
        <table className="table">
          <thead><tr><th>{t('Titulo')}</th><th>{t('Identificador')}</th><th>{t('Dominio')}</th><th>{t('Modulo')}</th><th>{t('Tabla base')}</th><th>{t('Fuentes')}</th><th>{t('Columnas')}</th><th></th></tr></thead>
          <tbody>
            {views.map((v) => (
              <tr key={v.slug} {...nac('vistas.row.' + v.slug, 'value')}>
                <td>{v.title}</td>
                <td><span className="chip">{v.slug}</span></td>
                <td><span className="chip">{(v.domain || 'erp').toUpperCase()}</span></td>
                <td>{v.module || <span className="muted">-</span>}</td>
                <td>{v.base}</td>
                <td>{v.sources}</td>
                <td>{v.columns}</td>
                <td>
                  <button className="btn-primary" onClick={() => setEditing({ slug: v.slug })} {...nac('vistas.open.' + v.slug, 'action', 'open')}>{t('Editar')}</button>
                  <button className="btn-ghost" onClick={() => remove(v.slug)} style={{ marginLeft: 6 }} {...nac('vistas.delete.' + v.slug, 'action', 'dismiss')}>{t('Eliminar')}</button>
                </td>
              </tr>
            ))}
            {!views.length && <tr><td colSpan={8} className="muted">{t('No hay vistas. Crea la primera.')}</td></tr>}
          </tbody>
        </table>
      )}
    </div>
  );
}

const FILTER_OPS = ['eq', 'ne', 'contains', 'gt', 'gte', 'lt', 'lte', 'in', 'between', 'truthy', 'falsy'];

function ViewDesigner({ slug, onBack }) {
  const [tables, setTables] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [err, setErr] = useState(null);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState(null);
  const [previewing, setPreviewing] = useState(false);

  // Estado local de la definicion (forma amigable para la UI; se serializa al guardar/preview).
  const [d, setD] = useState({
    slug: '', slugTouched: false, title: '', description: '',
    domain: 'erp', module: '',
    base: '', joins: [], columns: [], filters: [],
    sort: { key: '', source: 'base', dir: 'asc' },
  });

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const cat = await api.admin.viewTables();
        if (!alive) return;
        setTables(cat.tables || []);
        if (slug) {
          const def = await api.viewDef(slug);
          if (!alive) return;
          setD({
            slug: def.slug, slugTouched: true,
            title: i18nEs(def.title_i18n), description: i18nEs(def.description_i18n),
            domain: def.domain === 'crm' ? 'crm' : 'erp', module: def.module || '',
            base: def.base || '',
            joins: (def.joins || []).map((j) => ({ alias: j.alias, table: j.table, local: j.on?.local || '', foreign: j.on?.foreign || '', single: j.single !== false })),
            columns: (def.columns || []).map((c) => ({ source: c.source || 'base', agg: c.agg === 'count', key: c.agg === 'count' ? '' : (c.key || ''), label: i18nEs(c.label_i18n) })),
            filters: (def.filters || []).map((f) => ({ source: f.source || 'base', key: f.key || '', keys: (Array.isArray(f.keys) && f.keys.length > 1) ? f.keys : null, op: f.op || 'eq', paramMode: !!f.param, value: f.param || (f.const != null ? String(f.const) : '') })),
            sort: def.sort ? { key: def.sort.key, source: def.sort.source || 'base', dir: def.sort.dir === 'desc' ? 'desc' : 'asc' } : { key: '', source: 'base', dir: 'asc' },
          });
        }
        setLoaded(true);
      } catch (e) { if (alive) setErr(e); }
    })();
    return () => { alive = false; };
  }, [slug]);

  const set = (patch) => setD((v) => ({ ...v, ...patch }));
  const sources = ['base', ...d.joins.map((j) => j.alias).filter(Boolean)];
  const tableOf = (source) => (source === 'base' ? d.base : d.joins.find((j) => j.alias === source)?.table);
  const colsFor = (source) => {
    const tbl = tableOf(source);
    const entry = tables.find((x) => x.table === tbl);
    return entry ? entry.columns : [];
  };
  const tableLabel = (tbl) => { const e = tables.find((x) => x.table === tbl); return e ? i18nEs(e.label_i18n) : tbl; };

  // Serializa el estado local al contrato del backend (validateViewDef).
  function buildDef() {
    return {
      slug: d.slug || slugify(d.title),
      title: d.title, description: d.description,
      domain: d.domain, module: d.module ? slugify(d.module) : null,
      base: d.base,
      joins: d.joins.map((j) => ({ alias: j.alias, table: j.table, on: { local: j.local, foreign: j.foreign }, single: j.single })),
      columns: d.columns.map((c) => (c.agg
        ? { source: c.source, agg: 'count', label: c.label || t('Total') }
        : { key: c.key, source: c.source, label: c.label || c.key })),
      filters: d.filters.map((f) => ({
        key: f.key,
        ...(f.keys && f.keys.length > 1 ? { keys: f.keys } : {}),
        source: f.source, op: f.op,
        ...(f.op === 'truthy' || f.op === 'falsy' ? {} : (f.paramMode ? { param: f.value } : { const: f.value })),
      })),
      sort: d.sort.key ? { key: d.sort.key, source: d.sort.source, dir: d.sort.dir } : undefined,
    };
  }

  // --- joins ---
  const addJoin = () => set({ joins: [...d.joins, { alias: '', table: '', local: 'id', foreign: '', single: true }] });
  const setJoin = (i, patch) => set({ joins: d.joins.map((j, k) => (k === i ? { ...j, ...patch } : j)) });
  const delJoin = (i) => set({ joins: d.joins.filter((_, k) => k !== i) });
  // --- columns ---
  const addCol = () => set({ columns: [...d.columns, { source: 'base', agg: false, key: '', label: '' }] });
  const setCol = (i, patch) => set({ columns: d.columns.map((c, k) => (k === i ? { ...c, ...patch } : c)) });
  const delCol = (i) => set({ columns: d.columns.filter((_, k) => k !== i) });
  // --- filters ---
  const addFilter = () => set({ filters: [...d.filters, { source: 'base', key: '', op: 'eq', paramMode: false, value: '' }] });
  const setFilter = (i, patch) => set({ filters: d.filters.map((f, k) => (k === i ? { ...f, ...patch } : f)) });
  const delFilter = (i) => set({ filters: d.filters.filter((_, k) => k !== i) });

  async function doPreview() {
    setPreviewing(true); setErr(null);
    try { setPreview(await api.admin.previewView({ ...buildDef(), limit: 10 })); }
    catch (e) { setErr(e); setPreview(null); }
    finally { setPreviewing(false); }
  }

  async function save() {
    setSaving(true); setErr(null);
    try {
      const def = buildDef();
      if (slug) await api.admin.updateView(slug, def);
      else await api.admin.createView(def);
      onBack();
    } catch (e) { setErr(e); }
    finally { setSaving(false); }
  }

  if (!loaded) return <div className="muted" {...nac('view.vistas_designer', 'region')}>{t('Cargando catalogo de tablas...')}</div>;

  return (
    <div {...nac('view.vistas_designer', 'region')}>
      <button className="btn-ghost" onClick={onBack} {...nac('vistas.back', 'action', 'navigate')}>&larr; {t('Vistas')}</button>
      <h3 style={{ marginTop: 10 }}>{slug ? t('Editar vista') : t('Nueva vista')} {d.slug ? <span className="chip">{d.slug}</span> : null}</h3>
      <Err e={err} />

      {/* Identidad + clasificacion (dominio/modulo -> auto-registro como subdominio) */}
      <div className="card" style={{ marginBottom: 12 }}>
        <div className="form-row">
          <div className="field" style={{ flex: 1 }}><label className="field-label">{t('Titulo')}</label>
            <input className="input" autoFocus value={d.title} placeholder={t('ej: Catalogo de productos')}
              onChange={(e) => set({ title: e.target.value, slug: d.slugTouched ? d.slug : slugify(e.target.value) })} {...nac('vistas.title', 'field')} /></div>
          <div className="field"><label className="field-label">{t('Identificador')}</label>
            <input className="input" value={d.slug} disabled={!!slug} placeholder="catalogo_productos"
              onChange={(e) => set({ slug: e.target.value, slugTouched: true })} {...nac('vistas.slug', 'field')} /></div>
        </div>
        <div className="form-row" style={{ marginTop: 8 }}>
          <div className="field"><label className="field-label">{t('Dominio')}</label>
            <select className="select" value={d.domain} onChange={(e) => set({ domain: e.target.value })} {...nac('vistas.domain', 'field')}>
              <option value="erp">ERP</option>
              <option value="crm">CRM</option>
            </select></div>
          <div className="field"><label className="field-label">{t('Modulo (subdominio)')}</label>
            <input className="input" value={d.module} placeholder="stock" onChange={(e) => set({ module: e.target.value })} {...nac('vistas.module', 'field')} /></div>
          <div className="field" style={{ flex: 1 }}><label className="field-label">{t('Descripcion')}</label>
            <input className="input" value={d.description} onChange={(e) => set({ description: e.target.value })} {...nac('vistas.description', 'field')} /></div>
        </div>
      </div>

      {/* Tabla base */}
      <div className="card" style={{ marginBottom: 12 }}>
        <label className="field-label">{t('Tabla base')}</label>
        <select className="select" value={d.base} onChange={(e) => set({ base: e.target.value })} {...nac('vistas.base', 'field')}>
          <option value="">{t('-- elegir tabla --')}</option>
          {tables.map((x) => <option key={x.table} value={x.table}>{tableLabel(x.table)} ({x.count})</option>)}
        </select>
      </div>

      {/* Joins (uniones a otras tablas) */}
      <div className="card" style={{ marginBottom: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong>{t('Uniones')}</strong>
          <button className="btn-ghost" onClick={addJoin} disabled={!d.base} {...nac('vistas.join_add', 'action', 'open')}>{t('＋ Unir tabla')}</button>
        </div>
        {d.joins.map((j, i) => (
          <div className="form-row" key={i} style={{ marginTop: 8 }} {...nac('vistas.join_row.' + i, 'value')}>
            <div className="field"><label className="field-label">{t('Alias')}</label>
              <input className="input" style={{ width: 110 }} value={j.alias} placeholder="receta" onChange={(e) => setJoin(i, { alias: e.target.value })} {...nac('vistas.join_alias.' + i, 'field')} /></div>
            <div className="field"><label className="field-label">{t('Tabla')}</label>
              <select className="select" value={j.table} onChange={(e) => setJoin(i, { table: e.target.value, foreign: '' })} {...nac('vistas.join_table.' + i, 'field')}>
                <option value="">{t('-- tabla --')}</option>
                {tables.map((x) => <option key={x.table} value={x.table}>{tableLabel(x.table)}</option>)}
              </select></div>
            <div className="field"><label className="field-label">{t('Campo del base')}</label>
              <select className="select" value={j.local} onChange={(e) => setJoin(i, { local: e.target.value })} {...nac('vistas.join_local.' + i, 'field')}>
                {colsFor('base').map((c) => <option key={c.key} value={c.key}>{c.key}</option>)}
              </select></div>
            <div className="field"><label className="field-label">{t('Campo de la union')}</label>
              <select className="select" value={j.foreign} onChange={(e) => setJoin(i, { foreign: e.target.value })} {...nac('vistas.join_foreign.' + i, 'field')}>
                <option value="">{t('-- campo --')}</option>
                {(tables.find((x) => x.table === j.table)?.columns || []).map((c) => <option key={c.key} value={c.key}>{c.key}</option>)}
              </select></div>
            <div className="field"><label className="field-label">&nbsp;</label>
              <button className="btn-ghost" onClick={() => delJoin(i)} {...nac('vistas.join_del.' + i, 'action', 'dismiss')}>{t('Quitar')}</button></div>
          </div>
        ))}
        {!d.joins.length && <div className="muted" style={{ marginTop: 6 }}>{t('Sin uniones: la vista muestra solo la tabla base.')}</div>}
      </div>

      {/* Columnas */}
      <div className="card" style={{ marginBottom: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong>{t('Columnas')}</strong>
          <button className="btn-ghost" onClick={addCol} disabled={!d.base} {...nac('vistas.col_add', 'action', 'open')}>{t('＋ Agregar columna')}</button>
        </div>
        {d.columns.map((c, i) => (
          <div className="form-row" key={i} style={{ marginTop: 8 }} {...nac('vistas.col_row.' + i, 'value')}>
            <div className="field"><label className="field-label">{t('Origen')}</label>
              <select className="select" value={c.source} onChange={(e) => setCol(i, { source: e.target.value, key: '', agg: e.target.value === 'base' ? false : c.agg })} {...nac('vistas.col_source.' + i, 'field')}>
                {sources.map((s) => <option key={s} value={s}>{s === 'base' ? t('Tabla base') : s}</option>)}
              </select></div>
            {c.source !== 'base' && (
              <div className="field"><label className="field-label">{t('Contar')}</label>
                <select className="select" value={c.agg ? '1' : '0'} onChange={(e) => setCol(i, { agg: e.target.value === '1' })} {...nac('vistas.col_agg.' + i, 'field')}>
                  <option value="0">{t('Mostrar campo')}</option>
                  <option value="1">{t('Contar relacionadas')}</option>
                </select></div>
            )}
            {!c.agg && (
              <div className="field"><label className="field-label">{t('Campo')}</label>
                <select className="select" value={c.key} onChange={(e) => setCol(i, { key: e.target.value })} {...nac('vistas.col_key.' + i, 'field')}>
                  <option value="">{t('-- campo --')}</option>
                  {colsFor(c.source).map((col) => <option key={col.key} value={col.key}>{col.key}</option>)}
                </select></div>
            )}
            <div className="field" style={{ flex: 1 }}><label className="field-label">{t('Etiqueta')}</label>
              <input className="input" value={c.label} placeholder={c.agg ? t('Total') : c.key} onChange={(e) => setCol(i, { label: e.target.value })} {...nac('vistas.col_label.' + i, 'field')} /></div>
            <div className="field"><label className="field-label">&nbsp;</label>
              <button className="btn-ghost" onClick={() => delCol(i)} {...nac('vistas.col_del.' + i, 'action', 'dismiss')}>{t('Quitar')}</button></div>
          </div>
        ))}
        {!d.columns.length && <div className="muted" style={{ marginTop: 6 }}>{t('Una vista necesita al menos una columna.')}</div>}
      </div>

      {/* Filtros */}
      <div className="card" style={{ marginBottom: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong>{t('Filtros')}</strong>
          <button className="btn-ghost" onClick={addFilter} disabled={!d.base} {...nac('vistas.filter_add', 'action', 'open')}>{t('＋ Agregar filtro')}</button>
        </div>
        {d.filters.map((f, i) => (
          <div className="form-row" key={i} style={{ marginTop: 8 }} {...nac('vistas.filter_row.' + i, 'value')}>
            <div className="field"><label className="field-label">{t('Origen')}</label>
              <select className="select" value={f.source} onChange={(e) => setFilter(i, { source: e.target.value, key: '' })} {...nac('vistas.filter_source.' + i, 'field')}>
                {sources.map((s) => <option key={s} value={s}>{s === 'base' ? t('Tabla base') : s}</option>)}
              </select></div>
            <div className="field"><label className="field-label">{t('Campo')}</label>
              {f.keys && f.keys.length > 1 ? (
                <div className="notice" title={t('Busqueda en varias columnas (OR)')} {...nac('vistas.filter_keys.' + i, 'value')}>
                  {f.keys.map((k) => <span key={k} className="chip">{k}</span>)}
                </div>
              ) : (
                <select className="select" value={f.key} onChange={(e) => setFilter(i, { key: e.target.value })} {...nac('vistas.filter_key.' + i, 'field')}>
                  <option value="">{t('-- campo --')}</option>
                  {colsFor(f.source).map((col) => <option key={col.key} value={col.key}>{col.key}</option>)}
                </select>
              )}</div>
            <div className="field"><label className="field-label">{t('Operador')}</label>
              <select className="select" value={f.op} onChange={(e) => setFilter(i, { op: e.target.value })} {...nac('vistas.filter_op.' + i, 'field')}>
                {FILTER_OPS.map((op) => <option key={op} value={op}>{op}</option>)}
              </select></div>
            {f.op !== 'truthy' && f.op !== 'falsy' && (
              <div className="field" style={{ flex: 1 }}><label className="field-label">{f.paramMode ? t('Nombre del parametro') : t('Valor fijo')}</label>
                <input className="input" value={f.value} onChange={(e) => setFilter(i, { value: e.target.value })} {...nac('vistas.filter_value.' + i, 'field')} /></div>
            )}
            {f.op !== 'truthy' && f.op !== 'falsy' && (
              <div className="field"><label className="field-label">{t('En consulta')}</label>
                <select className="select" value={f.paramMode ? '1' : '0'} onChange={(e) => setFilter(i, { paramMode: e.target.value === '1' })} {...nac('vistas.filter_mode.' + i, 'field')}>
                  <option value="0">{t('Fijo')}</option>
                  <option value="1">{t('Parametro')}</option>
                </select></div>
            )}
            <div className="field"><label className="field-label">&nbsp;</label>
              <button className="btn-ghost" onClick={() => delFilter(i)} {...nac('vistas.filter_del.' + i, 'action', 'dismiss')}>{t('Quitar')}</button></div>
          </div>
        ))}
        {!d.filters.length && <div className="muted" style={{ marginTop: 6 }}>{t('Sin filtros: la vista muestra todas las filas.')}</div>}
      </div>

      {/* Orden */}
      <div className="card" style={{ marginBottom: 12 }}>
        <strong>{t('Orden')}</strong>
        <div className="form-row" style={{ marginTop: 8 }}>
          <div className="field"><label className="field-label">{t('Origen')}</label>
            <select className="select" value={d.sort.source} onChange={(e) => set({ sort: { ...d.sort, source: e.target.value, key: '' } })} {...nac('vistas.sort_source', 'field')}>
              {sources.map((s) => <option key={s} value={s}>{s === 'base' ? t('Tabla base') : s}</option>)}
            </select></div>
          <div className="field"><label className="field-label">{t('Campo')}</label>
            <select className="select" value={d.sort.key} onChange={(e) => set({ sort: { ...d.sort, key: e.target.value } })} {...nac('vistas.sort_key', 'field')}>
              <option value="">{t('(sin orden)')}</option>
              {colsFor(d.sort.source).map((col) => <option key={col.key} value={col.key}>{col.key}</option>)}
            </select></div>
          <div className="field"><label className="field-label">{t('Direccion')}</label>
            <select className="select" value={d.sort.dir} onChange={(e) => set({ sort: { ...d.sort, dir: e.target.value } })} {...nac('vistas.sort_dir', 'field')}>
              <option value="asc">{t('Ascendente')}</option>
              <option value="desc">{t('Descendente')}</option>
            </select></div>
        </div>
      </div>

      {/* Acciones + preview */}
      <div style={{ margin: '10px 0' }}>
        <button className="btn-ghost" onClick={doPreview} disabled={previewing || !d.base || !d.columns.length} {...nac('vistas.preview', 'action', 'search')}>{previewing ? t('Consultando...') : t('Previsualizar')}</button>
        <button className="btn-primary" onClick={save} disabled={saving || !d.base || !d.columns.length} style={{ marginLeft: 6 }} {...nac('vistas.save', 'action', 'submit')}>{saving ? t('Guardando...') : (slug ? t('Guardar cambios') : t('Crear vista'))}</button>
      </div>

      {preview && (
        <div className="card" {...nac('vistas.preview_result', 'region')}>
          <div className="muted" style={{ marginBottom: 8 }}>{t('Vista previa')}: {preview.meta.total} {t('filas')} ({t('mostrando')} {preview.data.length})</div>
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead><tr>{preview.columns.map((c) => <th key={c.key}>{i18nEs(c.label_i18n) || c.key}</th>)}</tr></thead>
              <tbody>
                {preview.data.map((row, ri) => (
                  <tr key={ri}>{preview.columns.map((c) => <td key={c.key}>{formatCell(row[c.key])}</td>)}</tr>
                ))}
                {!preview.data.length && <tr><td colSpan={preview.columns.length || 1} className="muted">{t('Sin filas para esta definicion.')}</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function formatCell(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}
