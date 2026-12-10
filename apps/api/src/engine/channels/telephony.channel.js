// Canal de TELEFONIA IP (Twilio Voice). Credencial-gated como WABA/email: sin credenciales de
// Twilio, meta.configured queda false (no finge, SQ 0.3). A diferencia de los demas canales, una
// llamada NO se ingesta por normalize()+send() de un solo tiro -- es una interaccion MULTI-TURNO
// (varios webhooks HTTP para el mismo CallSid) que orquesta domain/telephony.js directamente
// (handleInboundCall/handleGather/handleStatusCallback). Este archivo solo registra el canal en
// el catalogo de la Mesa (para que aparezca en /admin/attention/status y en el selector de
// cuentas) y ofrece un normalize/send minimo para compatibilidad con el resto del registro.
// ASCII puro.
import { DomainError } from '../../domain/errors.js';
import { telephonyConfigured } from '../../config/telephony.js';

export const slug = 'telephony';
export const meta = {
  title: 'Telefonia IP (Twilio Voice)',
  group: 'voz',
  direction: 'in', // solo llamadas ENTRANTES hoy; no hay llamada saliente implementada
  requires_credentials: true,
  configured: telephonyConfigured(),
};

// normalize: solo para trazabilidad generica (listChannels/estado); el camino REAL de una
// llamada entra por los webhooks de Twilio (http/routes/telephony.js), no por aca.
export function normalize(payload = {}) {
  const from = payload.From ?? payload.from ?? null;
  if (from == null) return null;
  const text = payload.SpeechResult ?? payload.text ?? '';
  return { external_id: payload.CallSid ?? payload.external_id ?? null, from: String(from), text: String(text || ''), from_display: null };
}

// send: una llamada ya terminada no tiene un canal de voz abierto para "responder por texto".
export async function send() {
  throw new DomainError('E_TELEPHONY_NO_TEXT_REPLY', 'Este canal no admite respuesta de texto',
    'Telefonia IP es un canal de voz: la llamada ya termino y no se puede enviar texto por esta via.',
    'Responda al afiliado por otro canal (WhatsApp/email) o inicie una llamada nueva.', 409);
}
