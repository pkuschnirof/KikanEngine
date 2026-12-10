// receive_goods: entrada de mercaderia a una ubicacion (asiento + depende de guards).
import { runGuards } from '../guards/index.js';
import { priceFields } from '../../domain/pricing.js';
import { DomainError } from '../../domain/errors.js';

export const slug = 'receive_goods';
export const meta = { group: 'inventario', title: 'Entrada de mercaderia a deposito', guarded: true };

export async function handler(cfg, x) {
  await runGuards(cfg.guards, { user: x.user, run: x.run, config: cfg });

  // Fail-closed (SQ 0.3, cero dano silencioso): sin producto o sin cantidad valida NO se
  // asienta. El escaneo del celular fija product_id + qty al resolver el codigo de barras ->
  // presentacion (Frasco=1, Paquete=10, Caja=100). Si el codigo no resolvio (offline /
  // desconocido) estos llegan null (interpolate de {run.product_id} devuelve null) y antes se
  // registraba un movimiento basura: product null, Number(null)=0 -> asiento de qty 0. Ahora
  // se rechaza con un error accionable en vez de ensuciar el ledger.
  const productId = cfg.product_id;
  if (productId == null || productId === '') {
    throw new DomainError(
      'E_RECEIVE_NO_PRODUCT',
      'Entrada sin producto',
      'El codigo escaneado no se resolvio a un producto (offline o no cargado en una presentacion), o la corrida no fijo product_id.',
      'Escanee un codigo de barras cargado en una presentacion (ABM de presentaciones) antes de registrar la entrada.',
      422,
    );
  }
  const qty = Number(cfg.qty);
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new DomainError(
      'E_RECEIVE_BAD_QTY',
      'Cantidad invalida en la entrada',
      `La cantidad a ingresar debe ser un numero mayor que cero (llego: ${cfg.qty}).`,
      'Indique cuantas unidades entran al escanear (cantidad por presentacion x unidades base).',
      422,
    );
  }

  const { row, duplicated } = x.store.appendMovement({
    product_id: productId,
    location_kind: cfg.location_kind || 'deposito',
    qty: Math.abs(qty),
    lot_id: cfg.lot_id || null,
    reason: 'receive_goods',
    actor_id: x.user?.id || null,
    idem_key: x.idempotencyKey || cfg.idem_key || null,
    // Snapshot de precio (opt-in): si la corrida resolvio una version de lista, queda estampada
    // en el asiento -> el valor de esta entrada no cambia al publicar una lista nueva.
    ...priceFields(cfg),
  });
  return { movement_id: row.id, duplicated, balance: x.store.balance(productId, cfg.location_kind || 'deposito') };
}
