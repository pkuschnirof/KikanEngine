// validate_crm_case: validador de INTEGRIDAD del step "registrar_caso" (kawa Postventa) al dar
// "Done" en la Cola. Exige cliente + tipo de caso valido + una descripcion no vacia. Plugin
// drop-in: sumar validadores es soltar un archivo, sin tocar el motor.
export const slug = 'validate_crm_case';
export const meta = { group: 'crm', title: 'Validar un caso de postventa', guarded: false };

const CASE_TYPES = ['reclamo', 'garantia', 'devolucion', 'consulta'];
const chosen = (v) => v != null && v !== '';

export function handler(cfg = {}, x = {}) {
  const r = { ...((x && x.run && x.run.context) || {}), ...(cfg.result || {}) };
  if (!chosen(r.customer_id)) {
    return { valid: false, reason: 'Elegi el cliente del caso.' };
  }
  if (!chosen(r.case_type) || !CASE_TYPES.includes(String(r.case_type))) {
    return { valid: false, reason: 'Elegi el tipo de caso (reclamo, garantia, devolucion o consulta).' };
  }
  if (!chosen(r.description) || !String(r.description).trim()) {
    return { valid: false, reason: 'Describi el caso.' };
  }
  return { valid: true, missing: [] };
}
