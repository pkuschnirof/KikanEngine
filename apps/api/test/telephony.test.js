import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { verifyTwilioSignature } from '../src/engine/media/twilioVoice.js';
import { handleStatusCallback } from '../src/domain/telephony.js';
import { reloadTelephonyCreds } from '../src/config/telephony.js';
import { reloadAttentionConfig, setAttentionConfig } from '../src/config/attention.js';

// Aisla los tests de la politica/credenciales REALES de un despliegue local.
process.env.YERP_ATTENTION_CONFIG_FILE = '/__no_such_attention_config__.json';
reloadAttentionConfig();
process.env.YERP_TELEPHONY_CONFIG_FILE = '/__no_such_telephony_config__.json';

const TEST_SID = 'ACtest0000000000000000000000000';
// Valor de fijacion para firmar y verificar: lo usan los dos lados del mismo test, asi que
// su contenido es indiferente. No se llama TOKEN para no anunciarse como credencial.
const TWILIO_FIXTURE = 'fixture_1234567890';

// Misma formula que engine/media/twilioVoice.js (documentada por Twilio): la usamos aca para
// FIRMAR peticiones de prueba, tal como lo haria Twilio de verdad contra nuestro webhook.
function signParams(url, params, authToken) {
  const sorted = Object.keys(params).sort();
  let data = url;
  for (const k of sorted) data += k + String(params[k] ?? '');
  return createHmac('sha1', authToken).update(Buffer.from(data, 'utf8')).digest('base64');
}

