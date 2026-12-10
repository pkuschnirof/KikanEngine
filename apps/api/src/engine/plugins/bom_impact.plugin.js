// bom_impact: detecta que productos (semielaborados y finales) dependen en cadena de la
// receta que cambia, y que lotes abiertos la usan. Marca impacto en el contexto de la corrida.
export const slug = 'bom_impact';
export const meta = { group: 'produccion', title: 'Deteccion de impacto de cambio de receta' };

export function handler(cfg, x) {
  const store = x.store;
  const recipeId = cfg.recipe_id;
  // productos que consumen el output de esta receta, transitivo por recipe_items.
  const affected = new Set();
  const seed = store.find('recipes', (r) => String(r.id) === String(recipeId)).map((r) => r.output_product_id);
  const frontier = [...seed];
  const seen = new Set();
  while (frontier.length) {
    const p = frontier.pop();
    if (seen.has(p)) continue;
    seen.add(p);
    for (const item of store.find('recipe_items', (it) => String(it.component_product_id) === String(p))) {
      const rec = store.get('recipes', item.recipe_id);
      if (rec && rec.output_product_id != null) {
        affected.add(rec.output_product_id);
        frontier.push(rec.output_product_id);
      }
    }
  }
  const openLots = store.find('production_lots', (l) => l.status === 'open' && seen.has(l.product_id));
  const affected_products = [...affected];
  const open_lots = openLots.map((l) => l.id);

  // Deja el impacto en el CONTEXTO de la corrida (una accion automatica no auto-mergea su salida).
  // Asi la vista de revision (review_view recipe_impact) y /runs/:id lo leen sin recalcular, y
  // queda como traza de lo detectado. Mismo patron que resolve_price / purchase_planning.
  if (x?.run?.id != null && typeof x.store?.update === 'function') {
    const run = x.store.get('pipeline_runs', x.run.id) || x.run;
    x.store.update('pipeline_runs', x.run.id, {
      context: { ...(run.context || {}), impact_affected: affected_products, impact_open_lots: open_lots },
    });
  }

  return { ok: true, affected_products, open_lots };
}
