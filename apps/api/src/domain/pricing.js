// Listas de precio MULTIVERSION (por producto y presentacion).
//
// Modelo (framework ERP/CRM): un negocio maneja varias LISTAS (minorista, mayorista,
// por canal) y cada lista evoluciona en el tiempo por VERSIONES con ventana de vigencia.
// Cada transaccion del ERP/CRM se asocia a la VERSION vigente al momento -> el precio de
// una venta pasada no cambia cuando se publica una lista nueva (auditabilidad).
//
// Tres tablas del motor (write-through + proyeccion 3NF):
//   price_lists          { id, code, name, currency, active, created_at }
//   price_list_versions  { id, price_list_id, version, status(draft|published|archived),
//                          effective_from, effective_to, notes, created_by, published_at, created_at }
//   price_list_items     { id, version_id, product_id, presentation_id|null, unit_price }
//
// VENTANA DE VIGENCIA: effective_from INCLUSIVE, effective_to EXCLUSIVE (null = abierta).
// Publicar es "en ventana": la version nueva SUPERSEDE a la abierta anterior (le cierra la
// ventana en su from). Resolucion: entre las versiones PUBLICADAS de la lista, la de mayor
// effective_from cuyo intervalo cubre la fecha. Precio por presentacion exacta; si no hay
// item para esa presentacion, cae al precio base del producto (presentation_id null).
// ASCII puro. Sin dano silencioso: una resolucion sin match devuelve null explicito.

// Normaliza una fecha (ISO o Date) a 'YYYY-MM-DD' para comparar ventanas por dia.
export function dayKey(at) {
  if (!at) return null;
  const s = typeof at === 'string' ? at : at.toISOString();
  return s.slice(0, 10);
}

// Versiones publicadas de una lista, ordenadas por effective_from ascendente.
export function publishedVersions(store, priceListId) {
  return store
    .find('price_list_versions', (v) => v.price_list_id === priceListId && v.status === 'published')
    .sort((a, b) => String(a.effective_from || '').localeCompare(String(b.effective_from || '')));
}

// La version publicada vigente de una lista para una fecha (default: hoy en UTC via at).
// Ventana [from, to): from <= dia < to (to null = abierta). Devuelve la de mayor from.
export function activeVersion(store, priceListId, at) {
  const day = dayKey(at) || dayKey(new Date().toISOString());
  const pubs = publishedVersions(store, priceListId);
  let chosen = null;
  for (const v of pubs) {
    const from = dayKey(v.effective_from);
    const to = v.effective_to ? dayKey(v.effective_to) : null;
    if (from && from <= day && (to === null || day < to)) {
      if (!chosen || from >= dayKey(chosen.effective_from)) chosen = v;
    }
  }
  return chosen;
}

// Resuelve el precio de un producto (opcional: en una presentacion) contra una lista y
// una fecha. Devuelve { unit_price, currency, version, version_id, presentation_id, derived }
// o null si no hay lista/version/item. `derived` = true cuando se cayo al precio base porque
// la presentacion pedida no tenia precio propio.
export function resolvePrice(store, { list, product_id, presentation_id = null, at = null } = {}) {
  if (product_id == null) return null;
  const pl =
    typeof list === 'number'
      ? store.get('price_lists', list)
      : store.findOne('price_lists', (x) => x.code === String(list));
  if (!pl || pl.active === 0) return null;
  const ver = activeVersion(store, pl.id, at);
  if (!ver) return null;

  const items = store.find('price_list_items', (it) => it.version_id === ver.id && it.product_id === Number(product_id));
  const base = { currency: pl.currency || 'ARS', version: ver.version, version_id: ver.id, list_code: pl.code };
  if (presentation_id != null) {
    const exact = items.find((it) => Number(it.presentation_id) === Number(presentation_id));
    if (exact) return { ...base, unit_price: Number(exact.unit_price), presentation_id: Number(presentation_id), derived: false };
    const fallback = items.find((it) => it.presentation_id == null);
    if (fallback) return { ...base, unit_price: Number(fallback.unit_price), presentation_id: null, derived: true };
    return null;
  }
  const baseItem = items.find((it) => it.presentation_id == null) || items[0];
  if (!baseItem) return null;
  return { ...base, unit_price: Number(baseItem.unit_price), presentation_id: baseItem.presentation_id ?? null, derived: false };
}

