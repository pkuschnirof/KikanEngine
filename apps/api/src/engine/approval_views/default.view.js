// Vista de aprobacion GENERICA (fallback). Arma la info minima para decidir cualquier
// aprobacion sin conocer su dominio: circuito, etapa y los campos de contexto que la corrida
// haya dejado (merma / tolerancia / producto / lote / ajuste). Es el default cuando la tarea
// no declara una vista ad-hoc.
export const slug = 'default';
export const label = 'Generica (contexto de la corrida)';

const num = (v, d = 1) => (v == null || Number.isNaN(Number(v)) ? null : Number(v).toFixed(d));

export function build(approval, { run } = {}) {
  const ctx = (run && run.context) || {};
  const rows = [];
  if (ctx.product_code || ctx.product_name) rows.push({ k: 'Producto', v: [ctx.product_name, ctx.product_code].filter(Boolean).join(' · ') });
  if (ctx.lot_id != null) rows.push({ k: 'Lote', v: String(ctx.lot_id) });
  if (ctx.waste_pct != null) rows.push({ k: 'Merma', v: `${num(ctx.waste_pct)}%`, strong: true });
  if (ctx.tolerance_pct != null) rows.push({ k: 'Tolerancia', v: `${num(ctx.tolerance_pct)}%` });
  if (ctx.delta != null) rows.push({ k: 'Ajuste', v: String(ctx.delta), strong: true });
  if (ctx.qty != null) rows.push({ k: 'Cantidad', v: String(ctx.qty) });

  const blocks = [];
  if (rows.length) blocks.push({ type: 'fields', label: 'Datos de la solicitud', rows });
  if (ctx.reason || approval.reason) {
    blocks.push({ type: 'note', label: 'Motivo', text: String(ctx.reason || approval.reason) });
  }
  if (!blocks.length) {
    blocks.push({ type: 'note', text: 'Esta solicitud no adjunta datos de contexto adicionales. Revise el circuito y la etapa antes de decidir.' });
  }
  return {
    title: `Aprobar: ${approval.template_slug || 'solicitud'}`,
    summary: 'Revise el contexto de la corrida antes de aprobar o rechazar.',
    blocks,
  };
}
