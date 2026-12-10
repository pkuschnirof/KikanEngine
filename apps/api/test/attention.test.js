import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { heuristicClassify, brainStatus } from '../src/domain/brain.js';
import { setAttentionConfig, reloadAttentionConfig } from '../src/config/attention.js';

// Aisla los tests de la politica REAL de un despliegue local (definitions/attention_config.json
// puede traer brain/auto_* distintos del default si un admin los cambio en su maquina).
process.env.YERP_ATTENTION_CONFIG_FILE = '/__no_such_attention_config__.json';
reloadAttentionConfig();

// Mesa de Atencion omnicanal: artefacto ad-hoc (NO un kawa por mensaje) que integra canales
// IN/OUT + multibrain + BD/RAG + cola HITL. Se asevera por HTTP contra el servidor real + el
// estado del store: cada ingesta clasifica, aplica la POLITICA y AUTO-RESPONDE (deja saliente en
// att_outbox -- no finge) o DERIVA a un humano (conversacion 'hitl'). Fail-closed (SQ 0.3).
async function startTestServer() {
  const system = buildSystem({ seedDemo: true });
  const app = createServer(system, { lang: 'es', allowHeaderAuth: true });
  const srv = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  const call = async (path, { method = 'GET', profile = null, userId = null, body = null } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(profile ? { 'x-profile': profile } : {}),
        ...(userId != null ? { 'x-user-id': String(userId) } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };
  const outbox = () => system.store.all('att_outbox');
  const userId = (username) => { const u = system.store.findOne('users', (x) => x.username === username); return u ? u.id : null; };
  return { system, call, outbox, userId, close: () => new Promise((r) => srv.close(r)) };
}

// --- Clasificador heuristico (unit): determinista, no inventa ---
test('brain heuristico: mapea consultas a intencion accionable + confianza', () => {
  assert.equal(heuristicClassify('quiero hablar con una persona').intent, 'handoff');
  assert.equal(heuristicClassify('quiero comprar 10 cajas').intent, 'transaccion');
  assert.equal(heuristicClassify('donde esta mi pedido').intent, 'cuenta');
  assert.equal(heuristicClassify('que precio tiene el producto').intent, 'info');
  assert.equal(heuristicClassify('hola buenas').intent, 'saludo');
  // Sin senal reconocida -> handoff con confianza 0 (fail-closed).
  const none = heuristicClassify('xkjqz zzz');
  assert.equal(none.intent, 'handoff');
  assert.equal(none.confidence, 0);
});

test('estado: el heuristico siempre listo y sin motores externos cableados', () => {
  const st = brainStatus();
  assert.equal(st.default, 'heuristico');
  assert.equal(st.heuristico.configured, true);
  // Esta build no trae ningun motor externo cableado: la lista viene vacia y todo
  // resuelve con el clasificador deterministico, que no requiere credenciales.
  assert.deepEqual(st.providers, []);
});

// --- INBOUND: auto-respuesta informativa (RAG) deja saliente real ---
test('inbound info: auto-responde por RAG y deja el saliente en att_outbox', async () => {
  const t = await startTestServer();
  try {
    const before = t.outbox().length;
    const res = await t.call('/attention/inbound', { method: 'POST', profile: 'administrador', body: { channel: 'simulacion', from: '5550045', text: 'hola, que producto es la locion de lavanda?' } });
    assert.equal(res.status, 200);
    assert.equal(res.json.intent, 'info');
    assert.equal(res.json.routed, 'auto');
    assert.ok(res.json.reply && res.json.reply.length > 0, 'debe traer una respuesta');
    assert.ok(Array.isArray(res.json.refs) && res.json.refs.length > 0, 'debe citar fuentes RAG');
    // El saliente se envio DE VERDAD por el canal (no finge): quedo en att_outbox.
    assert.equal(t.outbox().length, before + 1);
    // La conversacion quedo registrada con el mensaje IN + el OUT.
    const conv = await t.call(`/attention/conversations/${res.json.conversation_id}`, { profile: 'coordinador_comercial' });
    assert.equal(conv.status, 200);
    assert.equal(conv.json.messages.length, 2);
    assert.equal(conv.json.messages[0].direction, 'in');
    assert.equal(conv.json.messages[1].direction, 'out');
  } finally { await t.close(); }
});

// --- INBOUND: pedido explicito de humano -> deriva a HITL (no auto-responde) ---
test('inbound handoff: deriva a la cola HITL (conversacion hitl, sin saliente)', async () => {
  const t = await startTestServer();
  try {
    const before = t.outbox().length;
    const res = await t.call('/attention/inbound', { method: 'POST', profile: 'administrador', body: { channel: 'simulacion', from: '5550050', text: 'necesito hablar con un asesor humano urgente' } });
    assert.equal(res.status, 200);
    assert.equal(res.json.routed, 'hitl');
    assert.equal(t.outbox().length, before, 'no debe enviar respuesta automatica');
    const conv = await t.call(`/attention/conversations/${res.json.conversation_id}`, { profile: 'coordinador_comercial' });
    assert.equal(conv.json.status, 'hitl');
    assert.ok(conv.json.assigned_profile, 'queda asignada a un perfil resolutor');
  } finally { await t.close(); }
});

// --- INBOUND: el canal de la auto-respuesta falla (sin credenciales) -> deriva, no rompe ---
// Regresion (hallado en carga multicanal): antes de este fix, un intent de alta confianza en un
// canal credencial-gated (whatsapp_waba/email sin config) propagaba el error de sendReply, dejaba
// la conversacion 'open' SIN respuesta ni escalamiento, y el llamador recibia un 500/422 crudo.
test('inbound saludo por whatsapp SIN credenciales: no rompe, deriva a HITL (cero dano silencioso)', async () => {
  const t = await startTestServer();
  try {
    const before = t.outbox().length;
    const res = await t.call('/attention/inbound', { method: 'POST', profile: 'administrador', body: { channel: 'whatsapp_waba', from: '5550049', text: 'hola buenas' } });
    assert.equal(res.status, 200, 'no debe propagar un 500/422 crudo al llamador');
    assert.equal(res.json.intent, 'saludo');
    assert.equal(res.json.routed, 'hitl');
    assert.equal(res.json.escalation_reason, 'auto_reply_failed');
    assert.equal(t.outbox().length, before, 'el envio fallido no deja saliente');
    const conv = await t.call(`/attention/conversations/${res.json.conversation_id}`, { profile: 'coordinador_comercial' });
    assert.equal(conv.json.status, 'hitl');
    assert.equal(conv.json.escalation_reason, 'auto_reply_failed');
    // El mensaje entrante del cliente NO se pierde: queda logueado esperando a un humano.
    assert.equal(conv.json.messages.length, 1);
    assert.equal(conv.json.messages[0].direction, 'in');
  } finally { await t.close(); }
});

// --- INBOUND: baja confianza -> deriva (fail-closed) ---
test('inbound baja confianza: sin senal reconocida deriva a un humano', async () => {
  const t = await startTestServer();
  try {
    const res = await t.call('/attention/inbound', { method: 'POST', profile: 'administrador', body: { channel: 'simulacion', from: '5550051', text: 'zzz qwx nada' } });
    assert.equal(res.json.routed, 'hitl');
  } finally { await t.close(); }
});

// --- INBOUND transaccion: dispara el kawa REAL (Venta) y acusa al cliente ---
test('inbound transaccion: dispara el kawa (Venta) y crea una corrida real', async () => {
  const t = await startTestServer();
  try {
    const runsBefore = t.system.store.find('pipeline_runs', (r) => r.pipeline_slug === 'venta').length;
    const res = await t.call('/attention/inbound', { method: 'POST', profile: 'administrador', body: { channel: 'simulacion', from: '5550052', text: 'quiero comprar 10 cajas de locion, hacer un pedido' } });
    assert.equal(res.json.intent, 'transaccion');
    assert.equal(res.json.routed, 'kawa');
    assert.equal(res.json.kawa, 'venta');
    assert.ok(res.json.run_id, 'la corrida existe (no finge)');
    const runsAfter = t.system.store.find('pipeline_runs', (r) => r.pipeline_slug === 'venta').length;
    assert.equal(runsAfter, runsBefore + 1);
  } finally { await t.close(); }
});

// --- POLITICA configurable: apagar auto_info hace que una consulta info derive ---
test('config: apagar auto_info deriva las consultas informativas (admin gate)', async () => {
  const t = await startTestServer();
  try {
    // Un no-admin no puede tocar la politica (candado en el server).
    const denied = await t.call('/admin/attention/config', { method: 'PUT', profile: 'encargado_deposito', body: { auto_info: false } });
    assert.equal(denied.status, 403);
    // El admin la apaga.
    const upd = await t.call('/admin/attention/config', { method: 'PUT', profile: 'administrador', body: { auto_info: false } });
    assert.equal(upd.status, 200);
    assert.equal(upd.json.auto_info, false);
    // Ahora una consulta info se DERIVA en vez de auto-responder.
    const res = await t.call('/attention/inbound', { method: 'POST', profile: 'administrador', body: { channel: 'simulacion', from: '5550043', text: 'que precio tiene el catalogo de productos?' } });
    assert.equal(res.json.intent, 'info');
    assert.equal(res.json.routed, 'hitl');
  } finally {
    setAttentionConfig({ auto_info: true }); // restaurar el singleton para no filtrar a otros tests
    await t.close();
  }
});

// --- STATUS (admin): cerebros + canales + politica ---
test('status: lista cerebros multibrain y canales de mensajeria (externos gated)', async () => {
  const t = await startTestServer();
  try {
    const denied = await t.call('/admin/attention/status', { profile: 'encargado_fabrica' });
    assert.equal(denied.status, 403);
    const st = await t.call('/admin/attention/status', { profile: 'administrador' });
    assert.equal(st.status, 200);
    assert.ok(st.json.brains && st.json.channels && st.json.config);
    const chans = st.json.channels;
    const sim = chans.find((c) => c.slug === 'simulacion');
    assert.ok(sim && sim.configured === true, 'la simulacion esta lista (sin credenciales)');
    // email y WABA son canales REALES credencial-gated: declarados y requires_credentials=true.
    // Su `configured` depende de si hay credenciales locales (channels_config.json), por eso NO se
    // asevera true/false aca (seria dependiente del entorno). Solo que existen y son gated.
    const waba = chans.find((c) => c.slug === 'whatsapp_waba');
    assert.ok(waba && waba.requires_credentials === true, 'WABA declarado como canal credencial-gated');
    const email = chans.find((c) => c.slug === 'email');
    assert.ok(email && email.requires_credentials === true, 'email declarado como canal credencial-gated');
    // instagram/messenger siguen siendo cascaron puro: gated y NUNCA configurados.
    for (const slug of ['instagram', 'messenger']) {
      const c = chans.find((x) => x.slug === slug);
      assert.ok(c && c.requires_credentials === true && c.configured === false, `canal ${slug} gated no configurado`);
    }
  } finally { await t.close(); }
});

// --- Agente HITL responde desde la bandeja: envia por el canal + marca atendida ---
test('agente responde desde la Mesa: envia por el canal de origen y marca atendida', async () => {
  const t = await startTestServer();
  try {
    const inb = await t.call('/attention/inbound', { method: 'POST', profile: 'administrador', body: { channel: 'simulacion', from: '5550041', text: 'hola necesito un asesor' } });
    const id = inb.json.conversation_id;
    const before = t.outbox().length;
    const rep = await t.call(`/attention/conversations/${id}/reply`, { method: 'POST', profile: 'coordinador_comercial', body: { text: 'Hola! Soy Ana, ya te ayudo.' } });
    assert.equal(rep.status, 200);
    assert.equal(rep.json.status, 'attended');
    assert.equal(t.outbox().length, before + 1, 'el saliente del agente se envio por el canal');
    const last = rep.json.messages[rep.json.messages.length - 1];
    assert.equal(last.author, 'agent');
    assert.equal(last.direction, 'out');
    // Respuesta vacia -> rechazada.
    const empty = await t.call(`/attention/conversations/${id}/reply`, { method: 'POST', profile: 'coordinador_comercial', body: { text: '   ' } });
    assert.equal(empty.status, 422);
  } finally { await t.close(); }
});

// --- Perfiles de la Mesa: REP y Coordinador de Atencion sembrados ---
test('identidad: perfiles REP y Coordinador de Atencion existen con sus usuarios', async () => {
  const t = await startTestServer();
  try {
    const rep = t.system.store.findOne('profiles', (p) => p.slug === 'rep_atencion');
    const coord = t.system.store.findOne('profiles', (p) => p.slug === 'coordinador_atencion');
    assert.ok(rep && coord, 'ambos perfiles sembrados');
    // Dos REPs comparten el perfil -> cada uno con su cartera.
    assert.ok(t.userId('rep1') && t.userId('rep2') && t.userId('coordatencion'), 'usuarios sembrados');
    const reps = await t.call('/attention/pools', { profile: 'coordinador_atencion' });
    assert.equal(reps.status, 200);
    assert.ok(reps.json.meta.reps.length >= 2, 'lista de REPs disponibles para rutear');
  } finally { await t.close(); }
});

// --- Ruteo por POOL: una conversacion de un cliente con cartera cae en el REP dueno ---
test('ruteo por pool: la conversacion se asigna al REP de la cartera del cliente', async () => {
  const t = await startTestServer();
  try {
    // CLI-001 (Farmacia del Sol) tiene telefono propio y cartera cartera_norte -> rep1.
    const res = await t.call('/attention/inbound', { method: 'POST', profile: 'administrador', body: { channel: 'simulacion', from: '555-0011', text: 'necesito hablar con un asesor humano' } });
    assert.equal(res.json.routed, 'hitl');
    const conv = await t.call(`/attention/conversations/${res.json.conversation_id}`, { profile: 'coordinador_atencion' });
    assert.equal(conv.json.assigned_user_id, t.userId('rep1'), 'ruteada al REP de la cartera');
    assert.equal(conv.json.assigned_profile, 'rep_atencion');
    assert.equal(conv.json.pool_slug, 'cartera_norte');

    // rep1 (dueno de la cartera) la VE; rep2 (otro REP) NO la ve. El candado vive en el server.
    const seenByRep1 = await t.call('/attention/conversations', { profile: 'rep_atencion', userId: t.userId('rep1') });
    assert.ok(seenByRep1.json.data.some((c) => c.id === res.json.conversation_id), 'rep1 la ve');
    const seenByRep2 = await t.call('/attention/conversations', { profile: 'rep_atencion', userId: t.userId('rep2') });
    assert.ok(!seenByRep2.json.data.some((c) => c.id === res.json.conversation_id), 'rep2 NO la ve');
    // El Coordinador (supervisor) ve toda la bandeja.
    const seenByCoord = await t.call('/attention/conversations', { profile: 'coordinador_atencion', userId: t.userId('coordatencion') });
    assert.ok(seenByCoord.json.data.some((c) => c.id === res.json.conversation_id), 'el coordinador la ve');
  } finally { await t.close(); }
});

// --- Ruteo MANUAL: el Coordinador reasigna una conversacion a otro REP ---
test('ruteo manual: el Coordinador reasigna la conversacion a otro REP', async () => {
  const t = await startTestServer();
  try {
    const res = await t.call('/attention/inbound', { method: 'POST', profile: 'administrador', body: { channel: 'simulacion', from: '555-0011', text: 'quiero hablar con una persona' } });
    const id = res.json.conversation_id;
    // Estaba en rep1 (cartera). El Coordinador la manda a rep2.
    const asg = await t.call(`/attention/conversations/${id}/assign`, { method: 'POST', profile: 'coordinador_atencion', userId: t.userId('coordatencion'), body: { user_id: t.userId('rep2') } });
    assert.equal(asg.status, 200);
    assert.equal(asg.json.assigned_user_id, t.userId('rep2'));
    // Ahora la ve rep2, no rep1.
    const rep2 = await t.call('/attention/conversations', { profile: 'rep_atencion', userId: t.userId('rep2') });
    assert.ok(rep2.json.data.some((c) => c.id === id), 'rep2 ahora la ve');
    const rep1 = await t.call('/attention/conversations', { profile: 'rep_atencion', userId: t.userId('rep1') });
    assert.ok(!rep1.json.data.some((c) => c.id === id), 'rep1 ya no la ve');
  } finally { await t.close(); }
});

// --- Historial del afiliado: incluye lo respondido por la IA (bot) ---
test('historial de afiliado: agrega todos los mensajes, incluidos los del bot (IA)', async () => {
  const t = await startTestServer();
  try {
    const from = '555-0011';
    // Una consulta informativa: el bot auto-responde (deja un mensaje IA en el hilo).
    await t.call('/attention/inbound', { method: 'POST', profile: 'administrador', body: { channel: 'simulacion', from, text: 'que producto es la locion de lavanda?' } });
    // El contacto aparece en la lista de afiliados.
    const contacts = await t.call('/attention/contacts', { profile: 'coordinador_atencion' });
    assert.equal(contacts.status, 200);
    const contact = contacts.json.data.find((c) => c.external_id === from);
    assert.ok(contact, 'el afiliado figura en la lista');
    assert.equal(contact.customer_name, 'Farmacia del Sol', 'vinculado a su cliente');
    // El historial trae el mensaje del cliente + la respuesta del bot (IA).
    const hist = await t.call(`/attention/contacts/${contact.id}/history`, { profile: 'coordinador_atencion' });
    assert.equal(hist.status, 200);
    assert.ok(hist.json.counts.total >= 2, 'incluye entrada + respuesta');
    assert.ok(hist.json.counts.by_ai >= 1, 'incluye al menos una respuesta de la IA');
    assert.ok(hist.json.messages.some((m) => m.author === 'bot'), 'el hilo trae mensajes del bot');
  } finally { await t.close(); }
});

// --- No leidos (aviso tipo WhatsApp): cuenta los entrantes sin responder; el agente los limpia ---
test('unread: cuenta los mensajes del cliente sin responder y se limpia al responder', async () => {
  const t = await startTestServer();
  try {
    const from = '5550035';
    // Un pedido de humano deja la conversacion en hitl con 1 mensaje del cliente sin responder.
    const inb = await t.call('/attention/inbound', { method: 'POST', profile: 'administrador', body: { channel: 'simulacion', from, text: 'quiero hablar con una persona' } });
    const id = inb.json.conversation_id;
    let conv = await t.call(`/attention/conversations/${id}`, { profile: 'coordinador_comercial' });
    assert.equal(conv.json.unread, 1, 'un entrante sin responder = 1 no leido');

    // La bandeja trae el unread por conversacion + el total liviano lo refleja.
    const list = await t.call('/attention/conversations', { profile: 'coordinador_comercial' });
    assert.equal(list.json.data.find((c) => c.id === id).unread, 1);
    const total1 = await t.call('/attention/unread', { profile: 'coordinador_comercial' });
    assert.equal(total1.status, 200);
    assert.ok(total1.json.total >= 1, 'el total global cuenta el no leido');

    // Un segundo mensaje del cliente (misma conversacion, sin respuesta aun) -> 2 no leidos.
    await t.call('/attention/inbound', { method: 'POST', profile: 'administrador', body: { channel: 'simulacion', from, text: 'sigo esperando, alguien me atiende?' } });
    conv = await t.call(`/attention/conversations/${id}`, { profile: 'coordinador_comercial' });
    assert.equal(conv.json.unread, 2, 'dos entrantes sin responder = 2');

    // El agente responde -> el saliente corta la racha -> vuelve a 0 (se "leyo").
    await t.call(`/attention/conversations/${id}/reply`, { method: 'POST', profile: 'coordinador_comercial', body: { text: 'Hola, ya te ayudo!' } });
    conv = await t.call(`/attention/conversations/${id}`, { profile: 'coordinador_comercial' });
    assert.equal(conv.json.unread, 0, 'al responder, el contador vuelve a 0');
  } finally { await t.close(); }
});

// --- Payload invalido: no se puede ingestar sin remitente/texto ---
test('inbound invalido: sin remitente/texto -> 422 accionable', async () => {
  const t = await startTestServer();
  try {
    const res = await t.call('/attention/inbound', { method: 'POST', profile: 'administrador', body: { channel: 'simulacion', from: '', text: '' } });
    assert.equal(res.status, 422);
    assert.equal(res.json.error.code, 'E_ATT_BAD_PAYLOAD');
  } finally { await t.close(); }
});

// --- Mensajes de AUDIO (nota de voz): fail-closed sin transporte de STT configurado
// en el entorno de test) -- el mensaje queda TRAZADO igual (refs.audio) y deriva a un humano en
// vez de clasificar a ciegas. Con contenido pero sin api_key, no finge una transcripcion. ---
test('inbound de audio: sin STT configurado, queda trazado y deriva a un humano (fail-closed)', async () => {
  const t = await startTestServer();
  try {
    const res = await t.call('/attention/inbound', {
      method: 'POST', profile: 'administrador',
      body: { channel: 'simulacion', payload: { from: '5550039', audio_base64: 'ZmFrZS1hdWRpby1ieXRlcw==', mime_type: 'audio/ogg' } },
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.routed, 'hitl');
    assert.equal(res.json.intent, null, 'sin transcripcion no se clasifica a ciegas');
    const conv = await t.call(`/attention/conversations/${res.json.conversation_id}`, { profile: 'coordinador_comercial' });
    assert.equal(conv.json.status, 'hitl');
    assert.equal(conv.json.escalation_reason, 'audio_not_transcribed');
    const inbound = conv.json.messages.find((m) => m.direction === 'in');
    assert.ok(inbound.refs && inbound.refs.audio, 'el mensaje de audio queda trazado con su refs.audio');
    assert.equal(inbound.refs.audio.transcribed, false);
    assert.equal(inbound.refs.audio.mime_type, 'audio/ogg');
  } finally { await t.close(); }
});

// --- Un audio SIN contenido (solo audio_url, ej. media de Meta sin descargar) tampoco se puede
// transcribir hoy -- mismo criterio fail-closed, con su propio codigo de motivo. ---
test('inbound de audio sin contenido descargable: deriva igual, sin inventar transcripcion', async () => {
  const t = await startTestServer();
  try {
    const res = await t.call('/attention/inbound', {
      method: 'POST', profile: 'administrador',
      body: { channel: 'whatsapp_waba', payload: { from: '5550034', audio_url: 'https://graph.facebook.com/v21.0/media-id-123' } },
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.routed, 'hitl');
    const conv = await t.call(`/attention/conversations/${res.json.conversation_id}`, { profile: 'coordinador_comercial' });
    const inbound = conv.json.messages.find((m) => m.direction === 'in');
    assert.equal(inbound.refs.audio.stt_error, 'E_STT_NO_CONTENT');
  } finally { await t.close(); }
});
