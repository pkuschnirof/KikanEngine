// crm_confirm_order: confirma un pedido de venta (draft -> confirmed) al entrar a la etapa
// Confirmado del kawa Venta (tras la aprobacion de credito si hubo). Lee order_id del contexto.
// El pedido es la fuente de la verdad del estado de la venta; no toca stock (la fabricacion /
// despacho del ERP es un concern separado, agnostico).
export const slug = 'crm_confirm_order';
export const meta = { group: 'crm', title: 'Confirmar pedido de venta', guarded: false };

export function handler(cfg = {}, x = {}) {
  const store = x.store;
  const orderId = cfg.order_id ?? store.get('pipeline_runs', x.run?.id)?.context?.order_id;
  if (orderId == null || orderId === '') return { ok: false, note: 'no_order' };
  const o = store.get('crm_orders', Number(orderId));
  if (!o) return { ok: false, note: 'order_not_found', order_id: orderId };
  store.update('crm_orders', o.id, {
    status: 'confirmed', confirmed_by: x.user?.id || null, confirmed_at: new Date().toISOString(),
  });
  return { ok: true, order_id: o.id, status: 'confirmed' };
}
