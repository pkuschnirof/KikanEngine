// Mesa de Atencion omnicanal: el ARTEFACTO ad-hoc (NO un kawa por mensaje) que integra canales
// IN/OUT + multibrain + BD/RAG + la cola HITL de atencion. Es el hibrido acordado: el chat lo
// maneja la Mesa; un kawa (Venta/Postventa) se dispara SOLO cuando el cliente quiere una
// transaccion. Pipeline por mensaje entrante:
//   normalizar (canal) -> resolver CUENTA de destino -> upsert contacto+conversacion -> log IN ->
//   detectar GESTION EN CURSO -> clasificar intencion (brain) -> aplicar POLITICA -> responder
//   (RAG/BD/kawa) o DERIVAR a un humano (HITL, via MOTOR DE REGLAS).
// Fail-closed (SQ 0.3): ante baja confianza o sin evidencia, deriva -- nunca inventa.
// Aislamiento por cliente: una consulta de CUENTA se acota al contacto; el brain NUNCA arma SQL
// libre. Salida SIEMPRE por el canal Y la cuenta de origen. ASCII puro.
import { getChannel } from '../engine/channels/index.js';
import { classifyIntent, draftAnswer } from './brain.js';
import { transcribeAudio, synthesizeSpeech } from './speech.js';
import { attentionConfig } from '../config/attention.js';
import { attentionRules } from '../config/attentionRules.js';
import { queryRag } from './rag.js';
import { DomainError } from './errors.js';
import { debugTrace } from '../observability/debug.js';
import { logger } from '../observability/logger.js';
import { resolveRepForCustomer, isSupervisor } from './pools.js';
import { resolveAccountForInbound, getAccount } from './attentionAccounts.js';
import { evaluateRules, resolveTarget, buildRoutingFacts, findOpenManagement } from './attentionRouting.js';

const now = () => new Date().toISOString();

// --- Contacto: identidad de un cliente EN UN CANAL. Se intenta vincular a un crm_customers por
// su telefono/email (para habilitar consultas de cuenta). Un contacto sin cliente vinculado NO
// puede pedir datos de cuenta (identidad no verificada). ---
export function upsertContact(store, { channel, external_id, display = null }) {
  let c = store.findOne('att_contacts', (x) => x.channel === channel && x.external_id === external_id);
  if (!c) {
    const customer = store.findOne('crm_customers', (k) => k.phone === external_id || k.email === external_id) || null;
    c = store.insert('att_contacts', {
      channel, external_id,
      display_name: display || (customer ? customer.name : null),
      customer_id: customer ? customer.id : null,
      created_at: now(),
    });
  } else if (display && !c.display_name) {
    store.update('att_contacts', c.id, { display_name: display });
    c = store.get('att_contacts', c.id);
  }
  return c;
}

// Abre (o reusa) la conversacion abierta del contacto en el canal. Estampa la CUENTA de origen
// (att_accounts) para que la respuesta salga por la misma linea/casilla.
export function openConversation(store, contact, channel, account = null) {
  let conv = store.findOne('att_conversations', (x) =>
    x.contact_id === contact.id && x.channel === channel && x.status !== 'closed');
  if (!conv) {
    conv = store.insert('att_conversations', {
      channel,
      account_slug: account ? account.slug : null,
      contact_id: contact.id,
      contact_external_id: contact.external_id,
      contact_display: contact.display_name || contact.external_id,
      customer_id: contact.customer_id || null,
      status: 'open',                 // open (bot) | hitl (espera humano) | attended (humano) | closed
      assigned_profile: null,
      last_intent: null,
      last_confidence: null,
      has_open_management: false,
      open_run_id: null,
      created_at: now(),
      updated_at: now(),
    });
  } else if (account && !conv.account_slug) {
    store.update('att_conversations', conv.id, { account_slug: account.slug });
    conv = store.get('att_conversations', conv.id);
  }
  return conv;
}

function logMessage(store, conv, { direction, text, author, intent = null, confidence = null, brain = null, refs = null }) {
  const row = store.insert('att_messages', {
    conversation_id: conv.id,
    account_slug: conv.account_slug || null,
    direction,                        // 'in' | 'out'
    author,                           // 'customer' | 'bot' | 'agent'
    text: String(text || ''),
    intent, confidence, brain,
    refs: refs || null,
    created_at: now(),
  });
  store.update('att_conversations', conv.id, { updated_at: now() });
  return row;
}

