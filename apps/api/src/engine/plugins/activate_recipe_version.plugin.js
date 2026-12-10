// activate_recipe_version: activa la version nueva sin pisar la vigente (append de version).
// Si la corrida trae la FORMULA EDITADA (proposed_items / proposed_yield / proposed_name),
// la APLICA aca -- es decir, la version editada solo se materializa DESPUES de la aprobacion
// del Gerente, porque esta accion corre al entrar a la etapa terminal 'vigente'. Sin esos
// campos se comporta como antes: solo sella el numero de version activa (retrocompatible).
export const slug = 'activate_recipe_version';
export const meta = { group: 'produccion', title: 'Activar version de receta' };

export function handler(cfg, x) {
  const store = x.store;
  const rec = store.get('recipes', Number(cfg.recipe_id));
  if (!rec) return { ok: false, note: 'receta_inexistente', recipe_id: cfg.recipe_id };

  const patch = {
    active_version: Number(cfg.version) || rec.active_version || 1,
    activated_at: new Date().toISOString(),
  };

  // Formula propuesta (viaja en el contexto de la corrida como run.proposed_items).
  // Reemplazo total de items, con la MISMA guarda anti-ciclo que el ABM directo:
  // un producto no puede ser su propio componente.
  const items = Array.isArray(cfg.proposed_items) ? cfg.proposed_items : null;
  let applied_items = null;
  if (items) {
    for (const it of items) {
      const compId = Number(it.component_product_id);
      if (!store.get('products', compId)) return { ok: false, note: 'componente_inexistente', component_product_id: it.component_product_id };
      if (compId === rec.output_product_id) return { ok: false, note: 'receta_recursiva', component_product_id: it.component_product_id };
    }
    for (const old of store.find('recipe_items', (r) => r.recipe_id === rec.id)) store.remove('recipe_items', old.id);
    for (const it of items) store.insert('recipe_items', {
      recipe_id: rec.id,
      component_product_id: Number(it.component_product_id),
      qty: Number(it.qty || 0),
      uom: it.uom || 'u',
    });
    applied_items = items.length;
    patch.version = Number(cfg.version) || rec.version || 1;
  }
  if (cfg.proposed_yield !== undefined && cfg.proposed_yield !== null && cfg.proposed_yield !== '') patch.yield_qty = Number(cfg.proposed_yield);
  if (cfg.proposed_name) patch.name = String(cfg.proposed_name);

  store.update('recipes', rec.id, patch);
  return { ok: true, recipe_id: rec.id, version: patch.active_version, applied_items };
}
