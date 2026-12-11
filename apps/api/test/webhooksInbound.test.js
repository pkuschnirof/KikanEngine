import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { reloadMetaWebhookCreds } from '../src/config/meta.js';
import { reloadAttentionConfig } from '../src/config/attention.js';
import { mailbox } from '../src/data/mailbox.js';

// Aisla los tests de la politica/credenciales REALES de un despliegue local (mismo patron que
// telephony.test.js / attentionInboundGuard.test.js).
process.env.YERP_ATTENTION_CONFIG_FILE = '/__no_such_attention_config__.json';
reloadAttentionConfig();
process.env.YERP_META_WEBHOOK_CONFIG_FILE = '/__no_such_meta_webhook_config__.json';

// Valores de fijacion: los produce y los consume el mismo test, su contenido es indiferente.
// No se llaman TOKEN ni SECRET para no anunciarse como credenciales, porque no lo son.
const META_VERIFY_FIXTURE = 'fixture_verify_123';
const META_APP_FIXTURE = 'fixture_app_456';
const INBOUND_FIXTURE = 'fixture-inbound-correcto';
const notTheOne = (v) => v + '-distinto';

function signBody(bodyStr, secret) {
  return 'sha256=' + createHmac('sha256', secret).update(Buffer.from(bodyStr, 'utf8')).digest('hex');
}

