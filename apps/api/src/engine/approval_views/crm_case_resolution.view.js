// Vista de aprobacion de POSTVENTA. Le da al Gerente Comercial, dentro del modal de la Cola, el
// contexto del caso para decidir: cliente, tipo, monto de reembolso, la descripcion del caso y
// POR QUE requiere aprobacion (reembolso o devolucion). Lee el caso vivo del store y las
// banderas que dejo crm_open_case en el contexto de la corrida.
export const slug = 'crm_case_resolution';
export const label = 'Postventa: caso a aprobar (reembolso / devolucion)';

const TYPE_LABEL = { reclamo: 'Reclamo', garantia: 'Garantia', devolucion: 'Devolucion', consulta: 'Consulta' };

function money(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return String(n);
  return (Math.round(x * 100) / 100).toFixed(2);
}

export function build(approval, { store, run } = {}) {
  const ctx = (run && run.context) || {};
  const c = ctx.case_id != null ? store.get('crm_cases', Number(ctx.case_id)) : null;
  const customer = c && c.customer_id != null
    ? store.get('crm_customers', Number(c.customer_id))
    : (ctx.customer_id != null ? store.get('crm_customers', Number(ctx.customer_id)) : null);

  const caseType = c?.case_type || ctx.case_type || 'consulta';
  const refund = c?.refund_amount ?? ctx.refund_amount ?? 0;

  const headRows = [];
  headRows.push({ k: 'Cliente', v: customer ? `${customer.name}${customer.code ? ` (${customer.code})` : ''}` : `Cliente ${ctx.customer_id ?? ''}`, strong: true });
  headRows.push({ k: 'Tipo de caso', v: TYPE_LABEL[caseType] || String(caseType) });
  headRows.push({ k: 'Monto de reembolso', v: Number(refund) > 0 ? money(refund) : 'sin reembolso' });
  if (c?.order_id != null) headRows.push({ k: 'Pedido relacionado', v: `#${c.order_id}` });

  const blocks = [{ type: 'fields', label: 'Caso de postventa', rows: headRows }];
  if (c?.description) blocks.push({ type: 'note', label: 'Descripcion del caso', text: String(c.description) });

  const reasons = [];
  if (Number(refund) > 0) reasons.push(`El caso implica un reembolso de ${money(refund)}.`);
  if (caseType === 'devolucion') reasons.push('Es una devolucion (impacta el stock y la cuenta del cliente).');
  if (reasons.length) blocks.push({ type: 'note', label: 'Por que requiere aprobacion', text: reasons.join(' '), tone: 'warn' });

  return {
    title: `Caso a aprobar: ${customer ? customer.name : 'cliente'}`,
    summary: 'Revise el caso y el reembolso antes de autorizar la resolucion.',
    blocks,
  };
}
