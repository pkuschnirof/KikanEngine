// crm_close_order: cierra un pedido de venta como entregado (confirmed -> delivered) al entrar
// a la etapa terminal Entregado del kawa Venta. Lee order_id del contexto. Es el asiento final
// del ciclo de venta en el CRM.
export const slug = 'crm_close_order';
export const meta = { group: 'crm', title: 'Cerrar pedido de venta (entregado)', guarded: false };

export function handler(cfg = {}, x = {}) {
  const store = x.store;
  const orderId = cfg.order_id ?? store.get('pipeline_runs', x.run?.id)?.context?.order_id;
  if (orderId == null || orderId === '') return { ok: false, note: 'no_order' };
  const o = store.get('crm_orders', Number(orderId));
  if (!o) return { ok: false, note: 'order_not_found', order_id: orderId };
  store.update('crm_orders', o.id, {
    status: 'delivered', delivered_by: x.user?.id || null, delivered_at: new Date().toISOString(),
  });
  return { ok: true, order_id: o.id, status: 'delivered' };
}
