// send_message: accion de mensajeria SALIENTE para kawas/sazanamis. Recibe una LISTA de afiliados
// (o una clave del contexto que la trae) + un CANAL (email/whatsapp_waba/simulacion) + cuerpo y,
// opcional, adjuntos, y envia por el canal REAL. Cada envio abre/usa una conversacion de la Mesa
// (queda en el historial del afiliado) y deja la prueba en att_outbox. Framework agnostico ERP/CRM.
//
// PERFORMANCE/ROBUSTEZ (doctrina): dedupe de destinatarios por external_id, CAP explicito por
// corrida (max_recipients, sin recorte silencioso -> reporta dropped), envio por destinatario con
// try/catch (un destinatario malo NO aborta la campania, se reporta failed) -> "no finge".
// WhatsApp fuera de la ventana de 24hs exige plantilla (cfg.template); si no, ese envio falla
// accionable y queda en `failed`. dry_run previsualiza sin enviar. ASCII puro.
import { upsertContact, openConversation, sendReply } from '../../domain/attention.js';
import { getChannel } from '../channels/index.js';
import { DomainError } from '../../domain/errors.js';

export const slug = 'send_message';
export const meta = { group: 'mensajeria', title: 'Enviar mensaje (email/WhatsApp)', guarded: false };

function resolveRecipients(cfg, ctx) {
  let list = Array.isArray(cfg.recipients) ? cfg.recipients : null;
  if (!list && cfg.recipients_from && ctx && Array.isArray(ctx[cfg.recipients_from])) {
    list = ctx[cfg.recipients_from];
  }
  if (!list) return [];
  const out = [];
  const seen = new Set();
  for (const r of list) {
    const external_id = String((r && typeof r === 'object' ? (r.external_id ?? r.to ?? r.email ?? r.phone) : r) || '').trim();
    if (!external_id || seen.has(external_id)) continue;
    seen.add(external_id);
    out.push({ external_id, display: (r && typeof r === 'object' ? (r.name ?? r.display ?? null) : null) });
  }
  return out;
}

function personalize(text, contact) {
  return String(text || '').replace(/\{name\}/g, contact.display_name || contact.external_id || '');
}

export async function handler(cfg = {}, x = {}) {
  const store = x.store;
  const ctx = (x.run && store.get('pipeline_runs', x.run.id)?.context) || {};

  const channelSlug = cfg.channel || 'simulacion';
  const channel = getChannel(channelSlug);
  if (!channel) {
    throw new DomainError('E_CHANNEL_NOT_FOUND', `Canal ${channelSlug} inexistente`,
      'El canal indicado no esta registrado en la Mesa.',
      'Use un canal valido (email / whatsapp_waba / simulacion).', 400);
  }
  const body = cfg.text ?? cfg.body ?? '';
  if (!cfg.template && !String(body).trim()) {
    throw new DomainError('E_MSG_EMPTY', 'Mensaje vacio', 'No hay cuerpo ni plantilla para enviar.',
      'Cargue el texto del mensaje (o una plantilla para WhatsApp).', 422);
  }

  const all = resolveRecipients(cfg, ctx);
  if (!all.length) {
    throw new DomainError('E_MSG_NO_RECIPIENTS', 'Sin destinatarios',
      'No se resolvio ninguna lista de afiliados (recipients / recipients_from).',
      'Pase recipients:[...] o recipients_from:"<clave del contexto>".', 422);
  }
  const cap = Number(cfg.max_recipients ?? 500) || 500;
  const targets = all.slice(0, cap);
  const dropped = all.length - targets.length; // sin recorte silencioso: se reporta

  const sendCtx = {};
  if (cfg.subject) sendCtx.subject = cfg.subject;
  if (cfg.template) sendCtx.template = cfg.template;
  if (Array.isArray(cfg.attachments)) sendCtx.attachments = cfg.attachments;

  if (cfg.dry_run) {
    return { dry_run: true, channel: channelSlug, to_send: targets.length, dropped, sample: targets.slice(0, 5).map((t) => t.external_id) };
  }

  const results = [];
  let sent = 0;
  for (const t of targets) {
    try {
      const contact = upsertContact(store, { channel: channelSlug, external_id: t.external_id, display: t.display });
      const conv = openConversation(store, contact, channelSlug);
      await sendReply({ store }, conv, personalize(body, contact), { author: 'bot', intent: cfg.intent || 'campania', refs: cfg.refs || null, sendCtx });
      sent += 1;
      results.push({ to: t.external_id, ok: true });
    } catch (e) {
      results.push({ to: t.external_id, ok: false, code: e.code || 'E_SEND_FAILED', error: e.what || e.message || String(e) });
    }
  }
  const failed = results.filter((r) => !r.ok).length;
  return { channel: channelSlug, sent, failed, dropped, results };
}
