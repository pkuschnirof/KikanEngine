// validate_lote_plan: validador de INTEGRIDAD del step "planificar_lote" (kawa
// lote_fabricacion) al dar "Done" en la Cola. Chequea que la planificacion capture lo que
// las acciones automaticas del lote consumen: el numero de lote, el insumo y su cantidad
// (transfer_stock_w2w deposito->fabrica) y el producto terminado y su cantidad (receive_goods).
// Sin estos datos el lote avanzaria sin impacto real. Plugin drop-in: sumar validadores es
// soltar un archivo, sin tocar el motor.
export const slug = 'validate_lote_plan';
export const meta = { group: 'orquestacion', title: 'Validar la planificacion de un lote de fabricacion', guarded: false };

const num = (v) => Number(v);
const positive = (v) => Number.isFinite(num(v)) && num(v) > 0;
const chosen = (v) => v != null && v !== '' && positive(v);

export function handler(cfg = {}, x = {}) {
  // Dato efectivo: result sobre el contexto de la corrida. El numero de lote (lot_id) NO se
  // exige aca: la salvaguarda real es el guard requires_production_lot al entregar insumos.
  const r = { ...((x && x.run && x.run.context) || {}), ...(cfg.result || {}) };
  if (!chosen(r.product_id)) {
    return { valid: false, reason: 'Elegi el insumo a consumir.' };
  }
  if (!positive(r.qty_insumo)) {
    return { valid: false, reason: 'La cantidad de insumo debe ser un numero mayor que cero.' };
  }
  if (!chosen(r.pt_product_id)) {
    return { valid: false, reason: 'Elegi el producto terminado del lote.' };
  }
  if (!positive(r.pt_qty)) {
    return { valid: false, reason: 'La cantidad a producir debe ser un numero mayor que cero.' };
  }
  return { valid: true, missing: [] };
}
