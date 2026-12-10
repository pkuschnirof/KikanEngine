// validate_crm_order: validador de INTEGRIDAD del step "armar_pedido" (kawa Venta) al dar
// "Done" en la Cola. Exige cliente + al menos una linea con producto y cantidad > 0 (una linea
// plana del form o un array items[] via orquestacion). Sin esto el pedido no tendria valor real.
// Plugin drop-in: sumar validadores es soltar un archivo, sin tocar el motor.
export const slug = 'validate_crm_order';
export const meta = { group: 'crm', title: 'Validar un pedido de venta', guarded: false };

const num = (v) => Number(v);
const pos = (v) => Number.isFinite(num(v)) && num(v) > 0;
const chosen = (v) => v != null && v !== '';

export function handler(cfg = {}, x = {}) {
  const r = { ...((x && x.run && x.run.context) || {}), ...(cfg.result || {}) };
  if (!chosen(r.customer_id)) {
    return { valid: false, reason: 'Elegi el cliente del pedido.' };
  }
  const items = Array.isArray(r.items) ? r.items : null;
  if (items && items.length) {
    const okLine = items.some((it) => it && chosen(it.product_id) && pos(it.qty));
    if (!okLine) return { valid: false, reason: 'Cada linea del pedido necesita producto y cantidad mayor que cero.' };
    return { valid: true, missing: [] };
  }
  if (!chosen(r.product_id)) {
    return { valid: false, reason: 'Elegi un producto para el pedido.' };
  }
  if (!pos(r.qty)) {
    return { valid: false, reason: 'La cantidad debe ser un numero mayor que cero.' };
  }
  return { valid: true, missing: [] };
}
