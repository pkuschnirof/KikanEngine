// inventory_baseline: materializa un CHECKPOINT de stock al cerrar una toma de
// inventario fisico. Es lo que permite que el recalculo nocturno
// (inventory_snapshot) parta del ultimo inventario en vez de sumar todo el
// ledger desde cero, para que el batch nocturno no crezca sin limite.
//
// COMO: al cerrar la toma (stage `cerrado` on_enter), para la ubicacion contada
// escribe, por producto, su balance actual + un `cutoff_seq` = el mayor id de
// movimiento existente en ese instante. Como los ids del ledger son monotonos
// (autoincrement, restaurado al hidratar desde MariaDB via bumpSeq), TODO
// movimiento de esa ubicacion con id <= cutoff_seq queda "horneado" en el
// baseline, incluidos los asientos de ajuste que la propia toma acaba de dejar
// (corren en el stage `ajuste`, ANTES de `cerrado`).
//
// INVARIANTE (producer/consumer symmetry, SQ 7):
//   baseline(prod, loc) == fold(movimientos de loc con id <= cutoff_seq)
// por construccion (el balance actual es esa suma). Por eso el nocturno cumple
//   baseline + fold(id > cutoff) == fold(todo el ledger)
// => la foto de stock resultante NO cambia; solo cambia cuanto se recorre.
export const slug = 'inventory_baseline';
export const meta = { group: 'inventario', title: 'Checkpoint de inventario (baseline para recalculo incremental)' };

export function handler(cfg, x) {
  const store = x.store;
  const loc = cfg.location_kind || 'deposito';

  // High-water mark global: el mayor id de movimiento del ledger ahora mismo.
  let cutoff = 0;
  for (const m of store.all('stock_movements')) {
    if (m.id > cutoff) cutoff = m.id;
  }

  // Balance por producto en la ubicacion contada (= fold de sus movimientos <= cutoff).
  const bal = new Map();
  for (const m of store.all('stock_movements')) {
    if (m.location_kind !== loc) continue;
    bal.set(m.product_id, (bal.get(m.product_id) || 0) + Number(m.qty || 0));
  }

  const at = new Date().toISOString();
  const runId = x.run?.id || null;
  let products = 0;
  for (const [productId, qty] of bal) {
    // Upsert del baseline mas reciente por (ubicacion, producto): un solo
    // checkpoint vigente por combinacion, el de la ultima toma.
    const prev = store.findOne(
      'stock_baselines',
      (b) => b.location_kind === loc && String(b.product_id) === String(productId),
    );
    if (prev) {
      store.update('stock_baselines', prev.id, { qty, cutoff_seq: cutoff, at, run_id: runId });
    } else {
      store.insert('stock_baselines', { location_kind: loc, product_id: productId, qty, cutoff_seq: cutoff, at, run_id: runId });
    }
    products++;
  }

  return { ok: true, location_kind: loc, cutoff_seq: cutoff, products };
}