// Envia una respuesta SALIENTE por el canal Y la cuenta de origen, y la registra. No finge: si el
// canal es credencial-gated y no esta configurado, su send() lanza E_CHANNEL_NOT_CONFIGURED. La
// cuenta (account) se pasa al canal para que resuelva SUS credenciales (multi-cuenta).
export async function sendReply(system, conv, text, { author = 'bot', intent = null, brain = null, refs = null, sendCtx = {} } = {}) {
  const { store } = system;
  const channel = getChannel(conv.channel);
  if (!channel || typeof channel.send !== 'function') {
    throw new DomainError('E_CHANNEL_NOT_FOUND', `Canal ${conv.channel} sin envio`,
      'El canal de la conversacion no tiene implementacion de envio registrada.',
      'Verifique que el canal este registrado (engine/channels) y con send().', 500);
  }
  const account = conv.account_slug ? getAccount(store, conv.account_slug) : null;
  // await: los canales reales (email/WABA) envian por HTTP y devuelven Promise. Si el envio falla,
  // el error se propaga y NO se registra el saliente (no finge, SQ 0.3). El canal de simulacion
  // devuelve un valor plano -> await lo pasa igual.
  await channel.send(conv, text, { store, system, account, ...sendCtx });
  return logMessage(store, conv, { direction: 'out', text, author, intent, brain, refs });
}

// Envuelve sendReply para la AUTO-RESPUESTA del pipeline: si el canal falla al enviar (sin
// credenciales, WhatsApp fuera de ventana, etc.), el mensaje entrante YA quedo logueado -- no lo
// dejamos sin destino (cero dano silencioso, SQ 0.3). En vez de propagar el error (que dejaba la
// conversacion 'open', clasificada, pero sin respuesta ni escalamiento), derivamos a un humano con
// el motivo 'auto_reply_failed'. Devuelve {ok:true} si salio, {ok:false, code} si hubo que derivar.
async function autoReply(system, conv, text, sendOpts, escalateCtx) {
  try {
    await sendReply(system, conv, text, sendOpts);
    return { ok: true };
  } catch (e) {
    escalateToHitl(system, system.store.get('att_conversations', conv.id), { reason: 'auto_reply_failed', ...escalateCtx });
    logger.error('attention', 'fallo el envio de la respuesta automatica', { conversation_id: conv.id, channel: conv.channel, code: e.code, message: e.message });
    return { ok: false, code: e.code || 'E_SEND_FAILED' };
  }
}

// TTS opcional para la auto-respuesta: si el afiliado escribio por AUDIO y la politica tiene
// auto_voice_reply activo, sintetiza el texto de la respuesta y lo deja en refs.tts_audio (el
// agente/afiliado lo escucha desde la Mesa). Es un agregado NO bloqueante: si la sintesis falla o
// no esta configurada (sin api_key), la respuesta sale igual solo en texto -- la voz es un extra,
// nunca una condicion para responder (SQ 0.3 aplicado al reves: un servicio secundario caido no
// tumba el canal principal).
// refs de un mensaje de la Mesa es POLIMORFICO segun quien lo produce (array de fuentes RAG,
// objeto con campaign_id, o null) -- lo mismo que ya tolera el consumidor web. Al agregar
// tts_audio, NORMALIZA a un objeto {sources?, tts_audio} para no pisar el array de fuentes.
async function attachVoice(cfg, hadAudio, text, refs) {
  if (!cfg.auto_voice_reply || !hadAudio) return refs;
  try {
    const tts = await synthesizeSpeech({ text });
    const base = Array.isArray(refs) ? { sources: refs } : (refs || {});
    return { ...base, tts_audio: { base64: tts.audioBase64, mime_type: tts.mimeType } };
  } catch {
    return refs; // TTS es un extra opcional: si falla, la respuesta sale igual solo en texto.
  }
}

// Deriva a la cola HITL de la Mesa: la conversacion queda 'hitl' asignada a un REP/perfil. NO es
// el work_queue de los kawas (la Mesa es un artefacto aparte con su propia bandeja). El destino se
// decide en tres niveles: (1) MOTOR DE REGLAS (la primera regla activa que matchea manda),
// (2) continuidad (si ya venia asignada a una persona, se respeta), (3) ruteo por POOL (cartera
// del cliente); si nada aplica, cae al Coordinador. El candado vive en el server.
export function escalateToHitl(system, conv, { reason, intent = null, suggested = null, confidence = null, text = null, has_open_management = false } = {}) {
  const { store } = system;
  const cfg = attentionConfig();
  const patch = {
    status: 'hitl',
    escalation_reason: reason || null,
    suggested_reply: suggested || null,
    last_intent: intent || conv.last_intent || null,
    updated_at: now(),
  };

  let routed = null;
  // (1) Motor de reglas.
  const { rules } = attentionRules();
  if (rules && rules.length) {
    const facts = buildRoutingFacts(store, conv, { intent, confidence, text, has_open_management });
    const hit = evaluateRules(rules, facts);
    if (hit) {
      const resolved = resolveTarget(store, hit.target);
      if (resolved) {
        patch.assigned_user_id = resolved.assigned_user_id;
        patch.assigned_profile = resolved.assigned_profile || cfg.default_profile;
        patch.pool_slug = resolved.pool_slug;
        patch.routed_by = `rule:${hit.rule_id}`;
        routed = 'rule';
      }
    }
  }
  // (2) Continuidad: si ya la atiende una persona, se respeta (no se le saca).
  if (!routed && conv.assigned_user_id != null) {
    patch.assigned_profile = conv.assigned_profile || cfg.default_profile;
    routed = 'existing';
  }
  // (3) Ruteo por POOL (cartera del cliente) -> si no, al Coordinador.
  if (!routed) {
    const rep = resolveRepForCustomer(store, conv.customer_id);
    if (rep) {
      patch.assigned_user_id = rep.user_id;
      patch.assigned_profile = rep.profile;
      patch.pool_slug = rep.pool_slug;
      routed = 'pool';
    } else {
      patch.assigned_profile = conv.assigned_profile || cfg.default_profile;
      patch.assigned_user_id = null;
      routed = 'default';
    }
  }
  store.update('att_conversations', conv.id, patch);
  debugTrace(store, 'attention', 'escalate', { conversation_id: conv.id, intent, reason, routed, assigned_user_id: patch.assigned_user_id ?? conv.assigned_user_id ?? null });
  return store.get('att_conversations', conv.id);
}

