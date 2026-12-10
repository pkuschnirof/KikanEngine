// Vista de aprobacion de VENTA (credito / descuento). Le da al Gerente Comercial, dentro del
// modal de la Cola, todo lo que necesita para decidir sin ir a buscarlo: el cliente y su limite
// de credito, las lineas del pedido con precios, el total, el descuento y POR QUE requiere
// aprobacion (supera credito y/o descuento fuera de tolerancia). Lee el pedido vivo del store y
// las banderas que dejo crm_create_order en el contexto de la corrida.
export const slug = 'crm_order_credit';
export const label = 'Venta: credito y descuento (pedido a aprobar)';

function nameOf(store, id) {
  const p = store.get('products', Number(id));
  return p ? `${p.name}${p.code ? ` (${p.code})` : ''}` : `Producto ${id}`;
}

// Formateo ASCII puro (evita separadores no-ASCII que puede insertar toLocaleString).
function money(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return String(n);
  return (Math.round(x * 100) / 100).toFixed(2);
}

export function build(approval, { store, run } = {}) {
  const ctx = (run && run.context) || {};
  const order = ctx.order_id != null
    ? store.get('crm_orders', Number(ctx.order_id))
    : (approval && approval.order_id != null ? store.get('crm_orders', Number(approval.order_id)) : null);
  const customer = order && order.customer_id != null
    ? store.get('crm_customers', Number(order.customer_id))
    : (ctx.customer_id != null ? store.get('crm_customers', Number(ctx.customer_id)) : null);
  const items = order ? store.find('crm_order_items', (it) => Number(it.order_id) === Number(order.id)) : [];

  const currency = order?.currency || ctx.order_currency || 'ARS';
  const total = order?.total ?? ctx.order_total ?? 0;
  const creditLimit = customer?.credit_limit ?? ctx.credit_limit ?? 0;
  const discountPct = order?.discount_pct ?? ctx.discount_pct ?? 0;

  const headRows = [];
  headRows.push({ k: 'Cliente', v: customer ? `${customer.name}${customer.code ? ` (${customer.code})` : ''}` : `Cliente ${ctx.customer_id ?? ''}`, strong: true });
  headRows.push({ k: 'Total del pedido', v: `${money(total)} ${currency}` });
  headRows.push({ k: 'Limite de credito', v: Number(creditLimit) > 0 ? `${money(creditLimit)} ${currency}` : 'sin limite' });
  headRows.push({ k: 'Descuento', v: `${discountPct}%` });

  const itemRows = items.map((it) => [
    nameOf(store, it.product_id), String(it.qty),
    `${money(it.unit_price)} ${currency}`, `${money(it.line_total)} ${currency}`,
  ]);

  const blocks = [{ type: 'fields', label: 'Pedido', rows: headRows }];
  blocks.push({
    type: 'table', label: 'Lineas del pedido',
    columns: ['Producto', 'Cantidad', 'Precio unit.', 'Subtotal'],
    rows: itemRows.length ? itemRows : [['(sin lineas)', '', '', '']],
  });

  const reasons = [];
  if (Number(ctx.credit_over)) reasons.push(`El total (${money(total)} ${currency}) supera el limite de credito del cliente (${money(creditLimit)} ${currency}).`);
  if (Number(ctx.discount_over)) reasons.push(`El descuento (${discountPct}%) supera la tolerancia permitida.`);
  if (reasons.length) blocks.push({ type: 'note', label: 'Por que requiere aprobacion', text: reasons.join(' '), tone: 'warn' });

  return {
    title: `Venta a aprobar: ${customer ? customer.name : 'cliente'}`,
    summary: 'Revise el credito del cliente y el descuento antes de aprobar la venta.',
    blocks,
  };
}
