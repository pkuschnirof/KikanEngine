// warehouse_unfreeze: descongela una ubicacion congelada.
export const slug = 'warehouse_unfreeze';
export const meta = { group: 'inventario', title: 'Descongelar ubicacion' };

export function handler(cfg, x) {
  const fz = x.store.findOne('warehouse_freezes', (f) => f.location_kind === (cfg.location_kind || 'deposito') && f.status === 'frozen');
  if (fz) x.store.update('warehouse_freezes', fz.id, { status: 'released', released_at: new Date().toISOString() });
  return { unfrozen: cfg.location_kind || 'deposito' };
}
