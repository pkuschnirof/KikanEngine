// Helpers PUROS de toma de inventario fisico (stocktake). Sin base de datos:
// se testean con node:test sin dependencias externas.
//
// Diferencia de una linea de conteo = contado - esperado (ambos en base_uom):
//   > 0  sobrante (hay mas fisico que lo calculado por el sistema)
//   < 0  merma    (falta fisico frente a lo calculado)
//   = 0  sin diferencia
const EPS = 1e-9;

export function variance(expected, counted) {
  return Number(counted) - Number(expected);
}

export function varianceKind(v) {
  const n = Number(v);
  if (n > EPS) return 'sobrante';
  if (n < -EPS) return 'merma';
  return 'ok';
}

export function hasVariance(v) {
  return Math.abs(Number(v)) > EPS;
}

// Forma del asiento de ajuste que reconcilia el fisico con el calculado.
// INVARIANTE (producer/consumer symmetry, SQ 7): se expresa como movimiento de
// UNA sola direccion, la MISMA convencion que entrada/salida, para que el
// snapshot incremental (postMovementTx) y la reconstruccion del ledger
// (foldLedger) lo apliquen identico:
//   merma    -> baja: from = ubicacion  (foldLedger resta abs)
//   sobrante -> alta: to   = ubicacion  (foldLedger suma abs)
// Nunca se usa el signo de qty_base en una sola ubicacion (ese camino no es
// simetrico con foldLedger y quedaria como drift en el batch nocturno).
export function adjustmentDirection(v, locationId) {
  const n = Number(v);
  if (n < -EPS) return { fromLocationId: locationId, toLocationId: null, qtyBase: Math.abs(n) };
  return { fromLocationId: null, toLocationId: locationId, qtyBase: Math.abs(n) };
}

// Causas validas de una diferencia de inventario. Enum base del sistema; el ABM
// de configuracion puede restringir/renombrar la etiqueta, pero el codigo es
// estable (NAC3 multilenguaje lo mapea a texto localizado).
export const VARIANCE_CAUSES = [
  'rotura', 'vencimiento', 'faltante', 'sobrante', 'error_carga', 'diferencia_peso', 'otro',
];

export function isValidCause(c) {
  return VARIANCE_CAUSES.includes(c);
}