// Compila una respuesta informativa desde el RAG. Fundada SOLO en lo hallado (title/snippet) +
// los vinculos de referencia. Si no hay evidencia, devuelve null -> la politica deriva.
// Cuando hay un redactor disponible, intenta REDACTAR la respuesta fundada en esos mismos snippets
// (mas natural que pegar el snippet crudo); si la llamada no funda una respuesta, cae al texto
// armado (mismo criterio fail-closed que classifyIntent -- nunca se queda sin responder por eso).
async function composeInfoAnswer(system, text, brain = 'heuristico') {
  const hit = queryRag(system, text, { k: 3 });
  if (!hit.results.length) return null;
  const top = hit.results[0];
  const refs = hit.results.map((r) => ({ ref: r.ref, title: r.title, kind: r.kind }));
  const evidence = hit.results.map((r) => `- ${r.title}: ${r.snippet}`).join('\n');
  const drafted = await draftAnswer({ question: text, evidence, brain });
  const answer = drafted || `${top.snippet}`.slice(0, 500);
  return { answer, refs };
}

// Consulta de CUENTA: datos propios del cliente, ACOTADOS a su contacto vinculado. Sin cliente
// vinculado -> null (identidad no verificada -> deriva). Nunca cruza datos de otro cliente.
// Cuando hay un redactor disponible, redacta fundado EXCLUSIVAMENTE en estos mismos datos (nunca
// le pasamos al brain acceso a la BD -- arma el texto sobre la evidencia ya acotada por contacto).
async function composeAccountAnswer(system, conv, text, brain = 'heuristico') {
  const { store } = system;
  if (!conv.customer_id) return null;
  const orders = store.find('crm_orders', (o) => o.customer_id === conv.customer_id)
    .sort((a, b) => (b.id || 0) - (a.id || 0));
  const cases = store.find('crm_cases', (c) => c.customer_id === conv.customer_id && c.status === 'open');
  if (!orders.length && !cases.length) {
    return { answer: 'No encontramos pedidos ni casos abiertos asociados a tu cuenta.', refs: null };
  }
  const parts = [];
  if (orders.length) {
    const o = orders[0];
    parts.push(`Tu ultimo pedido (#${o.id}) esta en estado "${o.status}"${o.total != null ? `, total ${o.total} ${o.currency || ''}`.trimEnd() : ''}.`);
  }
  if (cases.length) parts.push(`Tenes ${cases.length} caso(s) de postventa abierto(s).`);
  const canned = parts.join(' ');
  const drafted = await draftAnswer({ question: text, evidence: canned, brain });
  return { answer: drafted || canned, refs: null };
}

// Mapea la intencion transaccional a un kawa: reclamo/garantia/devolucion -> postventa; el resto
// (comprar/pedido/cotizar) -> venta.
function transactionKawa(text) {
  const t = String(text || '').toLowerCase();
  if (/(reclam|garant|devol|cambio de producto|falla|roto)/.test(t)) return 'postventa';
  return 'venta';
}

// Dispara el kawa transaccional REAL con el contexto de origen. El kawa crea su corrida y encola
// su primera tarea al perfil resolutor -> un humano continua. No finge: la corrida existe.
async function dispatchTransaction(system, conv, text) {
  const slug = transactionKawa(text);
  if (!system.kawa || typeof system.kawa.startRun !== 'function') return null;
  try {
    const run = await system.kawa.startRun(slug, {
      context: {
        source: 'attention',
        conversation_id: conv.id,
        customer_id: conv.customer_id || null,
        contact: conv.contact_display,
        inbound_text: text,
      },
      user: null,
    });
    return { kawa: slug, run_id: run?.id || null };
  } catch {
    return null; // si el kawa no puede arrancar limpio, no rompemos la Mesa: derivamos a humano
  }
}

