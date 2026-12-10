// Store en memoria que implementa la interfaz de repositorio del motor.
// Permite correr el sistema y los tests SIN MariaDB (el repo mysql implementa la
// misma interfaz para produccion). Es un mapa de "tablas" con autoincrement.
import { debugTrace } from '../observability/debug.js';

export function createMemoryStore() {
  const tables = new Map();
  const seq = new Map();

  function tbl(name) {
    if (!tables.has(name)) tables.set(name, new Map());
    return tables.get(name);
  }
  function nextId(name) {
    const n = (seq.get(name) || 0) + 1;
    seq.set(name, n);
    return n;
  }

  const api = {
    _tables: tables,

    insert(table, row) {
      const id = row.id ?? nextId(table);
      const rec = { id, ...row };
      tbl(table).set(id, rec);
      return rec;
    },
    update(table, id, patch) {
      const rec = tbl(table).get(id);
      if (!rec) return null;
      Object.assign(rec, patch);
      return rec;
    },
    get(table, id) {
      return tbl(table).get(id) || null;
    },
    all(table) {
      return [...tbl(table).values()];
    },
    find(table, pred) {
      return this.all(table).filter(pred);
    },
    findOne(table, pred) {
      return this.all(table).find(pred) || null;
    },
    remove(table, id) {
      return tbl(table).delete(id);
    },

    // --- Ledger de stock (append-only): el saldo es la suma de asientos firmados. ---
    // Un movimiento: { product_id, location_kind, qty (signed), lot_id, reason, actor_id,
    //                  idem_key, signed_at }
    appendMovement(mov) {
      // Idempotencia: si ya existe un movimiento con la misma idem_key, no duplica.
      if (mov.idem_key) {
        const dup = this.findOne('stock_movements', (m) => m.idem_key === mov.idem_key);
        if (dup) return { row: dup, duplicated: true };
      }
      const row = this.insert('stock_movements', { ...mov, signed_at: mov.signed_at || new Date().toISOString() });
      // Depuracion (canal 'movements'): traza detallada por asiento cuando el canal esta ON.
      debugTrace(this, 'movements', 'append', {
        movement_id: row.id, product_id: row.product_id, location_kind: row.location_kind,
        qty: row.qty, reason: row.reason, lot_id: row.lot_id || null, actor_id: row.actor_id || null,
        balance: this.balance(row.product_id, row.location_kind),
      });
      return { row, duplicated: false };
    },
    balance(productId, locationKind) {
      return this.find('stock_movements', (m) =>
        m.product_id === productId && (locationKind ? m.location_kind === locationKind : true),
      ).reduce((s, m) => s + Number(m.qty || 0), 0);
    },
  };

  return api;
}
