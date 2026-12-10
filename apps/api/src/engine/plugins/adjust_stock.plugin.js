// adjust_stock: ajuste por conteo/merma. Deja asiento firmado (nunca pisa el numero).
import { runGuards } from '../guards/index.js';

export const slug = 'adjust_stock';
export const meta = { group: 'inventario', title: 'Ajuste de stock (conteo/merma)', guarded: true };

export async function handler(cfg, x) {
  const delta = Number(cfg.delta);
  const projected = x.store.balance(cfg.product_id, cfg.location_kind || 'deposito') + delta;
  await runGuards(['no_negative_stock', ...(cfg.guards || [])], {
    user: x.user, run: x.run, config: { ...cfg, projected_balance: projected },
  });
  const { row } = x.store.appendMovement({
    product_id: cfg.product_id,
    location_kind: cfg.location_kind || 'deposito',
    qty: delta,
    lot_id: cfg.lot_id || null,
    reason: cfg.reason || 'adjustment',
    actor_id: x.user?.id || null,
    idem_key: x.idempotencyKey || cfg.idem_key || null,
  });
  return { movement_id: row.id, balance: x.store.balance(cfg.product_id, cfg.location_kind || 'deposito') };
}
