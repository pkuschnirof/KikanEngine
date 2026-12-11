// inventory_snapshot: rearma la foto de stock desde el ledger (fuente de la verdad).
// Si la foto previa se despego, gana el libro y se anota la diferencia.
//
// RECALCULO INCREMENTAL (SQ performance-hardening): parte del ultimo baseline de
// inventario por ubicacion (ver inventory_baseline.plugin.js) y foldea SOLO los
// movimientos POSTERIORES a ese checkpoint (id > cutoff_seq). Asi el batch
// nocturno no vuelve a sumar todo el ledger cada noche: crece con lo movido
// desde la ultima toma de inventario, no con la historia entera.
//
// INVARIANTE (SQ 7): baseline(prod,loc) == fold(movimientos de loc con id <= cutoff)
// por construccion, entonces  baseline + fold(id > cutoff) == fold(todo)  => la
// foto resultante es IDENTICA a recorrer el ledger completo; solo cambia el costo.
// Una ubicacion sin baseline (ej. fabrica/reparto que no se toman) cae en cut=0 y
// foldea todo, igual que antes.
export const slug = 'inventory_snapshot';
export const meta = { group: 'inventario', title: 'Recalculo de snapshot desde el ledger (incremental)' };

export function handler(cfg, x) {
  const store = x.store;

  // Cutoff vigente por ubicacion: el baseline mas reciente (mayor cutoff_seq).
  const cutByLoc = new Map();
  for (const b of store.all('stock_baselines')) {
    if ((cutByLoc.get(b.location_kind) || 0) < b.cutoff_seq) cutByLoc.set(b.location_kind, b.cutoff_seq);
  }

  // Semilla: los balances del ultimo baseline de cada ubicacion (las filas que
  // comparten el cutoff vigente). Un producto con baseline y sin movimientos
  // posteriores conserva ese saldo (antes ni figuraba si no tenia movimientos).
  const combos = new Map();
  for (const b of store.all('stock_baselines')) {
    if (b.cutoff_seq !== cutByLoc.get(b.location_kind)) continue; // solo el checkpoint vigente
    combos.set(`${b.product_id}|${b.location_kind}`, Number(b.qty || 0));
  }

  // Fold incremental: solo movimientos con id > cutoff de SU ubicacion.
  // Los <= cutoff ya estan horneados en el baseline sembrado arriba.
  for (const m of store.all('stock_movements')) {
    const cut = cutByLoc.get(m.location_kind) || 0;
    if (m.id <= cut) continue;
    const combo = `${m.product_id}|${m.location_kind}`;
    combos.set(combo, (combos.get(combo) || 0) + Number(m.qty || 0));
  }

  let rebuilt = 0;
  let corrected = 0;
  for (const [combo, qty] of combos) {
    const [pid, loc] = combo.split('|');
    const prev = store.findOne('stock_snapshots', (s) => String(s.product_id) === pid && s.location_kind === loc);
    if (prev) {
      if (Number(prev.qty) !== qty) {
        store.insert('snapshot_corrections', { product_id: pid, location_kind: loc, from: prev.qty, to: qty, at: new Date().toISOString() });
        corrected++;
      }
      store.update('stock_snapshots', prev.id, { qty, recomputed_at: new Date().toISOString() });
    } else {
      store.insert('stock_snapshots', { product_id: pid, location_kind: loc, qty, recomputed_at: new Date().toISOString() });
    }
    rebuilt++;
  }
  return { ok: true, rebuilt, corrected, incremental_locations: cutByLoc.size };
}
