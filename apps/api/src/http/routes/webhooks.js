// Webhooks PUBLICOS de mensajeria entrante (Meta + email). Igual que telephony.js: la identidad
// la garantiza la FIRMA/token de la peticion, no una sesion de usuario -- se montan SIN pasar por
// attachUser/requireAdmin. Sin credenciales cargadas, o con firma/token invalido, rechazan (no
// fingen un servicio andando, SQ 0.3). El endpoint publico real (dominio + HTTPS, PND-024) es un
// enganche posterior atado al deploy -- el codigo ya esta completo y listo para cuando ese tramo
// se cablee (Meta App Review + suscripcion del webhook + DNS del dominio de destino).
// ASCII puro.
import { Router } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import multer from 'multer';
import { metaWebhookCreds, metaWebhookConfigured } from '../../config/meta.js';
import { emailInboundToken } from '../../config/index.js';
import { ingestMessage } from '../../domain/attention.js';
import { logger } from '../../observability/logger.js';

// object del payload de Meta -> canal registrado de la Mesa (los tres comparten una sola app +
// un solo webhook; Meta manda el 'object' de nivel superior para distinguir el origen).
const META_OBJECT_CHANNEL = {
  whatsapp_business_account: 'whatsapp_waba',
  page: 'messenger',
  instagram: 'instagram',
};

