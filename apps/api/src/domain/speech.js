// Voz de la Mesa de Atencion: abstraccion AGNOSTICA de proveedor para transcribir audio
// entrante (STT) y sintetizar una respuesta en voz (TTS). Esta build no incluye ningun
// proveedor cableado: los transportes fueron extraidos (ver yujin-kikan-ai-extraido/).
// El contrato no cambia y el comportamiento sin proveedor es el que ya estaba previsto:
// transcribeAudio / synthesizeSpeech tiran E_STT_NOT_CONFIGURED / E_TTS_NOT_CONFIGURED y el
// llamador decide el fallback (deriva a un humano, nunca finge). ASCII puro.
import { DomainError } from './errors.js';

export const SPEECH_PROVIDERS = [];

export function speechStatus() {
  return {
    default: 'google',
    providers: SPEECH_PROVIDERS.map((p) => ({ slug: p, configured: false, requires_credentials: true })),
  };
}

export async function transcribeAudio() {
  throw new DomainError(
    'E_STT_NOT_CONFIGURED',
    'Transcripcion no disponible',
    'Esta build no incluye ningun transporte de reconocimiento de voz.',
    'Derive la conversacion a un humano, o reponga el transporte de STT.',
    501,
  );
}

export async function synthesizeSpeech() {
  throw new DomainError(
    'E_TTS_NOT_CONFIGURED',
    'Sintesis de voz no disponible',
    'Esta build no incluye ningun transporte de sintesis de voz.',
    'Responda en texto, o reponga el transporte de TTS.',
    501,
  );
}
