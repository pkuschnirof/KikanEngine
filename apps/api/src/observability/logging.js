// Nivel de logging / trazabilidad configurable en runtime -- Y PERSISTENTE.
//   off   -> no registra nada
//   error -> solo errores de accion
//   info  -> ciclo de vida (run/etapa/tarea/aprobacion) + acciones ok  (DEFAULT)
//   debug -> + detalle de pasos y payloads
//   trace -> + snapshots de contexto completos
//
// La traza se escribe en run_events (kawa) y en workflow_execution_log (acciones).
// Ambas son DERIVADAS (auditoria), no fuente de la verdad: el motor avanza leyendo
// run_tasks / approval_requests, nunca los eventos. Por eso bajar el nivel NO cambia
// la logica, solo cuanta traza queda.
//
// CONFIG PERSISTENTE (definitions/trace_config.json, mismo patron que guard_locks.json):
//   - level: sobrevive reinicios (antes vivia solo en memoria y se perdia al reiniciar).
//   - retention.max_events / max_days: cota de crecimiento de la traza. 0 = ilimitado
//     (DEFAULT -> nace inerte: sin config no borra nada). purgeTrace() la aplica: a mano
//     desde la consola y una vez por dia desde el orquestador.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DEFS_ROOT } from '../catalog/loader.js';

const LEVELS = ['off', 'error', 'info', 'debug', 'trace'];
const CONFIG_FILE = join(DEFS_ROOT, 'trace_config.json');
const TRACE_TABLES = ['run_events', 'workflow_execution_log'];

function normalize(l) {
  const v = String(l || '').toLowerCase().trim();
  return LEVELS.includes(v) ? v : null;
}

function normRetention(r = {}) {
  const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
  };
  return { max_events: num(r.max_events), max_days: num(r.max_days) };
}

// Estado en memoria (espejo del archivo). Se hidrata al cargar el modulo.
let current = 'info';
let retention = { max_events: 0, max_days: 0 };
let meta = { updated_at: null, updated_by: null };

function loadPersisted() {
  if (existsSync(CONFIG_FILE)) {
    try {
      const raw = JSON.parse(readFileSync(CONFIG_FILE, 'utf8'));
      current = normalize(raw.level) || normalize(process.env.LOG_LEVEL) || 'info';
      retention = normRetention(raw.retention);
      meta = { updated_at: raw.updated_at || null, updated_by: raw.updated_by || null };
      return;
    } catch {
      // archivo corrupto: caemos al default sin frenar el arranque
    }
  }
  current = normalize(process.env.LOG_LEVEL) || 'info';
  retention = { max_events: 0, max_days: 0 };
}
loadPersisted();

function persist() {
  const state = { level: current, retention, updated_at: meta.updated_at, updated_by: meta.updated_by };
  try {
    writeFileSync(CONFIG_FILE, JSON.stringify(state, null, 2) + '\n', 'utf8');
  } catch {
    // no poder escribir la config no debe tumbar la operacion; queda en memoria
  }
}

export function getLogLevel() {
  return current;
}

export function levels() {
  return [...LEVELS];
}

export function getRetention() {
  return { ...retention };
}

// Cambia el nivel Y persiste. Lanza si el valor no es valido (ABM lo rechaza con ForgeError).
export function setLogLevel(l, { who = null } = {}) {
  const n = normalize(l);
  if (!n) throw new Error(`nivel de logging invalido '${l}'; use uno de: ${LEVELS.join(', ')}`);
  current = n;
  meta = { updated_at: new Date().toISOString(), updated_by: who };
  persist();
  return current;
}

// Cambia la retencion Y persiste. Valores negativos o no numericos -> 0 (ilimitado).
export function setRetention(r, { who = null } = {}) {
  retention = normRetention(r);
  meta = { updated_at: new Date().toISOString(), updated_by: who };
  persist();
  return getRetention();
}

// true si el nivel pedido esta habilitado con el nivel actual.
export function levelEnabled(level) {
  return LEVELS.indexOf(current) >= LEVELS.indexOf(normalize(level) || 'info');
}

// Escribe una entrada de traza en run_events SOLO si el nivel actual lo permite.
// runId puede ser null (eventos del orquestador / sazanami no atados a un kawa).
export function record(store, level, runId, kind, data = {}) {
  if (!levelEnabled(level)) return null;
  return store.insert('run_events', {
    run_id: runId ?? null,
    level,
    kind,
    data,
    at: new Date().toISOString(),
  });
}

// Cuenta de filas de traza por tabla (para mostrar el tamaño en la consola).
export function traceCounts(store) {
  const out = {};
  let total = 0;
  for (const t of TRACE_TABLES) {
    const n = store.all(t).length;
    out[t] = n;
    total += n;
  }
  return { by_table: out, total };
}

// Aplica la retencion configurada: borra traza vieja (max_days) y por encima de la cota
// (max_events, conservando las mas recientes). Con retencion 0/0 es un no-op. Devuelve
// { removed, remaining }. Idempotente y seguro: la traza es derivada, no fuente de la verdad.
export function purgeTrace(store, { now = new Date(), max_events, max_days } = {}) {
  const cfg = normRetention({
    max_events: max_events ?? retention.max_events,
    max_days: max_days ?? retention.max_days,
  });
  let removed = 0;
  let remaining = 0;
  for (const table of TRACE_TABLES) {
    const all = store.all(table);
    const kill = new Set();
    if (cfg.max_days > 0) {
      const cutoff = new Date(now.getTime() - cfg.max_days * 86400000).toISOString();
      for (const e of all) if (String(e.at) < cutoff) kill.add(e.id);
    }
    if (cfg.max_events > 0) {
      const survivors = all
        .filter((e) => !kill.has(e.id))
        .sort((a, b) => String(b.at).localeCompare(String(a.at))); // mas nuevo primero
      for (const e of survivors.slice(cfg.max_events)) kill.add(e.id);
    }
    for (const id of kill) store.remove(table, id);
    removed += kill.size;
    remaining += all.length - kill.size;
  }
  return { removed, remaining };
}