// --- Pipeline principal: ingesta de un mensaje entrante ---
// input: { channel, payload }  (payload lo normaliza el canal a {external_id, from, text})
// return: { conversation_id, intent, confidence, routed: 'auto'|'hitl'|'kawa', reply?, account? }
export async function ingestMessage(system, { channel: channelSlug, payload = {} } = {}) {
  const { store } = system;
  const cfg = attentionConfig();
  const channel = getChannel(channelSlug);
  if (!channel) {
    throw new DomainError('E_CHANNEL_NOT_FOUND', `Canal ${channelSlug} inexistente`,
      'El canal indicado no esta registrado en la Mesa de Atencion.',
      'Use un canal de GET /admin/attention/status (channels).', 400);
  }
  const canonical = channel.normalize(payload);
  if (!canonical || !canonical.from || (!String(canonical.text).trim() && !canonical.audio)) {
    throw new DomainError('E_ATT_BAD_PAYLOAD', 'Mensaje entrante invalido',
      'El payload no trae remitente y texto (o audio) reconocibles.',
      'Envie al menos { from, text } o { from, audio_url|audio_base64 } (o los campos del canal).', 422);
  }
  // Multi-cuenta: de QUE cuenta nuestra llego el mensaje (por identity de destino o cuenta unica).
  const account = resolveAccountForInbound(store, channelSlug, payload);
  const contact = upsertContact(store, { channel: channelSlug, external_id: canonical.from, display: canonical.from_display });
  const conv = openConversation(store, contact, channelSlug, account);

  // Mensaje de AUDIO (nota de voz): se intenta TRANSCRIBIR antes de clasificar (STT credencial-
  // gated, domain/speech.js). Sin transcripcion posible (sin api_key, o Meta mando solo el media_id
  // sin binario descargado), el mensaje QUEDA TRAZADO igual (con el audio referenciado en refs) y
  // se deriva a un humano en vez de clasificar a ciegas -- fail-closed (SQ 0.3).
  let inboundText = canonical.text;
  let audioRefs = null;
  let sttFailed = false;
  const hadAudio = !!canonical.audio;
  if (canonical.audio) {
    audioRefs = { audio: { mime_type: canonical.audio.mime_type || null, url: canonical.audio.url || null, has_content: !!canonical.audio.base64 } };
    if (!inboundText.trim() && canonical.audio.base64) {
      try {
        const stt = await transcribeAudio({ audioBase64: canonical.audio.base64, mimeType: canonical.audio.mime_type });
        inboundText = stt.text;
        audioRefs.audio.transcribed = true;
        audioRefs.audio.stt_confidence = stt.confidence;
      } catch (e) {
        sttFailed = true;
        audioRefs.audio.transcribed = false;
        audioRefs.audio.stt_error = e.code || 'E_STT_FAILED';
      }
    } else if (!inboundText.trim()) {
      sttFailed = true; // sin base64 (ej. audio de Meta cuyo binario todavia no se descarga)
      audioRefs.audio.transcribed = false;
      audioRefs.audio.stt_error = 'E_STT_NO_CONTENT';
    }
  }
  logMessage(store, conv, { direction: 'in', text: inboundText || '[audio]', author: 'customer', refs: audioRefs });

  // AUD-FALT-03: emite el evento message_received al motor de sazanamis para que un flujo
  // configurado con trigger_type='message_received' pueda REACCIONAR (por ejemplo, continuar un
  // circuito tras la respuesta de una campana). Best-effort: si ningun sazanami esta escuchando,
  // emit() no hace nada (matched:0); un fallo en la automatizacion NO debe tumbar la ingesta del
  // mensaje (cero dano silencioso -- se loguea, no se traga, pero tampoco frena la Mesa).
  if (system.sazanami) {
    try {
      await system.sazanami.emit('message_received', {
        body: inboundText, message: inboundText, sender: canonical.from, from: canonical.from,
        channel: channelSlug, account_slug: account ? account.slug : null,
        conversation_id: conv.id, contact_id: contact.id, customer_id: conv.customer_id || null,
        entity: { channel: channelSlug, customer_id: conv.customer_id || null },
      });
    } catch (e) {
      logger.error('attention', 'fallo al emitir message_received', { message: e.message });
    }
  }

  // Gestion en curso: si el afiliado ya tiene una corrida abierta de la Mesa, se marca (para el
  // ruteo de continuidad + el indicador en la bandeja + no duplicar transacciones).
  const openMgmt = findOpenManagement(store, { customer_id: conv.customer_id, conversation_id: conv.id });
  const hasOpen = !!openMgmt;
  if (hasOpen !== !!conv.has_open_management || (openMgmt?.run_id || null) !== (conv.open_run_id || null)) {
    store.update('att_conversations', conv.id, { has_open_management: hasOpen, open_run_id: openMgmt?.run_id || null });
  }
  debugTrace(store, 'attention', 'inbound', { conversation_id: conv.id, channel: channelSlug, account: account ? account.slug : null, from: canonical.from, has_open_management: hasOpen });

  // Master switch OFF -> todo va a un humano.
  if (!cfg.auto_response) {
    escalateToHitl(system, store.get('att_conversations', conv.id), { reason: 'auto_response_off', text: inboundText, has_open_management: hasOpen });
    return { conversation_id: conv.id, intent: null, confidence: null, routed: 'hitl', account: account ? account.slug : null };
  }

  // Audio sin transcribir: no hay texto sobre el que clasificar -- deriva a un humano en vez de
  // adivinar (fail-closed). El mensaje ya quedo trazado arriba con su refs.audio.
  if (sttFailed) {
    escalateToHitl(system, store.get('att_conversations', conv.id), { reason: 'audio_not_transcribed', text: inboundText, has_open_management: hasOpen });
    return { conversation_id: conv.id, intent: null, confidence: null, routed: 'hitl', account: account ? account.slug : null };
  }

  const cls = await classifyIntent({ text: inboundText, brain: cfg.brain });
  store.update('att_conversations', conv.id, { last_intent: cls.intent, last_confidence: cls.confidence, updated_at: now() });
  const refreshed = store.get('att_conversations', conv.id);
  const facts = { confidence: cls.confidence, text: inboundText, has_open_management: hasOpen };

  // Baja confianza o pedido explicito de humano -> deriva (fail-closed).
  if (cls.intent === 'handoff' || cls.confidence < cfg.escalate_confidence) {
    escalateToHitl(system, refreshed, { reason: cls.intent === 'handoff' ? 'handoff' : 'low_confidence', intent: cls.intent, ...facts });
    return { conversation_id: conv.id, intent: cls.intent, confidence: cls.confidence, routed: 'hitl', account: account ? account.slug : null };
  }

  if (cls.intent === 'saludo') {
    const reply = 'Hola! Soy el asistente de la empresa. Puedo ayudarte con informacion de productos, precios y el estado de tu cuenta. En que te ayudo?';
    const voiceRefs = await attachVoice(cfg, hadAudio, reply, null);
    const sent = await autoReply(system, refreshed, reply, { intent: 'saludo', brain: cls.brain, refs: voiceRefs }, { intent: 'saludo', ...facts });
    if (!sent.ok) return { conversation_id: conv.id, intent: 'saludo', confidence: cls.confidence, routed: 'hitl', escalation_reason: 'auto_reply_failed', account: account ? account.slug : null };
    return { conversation_id: conv.id, intent: 'saludo', confidence: cls.confidence, routed: 'auto', reply, account: account ? account.slug : null };
  }

  if (cls.intent === 'info') {
    if (!cfg.auto_info) { escalateToHitl(system, refreshed, { reason: 'auto_info_off', intent: 'info', ...facts }); return { conversation_id: conv.id, intent: 'info', confidence: cls.confidence, routed: 'hitl', account: account ? account.slug : null }; }
    const composed = await composeInfoAnswer(system, inboundText, cls.brain);
    if (!composed) { escalateToHitl(system, refreshed, { reason: 'no_evidence', intent: 'info', ...facts }); return { conversation_id: conv.id, intent: 'info', confidence: cls.confidence, routed: 'hitl', account: account ? account.slug : null }; }
    const voiceRefs = await attachVoice(cfg, hadAudio, composed.answer, composed.refs);
    const sent = await autoReply(system, refreshed, composed.answer, { intent: 'info', brain: cls.brain, refs: voiceRefs }, { intent: 'info', ...facts });
    if (!sent.ok) return { conversation_id: conv.id, intent: 'info', confidence: cls.confidence, routed: 'hitl', escalation_reason: 'auto_reply_failed', account: account ? account.slug : null };
    return { conversation_id: conv.id, intent: 'info', confidence: cls.confidence, routed: 'auto', reply: composed.answer, refs: composed.refs, account: account ? account.slug : null };
  }

  if (cls.intent === 'cuenta') {
    if (!cfg.auto_account) { escalateToHitl(system, refreshed, { reason: 'account_needs_human', intent: 'cuenta', ...facts }); return { conversation_id: conv.id, intent: 'cuenta', confidence: cls.confidence, routed: 'hitl', account: account ? account.slug : null }; }
    const composed = await composeAccountAnswer(system, refreshed, inboundText, cls.brain);
    if (!composed) { escalateToHitl(system, refreshed, { reason: 'identity_unverified', intent: 'cuenta', ...facts }); return { conversation_id: conv.id, intent: 'cuenta', confidence: cls.confidence, routed: 'hitl', account: account ? account.slug : null }; }
    const voiceRefs = await attachVoice(cfg, hadAudio, composed.answer, null);
    const sent = await autoReply(system, refreshed, composed.answer, { intent: 'cuenta', brain: cls.brain, refs: voiceRefs }, { intent: 'cuenta', ...facts });
    if (!sent.ok) return { conversation_id: conv.id, intent: 'cuenta', confidence: cls.confidence, routed: 'hitl', escalation_reason: 'auto_reply_failed', account: account ? account.slug : null };
    return { conversation_id: conv.id, intent: 'cuenta', confidence: cls.confidence, routed: 'auto', reply: composed.answer, account: account ? account.slug : null };
  }

  if (cls.intent === 'transaccion') {
    if (!cfg.auto_transaction) { escalateToHitl(system, refreshed, { reason: 'transaction_needs_human', intent: 'transaccion', ...facts }); return { conversation_id: conv.id, intent: 'transaccion', confidence: cls.confidence, routed: 'hitl', account: account ? account.slug : null }; }
    // GESTION EN CURSO: no duplicar. Si el afiliado ya tiene una corrida abierta, se rutea la
    // continuidad a un humano y NO se dispara un kawa nuevo (evita transacciones dobles).
    if (hasOpen) {
      const reply = 'Ya tenes una gestion en curso; un asesor va a continuar con vos por este mismo canal.';
      escalateToHitl(system, refreshed, { reason: 'management_in_progress', intent: 'transaccion', suggested: reply, ...facts });
      return { conversation_id: conv.id, intent: 'transaccion', confidence: cls.confidence, routed: 'hitl', open_run_id: openMgmt.run_id, account: account ? account.slug : null };
    }
    const dispatched = await dispatchTransaction(system, refreshed, inboundText);
    if (!dispatched) { escalateToHitl(system, refreshed, { reason: 'kawa_dispatch_failed', intent: 'transaccion', ...facts }); return { conversation_id: conv.id, intent: 'transaccion', confidence: cls.confidence, routed: 'hitl', account: account ? account.slug : null }; }
    const reply = 'Recibimos tu solicitud y ya la estamos gestionando. Un asesor va a continuar con vos en breve.';
    // El kawa YA arranco (efecto real): si el envio de la confirmacion falla, autoReply deriva a
    // un humano igual, pero devolvemos el estado real (kawa despachado) en vez de fingir 'hitl' puro.
    const sent = await autoReply(system, refreshed, reply, { intent: 'transaccion', brain: cls.brain }, { intent: 'transaccion', suggested: reply, ...facts, has_open_management: true });
    if (!sent.ok) return { conversation_id: conv.id, intent: 'transaccion', confidence: cls.confidence, routed: 'kawa', escalation_reason: 'auto_reply_failed', ...dispatched, account: account ? account.slug : null };
    // Ademas dejamos la conversacion en la bandeja para el seguimiento humano del kawa.
    escalateToHitl(system, store.get('att_conversations', conv.id), { reason: 'transaction_in_progress', intent: 'transaccion', suggested: reply, ...facts, has_open_management: true });
    return { conversation_id: conv.id, intent: 'transaccion', confidence: cls.confidence, routed: 'kawa', reply, ...dispatched, account: account ? account.slug : null };
  }

  // fallback defensivo (no deberia caer aca)
  escalateToHitl(system, refreshed, { reason: 'unhandled_intent', intent: cls.intent, ...facts });
  return { conversation_id: conv.id, intent: cls.intent, confidence: cls.confidence, routed: 'hitl', account: account ? account.slug : null };
}

