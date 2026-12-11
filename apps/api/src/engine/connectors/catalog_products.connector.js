// Conector INTERNO al catalogo de productos. Fuente: exporta los productos (columnas
// conocidas + attributes_json aplanado). Destino: upsert por clave (default 'code') que
// AUTO-CREA atributos -- una columna de origen que no es campo conocido del producto se
// guarda en attributes_json (el campo nuevo se crea como DATO, no como columna de tabla; una
// tabla nueva es un paso deliberado por migracion). Cero dano silencioso: una fila sin clave
// no se inventa, se saltea y se cuenta. ASCII puro.

export const slug = 'catalog_products';
export const meta = { title: 'Catalogo de productos (interno)', group: 'interno', direction: 'both', requires_credentials: false };

// Campos que SON columnas del producto; el resto va a attributes_json (auto-atributo).
const KNOWN = new Set(['code', 'name', 'base_uom', 'is_material', 'is_finished', 'is_semifinished', 'reorder_point', 'photo_url', 'active']);

export async function read(cfg, x) {
  return x.store.all('products').map((p) => ({
    code: p.code, name: p.name, base_uom: p.base_uom,
    is_material: p.is_material, is_finished: p.is_finished, is_semifinished: p.is_semifinished,
    reorder_point: p.reorder_point, photo_url: p.photo_url, active: p.active,
    ...(p.attributes_json || {}),
  }));
}

export async function write(cfg, x, rows) {
  const matchKey = cfg.key || 'code';
  let inserted = 0, updated = 0, skipped = 0;
  for (const r of rows || []) {
    const kv = r[matchKey];
    if (kv == null || kv === '') { skipped++; continue; }
    const known = {};
    const extras = { ...(r._extras || {}) };
    for (const [k, v] of Object.entries(r)) {
      if (k === '_extras') continue;
      if (KNOWN.has(k)) known[k] = v;
      else extras[k] = v; // campo NUEVO -> attributes_json (auto-atributo)
    }
    const existing = x.store.findOne('products', (p) => p[matchKey] === kv);
    if (existing) {
      const patch = {};
      for (const k of KNOWN) if (known[k] !== undefined) patch[k] = normColumn(k, known[k]);
      if (Object.keys(extras).length) patch.attributes_json = { ...(existing.attributes_json || {}), ...extras };
      x.store.update('products', existing.id, patch);
      updated++;
    } else {
      x.store.insert('products', {
        code: known.code ?? (matchKey === 'code' ? kv : null),
        name: known.name ?? '',
        base_uom: known.base_uom ?? 'u',
        is_material: known.is_material ? 1 : 0,
        is_finished: known.is_finished ? 1 : 0,
        is_semifinished: known.is_semifinished ? 1 : 0,
        reorder_point: Number(known.reorder_point || 0),
        photo_url: known.photo_url || null,
        attributes_json: extras,
        active: known.active === 0 || known.active === false ? 0 : 1,
        created_at: new Date().toISOString(),
      });
      inserted++;
    }
  }
  return { inserted, updated, skipped, written: inserted + updated };
}

function normColumn(col, v) {
  if (col === 'is_material' || col === 'is_finished' || col === 'is_semifinished') return v ? 1 : 0;
  if (col === 'active') return v === 0 || v === false ? 0 : 1;
  if (col === 'reorder_point') return Number(v || 0);
  return v;
}
