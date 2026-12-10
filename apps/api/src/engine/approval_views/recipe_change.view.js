// Vista de aprobacion del CAMBIO DE RECETA. Le da al Gerente, dentro del modal, todo lo que
// necesita para decidir sin ir a buscarlo: la receta VIGENTE, el CAMBIO propuesto (con marcas
// de alta/baja/modificacion por componente), el rinde, el MOTIVO del cambio y el impacto en
// cadena. Lee la receta viva del store y la propuesta del contexto de la corrida (proposed_*).
export const slug = 'recipe_change';
export const label = 'Cambio de receta (vigente vs propuesta + motivo)';

function nameOf(store, id) {
  const p = store.get('products', Number(id));
  return p ? `${p.name}${p.code ? ` (${p.code})` : ''}` : `Producto ${id}`;
}

export function build(approval, { store, run } = {}) {
  const ctx = (run && run.context) || {};
  const outId = ctx.output_product_id ?? ctx.recipe?.output_product_id ?? null;
  const recipe = outId != null
    ? store.findOne('recipes', (r) => Number(r.output_product_id) === Number(outId))
    : (approval.recipe_id != null ? store.get('recipes', Number(approval.recipe_id)) : null);

  const currentItems = recipe
    ? store.find('recipe_items', (it) => Number(it.recipe_id) === Number(recipe.id))
    : [];
  const proposedItems = Array.isArray(ctx.proposed_items) ? ctx.proposed_items : [];

  // Indices por componente para el diff.
  const curBy = new Map(currentItems.map((it) => [String(it.component_product_id), it]));
  const propBy = new Map(proposedItems.map((it) => [String(it.component_product_id), it]));

  // --- Bloque de encabezado: producto, version, rinde ---
  const headRows = [];
  const productName = outId != null ? nameOf(store, outId) : (recipe?.name || 'este producto');
  headRows.push({ k: 'Producto', v: productName, strong: true });
  if (recipe) {
    const curV = recipe.active_version ?? recipe.version ?? 1;
    const newV = ctx.new_version ?? (Number(curV) + 1);
    headRows.push({ k: 'Version', v: `vigente v${curV}  ->  nueva v${newV}` });
    const curYield = recipe.yield_qty ?? null;
    const newYield = ctx.proposed_yield ?? null;
    if (curYield != null || newYield != null) {
      headRows.push({ k: 'Rinde', v: `${curYield ?? '-'}  ->  ${newYield ?? '-'}${String(curYield) !== String(newYield) ? '  (modificado)' : ''}` });
    }
  }
  if (ctx.proposed_name && ctx.proposed_name !== recipe?.name) {
    headRows.push({ k: 'Nombre', v: `${recipe?.name || '-'}  ->  ${ctx.proposed_name}` });
  }

  // --- Receta vigente ---
  const currentRows = currentItems.map((it) => [nameOf(store, it.component_product_id), String(it.qty), it.uom || 'u']);

  // --- Cambio propuesto (con marcas de diff) ---
  const proposedRows = [];
  const proposedTags = [];
  for (const it of proposedItems) {
    const cur = curBy.get(String(it.component_product_id));
    let tag = 'same';
    if (!cur) tag = 'add';
    else if (String(cur.qty) !== String(it.qty) || (cur.uom || 'u') !== (it.uom || 'u')) tag = 'change';
    proposedRows.push([nameOf(store, it.component_product_id), String(it.qty), it.uom || 'u', TAG_LABEL[tag]]);
    proposedTags.push(tag);
  }
  // Componentes que estaban y ya NO estan (bajas).
  for (const it of currentItems) {
    if (!propBy.has(String(it.component_product_id))) {
      proposedRows.push([nameOf(store, it.component_product_id), String(it.qty), it.uom || 'u', TAG_LABEL.remove]);
      proposedTags.push('remove');
    }
  }

  const blocks = [{ type: 'fields', label: 'Cambio de receta', rows: headRows }];
  blocks.push({
    type: 'table', label: 'Receta vigente',
    columns: ['Componente', 'Cantidad', 'Unidad'],
    rows: currentRows.length ? currentRows : [['(sin componentes)', '', '']],
  });
  blocks.push({
    type: 'table', label: 'Cambio propuesto',
    columns: ['Componente', 'Cantidad', 'Unidad', 'Cambio'],
    rows: proposedRows.length ? proposedRows : [['(sin componentes)', '', '', '']],
    row_tags: proposedTags,
  });

  if (ctx.proposed_reason) {
    blocks.push({ type: 'note', label: 'Motivo del cambio', text: String(ctx.proposed_reason) });
  }

  // Impacto en cadena (lo deja bom_impact en el contexto al entrar a la etapa de impacto).
  const affected = Array.isArray(ctx.affected_products) ? ctx.affected_products : [];
  const openLots = Array.isArray(ctx.open_lots) ? ctx.open_lots : [];
  if (affected.length || openLots.length) {
    const parts = [];
    if (affected.length) parts.push(`Impacta ${affected.length} producto(s) en cadena: ${affected.map((id) => nameOf(store, id)).join(', ')}.`);
    if (openLots.length) parts.push(`${openLots.length} lote(s) abierto(s) usan este producto (no se pisan: la version nueva queda en espera).`);
    blocks.push({ type: 'note', label: 'Impacto detectado', text: parts.join(' '), tone: 'warn' });
  }

  return {
    title: `Cambio de receta: ${productName}`,
    summary: 'Compare la receta vigente con la propuesta antes de aprobar. La vigente sigue mandando hasta que apruebe.',
    blocks,
  };
}

const TAG_LABEL = { same: 'igual', add: 'alta', change: 'modificado', remove: 'baja' };
