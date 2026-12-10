// ETL agnostico -- nucleo puro de Transform (mapeo de campos). Extract y Load los hace un
// CONECTOR (engine/connectors), esto es la T del medio: toma filas crudas de una fuente y las
// mapea al esquema destino segun un MAPPING declarativo (el "menu de configuracion agil": que
// columna de origen va a que campo destino, con tipo, default y constante). Sin IO, sin estado
// -> testeable solo. Las columnas de origen NO mapeadas pueden ir a attributes_json del destino
// (auto-atributo: el campo nuevo se crea como dato, no como columna). ASCII puro.

const COERCERS = {
  number: (v) => (v === '' || v == null ? null : Number(v)),
  string: (v) => (v == null ? null : String(v)),
  bool: (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'si' || v === 'yes',
  date: (v) => (v ? String(v).slice(0, 10) : null),
};

function coerce(value, type) {
  if (!type || !COERCERS[type]) return value;
  return COERCERS[type](value);
}

// Valida la forma de un mapping. ForgeError-ready. `target` y `key` son obligatorios para Load.
export function validateMapping(mapping) {
  if (!mapping || typeof mapping !== 'object') return { ok: false, code: 'E_ETL_MAPPING', what: 'Mapping ausente', why: 'No se recibio un mapping.', fix: 'Defina fields[] (from/to) y target/key.' };
  if (!Array.isArray(mapping.fields) || !mapping.fields.length) return { ok: false, code: 'E_ETL_MAPPING', what: 'Mapping sin campos', why: 'fields debe ser un arreglo no vacio.', fix: 'Agregue al menos un campo { from, to }.' };
  for (const f of mapping.fields) {
    if (!f || !f.to) return { ok: false, code: 'E_ETL_MAPPING', what: 'Campo sin destino', why: 'Cada field necesita "to".', fix: 'Defina el campo destino "to".' };
    if (f.from === undefined && f.const === undefined && f.default === undefined) {
      return { ok: false, code: 'E_ETL_MAPPING', what: `Campo ${f.to} sin origen`, why: 'Un field necesita "from", "const" o "default".', fix: 'Indique de donde sale el valor.' };
    }
    if (f.type && !COERCERS[f.type]) return { ok: false, code: 'E_ETL_MAPPING', what: `Tipo invalido en ${f.to}`, why: `type "${f.type}" no es number|string|bool|date.`, fix: 'Use un tipo soportado o quitelo.' };
  }
  return { ok: true };
}

// Mapea UNA fila de origen a { mapped, extras }. `mapped` = campos destino; `extras` = columnas
// de origen no referenciadas por ningun "from" (candidatas a attributes_json).
export function applyMapping(row, mapping) {
  const src = row || {};
  const mapped = {};
  const usedFrom = new Set();
  for (const f of mapping.fields) {
    let v;
    if (f.const !== undefined) {
      v = f.const;
    } else {
      if (f.from !== undefined) usedFrom.add(f.from);
      v = f.from !== undefined ? src[f.from] : undefined;
      if ((v === undefined || v === null || v === '') && f.default !== undefined) v = f.default;
    }
    mapped[f.to] = coerce(v, f.type);
  }
  const extras = {};
  for (const [k, v] of Object.entries(src)) if (!usedFrom.has(k)) extras[k] = v;
  return { mapped, extras };
}

// Parser CSV (RFC-4180-ish): maneja comillas, comas y saltos de linea DENTRO de campos
// entre comillas, y "" como comilla escapada. Devuelve una matriz de filas de strings.
// Puro y testeable. Sirve para ingerir planillas pegadas/subidas (CSV/Excel exportado a CSV)
// sin credenciales de un servicio externo.
export function parseCsv(text, { delimiter = ',' } = {}) {
  const rows = [];
  let field = '';
  let row = [];
  let inQuotes = false;
  // Un BOM inicial no molesta: csvToRows hace .trim() a los encabezados y trim() quita U+FEFF.
  const s = String(text || '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } // comilla escapada ""
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === delimiter) {
      row.push(field); field = '';
    } else if (c === '\n') {
      row.push(field); rows.push(row); field = ''; row = [];
    } else if (c !== '\r') {
      field += c;
    }
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

// CSV -> arreglo de objetos usando la primera fila como encabezados. Descarta filas vacias.
export function csvToRows(text, opts = {}) {
  const matrix = parseCsv(text, opts);
  if (!matrix.length) return [];
  const headers = matrix[0].map((h) => String(h).trim());
  return matrix
    .slice(1)
    .filter((r) => r.some((c) => c !== ''))
    .map((r) => {
      const o = {};
      headers.forEach((h, idx) => { o[h] = r[idx] !== undefined ? r[idx] : ''; });
      return o;
    });
}

// Transforma un lote de filas. Devuelve { rows:[{...mapped, _extras}], stats:{ in, out } }.
export function runTransform(rows, mapping) {
  const out = [];
  for (const row of rows || []) {
    const { mapped, extras } = applyMapping(row, mapping);
    out.push({ ...mapped, _extras: extras });
  }
  return { rows: out, stats: { in: (rows || []).length, out: out.length } };
}
