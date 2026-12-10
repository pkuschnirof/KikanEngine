// crm_open_case: abre un caso de postventa (crm_cases) a partir del contexto de la corrida
// (cliente + tipo + descripcion + monto de reembolso opcional). Deja en el CONTEXTO case_id +
// needs_approval -> la accion `condition` ramifica a la aprobacion del Gerente Comercial cuando
// el caso implica un reembolso por encima del limite auto o es una devolucion.
import { DomainError } from '../../domain/errors.js';

export const slug = 'crm_open_case';
export const meta = { group: 'crm', title: 'Abrir caso de postventa', guarded: false };

export function handler(cfg = {}, x = {}) {
  const store = x.store;
  const ctx = (x.run && store.get('pipeline_runs', x.run.id)?.context) || {};

  const customerId = cfg.customer_id ?? ctx.customer_id;
  if (customerId == null || customerId === '') {
    throw new DomainError(
      'E_CASE_NO_CUSTOMER', 'Caso sin cliente',
      'La corrida no fijo customer_id (el registro del caso no eligio un cliente).',
      'Elija el cliente al registrar el caso.', 422,
    );
  }

  const caseType = String(cfg.case_type ?? ctx.case_type ?? 'consulta');
  const refund = Number(cfg.refund_amount ?? ctx.refund_amount ?? 0) || 0;
  const customer = store.get('crm_customers', Number(customerId))
    || store.findOne('crm_customers', (c) => String(c.code) === String(customerId));

  const c = store.insert('crm_cases', {
    customer_id: customer ? customer.id : (Number(customerId) || null),
    order_id: (cfg.order_id ?? ctx.order_id) || null,
    case_type: caseType,
    description: String(cfg.description ?? ctx.description ?? ''),
    refund_amount: refund,
    status: 'open',
    resolution: null,
    created_by: x.user?.id || null,
    created_at: new Date().toISOString(),
  });

  // Requiere aprobacion si hay reembolso por encima del limite auto (default 0 = todo reembolso)
  // o si es una devolucion (impacta el stock / la cuenta del cliente).
  const maxRefundAuto = Number(cfg.max_refund_auto ?? 0);
  const needsApproval = (refund > maxRefundAuto || caseType === 'devolucion') ? 1 : 0;

  if (x?.run?.id != null && typeof store.update === 'function') {
    const run = store.get('pipeline_runs', x.run.id) || x.run;
    store.update('pipeline_runs', x.run.id, {
      context: {
        ...(run.context || {}),
        case_id: c.id, case_type: caseType, refund_amount: refund, needs_approval: needsApproval,
      },
    });
  }

  return { ok: true, case_id: c.id, case_type: caseType, needs_approval: needsApproval };
}
