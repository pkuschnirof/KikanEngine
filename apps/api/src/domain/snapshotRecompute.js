// Reconstruccion del snapshot de stock desde el LEDGER (fuente de la verdad).
// Funcion PURA: opera sobre una lista de movimientos en memoria => testeable
// sin base de datos. La usa el batch nocturno para recalcular el cache y para
// detectar drift contra el snapshot incremental.
//
// INVARIANTE (producer/consumer symmetry, SQ 7): esta reconstruccion aplica
// EXACTAMENTE la misma regla que la reconciliacion incremental de
// stockLedgerService.postMovementTx:
//   - si el movimiento tiene from_location: resta abs(qty_base) en (producto, from)
//   - si el movimiento tiene to_location:   suma  abs(qty_base) en (producto, to)
//   - sin from ni to: no afecta snapshot (movimiento puramente contable)
// Por eso, en una base sana, recompute(ledger) == snapshot incremental. Si
// difieren, gana el ledger y el batch reporta el drift.

export function snapshotKey(productId, locationId) {
  return `${productId}|${locationId}`;
}

// movements: [{ productId, fromLocationId, toLocationId, qtyBase }]
// Devuelve Map<"productId|locationId", qtyBase acumulado>.
export function foldLedger(movements) {
  const balances = new Map();
  const bump = (productId, locationId, delta) => {
    const k = snapshotKey(productId, locationId);
    balances.set(k, (balances.get(k) || 0) + delta);
  };
  for (const m of movements) {
    const mag = Math.abs(Number(m.qtyBase));
    if (m.fromLocationId) bump(m.productId, m.fromLocationId, -mag);
    if (m.toLocationId) bump(m.productId, m.toLocationId, mag);
  }
  return balances;
}

// Compara el balance reconstruido contra el snapshot almacenado.
// computed: Map devuelto por foldLedger.
// stored:   [{ productId, locationId, qtyBase }]
// Devuelve la lista de diferencias (drift) con el detalle para auditar.
export function diffSnapshots(computed, stored) {
  const drift = [];
  const seen = new Set();
  const EPS = 1e-6; // tolerancia de redondeo decimal

  for (const s of stored) {
    const k = snapshotKey(s.productId, s.locationId);
    seen.add(k);
    const c = computed.has(k) ? computed.get(k) : 0;
    if (Math.abs(c - Number(s.qtyBase)) > EPS) {
      drift.push({
        productId: s.productId,
        locationId: s.locationId,
        stored: Number(s.qtyBase),
        computed: c,
        delta: c - Number(s.qtyBase),
      });
    }
  }
  // Claves presentes en el ledger pero ausentes del snapshot (o al reves ya cubierto).
  for (const [k, c] of computed.entries()) {
    if (seen.has(k)) continue;
    if (Math.abs(c) <= EPS) continue;
    const [productId, locationId] = k.split('|').map(Number);
    drift.push({ productId, locationId, stored: 0, computed: c, delta: c });
  }
  return drift;
}

// Aplana el Map reconstruido a filas listas para upsert en stock_snapshot.
export function computedRows(computed) {
  const rows = [];
  for (const [k, qty] of computed.entries()) {
    const [productId, locationId] = k.split('|').map(Number);
    rows.push({ productId, locationId, qtyBase: qty });
  }
  return rows;
}
