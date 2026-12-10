// Politica de alcance de la Mesa de Atencion: QUE auto-responde el sistema y QUE deriva a una
// persona (HITL). Configurable (nace prudente y se abre cuando el admin quiera), persistida en
// definitions/attention_config.json (mismo patron que domain_config.json). Fail-closed: ante la
// duda, deriva a un humano (SQ 0.3, cero dano silencioso). ASCII puro.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DEFS_ROOT } from '../catalog/loader.js';
import { BRAINS } from '../domain/brain.js';

// Ruta overrideable por env (mismo patron que config/channels.js) -> los tests pueden apuntar a
// un archivo inexistente para no leer/escribir la politica REAL de un despliegue local.
function configFile() {
  return process.env.YERP_ATTENTION_CONFIG_FILE || join(DEFS_ROOT, 'attention_config.json');
}

// DEFAULT conservador: auto-responde solo lo INFORMATIVO (RAG); las consultas de CUENTA (datos
// propios del cliente) y las TRANSACCIONES arrancan derivadas hasta que el admin las habilite.
const DEFAULTS = {
  brain: 'heuristico',            // cerebro por defecto (sin credenciales)
  auto_response: true,            // master switch de auto-respuesta
  auto_info: true,                // responder solo consultas informativas (catalogo/precios/politicas)
  auto_account: false,            // responder datos de la cuenta del cliente (requiere identidad verificada)
  auto_transaction: true,         // ante intencion transaccional, disparar el kawa (Venta/Postventa)
  auto_voice_reply: false,        // si el afiliado escribio por AUDIO, sintetizar la respuesta en voz (TTS, requiere Google Speech configurado)
  telephony_live_transfer: true,  // al derivar una LLAMADA, conectarla en vivo (<Dial>) al REP resuelto si tiene telefono cargado (Twilio); sin telefono, sigue el camino historico (grabar y derivar)
  escalate_confidence: 0.6,       // por debajo de esta confianza -> deriva a un humano
  default_profile: 'coordinador_atencion', // perfil que recibe lo NO ruteado por pool (lo reasigna)
};

let state = { ...DEFAULTS };
let meta = { updated_at: null, updated_by: null };

function normalize(raw = {}) {
  const out = { ...DEFAULTS };
  if (raw && typeof raw === 'object') {
    if (BRAINS.includes(raw.brain) || raw.brain === 'heuristico') out.brain = raw.brain;
    for (const k of ['auto_response', 'auto_info', 'auto_account', 'auto_transaction', 'auto_voice_reply', 'telephony_live_transfer']) {
      if (typeof raw[k] === 'boolean') out[k] = raw[k];
    }
    const c = Number(raw.escalate_confidence);
    if (Number.isFinite(c) && c >= 0 && c <= 1) out.escalate_confidence = c;
    if (typeof raw.default_profile === 'string' && raw.default_profile.trim()) out.default_profile = raw.default_profile.trim();
  }
  return out;
}

function load() {
  let parsed = {};
  if (existsSync(configFile())) {
    try { parsed = JSON.parse(readFileSync(configFile(), 'utf8')); }
    catch { parsed = {}; } // corrupto: caemos al default sin frenar el arranque
  }
  state = normalize(parsed);
  meta = { updated_at: parsed.updated_at || null, updated_by: parsed.updated_by || null };
}
load();

// Re-lee la politica desde disco (util para tests que cambian YERP_ATTENTION_CONFIG_FILE).
export function reloadAttentionConfig() { load(); }

function persist() {
  try {
    writeFileSync(configFile(), JSON.stringify({ ...state, ...meta }, null, 2) + '\n', 'utf8');
  } catch { /* no poder escribir no tumba la operacion; queda en memoria */ }
}

export function attentionConfig() {
  return { ...state, updated_at: meta.updated_at, updated_by: meta.updated_by };
}

export function setAttentionConfig(patch = {}, { who = null } = {}) {
  state = normalize({ ...state, ...patch });
  meta = { updated_at: new Date().toISOString(), updated_by: who || null };
  persist();
  return attentionConfig();
}
