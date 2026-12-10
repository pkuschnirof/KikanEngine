// crm_resolve_case: resuelve y cierra un caso de postventa (open -> resolved) al completar la
// etapa de Resolucion del kawa Postventa. Lee case_id + resolution del contexto (el step de
// resolucion carga el texto de la resolucion, que se mezcla al contexto al dar "Done").
export const slug = 'crm_resolve_case';
export const meta = { group: 'crm', title: 'Resolver caso de postventa', guarded: false };

export function handler(cfg = {}, x = {}) {
  const store = x.store;
  const ctx = (x.run && store.get('pipeline_runs', x.run.id)?.context) || {};
  const caseId = cfg.case_id ?? ctx.case_id;
  if (caseId == null || caseId === '') return { ok: false, note: 'no_case' };
  const c = store.get('crm_cases', Number(caseId));
  if (!c) return { ok: false, note: 'case_not_found', case_id: caseId };
  store.update('crm_cases', c.id, {
    status: 'resolved',
    resolution: String(cfg.resolution ?? ctx.resolution ?? ''),
    resolved_by: x.user?.id || null,
    resolved_at: new Date().toISOString(),
  });
  return { ok: true, case_id: c.id, status: 'resolved' };
}
