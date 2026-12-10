// Vista de revision del IMPACTO de un cambio de receta. Da al que revisa, de solo lectura, lo
// que necesita para decidir si sigue: que productos (semielaborados y finales) dependen en cadena
// de la receta que cambia y que lotes abiertos la usan. Lee el impacto que bom_impact deja en el
// contexto de la corrida (impact_affected / impact_open_lots). No recalcula: muestra lo detectado.
export const slug = 'recipe_impact';
export const label = 'Impacto de cambio de receta (afectados + lotes)';

function nameOf(store, id) {
  const p = store.get('products', Number(id));
  return p ? `${p.name}${p.code ? ` (${p.code})` : ''}` : `Producto ${id}`;
}

export function build(task, { store, run } = {}) {
  const ctx = (run && run.context) || {};
  const affected = Array.isArray(ctx.impact_affected) ? ctx.impact_affected : [];
  const openLots = Array.isArray(ctx.impact_open_lots) ? ctx.impact_open_lots : [];
  const blocks = [];

  const head = [];
  if (ctx.product_id != null) head.push({ k: 'Receta de', v: nameOf(store, ctx.product_id), strong: true });
  if (ctx.new_version != null) head.push({ k: 'Version propuesta', v: `v${ctx.new_version}` });
  head.push({ k: 'Productos afectados en cadena', v: String(affected.length), strong: affected.length > 0 });
  head.push({ k: 'Lotes abiertos que la usan', v: String(openLots.length), strong: openLots.length > 0 });
  blocks.push({ type: 'fields', label: 'Resumen del impacto', rows: head });

  if (affected.length) {
    blocks.push({
      type: 'table',
      label: 'Productos afectados (dependen de esta receta)',
      columns: ['Producto'],
      rows: affected.map((id) => [nameOf(store, id)]),
    });
  }
  if (openLots.length) {
    blocks.push({
      type: 'note',
      tone: 'warn',
      label: 'Atencion',
      text: `Hay ${openLots.length} lote(s) abierto(s) usando esta receta (ids: ${openLots.join(', ')}). El cambio no pisa la version vigente; se aplica recien tras la aprobacion del Gerente.`,
    });
  }
  if (!affected.length && !openLots.length) {
    blocks.push({ type: 'note', text: 'No se detectaron productos ni lotes abiertos afectados por este cambio.' });
  }

  return { title: 'Revisar el impacto detectado', summary: 'Impacto en cadena del cambio de receta.', blocks };
}
