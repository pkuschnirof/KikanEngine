// Candados de guardas sensibles (Danger Zone).
//
// Las guardas DURAS del negocio (control por oposicion, no-negativo, no-salida-sin-lote,
// anti-doble-lectura) estan cableadas a tareas/acciones de los kawas. El diseñador visual
// permite editar la estructura de un kawa, PERO una guarda sensible es un CANDADO: no se
// puede quitar/mover desde el lienzo mientras el candado este puesto. Para tocarla hay que
// DESHABILITAR el candado explicitamente aca (Danger Zone). Deshabilitar es un acto admin,
// auditado (quien + cuando), y reversible.
//
// El estado vive en definitions/guard_locks.json (fuente de la verdad, sobrevive reinicios).
// El loader del catalogo NO lista este archivo (solo pipelines/sazanami/workflow_actions),
// asi que no interfiere con la carga de definiciones.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DEFS_ROOT } from './loader.js';
import { DomainError } from '../domain/errors.js';

// Ruta del estado de candados. Resuelta EN CADA LLAMADA (no al importar) para permitir
// override por proceso via YERP_GUARD_LOCKS_FILE -- los tests aislan su propio archivo asi no
// compiten por el guard_locks.json compartido cuando node --test corre archivos en paralelo
// (era la causa del test del disenador que titilaba). Default: definitions/guard_locks.json.
function locksFile() {
  return process.env.YERP_GUARD_LOCKS_FILE || join(DEFS_ROOT, 'guard_locks.json');
}

// Catalogo de guardas sensibles: las reglas que NO se pueden aflojar sin querer. El
// 'name' es el mismo que registra el motor en engine/guards/index.js.
export const SENSITIVE_GUARDS = [
  {
    name: 'opposition',
    label_i18n: { es: 'Control por oposicion (ubicacion)', en: 'Opposition control (location)' },
    why: 'Impide que Fabrica opere en Deposito y viceversa. Es el candado que garantiza un unico responsable de faltantes.',
  },
  {
    name: 'opposition_any',
    label_i18n: { es: 'Control por oposicion (multiple)', en: 'Opposition control (multi)' },
    why: 'Variante multi-ubicacion del control por oposicion. Restringe quien puede operar segun su rol.',
  },
  {
    name: 'requires_production_lot',
    label_i18n: { es: 'No sale insumo sin lote', en: 'No issue without production lot' },
    why: 'La salida de deposito a fabrica solo procede contra un lote de fabricacion que la pida. Sin esto, el stock se fuga sin trazabilidad.',
  },
  {
    name: 'no_negative_stock',
    label_i18n: { es: 'Sin stock negativo', en: 'No negative stock' },
    why: 'Ninguna operacion puede dejar el saldo por debajo de cero en silencio.',
  },
  {
    name: 'mobile_idempotency_key',
    label_i18n: { es: 'Anti doble-lectura del celular', en: 'Mobile anti double-read' },
    why: 'Los movimientos del celular traen una clave de idempotencia para no duplicar stock ante reintentos por mala señal.',
  },
];

const SENSITIVE_NAMES = new Set(SENSITIVE_GUARDS.map((g) => g.name));

export function isSensitiveGuard(name) {
  return SENSITIVE_NAMES.has(name);
}

// Estado persistido: { disabled: string[], updated_at, updated_by }.
export function readGuardLocksState() {
  const file = locksFile();
  if (!existsSync(file)) return { disabled: [], updated_at: null, updated_by: null };
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    const disabled = Array.isArray(raw.disabled) ? raw.disabled.filter((n) => SENSITIVE_NAMES.has(n)) : [];
    return { disabled, updated_at: raw.updated_at || null, updated_by: raw.updated_by || null };
  } catch {
    // Archivo corrupto: fail-closed -> todos los candados puestos (mas seguro).
    return { disabled: [], updated_at: null, updated_by: null };
  }
}

// Conjunto de guardas cuyo candado esta DESHABILITADO (editables desde el lienzo).
export function disabledLockSet() {
  return new Set(readGuardLocksState().disabled);
}

// Un candado esta PUESTO (activo) si la guarda es sensible y NO figura como deshabilitada.
export function isLockEngaged(name) {
  if (!SENSITIVE_NAMES.has(name)) return false;
  return !disabledLockSet().has(name);
}

// Vista para la Danger Zone: cada guarda sensible con su estado de candado.
export function guardLocksView(lang = 'es') {
  const disabled = disabledLockSet();
  return SENSITIVE_GUARDS.map((g) => ({
    name: g.name,
    label: g.label_i18n[lang] || g.label_i18n.es,
    why: g.why,
    locked: !disabled.has(g.name), // candado puesto = protegido
  }));
}

function persistLocks(state) {
  writeFileSync(locksFile(), JSON.stringify(state, null, 2) + '\n', 'utf8');
}

// Deshabilita el candado de una guarda sensible (Danger Zone). Requiere confirm explicito:
// deshabilitar una regla dura no puede ser un click distraido.
export function disableLock(name, { who = null, confirm = false } = {}) {
  if (!SENSITIVE_NAMES.has(name)) {
    throw new DomainError('E_VALIDATION', 'Guarda no candado', `"${name}" no es una guarda sensible con candado.`, 'Revise la lista en /admin/config/guard-locks.', 400);
  }
  if (confirm !== true) {
    throw new DomainError(
      'E_CONFIRM_REQUIRED',
      'Falta confirmar la Danger Zone',
      'Deshabilitar un candado deja editar una regla dura del negocio desde el lienzo.',
      'Reenvie con { confirm: true } tras aceptar el aviso de riesgo.',
      400,
    );
  }
  const state = readGuardLocksState();
  const set = new Set(state.disabled);
  set.add(name);
  const next = { disabled: [...set], updated_at: new Date().toISOString(), updated_by: who };
  persistLocks(next);
  return next;
}

// Vuelve a poner el candado (revierte la Danger Zone). No requiere confirm: reforzar
// una regla dura siempre es seguro.
export function enableLock(name, { who = null } = {}) {
  if (!SENSITIVE_NAMES.has(name)) {
    throw new DomainError('E_VALIDATION', 'Guarda no candado', `"${name}" no es una guarda sensible con candado.`, 'Revise la lista en /admin/config/guard-locks.', 400);
  }
  const state = readGuardLocksState();
  const next = { disabled: state.disabled.filter((n) => n !== name), updated_at: new Date().toISOString(), updated_by: who };
  persistLocks(next);
  return next;
}
