// Telefonia IP (Twilio Voice) para la Mesa de Atencion. IVR nativo POR TURNOS: cada intercambio
// de la llamada es un webhook HTTP normal (TwiML <Gather>), no una conexion de streaming -- por
// eso no hace falta infraestructura de Media Streams/WebSocket para tener una IVR conversacional
// con IA en las intenciones de bajo riesgo (Fase 1+2 del diseno, ver
// docs/diseno-telefonia-ip-opcion-a-twilio-voice.html). Reusa el MISMO motor de politica/reglas/
// pools que ya rutea el chat de la Mesa (domain/attention.js): una llamada es, para el resto del
// sistema, una conversacion mas (channel='telephony') con sus mensajes en att_messages. Fail-
// closed (SQ 0.3): ante duda (baja confianza, sin evidencia, sin respuesta del afiliado), deriva
// a un humano -- nunca inventa una respuesta por telefono. ASCII puro.
import { upsertContact, openConversation, escalateToHitl } from './attention.js';
import { classifyIntent, draftAnswer } from './brain.js';
import { queryRag } from './rag.js';
import { transcribeAudio } from './speech.js';
import { attentionConfig } from '../config/attention.js';
import { resolveAccountForInbound } from './attentionAccounts.js';
import { telephonyCreds, telephonyConfigured } from '../config/telephony.js';
import { fetchRecording } from '../engine/media/twilioVoice.js';
import { debugTrace } from '../observability/debug.js';
import { DomainError } from './errors.js';

const now = () => new Date().toISOString();
// Tope de intercambios con la IA por voz antes de derivar sola (evita dejar a alguien en loop;
// mismo espiritu que el tope de destinatarios de una campana -- un limite configurable, no magico
// en el sentido de "invisible": se reporta en el resultado de simulateCall).
const MAX_TURNS = 3;
const VOICE_LANG = 'es-MX'; // voz de Twilio <Say> para el IVR en vivo (nativa, sin credencial extra)

export function telephonyStatus() {
  const creds = telephonyCreds();
  return { configured: telephonyConfigured(), phone_number: (creds && creds.phone_number) || null };
}

