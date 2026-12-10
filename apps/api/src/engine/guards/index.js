// Guards = reglas DURAS del negocio, hechas cumplir en el motor (no en la pantalla).
// Se registran por nombre y una tarea/accion las declara en su config: { guards: ["opposition", ...] }.
// Portamos aca las reglas ya verificadas del ERP: control por oposicion, no-negativo,
// no-salida-sin-lote, anti-doble-lectura (idempotencia).
import { assertCanOperate, assertCanOperateAny } from '../../domain/opposition.js';
import { DomainError, ERR } from '../../domain/errors.js';

const registry = new Map();

export function registerGuard(name, fn) {
  registry.set(name, fn);
}

export function getGuard(name) {
  return registry.get(name);
}

// Corre todos los guards declarados. Lanza DomainError si alguno falla (fail-closed).
export async function runGuards(names, gctx) {
  for (const name of names || []) {
    const g = registry.get(name);
    if (!g) {
      throw new DomainError(
        ERR.GUARD_UNKNOWN || 'E_GUARD_UNKNOWN',
        `Guard desconocido: '${name}'.`,
        'La definicion declara un guard que no esta registrado en el motor.',
        `Registre el guard '${name}' o corrija la definicion.`,
        500,
      );
    }
    await g(gctx);
  }
}

// --- Reglas duras ---

// Control por oposicion Deposito / Fabrica / Reparto.
registerGuard('opposition', (g) => {
  const kind = g.config?.location_kind || g.run?.context?.location_kind;
  if (!kind) return;
  assertCanOperate(g.user?.roles || [], kind);
});

registerGuard('opposition_any', (g) => {
  const kinds = g.config?.location_kinds || [];
  assertCanOperateAny(g.user?.roles || [], kinds);
});

// No se puede sacar insumo del deposito si no hay un lote de fabricacion que lo pida.
// Requiere que el contexto de la corrida (o la config) traiga el lote y su receta.
registerGuard('requires_production_lot', (g) => {
  const lotId = g.config?.lot_id ?? g.run?.context?.lot_id;
  if (!lotId) {
    throw new DomainError(
      'E_NO_LOT',
      'No se puede entregar insumo sin un lote de fabricacion que lo requiera.',
      'La salida de deposito a fabrica solo procede contra un lote de fabricacion dado de alta.',
      'El Encargado de Fabrica debe crear el lote de fabricacion antes de pedir insumos.',
      409,
    );
  }
});

// Nunca stock en negativo silencioso. La accion aporta el saldo proyectado.
registerGuard('no_negative_stock', (g) => {
  const projected = g.config?.projected_balance;
  if (projected !== undefined && Number(projected) < 0) {
    throw new DomainError(
      'E_NEGATIVE_STOCK',
      'La operacion dejaria el stock en negativo.',
      'El saldo proyectado de la ubicacion quedaria por debajo de cero.',
      'Verifique la cantidad; registre primero la entrada que corresponda o corrija el conteo.',
      409,
    );
  }
});

// Anti doble-lectura del celular: la idempotencia se resuelve en el store (movement key).
// Este guard solo valida que venga la clave de idempotencia para movimientos mobile.
registerGuard('mobile_idempotency_key', (g) => {
  if (g.config?.require_idem_key && !g.idempotencyKey) {
    throw new DomainError(
      'E_IDEM_REQUIRED',
      'Falta la clave de idempotencia del movimiento.',
      'Los movimientos generados desde el celular deben traer una clave para evitar duplicados por reintento.',
      'La app mobile debe enviar X-Idempotency-Key por cada escaneo confirmado.',
      400,
    );
  }
});

export { registry as guardRegistry };
