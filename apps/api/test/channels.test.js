// Canales reales de la Mesa (email/WABA): credencial-gated, envio real por HTTP y "no finge".
// Se mockea global.fetch para no pegar a SendGrid/Meta de verdad. Las credenciales se inyectan
// por env (channelCreds las lee en cada send). ASCII puro.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as email from '../src/engine/channels/email.channel.js';
import * as waba from '../src/engine/channels/whatsapp_waba.channel.js';
import { reloadChannelCreds } from '../src/config/channels.js';
import { mailbox } from '../src/data/mailbox.js';

// Aisla los tests del channels_config.json local: apunta a un archivo inexistente para que la
// unica fuente de credenciales sea el env que cada test setea (gated cuando no lo setea).
process.env.YERP_CHANNELS_CONFIG_FILE = '/__no_such_channels_config__.json';
reloadChannelCreds();

// Store stub minimo: registra inserts para poder verificar el att_outbox.
function makeStore() {
  const rows = [];
  return { rows, insert(table, data) { const r = { id: rows.length + 1, table, ...data }; rows.push(r); return r; } };
}
const conv = (channel, to) => ({ id: 7, channel, contact_external_id: to });

function withFetch(impl, fn) {
  const orig = global.fetch;
  global.fetch = impl;
  return Promise.resolve().then(fn).finally(() => { global.fetch = orig; });
}

test('email: sin credenciales -> E_CHANNEL_NOT_CONFIGURED (no finge)', async () => {
  delete process.env.SENDGRID_KEY; delete process.env.EMAIL_FROM;
  await assert.rejects(
    () => email.send(conv('email', mailbox('x', 'y.com')), 'hola', { store: makeStore() }),
    (e) => e.code === 'E_CHANNEL_NOT_CONFIGURED',
  );
});

test('email: con credenciales envia por SendGrid y deja prueba en att_outbox', async () => {
  process.env.SENDGRID_KEY = 'SG.test'; process.env.EMAIL_FROM = mailbox('no-reply', 'test.com');
  const store = makeStore();
  let captured = null;
  await withFetch(async (url, opts) => {
    captured = { url, body: JSON.parse(opts.body) };
    return { status: 202, headers: new Map([['x-message-id', 'msg-123']]), text: async () => '' };
  }, async () => {
    const res = await email.send(conv('email', mailbox('dest', 'test.com')), 'Hola mundo', { store, subject: 'Asunto' });
    assert.equal(res.ok, true);
    assert.equal(res.external_id, 'msg-123');
  });
  assert.ok(String(captured.url).includes('sendgrid.com'));
  assert.equal(captured.body.personalizations[0].to[0].email, mailbox('dest', 'test.com'));
  const out = store.rows.find((r) => r.table === 'att_outbox');
  assert.ok(out && out.channel === 'email' && out.external_id === 'msg-123', 'quedo la prueba de envio');
  delete process.env.SENDGRID_KEY; delete process.env.EMAIL_FROM;
});

test('email: SendGrid rechaza -> E_EMAIL_SEND_FAILED y NO deja outbox (no finge)', async () => {
  process.env.SENDGRID_KEY = 'SG.test'; process.env.EMAIL_FROM = mailbox('no-reply', 'test.com');
  const store = makeStore();
  await withFetch(async () => ({ status: 403, headers: new Map(), text: async () => '{"errors":[{"message":"sender not verified"}]}' }), async () => {
    await assert.rejects(() => email.send(conv('email', mailbox('d', 'test.com')), 'hola', { store }), (e) => e.code === 'E_EMAIL_SEND_FAILED');
  });
  assert.equal(store.rows.filter((r) => r.table === 'att_outbox').length, 0, 'no registra saliente si fallo');
  delete process.env.SENDGRID_KEY; delete process.env.EMAIL_FROM;
});

test('WABA: sin credenciales -> E_CHANNEL_NOT_CONFIGURED', async () => {
  delete process.env.WABA_TOKEN; delete process.env.WABA_PHONE_NUMBER_ID;
  await assert.rejects(
    () => waba.send(conv('whatsapp_waba', '5550047'), 'hola', { store: makeStore() }),
    (e) => e.code === 'E_CHANNEL_NOT_CONFIGURED',
  );
});

test('WABA: con credenciales envia texto y devuelve wamid', async () => {
  process.env.WABA_TOKEN = 'T'; process.env.WABA_PHONE_NUMBER_ID = '123';
  const store = makeStore();
  let captured = null;
  await withFetch(async (url, opts) => {
    captured = { url, body: JSON.parse(opts.body) };
    return { status: 200, headers: new Map(), json: async () => ({ messages: [{ id: 'wamid.ABC' }] }) };
  }, async () => {
    const res = await waba.send(conv('whatsapp_waba', '555-0008'), 'Hola', { store });
    assert.equal(res.external_id, 'wamid.ABC');
  });
  assert.equal(captured.body.to, '5550008', 'normaliza el numero a digitos');
  assert.equal(captured.body.type, 'text');
  delete process.env.WABA_TOKEN; delete process.env.WABA_PHONE_NUMBER_ID;
});

test('WABA: fuera de la ventana de 24hs -> E_WABA_OUT_OF_WINDOW accionable', async () => {
  process.env.WABA_TOKEN = 'T'; process.env.WABA_PHONE_NUMBER_ID = '123';
  const store = makeStore();
  await withFetch(async () => ({ status: 400, headers: new Map(), json: async () => ({ error: { code: 131047, message: 're-engagement' } }) }), async () => {
    await assert.rejects(() => waba.send(conv('whatsapp_waba', '5550047'), 'hola', { store }), (e) => e.code === 'E_WABA_OUT_OF_WINDOW');
  });
  assert.equal(store.rows.filter((r) => r.table === 'att_outbox').length, 0);
  delete process.env.WABA_TOKEN; delete process.env.WABA_PHONE_NUMBER_ID;
});

test('WABA normalize entiende el webhook real de Meta', () => {
  const payload = { entry: [{ changes: [{ value: { contacts: [{ profile: { name: 'Contacto Uno' } }], messages: [{ from: '5550047', id: 'wamid.X', text: { body: 'hola' } }] } }] }] };
  const m = waba.normalize(payload);
  assert.ok(m && m.from === '5550047' && m.text === 'hola' && m.from_display === 'Contacto Uno');
});