function xmlEscape(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function twiml(inner) { return `<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`; }
function say(text) { return `<Say language="${VOICE_LANG}">${xmlEscape(text)}</Say>`; }

const LEGAL_NOTICE = 'Esta llamada puede ser grabada con fines de calidad y seguimiento.';
const MENU_PROMPT = 'Contame en que te puedo ayudar. Para hablar con un asesor en cualquier momento, marca cero.';

// Ubica (o crea) la conversacion de UNA llamada en curso. Una llamada dispara VARIOS webhooks
// para el mismo CallSid; se resuelve por el mismo criterio que el resto de la Mesa: la
// conversacion abierta del contacto en este canal (idempotente entre turnos de la misma llamada).
function resolveCallConversation(system, { from, to }) {
  const { store } = system;
  const account = resolveAccountForInbound(store, 'telephony', { to });
  const contact = upsertContact(store, { channel: 'telephony', external_id: from });
  const conv = openConversation(store, contact, 'telephony', account);
  return { conv, account, contact };
}

function logCallMessage(store, conv, { direction, text, author, refs = null }) {
  const row = store.insert('att_messages', {
    conversation_id: conv.id, account_slug: conv.account_slug || null,
    direction, author, text: String(text || ''), intent: null, confidence: null, brain: null,
    refs: refs || null, created_at: now(),
  });
  store.update('att_conversations', conv.id, { updated_at: now() });
  return row;
}

// Graba un mensaje de voz para que el asesor lo escuche despues + corta. Es el camino
// HISTORICO (asincrono): se usa cuando no hay transferencia en vivo posible (sin telefono
// cargado para el REP resuelto, la politica la tiene apagada, o el asesor no atendio el <Dial>).
// Fragmento SIN <Response> (los llamadores lo embeben en su propio twiml()).
function recordAndDerive(system, conv, callSid) {
  const { store } = system;
  const msg = 'Te vamos a derivar con un asesor. Dejanos tu consulta despues de la senal y te contactamos a la brevedad.';
  logCallMessage(store, conv, { direction: 'out', author: 'bot', text: msg, refs: { call: { call_sid: callSid, origin: 'llamada' } } });
  return say(msg)
    + '<Record maxLength="120" playBeep="true" recordingStatusCallback="/api/telephony/voice/status" recordingStatusCallbackEvent="completed" />'
    + say('Gracias por tu llamada. Un asesor te va a contactar.')
    + '<Hangup/>';
}

// Conecta la llamada EN VIVO al telefono real del asesor resuelto (<Dial>): el afiliado queda
// esperando en linea mientras Twilio marca. Si atiende, la conversacion sigue por esa linea
// (bridged, fuera de nuestros webhooks) hasta que cuelgan -- Twilio pide entonces el `action`
// (handleDialStatus) para saber como siguio. Si no atiende (ocupado/no responde/rechaza), el
// action recibe ese estado y cae al camino historico (recordAndDerive) -- nunca deja al
// afiliado esperando en el vacio. La conversacion tambien se graba (mismo STT ya cableado para
// la voicemail) para que quede trazada en el hilo como cualquier otra grabacion.
function dialAgent(system, conv, callSid, rep) {
  const { store } = system;
  const creds = telephonyCreds();
  const callerId = creds && creds.phone_number ? ` callerId="${xmlEscape(creds.phone_number)}"` : '';
  const repName = rep.full_name || rep.username;
  const msg = `Te estamos conectando en vivo con ${repName}. Aguarda en linea, por favor.`;
  logCallMessage(store, conv, {
    direction: 'out', author: 'bot', text: msg,
    refs: { call: { call_sid: callSid, origin: 'llamada', live_transfer: { user_id: rep.id, name: repName, phone: rep.phone_number, status: 'dialing' } } },
  });
  return say(msg)
    + `<Dial timeout="20" action="/api/telephony/voice/dial-status" method="POST" record="record-from-answer" recordingStatusCallback="/api/telephony/voice/status" recordingStatusCallbackEvent="completed"${callerId}>`
    + `<Number>${xmlEscape(rep.phone_number)}</Number>`
    + '</Dial>';
}

// Deriva a un humano: escala por el motor de reglas/pools existente (escalateToHitl) y, si el
// REP resuelto tiene un telefono real cargado y la politica lo permite, intenta la
// TRANSFERENCIA EN VIVO (dialAgent). Sin telefono, sin credenciales de Twilio, con la politica
// apagada, o sin REP resuelto (cae al Coordinador), sigue el camino historico (recordAndDerive)
// -- retrocompatible por default. Fragmento SIN <Response>.
function deriveToHuman(system, conv, callSid, { reason, intent = null, confidence = null }) {
  const { store } = system;
  const refreshed = store.get('att_conversations', conv.id);
  const escalated = escalateToHitl(system, refreshed, { reason: `telephony_${reason}`, intent, confidence, text: null });
  const cfg = attentionConfig();
  const rep = (cfg.telephony_live_transfer && telephonyConfigured() && escalated.assigned_user_id != null)
    ? store.get('users', escalated.assigned_user_id)
    : null;
  if (rep && rep.phone_number) return dialAgent(system, conv, callSid, rep);
  return recordAndDerive(system, conv, callSid);
}

// --- Webhook 4: resultado del <Dial> (el asesor atendio, o no) ---
export async function handleDialStatus(system, { CallSid, From, To, DialCallStatus } = {}) {
  const { store } = system;
  const { conv } = resolveCallConversation(system, { from: From, to: To });
  const answered = DialCallStatus === 'completed' || DialCallStatus === 'answered';
  const refreshed = store.get('att_conversations', conv.id);
  const rep = refreshed.assigned_user_id != null ? store.get('users', refreshed.assigned_user_id) : null;
  if (answered) {
    const repName = rep ? (rep.full_name || rep.username) : null;
    logCallMessage(store, conv, {
      direction: 'in', author: 'agent', text: `[Llamada atendida en vivo${repName ? ` por ${repName}` : ''}]`,
      refs: { call: { call_sid: CallSid, origin: 'llamada', live_transfer: { status: DialCallStatus, user_id: rep ? rep.id : null, name: repName } } },
    });
    store.update('att_conversations', conv.id, { status: 'attended', attended_by: repName, updated_at: now() });
    debugTrace(store, 'telephony', 'dial_answered', { conversation_id: conv.id, call_sid: CallSid, status: DialCallStatus });
    return twiml(say('Gracias por tu llamada.') + '<Hangup/>');
  }
  logCallMessage(store, conv, {
    direction: 'in', author: 'customer', text: `[El asesor no atendio: ${DialCallStatus || 'sin respuesta'}]`,
    refs: { call: { call_sid: CallSid, origin: 'llamada', live_transfer: { status: DialCallStatus || 'no-answer' } } },
  });
  debugTrace(store, 'telephony', 'dial_fallback', { conversation_id: conv.id, call_sid: CallSid, status: DialCallStatus || null });
  return twiml(recordAndDerive(system, conv, CallSid));
}

// --- Webhook 1: la llamada entra ---
export function handleInboundCall(system, { CallSid, From, To } = {}) {
  const { store } = system;
  const { conv } = resolveCallConversation(system, { from: From, to: To });
  logCallMessage(store, conv, {
    direction: 'in', author: 'customer', text: '[Llamada entrante]',
    refs: { call: { call_sid: CallSid, from: From, to: To, status: 'in-progress', origin: 'llamada' } },
  });
  debugTrace(store, 'telephony', 'inbound_call', { conversation_id: conv.id, call_sid: CallSid, from: From, to: To });
  const greeting = `${LEGAL_NOTICE} ${MENU_PROMPT}`;
  logCallMessage(store, conv, { direction: 'out', author: 'bot', text: greeting, refs: { call: { call_sid: CallSid, origin: 'llamada' } } });
  return twiml(
    say(greeting)
    + `<Gather input="speech dtmf" numDigits="1" timeout="6" speechTimeout="auto" language="${VOICE_LANG}" action="/api/telephony/voice/gather?turn=1" method="POST">`
    + say('Te escucho.')
    + '</Gather>'
    + deriveToHuman(system, conv, CallSid, { reason: 'no_gather_response' }),
  );
}

// --- Webhook 2: resultado de un turno del IVR (DTMF o voz) ---
export async function handleGather(system, { CallSid, From, To, Digits, SpeechResult, turn } = {}) {
  const { store } = system;
  const { conv } = resolveCallConversation(system, { from: From, to: To });
  const turnNum = Number(turn) || 1;
  const said = Digits || SpeechResult || '';
  logCallMessage(store, conv, {
    direction: 'in', author: 'customer', text: said || '[sin respuesta]',
    refs: { call: { call_sid: CallSid, digits: Digits || null, speech: SpeechResult || null, origin: 'llamada' } },
  });

  const wantsHuman = Digits === '0' || /(asesor|persona|humano|hablar con alguien)/i.test(String(SpeechResult || ''));
  if (wantsHuman) return twiml(deriveToHuman(system, conv, CallSid, { reason: 'handoff' }));

  const cfg = attentionConfig();
  if (!SpeechResult || !String(SpeechResult).trim()) {
    return twiml(deriveToHuman(system, conv, CallSid, { reason: 'no_speech' }));
  }
  if (!cfg.auto_info) {
    return twiml(deriveToHuman(system, conv, CallSid, { reason: 'auto_info_off' }));
  }

  const cls = await classifyIntent({ text: SpeechResult, brain: cfg.brain });
  if (cls.intent !== 'info' || cls.confidence < cfg.escalate_confidence) {
    return twiml(deriveToHuman(system, conv, CallSid, { reason: 'low_confidence_or_not_info', intent: cls.intent, confidence: cls.confidence }));
  }
  const hit = queryRag(system, SpeechResult, { k: 3 });
  if (!hit.results.length) {
    return twiml(deriveToHuman(system, conv, CallSid, { reason: 'no_evidence', intent: cls.intent, confidence: cls.confidence }));
  }
  const evidence = hit.results.map((r) => `- ${r.title}: ${r.snippet}`).join('\n');
  const drafted = await draftAnswer({ question: SpeechResult, evidence, brain: cls.brain });
  const answer = (drafted || hit.results[0].snippet).slice(0, 600);
  logCallMessage(store, conv, {
    direction: 'out', author: 'bot', text: answer,
    refs: { call: { call_sid: CallSid, origin: 'llamada' }, sources: hit.results.map((r) => ({ ref: r.ref, title: r.title })) },
  });

  if (turnNum >= MAX_TURNS) {
    return twiml(say(answer) + deriveToHuman(system, conv, CallSid, { reason: 'max_turns' }));
  }
  return twiml(
    say(answer)
    + `<Gather input="speech dtmf" numDigits="1" timeout="6" speechTimeout="auto" language="${VOICE_LANG}" action="/api/telephony/voice/gather?turn=${turnNum + 1}" method="POST">`
    + say('Te puedo ayudar en algo mas? Si preferis hablar con un asesor, marca cero.')
    + '</Gather>'
    + deriveToHuman(system, conv, CallSid, { reason: 'no_gather_response' }),
  );
}

// --- Webhook 3: estado de la llamada / grabacion lista (async, no requiere TwiML de vuelta) ---
export async function handleStatusCallback(system, params = {}) {
  const { store } = system;
  const { CallSid, From, To, CallStatus, RecordingUrl, RecordingSid, RecordingDuration } = params;
  const { conv } = resolveCallConversation(system, { from: From, to: To });

  if (CallStatus) {
    logCallMessage(store, conv, {
      direction: 'in', author: 'customer', text: `[Llamada ${CallStatus}]`,
      refs: { call: { call_sid: CallSid, status: CallStatus, origin: 'llamada' } },
    });
  }

  if (RecordingUrl) {
    const creds = telephonyCreds();
    let transcript = null, sttError = null, embed = null;
    if (creds && creds.account_sid && creds.auth_token) {
      try {
        const rec = await fetchRecording({ recordingUrl: RecordingUrl, accountSid: creds.account_sid, authToken: creds.auth_token });
        // Tope de embebido (no infla el registro con grabaciones muy largas): sin embeber igual
        // queda la URL y la duracion -- no se pierde el dato, solo no se guarda el audio inline.
        embed = rec.bytes <= 4_000_000 ? rec.base64 : null;
        try {
          const stt = await transcribeAudio({ audioBase64: rec.base64, mimeType: rec.mimeType });
          transcript = stt.text;
        } catch (e) { sttError = e.code || 'E_STT_FAILED'; }
      } catch (e) { sttError = e.code || 'E_RECORDING_FETCH_FAILED'; }
    } else {
      sttError = 'E_TELEPHONY_NOT_CONFIGURED';
    }
    logCallMessage(store, conv, {
      direction: 'in', author: 'customer', text: transcript || '[grabacion sin transcribir]',
      refs: {
        call: {
          call_sid: CallSid, origin: 'llamada', recording_url: RecordingUrl, recording_sid: RecordingSid || null,
          duration_sec: RecordingDuration != null ? Number(RecordingDuration) : null,
          transcribed: !!transcript, stt_error: sttError,
          recording_base64: embed, recording_mime: embed ? 'audio/mpeg' : null,
        },
      },
    });
    const refreshed = store.get('att_conversations', conv.id);
    if (!['hitl', 'attended', 'closed'].includes(refreshed.status)) {
      escalateToHitl(system, refreshed, { reason: 'telephony_recording_ready' });
    }
  }
  debugTrace(store, 'telephony', 'status_callback', { conversation_id: conv.id, call_sid: CallSid, status: CallStatus || null, has_recording: !!RecordingUrl });
  return { ok: true, conversation_id: conv.id };
}

// --- Simulacion de punta a punta (sin Twilio real) ---
// Mismo espiritu que el canal 'simulacion' de la Mesa: probar el circuito completo (IVR + IA +
// derivacion + transcripcion) sin numero ni credenciales de Twilio. Llama DIRECTO a las funciones
// de arriba (no pasa por HTTP/firma) -- es una herramienta de prueba para el admin, no un canal.
// turns: [{digits?, speech?, dial_outcome?}] simula cada intercambio; final_transcript simula el
// resultado de transcribir la grabacion final (no descarga nada real). Si un turno deriva en una
// transferencia en vivo (<Dial>, ver dialAgent), se simula el desenlace del webhook 4
// (handleDialStatus) con dial_outcome ('completed' por defecto = el asesor atendio; cualquier
// otro valor -> no atendio y cae al camino historico).
export async function simulateCall(system, { from, to = null, call_sid = null, turns = [], final_transcript = null } = {}) {
  if (!from) {
    throw new DomainError('E_VALIDATION', 'Falta el numero de origen', 'La simulacion de llamada necesita "from".', 'Envie { from, turns: [...] }.', 422);
  }
  const CallSid = call_sid || `SIM-${from}-${(system.store.all('att_messages').length)}`;
  const log = [];
  let xml = handleInboundCall(system, { CallSid, From: from, To: to });
  log.push({ step: 'inbound', twiml: xml });
  let turnNum = 1;
  for (const turnInput of turns) {
    xml = await handleGather(system, { CallSid, From: from, To: to, Digits: turnInput.digits || null, SpeechResult: turnInput.speech || null, turn: turnNum });
    log.push({ step: `gather_${turnNum}`, input: turnInput, twiml: xml });
    if (/<Dial/.test(xml)) {
      const dialOutcome = turnInput.dial_outcome || 'completed';
      xml = await handleDialStatus(system, { CallSid, From: from, To: to, DialCallStatus: dialOutcome });
      log.push({ step: `dial_status_${turnNum}`, dial_outcome: dialOutcome, twiml: xml });
      break; // el <Dial> resuelve la llamada (en vivo o cae a grabacion): no hay mas turnos de IVR
    }
    if (/<Hangup\/>/.test(xml)) break;
    turnNum += 1;
  }
  if (final_transcript != null) {
    const { conv } = resolveCallConversation(system, { from, to });
    logCallMessage(system.store, conv, {
      direction: 'in', author: 'customer', text: final_transcript,
      refs: { call: { call_sid: CallSid, origin: 'llamada', simulated: true, transcribed: true } },
    });
    const refreshed = system.store.get('att_conversations', conv.id);
    if (!['hitl', 'attended', 'closed'].includes(refreshed.status)) {
      escalateToHitl(system, refreshed, { reason: 'telephony_recording_ready' });
    }
    log.push({ step: 'final_transcript', text: final_transcript });
  }
  const { conv } = resolveCallConversation(system, { from, to });
  return { call_sid: CallSid, conversation_id: conv.id, steps: log };
}