// Snapshot de precio para ESTAMPAR en una transaccion (asiento del ledger / linea de pedido).
// Resuelve la version vigente y arma un objeto compacto y estable que se persiste JUNTO a la
// transaccion -> el precio de una operacion pasada queda congelado aunque despues se publique
// una lista nueva (auditabilidad, punto pendiente del modelo de precios). Devuelve null si no
// hay precio vigente; el llamador decide si es fail-closed. Claves estables (producer): son las
// MISMAS que priceFields consume y las que resolve_price deja en el contexto de la corrida.
export function priceStamp(store, { list, product_id, presentation_id = null, qty = null, at = null } = {}) {
  const r = resolvePrice(store, { list, product_id, presentation_id, at });
  if (!r) return null;
  const q = Number(qty);
  const line_total = Number.isFinite(q) ? q * r.unit_price : null;
  return {
    price_list_code: r.list_code,
    price_version_id: r.version_id,
    price_version: r.version,
    unit_price: r.unit_price,
    currency: r.currency,
    presentation_id: r.presentation_id ?? null,
    price_derived: r.derived,
    qty: Number.isFinite(q) ? q : null,
    line_total,
  };
}

// Campos de precio a PROPAGAR desde la config de una accion de movimiento hacia el asiento del
// ledger (consumer de priceStamp / del snapshot que resolve_price deja en el contexto). OPT-IN:
// solo copia lo que venga definido -> un movimiento sin precio no cambia (retrocompatible). Los
// numericos se normalizan; interpolate() de un token ausente devuelve null y se descarta aca.
const PRICE_NUM_KEYS = ['price_version_id', 'price_version', 'unit_price', 'line_total'];
const PRICE_KEYS = ['price_list_code', 'price_version_id', 'price_version', 'unit_price', 'currency', 'line_total', 'price_derived'];
export function priceFields(cfg = {}) {
  const out = {};
  for (const k of PRICE_KEYS) {
    const v = cfg[k];
    if (v === undefined || v === null || v === '') continue;
    if (k === 'price_derived') out[k] = !!v;
    else if (PRICE_NUM_KEYS.includes(k)) out[k] = Number(v);
    else out[k] = v;
  }
  return out;
}

// Valida que publicar la version `ver` no rompa la linea de tiempo de su lista.
// Regla: se publica HACIA ADELANTE -- no puede existir ya una version publicada con
// effective_from >= el de la nueva (eso crearia solapamiento ambiguo). Devuelve
// { ok } o { ok:false, code, what, why, fix } (ForgeError-ready).
export function validatePublishWindow(store, ver, effectiveFrom) {
  const from = dayKey(effectiveFrom);
  if (!from) {
    return { ok: false, code: 'E_PRICE_WINDOW', what: 'Falta la fecha de vigencia', why: 'Una version publicada necesita effective_from.', fix: 'Defina la fecha desde la que rige antes de publicar.' };
  }
  for (const v of publishedVersions(store, ver.price_list_id)) {
    if (v.id === ver.id) continue;
    if (dayKey(v.effective_from) >= from) {
      return { ok: false, code: 'E_PRICE_WINDOW', what: 'Ventana de vigencia solapada', why: `Ya hay una version publicada que rige desde ${dayKey(v.effective_from)}, igual o posterior a ${from}.`, fix: 'Publique con una fecha posterior a la ultima version vigente, o archive la que se solapa.' };
    }
  }
  return { ok: true };
}
