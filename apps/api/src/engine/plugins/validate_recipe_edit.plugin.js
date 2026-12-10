// validate_recipe_edit: validador de INTEGRIDAD del step "editar la receta" del kawa
// cambio_receta, al dar "Done" en la Cola. Es el validator configurable POR TAREA
// (editar_receta declara validator: 'validate_recipe_edit'); corre en el motor antes de
// dar por hecho el step. Chequea que la formula propuesta sea coherente:
//   - tiene al menos un componente,
//   - el rinde es > 0,
//   - cada componente esta elegido y con cantidad > 0,
//   - ningun componente es el propio producto de salida (receta recursiva) -- anti-ciclo
//     que ademas el server rechaza al activar, pero lo cazamos aca antes de encolar impacto.
// Devuelve { valid, reason } (o { valid, missing } para compatibilidad). El motor rechaza el
// complete con E_TASK_INVALID (422) si valid === false. Plugin drop-in: agregar validadores
// nuevos es soltar un archivo, sin tocar el motor.
export const slug = 'validate_recipe_edit';
export const meta = { group: 'orquestacion', title: 'Validar la formula editada de un cambio de receta', guarded: false };

export function handler(cfg = {}, x = {}) {
  const result = cfg.result || {};
  const items = Array.isArray(result.proposed_items) ? result.proposed_items : null;
  if (!items || items.length === 0) {
    return { valid: false, reason: 'La receta propuesta no tiene componentes. Agrega al menos uno antes de dar por hecho el step.' };
  }
  const yieldQty = Number(result.proposed_yield);
  if (!Number.isFinite(yieldQty) || yieldQty <= 0) {
    return { valid: false, reason: 'El rinde de la receta debe ser un numero mayor que cero.' };
  }
  const outputId = x.run?.context?.output_product_id != null ? Number(x.run.context.output_product_id) : null;
  for (const it of items) {
    const cid = Number(it.component_product_id);
    if (!Number.isFinite(cid) || cid <= 0) {
      return { valid: false, reason: 'Hay un componente sin elegir. Elegi el producto en cada fila.' };
    }
    const qty = Number(it.qty);
    if (!Number.isFinite(qty) || qty <= 0) {
      return { valid: false, reason: 'Cada componente debe tener una cantidad mayor que cero.' };
    }
    if (outputId != null && cid === outputId) {
      return { valid: false, reason: 'Un producto no puede ser su propio componente (receta recursiva). Quita ese componente.' };
    }
  }
  return { valid: true, missing: [] };
}
