// crm_create_order: crea un pedido de venta (crm_orders + crm_order_items) a partir del
// contexto de la corrida (cliente + linea(s) de producto). Resuelve el precio contra la lista
// vigente (o usa el unit_price cargado), computa el total y ESTAMPA la version de precio (el
// precio de una venta pasada no cambia al publicar una lista nueva). Deja en el CONTEXTO:
// order_id, order_total, credit_over, discount_over, needs_approval -> la accion `condition`
// ramifica a la aprobacion del Gerente Comercial cuando el pedido supera el limite de credito
// del cliente o la tolerancia de descuento. Framework agnostico ERP/CRM: mismo motor de kawas.
import { resolvePrice } from '../../domain/pricing.js';
import { DomainError } from '../../domain/errors.js';

export const slug = 'crm_create_order';
export const meta = { group: 'crm', title: 'Crear pedido de venta', guarded: false };

const num = (v) => Number(v);
const pos = (v) => Number.isFinite(num(v)) && num(v) > 0;

export function handler(cfg = {}, x = {}) {
  const store = x.store;
  const ctx = (x.run && store.get('pipeline_runs', x.run.id)?.context) || {};

  const customerId = cfg.customer_id ?? ctx.customer_id;
  if (customerId == null || customerId === '') {
    throw new DomainError(
      'E_ORDER_NO_CUSTOMER', 'Pedido sin cliente',
      'La corrida no fijo customer_id (el step de armado del pedido no eligio un cliente).',
      'Elija el cliente al armar el pedido antes de confirmarlo.', 422,
    );
  }

  // Lineas del pedido: array items[] (orquestacion / API) o una sola linea plana desde el form.
  let lines = Array.isArray(cfg.items) ? cfg.items : (Array.isArray(ctx.items) ? ctx.items : null);
  if (!lines || !lines.length) {
    const pid = cfg.product_id ?? ctx.product_id;
    const qty = cfg.qty ?? ctx.qty;
    if (pid != null && pid !== '' && pos(qty)) {
      lines = [{
        product_id: pid, qty,
        unit_price: cfg.unit_price ?? ctx.unit_price,
        presentation_id: cfg.presentation_id ?? ctx.presentation_id ?? null,
      }];
    }
  }
  if (!lines || !lines.length) {
    throw new DomainError(
      'E_ORDER_NO_ITEMS', 'Pedido sin lineas',
      'No hay items ni una linea de producto valida (producto + cantidad > 0).',
      'Cargue al menos un producto con cantidad mayor que cero.', 422,
    );
  }

  const discountPct = Number(cfg.discount_pct ?? ctx.discount_pct ?? 0) || 0;
  const listCode = cfg.price_list || ctx.price_list || 'minorista';
  const at = cfg.at || null;

  const customer = store.get('crm_customers', Number(customerId))
    || store.findOne('crm_customers', (c) => String(c.code) === String(customerId));

  const order = store.insert('crm_orders', {
    customer_id: customer ? customer.id : (Number(customerId) || null),
    status: 'draft',
    discount_pct: discountPct,
    currency: 'ARS',
    total: 0,
    price_version_id: null,
    created_by: x.user?.id || null,
    created_at: new Date().toISOString(),
  });

  let subtotal = 0;
  let currency = 'ARS';
  let priceVersionId = null;
  for (const ln of lines) {
    const pid = Number(ln.product_id);
    const qty = Number(ln.qty);
    if (!Number.isFinite(pid) || !pos(qty)) continue;
    let unit = Number(ln.unit_price);
    let derived = false;
    if (!Number.isFinite(unit)) {
      // Sin precio en el form: se resuelve contra la lista vigente (o cae al precio base del producto).
      const resolved = resolvePrice(store, { list: listCode, product_id: pid, presentation_id: ln.presentation_id ?? null, at });
      if (resolved) {
        unit = resolved.unit_price; currency = resolved.currency;
        priceVersionId = resolved.version_id; derived = resolved.derived;
      } else {
        const prod = store.get('products', pid);
        unit = Number(prod?.base_price ?? prod?.price ?? 0) || 0;
      }
    }
    if (!Number.isFinite(unit)) unit = 0;
    const lineTotal = qty * unit;
    subtotal += lineTotal;
    store.insert('crm_order_items', {
      order_id: order.id, product_id: pid, qty, unit_price: unit,
      presentation_id: ln.presentation_id ?? null, line_total: lineTotal,
      price_version_id: priceVersionId, price_derived: !!derived,
    });
  }

  const total = Math.round(subtotal * (1 - discountPct / 100) * 100) / 100;
  store.update('crm_orders', order.id, { total, currency, price_version_id: priceVersionId });

  // Reglas de aprobacion (configurables): credito del cliente + tolerancia de descuento.
  const creditLimit = Number(customer?.credit_limit ?? 0) || 0;
  const maxDiscount = Number(cfg.max_discount_pct ?? 15);
  const creditOver = creditLimit > 0 && total > creditLimit ? 1 : 0;
  const discountOver = discountPct > maxDiscount ? 1 : 0;
  const needsApproval = creditOver || discountOver ? 1 : 0;

  // Una accion automatica NO auto-mergea su salida: dejamos el resultado en el CONTEXTO para que
  // la condition ramifique y la vista de aprobacion lo lea. Re-fetch del run (patron bom_impact).
  if (x?.run?.id != null && typeof store.update === 'function') {
    const run = store.get('pipeline_runs', x.run.id) || x.run;
    store.update('pipeline_runs', x.run.id, {
      context: {
        ...(run.context || {}),
        order_id: order.id, order_total: total, order_currency: currency,
        discount_pct: discountPct, credit_limit: creditLimit,
        credit_over: creditOver, discount_over: discountOver, needs_approval: needsApproval,
      },
    });
  }

  return { ok: true, order_id: order.id, total, currency, credit_over: creditOver, discount_over: discountOver, needs_approval: needsApproval };
}
