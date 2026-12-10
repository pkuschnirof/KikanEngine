// warehouse_freeze: congela una ubicacion (bloquea entradas/salidas durante una toma).
export const slug = 'warehouse_freeze';
export const meta = { group: 'inventario', title: 'Congelar ubicacion' };

export function handler(cfg, x) {
  x.store.insert('warehouse_freezes', { location_kind: cfg.location_kind || 'deposito', run_id: x.run.id, status: 'frozen', at: new Date().toISOString() });
  return { frozen: cfg.location_kind || 'deposito' };
}