// Cuenta los mensajes ENTRANTES del cliente posteriores a la ULTIMA respuesta (agente o bot):
// los "no leidos" que aun esperan una respuesta humana. Es un indicador SIN estado por usuario:
// al responder, la conversacion pasa a 'attended' y el ultimo mensaje pasa a saliente -> el
// contador vuelve a 0 solo. Alimenta el badge de la bandeja + el aviso tipo WhatsApp (tono +
// parpadeo) cuando llega un mensaje nuevo. Espera los mensajes ordenados por id ascendente.
export function unreadFromMessages(messages) {
  let count = 0;
  for (let i = (messages || []).length - 1; i >= 0; i--) {
    if (messages[i].direction === 'out') break;       // llegamos a la ultima respuesta -> corte
    if (messages[i].author === 'customer') count++;   // mensaje del cliente sin responder
  }
  return count;
}

// Indexa TODOS los mensajes por conversacion, ordenados por id, en una sola pasada (evita un
// scan por conversacion al calcular el unread de la bandeja).
function messagesByConversation(store) {
  const map = new Map();
  for (const m of store.all('att_messages')) {
    let arr = map.get(m.conversation_id);
    if (!arr) { arr = []; map.set(m.conversation_id, arr); }
    arr.push(m);
  }
  for (const arr of map.values()) arr.sort((a, b) => a.id - b.id);
  return map;
}

