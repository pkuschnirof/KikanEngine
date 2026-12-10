// Webhooks PUBLICOS de Twilio Voice (telefonia IP). A diferencia del resto de la Mesa
// (autenticada por sesion), este es un canal SERVIDOR A SERVIDOR de Twilio: la identidad la
// garantiza la FIRMA de la peticion (X-Twilio-Signature, HMAC con el auth_token), no una sesion
// de usuario -- por eso se monta SIN pasar por attachUser/requireAdmin. Sin credenciales de
// Twilio cargadas, o con firma invalida, rechaza (no finge un servicio andando, SQ 0.3). El
// webhook publico real (dominio + HTTPS) es un enganche posterior atado al deploy, igual que el
// de Meta (PND-024) -- el codigo ya esta completo y listo para cuando ese tramo se cablee.
// ASCII puro.
import { Router } from 'express';
import express from 'express';
import { telephonyCreds, telephonyConfigured } from '../../config/telephony.js';
import { verifyTwilioSignature } from '../../engine/media/twilioVoice.js';
import { handleInboundCall, handleGather, handleStatusCallback, handleDialStatus } from '../../domain/telephony.js';
import { logger } from '../../observability/logger.js';
import { publicBaseUrl as generalPublicBaseUrl } from '../../config/index.js';

// TELEPHONY_PUBLIC_BASE_URL tiene precedencia (override especifico de este canal); si no esta,
// cae al dominio general del despliegue (PUBLIC_BASE_URL); si tampoco, al host de la request.
function publicBaseUrl(req) {
  return process.env.TELEPHONY_PUBLIC_BASE_URL || generalPublicBaseUrl() || `${req.protocol}://${req.get('host')}`;
}

const NOT_CONFIGURED_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response><Say language="es-MX">El servicio de telefonia no esta configurado todavia.</Say><Hangup/></Response>';
const BAD_SIGNATURE_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response><Say language="es-MX">No se pudo verificar el origen de la llamada.</Say><Hangup/></Response>';
const INTERNAL_ERROR_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response><Say language="es-MX">Ocurrio un error interno. Por favor intente mas tarde.</Say><Hangup/></Response>';

export function buildTelephonyWebhookRouter(system) {
  const r = Router();
  r.use(express.urlencoded({ extended: false })); // Twilio postea application/x-www-form-urlencoded

  const guarded = (fn) => async (req, res) => {
    if (!telephonyConfigured()) {
      logger.error('telephony', 'webhook recibido sin credenciales Twilio configuradas', { path: req.path });
      return res.status(503).type('text/xml').send(NOT_CONFIGURED_TWIML);
    }
    const creds = telephonyCreds();
    const url = publicBaseUrl(req) + req.originalUrl;
    const signature = req.header('x-twilio-signature') || '';
    if (!verifyTwilioSignature({ url, params: req.body || {}, signature, authToken: creds.auth_token })) {
      logger.error('telephony', 'firma de Twilio invalida, peticion rechazada', { path: req.path });
      return res.status(403).type('text/xml').send(BAD_SIGNATURE_TWIML);
    }
    try {
      await fn(req, res);
    } catch (e) {
      logger.error('telephony', 'error procesando webhook de voz', { message: e.message, path: req.path });
      res.status(500).type('text/xml').send(INTERNAL_ERROR_TWIML);
    }
  };

  r.post('/voice/inbound', guarded(async (req, res) => {
    const xml = handleInboundCall(system, req.body || {});
    res.type('text/xml').send(xml);
  }));

  r.post('/voice/gather', guarded(async (req, res) => {
    const xml = await handleGather(system, { ...(req.body || {}), turn: req.query.turn });
    res.type('text/xml').send(xml);
  }));

  // Resultado del <Dial> de transferencia en vivo (el asesor atendio, o no) -- Twilio SI espera
  // TwiML de vuelta aca (a diferencia de /voice/status): es un paso mas de la llamada en curso.
  r.post('/voice/dial-status', guarded(async (req, res) => {
    const xml = await handleDialStatus(system, req.body || {});
    res.type('text/xml').send(xml);
  }));

  // Callback de estado de la llamada / grabacion lista: Twilio no espera TwiML de vuelta (es un
  // evento asincrono, no un paso de la llamada en curso), un 200 simple alcanza.
  r.post('/voice/status', guarded(async (req, res) => {
    const out = await handleStatusCallback(system, req.body || {});
    res.status(200).json(out);
  }));

  return r;
}
