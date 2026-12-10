// validate_task: valida el resultado de un step al dar "Done", ANTES de darlo por hecho.
// Chequea los campos requeridos declarados por la tarea (validate.required_fields) y
// devuelve { valid, missing }. Los guards de negocio (oposicion, lote requerido) ya
// corrieron antes en el motor; esta es la validacion del FORM del step -- orquestable por
// configuracion, sin tocar codigo. El motor rechaza el complete si valid === false.
export const slug = 'validate_task';
export const meta = { group: 'orquestacion', title: 'Validar el resultado de un step antes de completarlo', guarded: false };

export function handler(cfg, x = {}) {
  // Dato EFECTIVO del step: lo que el usuario acaba de cargar (result) sobre lo que ya trae el
  // contexto de la corrida (provisto al lanzar, ej. desde el launcher). Asi un campo requerido
  // ya presente en el contexto no obliga a re-tipearlo, y la Cola (result) y el arranque-con-
  // contexto validan igual -- una sola verdad (SQ 7).
  const result = { ...((x && x.run && x.run.context) || {}), ...(cfg.result || {}) };
  const required = Array.isArray(cfg.required_fields) ? cfg.required_fields : [];
  const missing = required.filter((f) => {
    const v = result[f];
    return v == null || v === '' || (Array.isArray(v) && v.length === 0);
  });
  return { valid: missing.length === 0, missing };
}
