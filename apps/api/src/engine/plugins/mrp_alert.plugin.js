// mrp_alert: emite una alerta MRP simple.
export const slug = 'mrp_alert';
export const meta = { group: 'compras', title: 'Alerta MRP' };

export function handler(cfg, x) {
  x.store.insert('mrp_alerts', { product_id: cfg.product_id, at: new Date().toISOString() });
  return { ok: true, product_id: cfg.product_id };
}
