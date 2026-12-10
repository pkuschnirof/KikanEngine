// Normalizador COMPARTIDO del webhook de "Messaging" de Meta: Messenger (object='page') e
// Instagram Direct (object='instagram') usan el MISMO formato de payload (entry[].messaging[]),
// a diferencia de WhatsApp (entry[].changes[].value.messages[], ver whatsapp_waba.channel.js).
// Solo normaliza texto entrante -- adjuntos/audio de estos dos canales quedan fuera de alcance
// (no se anuncio su uso hoy); un mensaje sin texto reconocible se descarta (null) en vez de
// fingir contenido. ASCII puro.
export function normalizeMetaMessagingEvent(payload = {}) {
  try {
    const entry = payload?.entry?.[0];
    const evt = entry?.messaging?.[0];
    if (!evt) return null;
    const from = evt.sender?.id;
    if (!from) return null;
    const text = evt.message?.text ?? '';
    if (String(text).trim() === '') return null;
    return {
      external_id: evt.message?.mid || null,
      from: String(from),
      text: String(text),
      from_display: null,
    };
  } catch {
    return null;
  }
}
