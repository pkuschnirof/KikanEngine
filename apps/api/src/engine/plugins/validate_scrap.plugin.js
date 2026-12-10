// validate_scrap: validador de INTEGRIDAD del step "asentar_desperdicio" (kawa
// lote_fabricacion) al dar "Done". La merma se asienta contra el lote (scrap_record) y su
// porcentaje decide si escala al Gerente (merma_pct > tolerancia_pct). Chequea que la
// cantidad y el porcentaje sean numeros no negativos y que la causa este elegida -- ningun
// asiento de merma sin causa. Plugin drop-in.
export const slug = 'validate_scrap';
export const meta = { group: 'orquestacion', title: 'Validar el asiento de desperdicios de un lote', guarded: false };

const nonNegative = (v) => Number.isFinite(Number(v)) && Number(v) >= 0;

export function handler(cfg = {}, x = {}) {
  const r = { ...((x && x.run && x.run.context) || {}), ...(cfg.result || {}) };
  if (!nonNegative(r.merma_qty)) {
    return { valid: false, reason: 'La cantidad de merma debe ser un numero (0 o mayor).' };
  }
  if (!nonNegative(r.merma_pct)) {
    return { valid: false, reason: 'El porcentaje de merma debe ser un numero (0 o mayor).' };
  }
  if (!r.merma_causa || String(r.merma_causa).trim() === '') {
    return { valid: false, reason: 'Asigna una causa a la merma antes de darla por hecha.' };
  }
  return { valid: true, missing: [] };
}
