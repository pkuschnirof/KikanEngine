// Transporte de Twilio Voice: verificacion de firma de webhooks (X-Twilio-Signature) y descarga
// de grabaciones. Sin dependencia del SDK de Twilio (evita sumar un paquete nuevo): la firma se
// calcula con node:crypto siguiendo el algoritmo publico de Twilio. Mismo patron drop-in que
// engine/media/: transporte puro, sin logica de negocio (esa vive en
// domain/telephony.js). ASCII puro.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { DomainError } from '../../domain/errors.js';

// Algoritmo de Twilio: URL completa (con querystring) + cada parametro POST (nombre+valor,
// ordenados alfabeticamente por nombre, sin separador) concatenado; HMAC-SHA1 con el auth_token
// como clave; base64. Se compara con X-Twilio-Signature en tiempo constante.
export function verifyTwilioSignature({ url, params = {}, signature, authToken }) {
  if (!authToken || !signature || !url) return false;
  const sortedKeys = Object.keys(params).sort();
  let data = url;
  for (const k of sortedKeys) data += k + String(params[k] ?? '');
  const expected = createHmac('sha1', authToken).update(Buffer.from(data, 'utf8')).digest('base64');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(signature), 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

// Descarga la grabacion de una llamada (requiere Basic Auth con account_sid:auth_token). Twilio
// sirve el audio en /Recordings/<sid> (sin extension = el formato nativo); pedir .mp3 fuerza la
// conversion a MP3 (mas chico, reproducible en cualquier navegador).
export async function fetchRecording({ recordingUrl, accountSid, authToken }) {
  const url = recordingUrl.endsWith('.mp3') ? recordingUrl : `${recordingUrl}.mp3`;
  const auth = Buffer.from(`${accountSid}:${authToken}`).toString('base64');
  let res;
  try {
    res = await fetch(url, { headers: { Authorization: `Basic ${auth}` } });
  } catch (e) {
    throw new DomainError('E_RECORDING_FETCH_FAILED', 'No se pudo contactar a Twilio por la grabacion',
      `Fallo la conexion: ${e && e.message ? e.message : 'error de red'}.`,
      'Reintente; si persiste, verifique conectividad de salida y las credenciales de Twilio.', 502);
  }
  if (!res.ok) {
    throw new DomainError('E_RECORDING_FETCH_FAILED', 'Twilio rechazo la descarga de la grabacion',
      `HTTP ${res.status} al pedir ${url}.`,
      'Verifique account_sid/auth_token y que la grabacion siga disponible.', 502);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  return { base64: buf.toString('base64'), mimeType: 'audio/mpeg', bytes: buf.length };
}