// --- Bandeja HITL / consola de la Mesa ---
// Visibilidad: un SUPERVISOR (admin / Coordinador de Atencion / perfiles comerciales) ve TODA la
// bandeja. Un REP ve solo lo suyo: las conversaciones asignadas a EL (por user_id) + las sin
// asignar (para tomar de lo que el Coordinador aun no ruteo). El candado vive en el server.
export function listConversations(system, { status = null, profile = null, user_id = null, account = null, limit = 100 } = {}) {
  const { store } = system;
  let rows = store.all('att_conversations');
  if (status) rows = rows.filter((c) => c.status === status);
  if (account) rows = rows.filter((c) => c.account_slug === account);
  if (profile && !isSupervisor(profile)) {
    rows = rows.filter((c) => {
      const mine = user_id != null && c.assigned_user_id != null && String(c.assigned_user_id) === String(user_id);
      const unassigned = c.assigned_user_id == null;
      const myProfile = c.assigned_profile === profile;
      return mine || (unassigned && (myProfile || !c.assigned_profile));
    });
  }
  rows.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  const byConv = messagesByConversation(store);
  return rows.slice(0, limit).map((c) => {
    const msgs = byConv.get(c.id) || [];
    return {
      ...decorateConversation(store, c),
      unread: unreadFromMessages(msgs),
      has_campaign: msgs.some((m) => m.refs && m.refs.campaign_id != null),
      has_call: msgs.some((m) => m.refs && !Array.isArray(m.refs) && m.refs.call != null),
    };
  });
}