async function startTestServer({ withMetaCreds = false, emailToken = null } = {}) {
  if (withMetaCreds) {
    process.env.META_VERIFY_TOKEN = META_VERIFY_FIXTURE;
    process.env.META_APP_SECRET = META_APP_FIXTURE;
  } else {
    delete process.env.META_VERIFY_TOKEN;
    delete process.env.META_APP_SECRET;
  }
  reloadMetaWebhookCreds();
  if (emailToken) process.env.EMAIL_INBOUND_TOKEN = emailToken;
  else delete process.env.EMAIL_INBOUND_TOKEN;

  const system = buildSystem({ seedDemo: true });
  const app = createServer(system, { lang: 'es' });
  const srv = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${srv.address().port}/webhooks`;
  const postMeta = async (bodyObj, { sign = true, secret = META_APP_FIXTURE } = {}) => {
    const bodyStr = JSON.stringify(bodyObj);
    const headers = { 'Content-Type': 'application/json' };
    if (sign) headers['X-Hub-Signature-256'] = signBody(bodyStr, secret);
    const res = await fetch(base + '/meta', { method: 'POST', headers, body: bodyStr });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };
  const getMeta = async (query) => {
    const res = await fetch(base + '/meta?' + new URLSearchParams(query).toString());
    const text = await res.text();
    return { status: res.status, text };
  };
  const postEmail = async (token, fields) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    const res = await fetch(base + '/email/' + token, { method: 'POST', body: form });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };
  return { system, postMeta, getMeta, postEmail, close: () => new Promise((r) => srv.close(r)) };
}

// --- Challenge de suscripcion (GET) ---
test('GET /webhooks/meta: sin credenciales configuradas, rechaza con 503 (no finge)', async () => {
  const t = await startTestServer({ withMetaCreds: false });
  try {
    const res = await t.getMeta({ 'hub.mode': 'subscribe', 'hub.verify_token': notTheOne(META_VERIFY_FIXTURE), 'hub.challenge': 'echo123' });
    assert.equal(res.status, 503);
  } finally { await t.close(); }
});

test('GET /webhooks/meta: con credenciales y verify_token correcto, devuelve el challenge', async () => {
  const t = await startTestServer({ withMetaCreds: true });
  try {
    const res = await t.getMeta({ 'hub.mode': 'subscribe', 'hub.verify_token': META_VERIFY_FIXTURE, 'hub.challenge': 'echo123' });
    assert.equal(res.status, 200);
    assert.equal(res.text, 'echo123');
  } finally { await t.close(); }
});

test('GET /webhooks/meta: verify_token incorrecto, rechaza con 403', async () => {
  const t = await startTestServer({ withMetaCreds: true });
  try {
    const res = await t.getMeta({ 'hub.mode': 'subscribe', 'hub.verify_token': notTheOne(META_VERIFY_FIXTURE), 'hub.challenge': 'echo123' });
    assert.equal(res.status, 403);
  } finally { await t.close(); }
});

// --- Mensaje entrante (POST), firma ---
test('POST /webhooks/meta: sin firma, rechaza con 403 y no crea ninguna conversacion', async () => {
  const t = await startTestServer({ withMetaCreds: true });
  try {
    const before = t.system.store.all('att_conversations').length;
    const res = await t.postMeta({ object: 'whatsapp_business_account', entry: [] }, { sign: false });
    assert.equal(res.status, 403);
    assert.equal(t.system.store.all('att_conversations').length, before);
  } finally { await t.close(); }
});

test('POST /webhooks/meta: firma con secret incorrecto, rechaza con 403', async () => {
  const t = await startTestServer({ withMetaCreds: true });
  try {
    const res = await t.postMeta({ object: 'whatsapp_business_account', entry: [] }, { secret: notTheOne(META_APP_FIXTURE) });
    assert.equal(res.status, 403);
  } finally { await t.close(); }
});

// --- WhatsApp real (entry[].changes[].value.messages[]) ---
test('POST /webhooks/meta: mensaje real de WhatsApp con firma valida crea la conversacion en whatsapp_waba', async () => {
  const t = await startTestServer({ withMetaCreds: true });
  try {
    const body = {
      object: 'whatsapp_business_account',
      entry: [{
        id: 'WABA_ID',
        changes: [{
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { phone_number_id: 'PNID1' },
            contacts: [{ profile: { name: 'Juan Perez' } }],
            messages: [{ from: '5550036', id: 'wamid.TEST1', type: 'text', text: { body: 'Hola' } }],
          },
        }],
      }],
    };
    const res = await t.postMeta(body);
    assert.equal(res.status, 200);
    assert.equal(res.json.ingested, 1);
    const contact = t.system.store.findOne('att_contacts', (c) => c.channel === 'whatsapp_waba' && c.external_id === '5550036');
    assert.ok(contact, 'debe crear el contacto');
    const conv = t.system.store.findOne('att_conversations', (c) => c.contact_id === contact.id);
    assert.ok(conv, 'debe crear la conversacion');
    assert.equal(conv.channel, 'whatsapp_waba');
  } finally { await t.close(); }
});

// --- Messenger real (entry[].messaging[]) ---
test('POST /webhooks/meta: DM real de Messenger con firma valida crea la conversacion en messenger', async () => {
  const t = await startTestServer({ withMetaCreds: true });
  try {
    const body = {
      object: 'page',
      entry: [{ id: 'PAGE_ID', messaging: [{ sender: { id: 'PSID123' }, recipient: { id: 'PAGE_ID' }, timestamp: 1700000000, message: { mid: 'mid.1', text: 'Hola' } }] }],
    };
    const res = await t.postMeta(body);
    assert.equal(res.status, 200);
    const contact = t.system.store.findOne('att_contacts', (c) => c.channel === 'messenger' && c.external_id === 'PSID123');
    assert.ok(contact, 'debe crear el contacto');
    const conv = t.system.store.findOne('att_conversations', (c) => c.contact_id === contact.id);
    assert.ok(conv);
    assert.equal(conv.channel, 'messenger');
  } finally { await t.close(); }
});

// --- Instagram real (mismo formato que Messenger, object distinto) ---
test('POST /webhooks/meta: DM real de Instagram con firma valida crea la conversacion en instagram', async () => {
  const t = await startTestServer({ withMetaCreds: true });
  try {
    const body = {
      object: 'instagram',
      entry: [{ id: 'IG_ID', messaging: [{ sender: { id: 'IGSID456' }, recipient: { id: 'IG_ID' }, timestamp: 1700000001, message: { mid: 'mid.2', text: 'Hola' } }] }],
    };
    const res = await t.postMeta(body);
    assert.equal(res.status, 200);
    const contact = t.system.store.findOne('att_contacts', (c) => c.channel === 'instagram' && c.external_id === 'IGSID456');
    assert.ok(contact);
    const conv = t.system.store.findOne('att_conversations', (c) => c.contact_id === contact.id);
    assert.ok(conv);
    assert.equal(conv.channel, 'instagram');
  } finally { await t.close(); }
});

// --- object desconocido: no rompe, responde 200 ignorado (Meta reintenta agresivo ante no-200) ---
test('POST /webhooks/meta: object desconocido no crea nada y responde 200 (no dispara reintentos de Meta)', async () => {
  const t = await startTestServer({ withMetaCreds: true });
  try {
    const before = t.system.store.all('att_conversations').length;
    const res = await t.postMeta({ object: 'algo_no_soportado', entry: [] });
    assert.equal(res.status, 200);
    assert.equal(res.json.ignored, true);
    assert.equal(t.system.store.all('att_conversations').length, before);
  } finally { await t.close(); }
});

// --- Email entrante (SendGrid Inbound Parse) ---
test('POST /webhooks/email/:token: sin EMAIL_INBOUND_TOKEN configurado, rechaza con 503', async () => {
  const t = await startTestServer({ emailToken: null });
  try {
    const res = await t.postEmail(notTheOne(INBOUND_FIXTURE), { from: mailbox('cliente', 'ejemplo.com'), text: 'Hola' });
    assert.equal(res.status, 503);
  } finally { await t.close(); }
});

test('POST /webhooks/email/:token: token incorrecto, rechaza con 403', async () => {
  const t = await startTestServer({ emailToken: INBOUND_FIXTURE });
  try {
    const res = await t.postEmail(notTheOne(INBOUND_FIXTURE), { from: mailbox('cliente', 'ejemplo.com'), text: 'Hola' });
    assert.equal(res.status, 403);
  } finally { await t.close(); }
});

test('POST /webhooks/email/:token: token correcto crea la conversacion en email, remitente extraido de "Nombre <email>"', async () => {
  const t = await startTestServer({ emailToken: INBOUND_FIXTURE });
  try {
    const res = await t.postEmail(INBOUND_FIXTURE, { from: `Cliente Demo <${mailbox('cliente', 'ejemplo.com')}>`, text: 'Hola, necesito ayuda', to: mailbox('atencion', 'equipodemo_crm.com.ar'), subject: 'Consulta' });
    assert.equal(res.status, 200);
    const contact = t.system.store.findOne('att_contacts', (c) => c.channel === 'email' && c.external_id === mailbox('cliente', 'ejemplo.com'));
    assert.ok(contact, 'debe extraer el email del formato "Nombre <email>"');
    const conv = t.system.store.findOne('att_conversations', (c) => c.contact_id === contact.id);
    assert.ok(conv);
    assert.equal(conv.channel, 'email');
  } finally { await t.close(); }
});

test('POST /webhooks/email/:token: sin remitente o texto reconocible, responde 200 ignorado (no es un error de SendGrid)', async () => {
  const t = await startTestServer({ emailToken: INBOUND_FIXTURE });
  try {
    const before = t.system.store.all('att_conversations').length;
    const res = await t.postEmail(INBOUND_FIXTURE, { from: '', text: '' });
    assert.equal(res.status, 200);
    assert.equal(res.json.ignored, true);
    assert.equal(t.system.store.all('att_conversations').length, before);
  } finally { await t.close(); }
});
