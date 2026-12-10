// Registro de CANALES de mensajeria omnicanal (WhatsApp/Instagram/Messenger/email + simulacion).
// Un canal es la puerta IN/OUT de un medio: normaliza un payload entrante a un mensaje canonico
// (`normalize`) y envia una respuesta saliente (`send`). Es el mismo patron drop-in que los
// conectores ETL: se registran al arrancar (bootstrap importa channels/index.js), built-in +
// opcional dir externo. Un canal externo real es CREDENCIAL-GATED: existe en el catalogo (para
// configurar la Mesa ya) pero su `send` falla con E_CHANNEL_NOT_CONFIGURED hasta cargar
// credenciales -- NO finge envio (SQ 0.3, cero dano silencioso). ASCII puro.

const channels = new Map(); // slug -> { slug, meta, normalize, send }

// Registra un canal. meta: { title, group, direction, requires_credentials }.
export function registerChannel(slug, impl = {}) {
  if (!slug || typeof slug !== 'string') return;
  channels.set(slug, {
    slug,
    meta: impl.meta || {},
    // normalize(payload) -> { external_id, from, text, from_display? } | null (mensaje canonico).
    // Default: toma los campos ya canonicos del payload (webhook simple / simulacion).
    normalize: typeof impl.normalize === 'function' ? impl.normalize : defaultNormalize,
    // send(conversation, text, ctx) -> { ok, external_id } | throw. Lo implementa cada canal.
    send: typeof impl.send === 'function' ? impl.send : null,
  });
}

// Registra varios de un `export const channels = [...]` (built-in externos en bulk).
export function registerChannels(list = []) {
  for (const c of list) registerChannel(c.slug, c);
}

export function getChannel(slug) {
  return channels.get(slug) || null;
}

export function listChannels() {
  return [...channels.values()].map((c) => ({
    slug: c.slug,
    title: c.meta.title || c.slug,
    group: c.meta.group || 'mensajeria',
    direction: c.meta.direction || 'both',
    requires_credentials: !!c.meta.requires_credentials,
    // configured: un canal sin credenciales requeridas esta siempre listo; uno gated lo esta
    // solo cuando su implementacion real reemplazo el cascaron (meta.configured = true).
    configured: !c.meta.requires_credentials || !!c.meta.configured,
  }));
}

function defaultNormalize(payload = {}) {
  const external_id = payload.external_id ?? payload.id ?? null;
  const from = payload.from ?? payload.sender ?? payload.wa_id ?? null;
  const text = payload.text ?? payload.body ?? payload.message ?? '';
  const audio = extractAudio(payload);
  if (from == null || (String(text).trim() === '' && !audio)) return null;
  return { external_id, from: String(from), text: String(text), from_display: payload.from_display || null, audio };
}

// Un mensaje de audio (nota de voz) trae audio_url y/o audio_base64 + mime_type; sin ninguno de
// los dos, no es un mensaje de audio (null). base64 es lo unico transcribible hoy (domain/speech.js
// no descarga de una URL); url queda solo como referencia para trazabilidad (SQ: "toda comunicacion
// queda trazada"). Exportado para que los canales con normalize propio (WABA, comparte con
// IG/Messenger) reusen el mismo criterio en su forma de payload simple/simulada.
export function extractAudio(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const url = payload.audio_url || null;
  const base64 = payload.audio_base64 || null;
  if (!url && !base64) return null;
  return { url, base64, mime_type: payload.mime_type || payload.audio_mime_type || 'audio/ogg' };
}
