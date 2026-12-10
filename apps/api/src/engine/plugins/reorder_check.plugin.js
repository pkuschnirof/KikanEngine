// reorder_check: chequea si el saldo esta por debajo del punto de reposicion.
export const slug = 'reorder_check';
export const meta = { group: 'compras', title: 'Chequeo de punto de reposicion' };

export function handler(cfg, x) {
  const store = x.store;
  const p = store.get('products', cfg.product_id);
  const onHand = store.balance(cfg.product_id, 'deposito');
  const point = p?.reorder_point ?? 0;
  return { ok: true, product_id: cfg.product_id, on_hand: onHand, reorder_point: point, below: onHand < point };
}
