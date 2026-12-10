// transfer_stock_w2w: transferencia entre ubicaciones (ej. deposito -> fabrica).
// Aplica siempre no_negative_stock: no deja sacar mas de lo que hay.
import { runGuards } from '../guards/index.js';
import { priceFields } from '../../domain/pricing.js';

export const slug = 'transfer_stock_w2w';
export const meta = { group: 'inventario', title: 'Transferencia entre ubicaciones', guarded: true };

export async function handler(cfg, x) {
  const from = cfg.from_kind || 'deposito';
  const to = cfg.to_kind || 'fabrica';
  const qty = Math.abs(Number(cfg.qty));
  const projected = x.store.balance(cfg.product_id, from) - qty;
  await runGuards(['no_negative_stock', ...(cfg.guards || [])], {
    user: x.user, run: x.run, config: { ...cfg, projected_balance: projected, location_kinds: [from, to] },
  });
  const base = x.idempotencyKey || cfg.idem_key;
  // Snapshot de precio (opt-in): ambos asientos de la transferencia quedan estampados con la
  // misma version de lista resuelta al momento -> la transaccion queda asociada a esa version.
  const pf = priceFields(cfg);
  const out = x.store.appendMovement({ product_id: cfg.product_id, location_kind: from, qty: -qty, lot_id: cfg.lot_id || null, reason: 'transfer_out', actor_id: x.user?.id, idem_key: base ? `${base}:out` : null, ...pf });
  const inn = x.store.appendMovement({ product_id: cfg.product_id, location_kind: to, qty: qty, lot_id: cfg.lot_id || null, reason: 'transfer_in', actor_id: x.user?.id, idem_key: base ? `${base}:in` : null, ...pf });
  return { out_id: out.row.id, in_id: inn.row.id, from_balance: x.store.balance(cfg.product_id, from), to_balance: x.store.balance(cfg.product_id, to) };
}
