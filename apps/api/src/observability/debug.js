// Canales de DEPURACION configurables ("depuraciones"). Cada canal, cuando esta ON,
// habilita traza DEBUG detallada de UN subsistema concreto -- SIN tener que subir el
// nivel de logging global (que prenderia el debug de TODO). Asi el operador enciende
// "movimientos" o "cola" puntualmente para diagnosticar, sin inundar la traza.
//
// Es complementario al nivel de logging (observability/logging.js): el nivel es un dial
// unico global; los canales son interruptores por topico. Un canal ON escribe en
// run_events con level 'debug' y kind 'dbg:<canal>:<evento>', VISIBLE en el visor de logs
// de la seccion Sistema (filtrando por nivel debug o buscando "dbg:").
//
// CONFIG PERSISTENTE (definitions/debug_config.json, mismo patron que trace_config.json y
// guard_locks.json): el estado de cada canal sobrevive reinicios. DEFAULT: todos OFF ->
// nace inerte (sin configurar, ningun canal emite traza extra ni cuesta nada).
//
// La traza es DERIVADA (auditoria), no fuente de la verdad: prender/apagar un canal NO
// cambia la logica de negocio, solo cuanta traza queda. Igual que el resto de la traza.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DEFS_ROOT } from '../catalog/loader.js';

const CONFIG_FILE = join(DEFS_ROOT, 'debug_config.json');

// Registro de canales depurables. Cada uno esta CABLEADO a un punto real del codigo
// (ver la columna "engancha en"): no es enunciativo, prenderlo produce traza de verdad.
const CHANNELS = [
  { key: 'movements', label: 'Movimientos de stock', desc: 'Cada asiento del ledger (entrada / salida / ajuste / merma) deja traza con producto, ubicacion, cantidad y saldo.' },
  { key: 'queue', label: 'Cola de trabajo', desc: 'Encolado de cada step manual en la cola del responsable (perfil / usuario / superficie).' },
  { key: 'orchestrator', label: 'Orquestador (reloj)', desc: 'Cada tick del reloj: agendas disparadas y corridas avanzadas.' },
  { key: 'sazanami', label: 'Automatizaciones', desc: 'Ejecucion paso a paso de las automatizaciones (accion, resultado, reintentos).' },
  { key: 'http', label: 'Peticiones HTTP', desc: 'Metodo, ruta, estado y duracion de cada request a la API.' },
  { key: 'attention', label: 'Mesa de Atencion', desc: 'Mensaje entrante, intencion clasificada y derivacion a un humano (HITL) en la Mesa omnicanal.' },
  { key: 'telephony', label: 'Telefonia IP', desc: 'Llamada entrante, cada turno del IVR y la llegada de la grabacion/transcripcion (Twilio Voice).' },
];
const CHANNEL_KEYS = new Set(CHANNELS.map((c) => c.key));

// Estado en memoria (espejo del archivo). Se hidrata al cargar el modulo.
let enabled = {}; // { <channel>: true }
let meta = { updated_at: null, updated_by: null };

function normEnabled(raw = {}) {
  const out = {};
  for (const c of CHANNELS) out[c.key] = raw[c.key] === true;
  return out;
}

function loadPersisted() {
  if (existsSync(CONFIG_FILE)) {
    try {
      const parsed = JSON.parse(readFileSync(CONFIG_FILE, 'utf8'));
      enabled = normEnabled(parsed.channels);
      meta = { updated_at: parsed.updated_at || null, updated_by: parsed.updated_by || null };
      return;
    } catch {
      // archivo corrupto: caemos a todo OFF sin frenar el arranque
    }
  }
  enabled = normEnabled({});
}
loadPersisted();

function persist() {
  const state = { channels: enabled, updated_at: meta.updated_at, updated_by: meta.updated_by };
  try {
    writeFileSync(CONFIG_FILE, JSON.stringify(state, null, 2) + '\n', 'utf8');
  } catch {
    // no poder escribir la config no debe tumbar la operacion; queda en memoria
  }
}

// Vista para la consola: cada canal con su estado actual + metadatos de auditoria.
export function debugChannels() {
  return {
    channels: CHANNELS.map((c) => ({ ...c, enabled: enabled[c.key] === true })),
    updated_at: meta.updated_at,
    updated_by: meta.updated_by,
  };
}

// True si el canal esta prendido. Un canal desconocido es siempre false (fail-closed).
export function isDebugChannel(key) {
  return CHANNEL_KEYS.has(key) && enabled[key] === true;
}

// Prende/apaga UN canal y persiste. Lanza si el canal no existe (la ruta lo mapea a 400).
export function setDebugChannel(key, on, { who = null } = {}) {
  if (!CHANNEL_KEYS.has(key)) throw new Error(`canal de depuracion desconocido '${key}'; use uno de: ${[...CHANNEL_KEYS].join(', ')}`);
  enabled[key] = on === true;
  meta = { updated_at: new Date().toISOString(), updated_by: who };
  persist();
  return debugChannels();
}

// Aplica un patch { <canal>: bool } sobre varios canales de una (ignora claves desconocidas).
export function setDebugChannels(patch = {}, { who = null } = {}) {
  let touched = false;
  for (const [k, v] of Object.entries(patch)) {
    if (CHANNEL_KEYS.has(k)) { enabled[k] = v === true; touched = true; }
  }
  if (touched) { meta = { updated_at: new Date().toISOString(), updated_by: who }; persist(); }
  return debugChannels();
}

// Escribe una traza de depuracion en run_events SOLO si el canal esta prendido. Independiente
// del nivel de logging global: un canal ON emite aunque el nivel este en 'info'. runId opcional.
// Nunca lanza: una traza que falla no debe frenar la operacion de negocio.
export function debugTrace(store, channel, kind, data = {}) {
  if (!store || !isDebugChannel(channel)) return null;
  try {
    return store.insert('run_events', {
      run_id: data.run_id ?? null,
      level: 'debug',
      kind: `dbg:${channel}:${kind}`,
      data,
      at: new Date().toISOString(),
    });
  } catch {
    return null;
  }
}
