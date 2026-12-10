// purchase_planning: proyeccion estacional + tendencia, neto de stock, ordenado por urgencia.
export const slug = 'purchase_planning';
export const meta = { group: 'compras', title: 'Planificacion de compras estacional' };

export function handler(cfg, x) {
  const store = x.store;
  const suggestions = [];
  for (const p of store.find('products', (pr) => pr.is_material)) {
    const hist = store.find('consumption_history', (h) => h.product_id === p.id);
    const month = Number(cfg.month) || new Date().getMonth() + 1;
    const seasonal = hist.filter((h) => h.month === month).map((h) => h.qty);
    const seasonalAvg = seasonal.length ? seasonal.reduce((a, b) => a + b, 0) / seasonal.length : 0;
    const recent = hist.slice(-3).map((h) => h.qty);
    const recentAvg = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : 0;
    const w = cfg.seasonal_weight != null ? Number(cfg.seasonal_weight) : 0.6;
    const need = seasonalAvg * w + recentAvg * (1 - w);
    const buffer = cfg.safety_buffer != null ? Number(cfg.safety_buffer) : 0.1;
    const onHand = store.balance(p.id, 'deposito');
    const toBuy = Math.max(0, Math.ceil(need * (1 + buffer) - onHand));
    if (toBuy > 0) suggestions.push({ product_id: p.id, need: Math.round(need), on_hand: onHand, to_buy: toBuy });
  }
  suggestions.sort((a, b) => b.to_buy - a.to_buy);
  x.store.update('pipeline_runs', x.run.id, { context: { ...(x.run.context || {}), purchase_suggestions: suggestions } });
  return { ok: true, suggestions };
}
