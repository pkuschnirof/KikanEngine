// resolve_price: resuelve el precio vigente de un producto (opcional: en una presentacion)
// contra una lista, a una fecha, y lo estampa en el resultado de la tarea. Es el gancho que
// asocia una TRANSACCION del ERP/CRM a la VERSION de lista vigente al momento -> el precio de
// una operacion pasada no cambia al publicar una lista nueva (auditabilidad). Encadenable en
// cualquier kawa/sazanami de venta/pedido. Fail-closed por defecto: sin precio vigente NO deja
// avanzar (no se vende sin precio); cfg.required=false lo vuelve tolerante. ASCII puro.
import { resolvePrice } from '../../domain/pricing.js';
import { DomainError } from '../../domain/errors.js';

export const slug = 'resolve_price';
export const meta = { group: 'integracion', title: 'Resolver precio de lista vigente', guarded: false };

export async function handler(cfg, x) {
  const productId = cfg.product_id;
  if (productId == null || productId === '') {
    throw new DomainError('E_PRICE_NO_PRODUCT', 'Falta el producto', 'resolve_price necesita product_id.', 'Fije product_id en la config de la tarea o desde el contexto de la corrida.', 422);
  }
  if (cfg.list === undefined || cfg.list === null || cfg.list === '') {
    throw new DomainError('E_PRICE_NO_LIST', 'Falta la lista de precios', 'resolve_price necesita "list" (code o id).', 'Indique la lista de precios (ej. "minorista").', 422);
  }
  const resolved = resolvePrice(x.store, {
    list: cfg.list,
    product_id: Number(productId),
    presentation_id: cfg.presentation_id != null && cfg.presentation_id !== '' ? Number(cfg.presentation_id) : null,
    at: cfg.at || null,
  });
  if (!resolved) {
    if (cfg.required === false) return { resolved: false, list: cfg.list, product_id: Number(productId) };
    throw new DomainError('E_PRICE_NOT_FOUND', 'Sin precio vigente', `No hay una version publicada vigente con precio para el producto ${productId} en la lista ${cfg.list} a esa fecha.`, 'Publique una version con ese precio, revise la fecha, o marque la tarea como required=false.', 422);
  }
  // Estampa qty * unit_price si la tarea trae qty (linea de pedido), sin inventar cantidad.
  const qty = Number(cfg.qty);
  const line_total = Number.isFinite(qty) ? qty * resolved.unit_price : null;

  // Deja el snapshot de precio en el CONTEXTO de la corrida. Las acciones de movimiento que
  // siguen (transfer_stock_w2w, receive_goods) lo estampan en el ledger via su cfg interpolada
  // ({run.price_version_id}, {run.unit_price}, {run.line_total}...). Asi la asociacion
  // transaccion<->version es DECLARATIVA (config del kawa), no codigo. Sin corrida (uso directo
  // del plugin / test) no persiste nada. Claves iguales a priceStamp (producer/consumer, SQ 7).
  if (x?.run?.id != null && typeof x.store?.update === 'function') {
    const run = x.store.get('pipeline_runs', x.run.id) || x.run;
    const stamp = {
      price_list_code: resolved.list_code,
      price_version_id: resolved.version_id,
      price_version: resolved.version,
      unit_price: resolved.unit_price,
      currency: resolved.currency,
      price_derived: resolved.derived,
      line_total,
    };
    x.store.update('pipeline_runs', x.run.id, { context: { ...(run.context || {}), ...stamp } });
  }

  return { resolved: true, ...resolved, qty: Number.isFinite(qty) ? qty : null, line_total };
}
