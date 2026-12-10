// Helpers PUROS de conciliacion de lote y tolerancias (testeables sin base).

// Cantidad que todavia se puede entregar de un requerimiento sin pasarse.
// required - delivered + returned (lo devuelto vuelve a estar disponible de pedir).
export function remainingDeliverable(required, delivered, returned) {
  return Number(required) - Number(delivered) + Number(returned);
}

// Merma porcentual de un lote: (consumido - producido_util) / consumido * 100.
// consumed y produced en la misma unidad base equivalente.
export function wastePct(consumed, produced) {
  const c = Number(consumed);
  if (c <= 0) return 0;
  return ((c - Number(produced)) / c) * 100;
}

// La merma supera la tolerancia configurada => requiere aprobacion del Gerente.
export function exceedsTolerance(pct, tolerancePct) {
  return Number(pct) > Number(tolerancePct);
}
