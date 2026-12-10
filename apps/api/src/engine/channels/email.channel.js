// Canal EMAIL real (SendGrid v3 HTTP API). Credencial-gated: sin credenciales su send() lanza
// E_CHANNEL_NOT_CONFIGURED (no finge, SQ 0.3). Con credenciales (config/channels), envia de verdad,
// deja la prueba en att_outbox y devuelve el message-id de SendGrid. Espeja el transporte del CRM
// RPAForce (mismo verified sender + key). MULTI-CUENTA: si la conversacion trae una cuenta
// (ctx.account), sus credenciales (clave + remitente de ESA casilla) se resuelven por cuenta.
// Adjuntos: acepta ctx.attachments = [{filename, type, content(base64)}]. ASCII puro.
import { DomainError } from '../../domain/errors.js';
import { channelCredsForAccount, channelConfigured } from '../../config/channels.js';

export const slug = 'email';
export const meta = {
  title: 'Email (SendGrid)',
  group: 'email',
  direction: 'both',
  requires_credentials: true,
  configured: channelConfigured('email'),
};

// normalize: un email entrante ya normalizado {from, subject?, text}. El webhook real (inbound
// parse de SendGrid) es un enganche posterior atado al deploy; aca soportamos el payload canonico.
export function normalize(payload = {}) {
  const from = payload.from ?? payload.sender ?? null;
  const text = payload.text ?? payload.body ?? payload.message ?? '';
  if (from == null || String(text).trim() === '') return null;
  return { external_id: payload.external_id ?? payload.id ?? null, from: String(from), text: String(text), from_display: payload.from_display || null };
}

export async function send(conversation, text, ctx = {}) {
  const creds = channelCredsForAccount('email', ctx.account?.slug);
  if (!creds || !creds.sendgrid_key || !creds.from) {
    throw new DomainError('E_CHANNEL_NOT_CONFIGURED', 'Canal email sin credenciales',
      'El canal email esta declarado pero no tiene la clave de SendGrid o el remitente verificado.',
      'Cargue sendgrid_key y from en definitions/channels_config.json (o SENDGRID_KEY/EMAIL_FROM por env).', 501);
  }
  const to = conversation.contact_external_id;
  if (!to || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(to))) {
    throw new DomainError('E_EMAIL_BAD_RECIPIENT', 'Destinatario de email invalido',
      'La conversacion no tiene una direccion de email valida en contact_external_id.',
      'Verifique el contacto de la conversacion antes de enviar por email.', 422);
  }
  // Redireccion de pruebas (SQ 0.3, cero dano silencioso): con test_redirect_to seteado en las
  // credenciales, TODO envio real sale hacia esa casilla en vez del afiliado -- nunca se manda un
  // correo real a un contacto real desde un ambiente de prueba. El destinatario ORIGINAL queda
  // intacto en att_outbox.to (traza) y ademas visible en el asunto/cuerpo del correo redirigido.
  const redirectTo = creds.test_redirect_to || null;
  const deliverTo = redirectTo || to;
  const subject = redirectTo
    ? `[PRUEBA -> originalmente para ${to}] ${ctx.subject || 'Mensaje de la Mesa de Atencion'}`
    : (ctx.subject || 'Mensaje de la Mesa de Atencion');
  const redirectNote = redirectTo
    ? `<p style="color:#8a6d1f;font-size:12px;border-bottom:1px solid #e0c974;padding-bottom:6px;margin-bottom:10px;">[Ambiente de prueba: este correo iba originalmente para ${escapeHtml(String(to))} y se redirigio a esta casilla de control]</p>`
    : '';
  const html = redirectNote + (ctx.html || `<p>${escapeHtml(String(text || ''))}</p>`);
  const plain = redirectTo ? `[PRUEBA -> originalmente para ${to}]\n\n${String(text || ' ')}` : String(text || ' ');
  const content = [
    { type: 'text/plain', value: plain || ' ' },
    { type: 'text/html', value: html },
  ];
  const payload = {
    personalizations: [{ to: [{ email: String(deliverTo) }], subject }],
    from: { email: creds.from, name: creds.from_name || 'Yujin' },
    content,
    tracking_settings: { click_tracking: { enable: false, enable_text: false }, open_tracking: { enable: false } },
  };
  const atts = Array.isArray(ctx.attachments) ? ctx.attachments : [];
  if (atts.length) {
    payload.attachments = atts
      .filter((a) => a && a.filename && a.content)
      .map((a) => ({ filename: String(a.filename), type: a.type || 'application/octet-stream', content: String(a.content), disposition: 'attachment' }));
  }

  let res, body;
  try {
    res = await fetch('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + creds.sendgrid_key, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    body = await res.text();
  } catch (e) {
    throw new DomainError('E_EMAIL_SEND_FAILED', 'No se pudo contactar a SendGrid',
      `Fallo la conexion con SendGrid: ${e && e.message ? e.message : 'error de red'}.`,
      'Reintente; si persiste, verifique conectividad de salida y la clave de SendGrid.', 502);
  }
  if (!(res.status >= 200 && res.status < 300)) {
    throw new DomainError('E_EMAIL_SEND_FAILED', 'SendGrid rechazo el envio',
      `SendGrid respondio HTTP ${res.status}: ${String(body || '').slice(0, 300)}`,
      'Verifique que el remitente este verificado y la clave sea valida.', 502);
  }
  const external_id = res.headers.get('x-message-id') || null;
  const store = ctx.store;
  if (store) {
    store.insert('att_outbox', {
      conversation_id: conversation.id,
      channel: 'email',
      account_slug: ctx.account?.slug || null,
      to: String(to),
      delivered_to: redirectTo ? String(deliverTo) : null,
      text: String(text || ''),
      external_id,
      sent_at: new Date().toISOString(),
    });
  }
  return { ok: true, external_id };
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
