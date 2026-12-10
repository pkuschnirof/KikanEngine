// scrap_record: asiento de desperdicio/merma contra un lote (requiere aprobacion aguas arriba).
export const slug = 'scrap_record';
export const meta = { group: 'produccion', title: 'Asiento de merma/desperdicio' };

export async function handler(cfg, x) {
  const { row } = x.store.appendMovement({
    product_id: cfg.product_id, location_kind: cfg.location_kind || 'fabrica',
    qty: -Math.abs(Number(cfg.qty)), lot_id: cfg.lot_id || null,
    reason: `scrap:${cfg.cause || 'na'}`, actor_id: x.user?.id, idem_key: x.idempotencyKey || cfg.idem_key || null,
  });
  return { movement_id: row.id, scrapped: Math.abs(Number(cfg.qty)), cause: cfg.cause || null };
}
