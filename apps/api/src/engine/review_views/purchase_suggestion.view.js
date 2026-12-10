// Vista de revision de la SUGERENCIA DE COMPRA. Muestra, de solo lectura, la proyeccion que
// purchase_planning dejo en el contexto (purchase_suggestions): por insumo, la necesidad
// estimada, el stock en deposito y cuanto comprar, ordenado por urgencia. El que revisa lo
// confirma para emitir. No recalcula: muestra lo proyectado por la accion automatica.
export const slug = 'purchase_suggestion';
export const label = 'Sugerencia de compra (necesidad vs stock)';

function nameOf(store, id) {
  const p = store.get('products', Number(id));
  return p ? `${p.name}${p.code ? ` (${p.code})` : ''}` : `Producto ${id}`;
}

export function build(task, { store, run } = {}) {
  const ctx = (run && run.context) || {};
  const sugg = Array.isArray(ctx.purchase_suggestions) ? ctx.purchase_suggestions : [];
  const blocks = [];

  blocks.push({
    type: 'fields',
    label: 'Resumen',
    rows: [
      { k: 'Insumos a comprar', v: String(sugg.length), strong: sugg.length > 0 },
      { k: 'Total unidades sugeridas', v: String(sugg.reduce((s, x) => s + Number(x.to_buy || 0), 0)) },
    ],
  });

  if (sugg.length) {
    blocks.push({
      type: 'table',
      label: 'Compra sugerida (ordenada por urgencia)',
      columns: ['Insumo', 'Necesidad', 'En deposito', 'Comprar'],
      rows: sugg.map((s) => [nameOf(store, s.product_id), String(s.need ?? '-'), String(s.on_hand ?? '-'), String(s.to_buy ?? 0)]),
    });
  } else {
    blocks.push({ type: 'note', text: 'No hay compras sugeridas: el stock cubre la necesidad proyectada.' });
  }

  return { title: 'Revisar la sugerencia de compra', summary: 'Proyeccion estacional + tendencia, neta de stock.', blocks };
}
