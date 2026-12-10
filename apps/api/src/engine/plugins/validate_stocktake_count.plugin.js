// validate_stocktake_count: validador de INTEGRIDAD del step "contar" (kawa
// toma_inventario_fisico) al dar "Done". El conteo produce el producto, lo contado y lo que
// dice el sistema; la diferencia (delta) y si hay diferencias las deriva la pantalla de
// ejecucion (count) y el motor las asienta (adjust_stock). Chequea que el producto este
// elegido y que las dos cantidades sean numeros -- sin un conteo completo no se da de baja
// nada por descuido. Plugin drop-in.
export const slug = 'validate_stocktake_count';
export const meta = { group: 'orquestacion', title: 'Validar el conteo de un producto en la toma de inventario', guarded: false };

const isNum = (v) => v != null && v !== '' && Number.isFinite(Number(v));

export function handler(cfg = {}, x = {}) {
  const r = { ...((x && x.run && x.run.context) || {}), ...(cfg.result || {}) };
  if (r.product_id == null || r.product_id === '') {
    return { valid: false, reason: 'Elegi el producto que estas contando.' };
  }
  if (!isNum(r.counted_qty)) {
    return { valid: false, reason: 'La cantidad contada debe ser un numero.' };
  }
  if (!isNum(r.system_qty)) {
    return { valid: false, reason: 'La cantidad segun sistema debe ser un numero.' };
  }
  return { valid: true, missing: [] };
}
