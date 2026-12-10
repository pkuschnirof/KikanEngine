// Regla de negocio DURA: control por oposicion Deposito / Fabrica / Reparto.
// Se hace cumplir en el servidor (el camino correcto es el unico posible).
// Un rol con location_scope 'deposito' no puede operar en 'fabrica' y viceversa.
// 'global' (ej. Gerente de Planta) puede ver todo pero no genera movimientos operativos.
import { DomainError, ERR } from './errors.js';

export function assertCanOperate(roles, locationKind) {
  const scopes = roles.map((r) => r.location_scope);
  if (scopes.includes('global')) return true;
  if (scopes.includes(locationKind)) return true;
  throw new DomainError(
    ERR.OPPOSITION_VIOLATION,
    `El usuario no puede operar en la ubicacion '${locationKind}'.`,
    'Control por oposicion: el rol del usuario no tiene alcance sobre esa ubicacion.',
    `Asigne un rol con location_scope='${locationKind}' o realice la operacion con el encargado correspondiente.`,
    403,
  );
}

// Variante para movimientos entre dos ubicaciones (ej. devolucion fabrica->deposito):
// alcanza con tener alcance sobre alguna de las ubicaciones involucradas.
export function assertCanOperateAny(roles, locationKinds) {
  const scopes = roles.map((r) => r.location_scope);
  if (scopes.includes('global')) return true;
  if (locationKinds.some((k) => scopes.includes(k))) return true;
  throw new DomainError(
    ERR.OPPOSITION_VIOLATION,
    `El usuario no puede operar en ninguna de las ubicaciones [${locationKinds.join(', ')}].`,
    'Control por oposicion: el rol del usuario no tiene alcance sobre esas ubicaciones.',
    'Realice la operacion con el encargado correspondiente.',
    403,
  );
}
