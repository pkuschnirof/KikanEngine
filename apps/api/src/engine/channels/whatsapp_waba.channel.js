// Canal WhatsApp Business (WABA / Meta Cloud API) real. Credencial-gated: sin token su send()
// lanza E_CHANNEL_NOT_CONFIGURED (no finge, SQ 0.3). Con credenciales envia de verdad por el
// Graph API, deja la prueba en att_outbox y devuelve el wamid.
// MULTI-CUENTA: si la conversacion trae una cuenta (ctx.account), sus credenciales (token +
// phone_number_id de ESA linea) se resuelven por cuenta -> la respuesta sale por la misma linea.
// REGLA DE WHATSAPP (importante): un mensaje de TEXTO LIBRE solo se acepta dentro de la ventana de
// 24hs desde el ultimo mensaje del cliente. Fuera de ventana, Meta exige una PLANTILLA aprobada
// (ctx.template = { name, language, components }). Si Meta rechaza por ventana (131047/131026), el
// send lanza un error accionable en vez de fingir. Instagram/Messenger comparten este transporte.
// ASCII puro.
import { DomainError } from '../../domain/errors.js';
import { channelCredsForAccount, channelConfigured } from '../../config/channels.js';
import { extractAudio } from './registry.js';

export const slug = 'whatsapp_waba';
export const meta = {
  title: 'WhatsApp Business (WABA)',
  group: 'meta',
  direction: 'both',
  requires_credentials: true,
  configured: channelConfigured('whatsapp_waba'),
};

// normalize: soporta el payload canonico simple {from, text} y el webhook REAL de Meta
// (entry[].changes[].value.messages[]). El endpoint publico del webhook es un enganche posterior
// atado al deploy con HTTPS; el normalizado ya entiende las dos formas.
export function normalize(payload = {}) {
  const meta_msg = extractMetaMessage(payload);
  if (meta_msg) return meta_msg;
  const from = payload.from ?? payload.sender ?? payload.wa_id ?? null;
  const text = payload.text ?? payload.body ?? payload.message ?? '';
  const audio = extractAudio(payload);
  if (from == null || (String(text).trim() === '' && !audio)) return null;
  return { external_id: payload.external_id ?? payload.id ?? null, from: String(from), text: String(text), from_display: payload.from_display || null, audio };
}

// Un mensaje de AUDIO real de Meta (type:'audio') trae solo el id de MEDIA (msg.audio.id): Meta no
// manda el binario en el webhook, hay que pedirlo aparte al Graph API (GET /<media_id>, luego
// descargar la url firmada) -- ese tramo de descarga es un enganche posterior atado al webhook
// publico (PND-024, bloqueado por el deploy con dominio+HTTPS). Por eso este audio llega SIN
// base64: domain/attention.js lo trata como "no se pudo transcribir" y deriva a un humano
// (fail-closed, SQ 0.3) en vez de fingir una transcripcion.
function extractMetaMessage(payload) {
  try {
    const value = payload?.entry?.[0]?.changes?.[0]?.value;
    const msg = value?.messages?.[0];
    if (!msg) return null;
    const from = msg.from;
    if (!from) return null;
    const display = value?.contacts?.[0]?.profile?.name || null;
    if (msg.type === 'audio' && msg.audio) {
      return {
        external_id: msg.id || null, from: String(from), text: '', from_display: display,
        audio: { meta_media_id: msg.audio.id || null, mime_type: msg.audio.mime_type || 'audio/ogg', url: null, base64: null },
      };
    }
    const text = msg.text?.body ?? msg.button?.text ?? msg.interactive?.list_reply?.title ?? '';
    if (String(text).trim() === '') return null;
    return { external_id: msg.id || null, from: String(from), text: String(text), from_display: display };
  } catch { return null; }
}

export async function send(conversation, text, ctx = {}) {
  const creds = channelCredsForAccount('whatsapp_waba', ctx.account?.slug);
  if (!creds || !creds.access_token || !creds.phone_number_id) {
    throw new DomainError('E_CHANNEL_NOT_CONFIGURED', 'Canal WhatsApp (WABA) sin credenciales',
      'El canal whatsapp_waba esta declarado pero no tiene access_token / phone_number_id.',
      'Cargue las credenciales WABA en definitions/channels_config.json (o WABA_TOKEN / WABA_PHONE_NUMBER_ID por env).', 501);
  }
  const to = String(conversation.contact_external_id || '').replace(/[^0-9]/g, '');
  if (!to) {
    throw new DomainError('E_WABA_BAD_RECIPIENT', 'Destinatario de WhatsApp invalido',
      'La conversacion no tiene un numero de WhatsApp en contact_external_id.',
      'Verifique el contacto de la conversacion antes de enviar por WhatsApp.', 422);
  }
  const api = creds.api_version || 'v21.0';
  const url = `https://graph.facebook.com/${api}/${creds.phone_number_id}/messages`;

  let msgBody;
  if (ctx.template && ctx.template.name) {
    msgBody = {
      messaging_product: 'whatsapp', to, type: 'template',
      template: {
        name: String(ctx.template.name),
        language: { code: ctx.template.language || 'es_AR' },
        ...(Array.isArray(ctx.template.components) ? { components: ctx.template.components } : {}),
      },
    };
  } else {
    msgBody = { messaging_product: 'whatsapp', to, type: 'text', text: { preview_url: false, body: String(text || '') } };
  }

  let res, json;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + creds.access_token, 'Content-Type': 'application/json' },
      body: JSON.stringify(msgBody),
    });
    json = await res.json().catch(() => ({}));
  } catch (e) {
    throw new DomainError('E_WABA_SEND_FAILED', 'No se pudo contactar a Meta (WABA)',
      `Fallo la conexion con el Graph API: ${e && e.message ? e.message : 'error de red'}.`,
      'Reintente; si persiste, verifique conectividad de salida y el token WABA.', 502);
  }
  if (!(res.status >= 200 && res.status < 300)) {
    const err = json && json.error ? json.error : {};
    const code = err.code;
    if (code === 131047 || code === 131026 || code === 470) {
      throw new DomainError('E_WABA_OUT_OF_WINDOW', 'Fuera de la ventana de 24hs de WhatsApp',
        'WhatsApp no acepta texto libre fuera de las 24hs del ultimo mensaje del cliente; requiere una plantilla aprobada.',
        'Responda con una plantilla aprobada (ctx.template) o espere a que el cliente reabra la conversacion.', 409);
    }
    throw new DomainError('E_WABA_SEND_FAILED', 'Meta rechazo el envio de WhatsApp',
      `Graph API respondio HTTP ${res.status}: ${JSON.stringify(err).slice(0, 300)}`,
      'Verifique el token, el phone_number_id y que el destinatario tenga WhatsApp.', 502);
  }
  const external_id = json?.messages?.[0]?.id || null;
  const store = ctx.store;
  if (store) {
    store.insert('att_outbox', {
      conversation_id: conversation.id,
      channel: 'whatsapp_waba',
      account_slug: ctx.account?.slug || null,
      to,
      text: String(text || ''),
      external_id,
      sent_at: new Date().toISOString(),
    });
  }
  return { ok: true, external_id };
}