async function startTestServer({ withTwilioCreds = false } = {}) {
  if (withTwilioCreds) {
    process.env.TWILIO_ACCOUNT_SID = TEST_SID;
    process.env.TWILIO_AUTH_TOKEN = TWILIO_FIXTURE;
    process.env.TWILIO_PHONE_NUMBER = '+5550033';
  } else {
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_PHONE_NUMBER;
  }
  reloadTelephonyCreds();
  const system = buildSystem({ seedDemo: true });
  const app = createServer(system, { lang: 'es', allowHeaderAuth: true });
  const srv = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  const callJson = async (path, { method = 'GET', profile = null, body = null } = {}) => {
    const res = await fetch(base + '/api' + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(profile ? { 'x-profile': profile } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };
  const callWebhook = async (path, params, { sign = true } = {}) => {
    const url = base + '/api/telephony' + path;
    const body = new URLSearchParams(params).toString();
    const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
    if (sign) headers['X-Twilio-Signature'] = signParams(url, params, TWILIO_FIXTURE);
    const res = await fetch(url, { method: 'POST', headers, body });
    const text = await res.text();
    return { status: res.status, text };
  };
  return { system, callJson, callWebhook, close: () => new Promise((r) => srv.close(r)) };
}

// --- Firma de Twilio (unit, sin servidor) ---
test('verifyTwilioSignature: valida HMAC-SHA1 correcto, rechaza firma o token distinto', () => {
  const url = 'https://example.com/api/telephony/voice/inbound';
  const params = { CallSid: 'CA123', From: '+5550024', To: '+5550033' };
  const sig = signParams(url, params, TWILIO_FIXTURE);
  assert.equal(verifyTwilioSignature({ url, params, signature: sig, authToken: TWILIO_FIXTURE }), true);
  assert.equal(verifyTwilioSignature({ url, params, signature: 'firma-invalida-cualquiera', authToken: TWILIO_FIXTURE }), false);
  assert.equal(verifyTwilioSignature({ url, params, signature: sig, authToken: TWILIO_FIXTURE + '-distinto' }), false);
  assert.equal(verifyTwilioSignature({ url, params, signature: '', authToken: TWILIO_FIXTURE }), false);
});

// --- Webhook: fail-closed sin credenciales / con firma invalida ---
test('webhook de voz: sin credenciales Twilio configuradas, rechaza con TwiML de servicio no configurado', async () => {
  const t = await startTestServer({ withTwilioCreds: false });
  try {
    const res = await t.callWebhook('/voice/inbound', { CallSid: 'CA1', From: '+5550024', To: '+5550033' }, { sign: false });
    assert.equal(res.status, 503);
    assert.match(res.text, /no esta configurado/);
  } finally { await t.close(); }
});

test('webhook de voz: credenciales configuradas pero firma invalida, rechaza (no procesa la llamada)', async () => {
  const t = await startTestServer({ withTwilioCreds: true });
  try {
    const before = t.system.store.all('att_conversations').length;
    const res = await t.callWebhook('/voice/inbound', { CallSid: 'CA2', From: '+5550019', To: '+5550033' }, { sign: false });
    assert.equal(res.status, 403);
    assert.equal(t.system.store.all('att_conversations').length, before, 'una firma invalida no debe crear ninguna conversacion');
  } finally { await t.close(); }
});

// --- Webhook: llamada entrante real (firmada) arma el IVR ---
test('webhook de voz: llamada entrante con firma valida arma el IVR (aviso + Gather) y crea la conversacion', async () => {
  const t = await startTestServer({ withTwilioCreds: true });
  try {
    const res = await t.callWebhook('/voice/inbound', { CallSid: 'CA3', From: '+5550020', To: '+5550033' });
    assert.equal(res.status, 200);
    assert.match(res.text, /<Gather/);
    assert.match(res.text, /grabada/);
    const contact = t.system.store.findOne('att_contacts', (c) => c.channel === 'telephony' && c.external_id === '+5550020');
    assert.ok(contact, 'debe crear el contacto');
    const conv = t.system.store.findOne('att_conversations', (c) => c.contact_id === contact.id);
    assert.ok(conv, 'debe crear la conversacion');
    assert.equal(conv.channel, 'telephony');
  } finally { await t.close(); }
});

// --- simulate-call: circuito completo sin Twilio real ---
test('simulate-call: marcar 0 deriva directo a un humano (handoff), sin pasar por la IA', async () => {
  const t = await startTestServer();
  try {
    const res = await t.callJson('/admin/attention/telephony/simulate-call', { method: 'POST', profile: 'administrador', body: { from: '+5550028', turns: [{ digits: '0' }] } });
    assert.equal(res.status, 200);
    const conv = t.system.store.get('att_conversations', res.json.conversation_id);
    assert.equal(conv.status, 'hitl');
    assert.equal(conv.escalation_reason, 'telephony_handoff');
  } finally { await t.close(); }
});

test('simulate-call: consulta informativa reconocida responde con IA fundada en el RAG', async () => {
  const t = await startTestServer();
  try {
    const res = await t.callJson('/admin/attention/telephony/simulate-call', { method: 'POST', profile: 'administrador', body: { from: '+5550032', turns: [{ speech: 'que producto es la locion de lavanda?' }] } });
    assert.equal(res.status, 200);
    const conv = t.system.store.get('att_conversations', res.json.conversation_id);
    const messages = t.system.store.find('att_messages', (m) => m.conversation_id === conv.id);
    const botAnswer = messages.find((m) => m.author === 'bot' && m.refs && Array.isArray(m.refs.sources) && m.refs.sources.length > 0);
    assert.ok(botAnswer, 'debe responder citando fuentes del RAG');
  } finally { await t.close(); }
});

test('simulate-call: baja confianza / sin senal reconocible deriva a un humano (fail-closed)', async () => {
  const t = await startTestServer();
  try {
    const res = await t.callJson('/admin/attention/telephony/simulate-call', { method: 'POST', profile: 'administrador', body: { from: '+5550029', turns: [{ speech: 'zzz qwx nada reconocible' }] } });
    assert.equal(res.status, 200);
    const conv = t.system.store.get('att_conversations', res.json.conversation_id);
    assert.equal(conv.status, 'hitl');
  } finally { await t.close(); }
});

test('simulate-call: la transcripcion final de la grabacion queda trazada con chip de origen "llamada"', async () => {
  const t = await startTestServer();
  try {
    const res = await t.callJson('/admin/attention/telephony/simulate-call', {
      method: 'POST', profile: 'administrador',
      body: { from: '+5550027', turns: [{ digits: '0' }], final_transcript: 'Quiero renovar mi membresia para el 2027' },
    });
    assert.equal(res.status, 200);
    const detail = await t.callJson(`/attention/conversations/${res.json.conversation_id}`, { profile: 'coordinador_atencion' });
    const finalMsg = detail.json.messages.find((m) => m.text === 'Quiero renovar mi membresia para el 2027');
    assert.ok(finalMsg, 'la transcripcion final queda en el hilo');
    assert.equal(finalMsg.refs.call.origin, 'llamada');

    const list = await t.callJson('/attention/conversations?status=hitl', { profile: 'coordinador_atencion' });
    const row = list.json.data.find((c) => c.id === res.json.conversation_id);
    assert.ok(row, 'la conversacion aparece en la bandeja');
    assert.equal(row.has_call, true, 'el chip de origen llamada queda visible en la lista');
  } finally { await t.close(); }
});

// --- Transferencia en vivo (<Dial> a un asesor real) ---
test('transferencia en vivo: el REP resuelto por pool con telefono cargado atiende la llamada en vivo', async () => {
  const t = await startTestServer({ withTwilioCreds: true });
  try {
    const rep1 = t.system.store.findOne('users', (u) => u.username === 'rep1');
    t.system.store.update('users', rep1.id, { phone_number: '+5550030' });
    // CLI-001 (Farmacia del Sol) esta en cartera_norte -> rep1 (seedCatalog.js). El match
    // contacto<->cliente es por telefono EXACTO (upsertContact), por eso "from" es ese mismo valor.
    const res = await t.callJson('/admin/attention/telephony/simulate-call', {
      method: 'POST', profile: 'administrador',
      body: { from: '555-0011', turns: [{ digits: '0', dial_outcome: 'completed' }] },
    });
    assert.equal(res.status, 200);
    const dialTurn = res.json.steps.find((s) => s.step === 'gather_1');
    assert.match(dialTurn.twiml, /<Dial/);
    assert.match(dialTurn.twiml, /<Number>\+5550030<\/Number>/);
    const dialStatusTurn = res.json.steps.find((s) => s.step === 'dial_status_1');
    assert.ok(dialStatusTurn, 'debe simular el desenlace del <Dial>');
    assert.match(dialStatusTurn.twiml, /<Hangup\/>/);
    assert.doesNotMatch(dialStatusTurn.twiml, /<Record/);
    const conv = t.system.store.get('att_conversations', res.json.conversation_id);
    assert.equal(conv.assigned_user_id, rep1.id, 'debe rutear a rep1 por la cartera del cliente');
    assert.equal(conv.status, 'attended', 'la llamada atendida en vivo cierra como atendida, no queda esperando en la bandeja HITL');
    const messages = t.system.store.find('att_messages', (m) => m.conversation_id === conv.id);
    const agentMsg = messages.find((m) => m.author === 'agent');
    assert.ok(agentMsg, 'debe dejar trazado que un agente atendio en vivo');
    assert.equal(agentMsg.refs.call.live_transfer.status, 'completed');
  } finally { await t.close(); }
});

test('transferencia en vivo: si el asesor no atiende, cae al camino historico (graba y deriva)', async () => {
  const t = await startTestServer({ withTwilioCreds: true });
  try {
    const rep1 = t.system.store.findOne('users', (u) => u.username === 'rep1');
    t.system.store.update('users', rep1.id, { phone_number: '+5550030' });
    const res = await t.callJson('/admin/attention/telephony/simulate-call', {
      method: 'POST', profile: 'administrador',
      body: { from: '555-0011', turns: [{ digits: '0', dial_outcome: 'no-answer' }] },
    });
    assert.equal(res.status, 200);
    const dialStatusTurn = res.json.steps.find((s) => s.step === 'dial_status_1');
    assert.match(dialStatusTurn.twiml, /<Record/);
    const conv = t.system.store.get('att_conversations', res.json.conversation_id);
    assert.equal(conv.status, 'hitl', 'sin respuesta del asesor, sigue el camino historico (bandeja HITL)');
  } finally { await t.close(); }
});

test('transferencia en vivo: el REP resuelto por pool SIN telefono cargado sigue el camino historico', async () => {
  const t = await startTestServer({ withTwilioCreds: true });
  try {
    // CLI-002 (Distribuidora Mayorista Norte) -> cartera_sur -> rep2, sin telefono cargado.
    const res = await t.callJson('/admin/attention/telephony/simulate-call', {
      method: 'POST', profile: 'administrador',
      body: { from: '555-0014', turns: [{ digits: '0' }] },
    });
    assert.equal(res.status, 200);
    const gatherTurn = res.json.steps.find((s) => s.step === 'gather_1');
    assert.doesNotMatch(gatherTurn.twiml, /<Dial/);
    assert.match(gatherTurn.twiml, /<Record/);
    const rep2 = t.system.store.findOne('users', (u) => u.username === 'rep2');
    const conv = t.system.store.get('att_conversations', res.json.conversation_id);
    assert.equal(conv.assigned_user_id, rep2.id, 'igual rutea a rep2 por la cartera (solo no marca en vivo)');
    assert.equal(conv.status, 'hitl');
  } finally { await t.close(); }
});

test('transferencia en vivo: con la politica apagada, no intenta el <Dial> aunque el REP tenga telefono', async () => {
  const t = await startTestServer({ withTwilioCreds: true });
  try {
    const rep1 = t.system.store.findOne('users', (u) => u.username === 'rep1');
    t.system.store.update('users', rep1.id, { phone_number: '+5550030' });
    setAttentionConfig({ telephony_live_transfer: false });
    const res = await t.callJson('/admin/attention/telephony/simulate-call', {
      method: 'POST', profile: 'administrador',
      body: { from: '555-0011', turns: [{ digits: '0' }] },
    });
    assert.equal(res.status, 200);
    const gatherTurn = res.json.steps.find((s) => s.step === 'gather_1');
    assert.doesNotMatch(gatherTurn.twiml, /<Dial/);
    assert.match(gatherTurn.twiml, /<Record/);
  } finally {
    setAttentionConfig({ telephony_live_transfer: true });
    await t.close();
  }
});

// --- Responder por texto a una conversacion de voz: rechazado, no finge ---
test('responder por texto a una conversacion de telefonia: rechazado (es un canal de voz, la llamada ya termino)', async () => {
  const t = await startTestServer();
  try {
    const sim = await t.callJson('/admin/attention/telephony/simulate-call', { method: 'POST', profile: 'administrador', body: { from: '+5550021', turns: [{ digits: '0' }] } });
    const res = await t.callJson(`/attention/conversations/${sim.json.conversation_id}/reply`, { method: 'POST', profile: 'coordinador_atencion', body: { text: 'hola' } });
    assert.equal(res.status, 409);
    assert.equal(res.json.error.code, 'E_TELEPHONY_NO_TEXT_REPLY');
  } finally { await t.close(); }
});

// --- Grabacion + transcripcion post-llamada (credencial-gated: sin creds no descarga nada real) ---
test('handleStatusCallback: sin credenciales de Twilio, no descarga la grabacion pero deja trazado que llego', async () => {
  const t = await startTestServer({ withTwilioCreds: false });
  try {
    const sim = await t.callJson('/admin/attention/telephony/simulate-call', { method: 'POST', profile: 'administrador', body: { from: '+5550031', turns: [] } });
    const out = await handleStatusCallback(t.system, {
      CallSid: 'CA-status-1', From: '+5550031', To: null, CallStatus: 'completed',
      RecordingUrl: 'https://api.twilio.com/2010-04-01/Accounts/AC/Recordings/RE1', RecordingSid: 'RE1', RecordingDuration: '12',
    });
    assert.equal(out.ok, true);
    assert.equal(out.conversation_id, sim.json.conversation_id);
    const messages = t.system.store.find('att_messages', (m) => m.conversation_id === out.conversation_id);
    const recMsg = messages.find((m) => m.refs && m.refs.call && m.refs.call.recording_url);
    assert.ok(recMsg, 'debe dejar trazada la referencia a la grabacion');
    assert.equal(recMsg.refs.call.stt_error, 'E_TELEPHONY_NOT_CONFIGURED');
    assert.equal(recMsg.text, '[grabacion sin transcribir]');
    const conv = t.system.store.get('att_conversations', out.conversation_id);
    assert.equal(conv.status, 'hitl', 'igual queda en la bandeja de un humano para seguimiento');
  } finally { await t.close(); }
});

// --- Estado admin: telefonia aparece en /admin/attention/status ---
test('estado de la Mesa: telefonia se reporta gated sin credenciales y OK con ellas', async () => {
  const gated = await startTestServer({ withTwilioCreds: false });
  try {
    const res = await gated.callJson('/admin/attention/status', { profile: 'administrador' });
    assert.equal(res.json.telephony.configured, false);
  } finally { await gated.close(); }

  const ready = await startTestServer({ withTwilioCreds: true });
  try {
    const res = await ready.callJson('/admin/attention/status', { profile: 'administrador' });
    assert.equal(res.json.telephony.configured, true);
    assert.equal(res.json.telephony.phone_number, '+5550033');
  } finally { await ready.close(); }
});
