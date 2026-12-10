// Planificacion de compras mensual / estacional (MRP de reabastecimiento).
// Funcion PURA: proyecta la demanda de cada insumo a partir del historico de
// consumo y sugiere la compra neta contra el stock disponible. Testeable sin base.
//
// Heuristica (explicable, sin caja negra):
//   * Estacional: promedio del consumo del MISMO mes en anios anteriores.
//   * Tendencia:  promedio movil de los ultimos N meses.
//   * Proyeccion: mezcla ponderada de ambos (seasonalWeight). Si falta uno, usa
//                 el otro. Si no hay historia, proyeccion 0 (no inventa demanda).
//   * Compra sugerida = proyeccion*(1+safetyStockPct) - stockDisponible, pisada en 0.
// Todos los parametros son configurables (cero hardcode; el default preserva el
// comportamiento neutro: sin safety stock, mezcla 60/40 estacional/tendencia).

function monthOf(period) {
  // period: 'YYYY-MM' -> mes 1..12
  return Number(String(period).slice(5, 7));
}

function avg(nums) {
  if (!nums.length) return null;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

// history: [{ productId, period:'YYYY-MM', qty }]
// opts: { targetMonth:1..12, movingWindow=3, seasonalWeight=0.6, safetyStockPct=0 }
// Devuelve Map<productId, { seasonal, trend, projected }>.
export function projectSeasonalDemand(history, opts = {}) {
  // Coercion defensiva: los parametros pueden llegar como texto (query string).
  // Sin esto, targetMonth '9' nunca igualaria monthOf()===9 y la estacionalidad
  // quedaria silenciosamente en null (cae a tendencia sin avisar).
  const targetMonth = opts.targetMonth != null ? Number(opts.targetMonth) : undefined;
  const movingWindow = Number(opts.movingWindow ?? 3);
  const seasonalWeight = Number(opts.seasonalWeight ?? 0.6);

  const byProduct = new Map();
  for (const h of history) {
    if (!byProduct.has(h.productId)) byProduct.set(h.productId, []);
    byProduct.get(h.productId).push({ period: h.period, qty: Number(h.qty) });
  }

  const out = new Map();
  for (const [productId, rows] of byProduct.entries()) {
    // Ordenar cronologicamente para el promedio movil.
    rows.sort((a, b) => (a.period < b.period ? -1 : a.period > b.period ? 1 : 0));

    const seasonalSamples = targetMonth
      ? rows.filter((r) => monthOf(r.period) === targetMonth).map((r) => r.qty)
      : [];
    const seasonal = avg(seasonalSamples);

    const recent = rows.slice(-movingWindow).map((r) => r.qty);
    const trend = avg(recent);

    let projected;
    if (seasonal != null && trend != null) {
      projected = seasonalWeight * seasonal + (1 - seasonalWeight) * trend;
    } else {
      projected = seasonal != null ? seasonal : trend != null ? trend : 0;
    }
    out.set(productId, {
      seasonal: seasonal != null ? round(seasonal) : null,
      trend: trend != null ? round(trend) : null,
      projected: round(projected),
    });
  }
  return out;
}

// projected: Map<productId, {projected,...}> ; onHand: Map<productId, qty>
// Devuelve sugerencias de compra ordenadas por mayor faltante.
export function suggestPurchases(projected, onHand, opts = {}) {
  // Coercion defensiva: '0' como texto haria 1 + '0' = '10' (concatenacion) e
  // inflaria la necesidad 10x. Number() lo evita.
  const safety = Number(opts.safetyStockPct ?? 0);
  const suggestions = [];
  for (const [productId, p] of projected.entries()) {
    const need = p.projected * (1 + safety);
    const stock = Number(onHand.get(productId) || 0);
    const toBuy = Math.max(0, need - stock);
    suggestions.push({
      productId,
      projected: p.projected,
      seasonal: p.seasonal,
      trend: p.trend,
      onHand: round(stock),
      needWithSafety: round(need),
      suggestedPurchase: round(toBuy),
    });
  }
  suggestions.sort((a, b) => b.suggestedPurchase - a.suggestedPurchase);
  return suggestions;
}

function round(n) {
  return Math.round(Number(n) * 1e6) / 1e6;
}