// Total de mensajes no leidos VISIBLES para el perfil/usuario (excluye las cerradas). Lo consume
// el badge del menu (aviso global tipo WhatsApp) sin traer toda la bandeja en cada poll.
export function unreadTotal(system, { profile = null, user_id = null } = {}) {
  return listConversations(system, { profile, user_id })
    .reduce((n, c) => n + (c.status === 'closed' ? 0 : (c.unread || 0)), 0);
}

// Adorna una conversacion con el nombre del REP asignado + el nombre del pool + la cuenta.
function decorateConversation(store, conv) {
  const rep = conv.assigned_user_id != null ? store.get('users', conv.assigned_user_id) : null;
  const pool = conv.pool_slug ? store.findOne('att_pools', (p) => p.slug === conv.pool_slug) : null;
  const acc = conv.account_slug ? store.findOne('att_accounts', (a) => a.slug === conv.account_slug) : null;
  return {
    ...conv,
    assigned_user_name: rep ? (rep.full_name || rep.username) : null,
    pool_name: pool ? pool.name : null,
    account_name: acc ? (acc.name || acc.slug) : (conv.account_slug || null),
  };
}

export function getConversation(system, id) {
  const { store } = system;
  const conv = store.get('att_conversations', Number(id));
  if (!conv) return null;
  const messages = store.find('att_messages', (m) => m.conversation_id === conv.id)
    .sort((a, b) => a.id - b.id);
  return { ...decorateConversation(store, conv), messages, unread: unreadFromMessages(messages) };
}

// Ruteo MANUAL: el Coordinador (o admin) reasigna una conversacion a un REP concreto. Deja la
// conversacion en la bandeja de ESE REP (status se mantiene salvo que estuviera cerrada).
export function assignConversation(system, id, { user_id = null, profile = null, actor = null } = {}) {
  const { store } = system;
  const conv = store.get('att_conversations', Number(id));
  if (!conv) throw new DomainError('E_ATT_NO_CONV', 'Conversacion inexistente', 'No existe esa conversacion.', 'Verifique el id.', 404);
  let repProfile = profile || null;
  if (user_id != null) {
    const rep = store.get('users', Number(user_id));
    if (!rep) throw new DomainError('E_ATT_NO_REP', 'REP inexistente', 'El usuario a asignar no existe.', 'Elija un REP de la lista.', 404);
    if (!repProfile) {
      const link = store.findOne('user_profiles', (up) => up.user_id === rep.id);
      const prof = link ? store.get('profiles', link.profile_id) : null;
      repProfile = prof ? prof.slug : 'rep_atencion';
    }
  }
  store.update('att_conversations', conv.id, {
    assigned_user_id: user_id != null ? Number(user_id) : null,
    assigned_profile: repProfile || conv.assigned_profile || 'rep_atencion',
    status: conv.status === 'closed' ? 'hitl' : conv.status,
    routed_by: actor?.profile || actor?.id || null,
    updated_at: now(),
  });
  debugTrace(store, 'attention', 'assign', { conversation_id: conv.id, user_id, profile: repProfile });
  return getConversation(system, conv.id);
}