function verifyMetaSignature({ rawBody, signatureHeader, appSecret }) {
  if (!appSecret || !signatureHeader || !rawBody) return false;
  const prefix = 'sha256=';
  if (!signatureHeader.startsWith(prefix)) return false;
  const expected = createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const given = signatureHeader.slice(prefix.length);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(given, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

export function buildInboundWebhooksRouter(system) {
  const r = Router();

  // --- Meta (WhatsApp/Instagram/Messenger): un solo webhook, una app, tres canales ---

  // Verificacion de suscripcion (Meta la llama una vez al configurar el webhook en el App Dashboard).
  r.get('/meta', (req, res) => {
    if (!metaWebhookConfigured()) {
      logger.error('webhooks', 'challenge de Meta recibido sin META_VERIFY_TOKEN/META_APP_SECRET configurados', {});
      return res.status(503).json({ error: { code: 'E_META_WEBHOOK_NOT_CONFIGURED', what: 'Webhook de Meta no configurado', why: 'Faltan META_VERIFY_TOKEN / META_APP_SECRET.', fix: 'Cargue las credenciales del webhook antes de suscribirlo en el App Dashboard de Meta.' } });
    }
    const creds = metaWebhookCreds();
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    if (mode === 'subscribe' && token === creds.verify_token) {
      return res.status(200).type('text/plain').send(challenge);
    }
    logger.error('webhooks', 'challenge de Meta rechazado (verify_token no coincide)', {});
    return res.status(403).json({ error: { code: 'E_META_VERIFY_TOKEN_MISMATCH', what: 'Token de verificacion invalido', why: 'hub.verify_token no coincide con META_VERIFY_TOKEN.', fix: 'Verifique el token cargado en el App Dashboard de Meta.' } });
  });

  // Mensaje entrante real (WhatsApp/Instagram/Messenger). Requiere el rawBody capturado por el
  // express.json({verify}) global del server para poder calcular la firma HMAC (el body ya
  // parseado no alcanza: el HMAC es sobre los bytes exactos que mando Meta).
  r.post('/meta', async (req, res) => {
    if (!metaWebhookConfigured()) {
      logger.error('webhooks', 'webhook de Meta recibido sin credenciales configuradas', {});
      return res.status(503).json({ error: { code: 'E_META_WEBHOOK_NOT_CONFIGURED', what: 'Webhook de Meta no configurado', why: 'Faltan META_VERIFY_TOKEN / META_APP_SECRET.', fix: 'Cargue las credenciales del webhook antes de recibir mensajes reales.' } });
    }
    const creds = metaWebhookCreds();
    const signature = req.header('x-hub-signature-256') || '';
    if (!verifyMetaSignature({ rawBody: req.rawBody, signatureHeader: signature, appSecret: creds.app_secret })) {
      logger.error('webhooks', 'firma de Meta invalida, peticion rechazada', {});
      return res.status(403).json({ error: { code: 'E_META_SIGNATURE_INVALID', what: 'Firma invalida', why: 'X-Hub-Signature-256 no coincide con el body recibido.', fix: 'Verifique META_APP_SECRET.' } });
    }
    const body = req.body || {};
    const channelSlug = META_OBJECT_CHANNEL[body.object];
    if (!channelSlug) {
      logger.error('webhooks', 'webhook de Meta con object desconocido', { object: body.object });
      return res.status(200).json({ ok: true, ignored: true }); // Meta reintenta si no es 200; un object no soportado no es un error del cliente.
    }
    try {
      const entries = Array.isArray(body.entry) ? body.entry : [];
      const results = [];
      for (const entry of entries) {
        const single = { ...body, entry: [entry] }; // el normalize de cada canal toma entry[0]
        try {
          results.push(await ingestMessage(system, { channel: channelSlug, payload: single }));
        } catch (e) {
          // Un entry sin mensaje reconocible (ej. evento de estado de entrega, no un mensaje) no
          // debe tumbar el resto del batch -- se loguea y se sigue.
          logger.error('webhooks', 'no se pudo ingerir un entry del webhook de Meta', { channel: channelSlug, code: e.code, message: e.message });
        }
      }
      res.status(200).json({ ok: true, ingested: results.length });
    } catch (e) {
      logger.error('webhooks', 'error procesando webhook de Meta', { message: e.message });
      res.status(200).json({ ok: false }); // 200 igual: Meta reintenta agresivo ante no-200, y el error ya quedo logueado.
    }
  });

  // --- Email entrante (SendGrid Inbound Parse) ---
  // SendGrid no firma el Inbound Parse por defecto: la identidad la da un TOKEN en la URL
  // (EMAIL_INBOUND_TOKEN), configurado como parte de la ruta MX/Inbound Parse en SendGrid. Sin
  // token configurado, o con uno que no matchea, rechaza (gated).
  r.post('/email/:token', upload.any(), async (req, res) => {
    const expectedToken = emailInboundToken();
    if (!expectedToken) {
      logger.error('webhooks', 'email entrante recibido sin EMAIL_INBOUND_TOKEN configurado', {});
      return res.status(503).json({ error: { code: 'E_EMAIL_INBOUND_NOT_CONFIGURED', what: 'Receptor de email entrante no configurado', why: 'Falta EMAIL_INBOUND_TOKEN.', fix: 'Cargue EMAIL_INBOUND_TOKEN antes de apuntar el Inbound Parse de SendGrid a esta URL.' } });
    }
    const a = Buffer.from(String(req.params.token));
    const b = Buffer.from(String(expectedToken));
    const validToken = a.length === b.length && timingSafeEqual(a, b);
    if (!validToken) {
      logger.error('webhooks', 'token de email entrante invalido, peticion rechazada', {});
      return res.status(403).json({ error: { code: 'E_EMAIL_INBOUND_TOKEN_INVALID', what: 'Token invalido', why: 'El segmento de la URL no coincide con EMAIL_INBOUND_TOKEN.', fix: 'Verifique la URL configurada en SendGrid Inbound Parse.' } });
    }
    const from = req.body?.from || null;
    const text = req.body?.text || req.body?.html || '';
    if (!from || !String(text).trim()) {
      return res.status(200).json({ ok: true, ignored: true }); // email sin remitente/texto reconocible: no es un mensaje util, no es un error de SendGrid.
    }
    // El remitente de SendGrid viene como 'Nombre <email@dominio>'; nos quedamos con el email.
    const emailMatch = String(from).match(/<([^>]+)>/);
    const fromEmail = emailMatch ? emailMatch[1] : String(from).trim();
    try {
      const result = await ingestMessage(system, { channel: 'email', payload: { from: fromEmail, text: String(text), to: req.body?.to || null, subject: req.body?.subject || null } });
      res.status(200).json({ ok: true, ...result });
    } catch (e) {
      logger.error('webhooks', 'error procesando email entrante', { message: e.message });
      res.status(200).json({ ok: false });
    }
  });

  return r;
}