// --- Historial de un afiliado (contacto) ---
// Lista los contactos (afiliados) que escribieron a la Mesa, con su cliente vinculado, cantidad
// de conversaciones y ultima actividad. Buscador por nombre / telefono / cliente.
export function listContacts(system, { q = null, limit = 100 } = {}) {
  const { store } = system;
  const needle = q ? String(q).toLowerCase() : null;
  const convs = store.all('att_conversations');
  let rows = store.all('att_contacts').map((c) => {
    const cust = c.customer_id != null ? store.get('crm_customers', c.customer_id) : null;
    const mine = convs.filter((v) => v.contact_id === c.id);
    const last = mine.reduce((acc, v) => (String(v.updated_at) > acc ? String(v.updated_at) : acc), '');
    return {
      id: c.id, channel: c.channel, external_id: c.external_id,
      display_name: c.display_name || c.external_id,
      customer_id: c.customer_id ?? null,
      customer_name: cust ? cust.name : null,
      conversation_count: mine.length,
      last_activity: last || c.created_at || null,
    };
  });
  if (needle) {
    rows = rows.filter((c) =>
      String(c.display_name).toLowerCase().includes(needle) ||
      String(c.external_id).toLowerCase().includes(needle) ||
      String(c.customer_name || '').toLowerCase().includes(needle));
  }
  rows.sort((a, b) => String(b.last_activity).localeCompare(String(a.last_activity)));
  return rows.slice(0, limit);
}

// Historial COMPLETO de mensajes de un afiliado, a traves de TODAS sus conversaciones, incluidos
// los respondidos por la IA (author='bot'). Ordenado cronologicamente. Es la vista de auditoria
// del afiliado: que pregunto, que le respondio el bot y que un agente.
export function contactHistory(system, contactId) {
  const { store } = system;
  const contact = store.get('att_contacts', Number(contactId));
  if (!contact) throw new DomainError('E_ATT_NO_CONTACT', 'Afiliado inexistente', 'No existe ese contacto.', 'Verifique el id.', 404);
  const cust = contact.customer_id != null ? store.get('crm_customers', contact.customer_id) : null;
  const convs = store.find('att_conversations', (v) => v.contact_id === contact.id)
    .sort((a, b) => a.id - b.id);
  const convIds = new Set(convs.map((v) => v.id));
  const messages = store.find('att_messages', (m) => convIds.has(m.conversation_id))
    .sort((a, b) => a.id - b.id);
  return {
    contact: {
      id: contact.id, channel: contact.channel, external_id: contact.external_id,
      display_name: contact.display_name || contact.external_id,
      customer_id: contact.customer_id ?? null, customer_name: cust ? cust.name : null,
    },
    conversations: convs.map((v) => decorateConversation(store, v)),
    messages,
    counts: {
      total: messages.length,
      by_ai: messages.filter((m) => m.author === 'bot').length,
      by_agent: messages.filter((m) => m.author === 'agent').length,
      by_customer: messages.filter((m) => m.author === 'customer').length,
    },
  };
}

// Un agente humano responde desde la Mesa: envia por el canal Y la cuenta de origen y marca
// 'attended'. Si el envio real falla (ej. WhatsApp fuera de la ventana de 24hs), el error se
// propaga y la conversacion NO se marca atendida -- no finge (SQ 0.3).
export async function replyFromAgent(system, id, text, { actor = null, sendCtx = {} } = {}) {
  const { store } = system;
  const conv = store.get('att_conversations', Number(id));
  if (!conv) throw new DomainError('E_ATT_NO_CONV', 'Conversacion inexistente', 'No existe esa conversacion.', 'Verifique el id.', 404);
  if (!String(text || '').trim()) throw new DomainError('E_ATT_EMPTY', 'Respuesta vacia', 'No se puede enviar una respuesta vacia.', 'Escriba el texto.', 422);
  await sendReply(system, conv, text, { author: 'agent', sendCtx });
  store.update('att_conversations', conv.id, { status: 'attended', attended_by: actor?.profile || actor?.id || null, updated_at: now() });
  return getConversation(system, conv.id);
}

export function closeConversation(system, id, { actor = null } = {}) {
  const { store } = system;
  const conv = store.get('att_conversations', Number(id));
  if (!conv) throw new DomainError('E_ATT_NO_CONV', 'Conversacion inexistente', 'No existe esa conversacion.', 'Verifique el id.', 404);
  store.update('att_conversations', conv.id, { status: 'closed', closed_by: actor?.profile || actor?.id || null, updated_at: now() });
  return store.get('att_conversations', conv.id);
}
