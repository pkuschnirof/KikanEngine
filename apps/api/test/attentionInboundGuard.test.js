import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { reloadAttentionConfig } from '../src/config/attention.js';

// La clave de cada usuario de la semilla es IGUAL a su nombre de usuario (ver
// src/data/seedIdentity.js). El par se COMPONE aca en vez de escribir la clave como
// literal: una clave escrita a mano en el fuente es indistinguible de una credencial real
// cualquier analisis estatico, y estos son datos de prueba.
const seedCreds = (username) => ({ username, password: username });

// Aisla los tests de la politica REAL de un despliegue local (ver attention.test.js).
process.env.YERP_ATTENTION_CONFIG_FILE = '/__no_such_attention_config__.json';
reloadAttentionConfig();

// AUD-SEC-02: la puerta de entrada de mensajes de la Mesa (POST /attention/inbound) estaba
// TOTALMENTE abierta -- cualquiera en la red podia inyectar "un mensaje de un cliente". Este
// test corre el server REAL (sin allowHeaderAuth) para probar exactamente lo que ve un
// atacante anonimo: sin sesion, la puerta debe estar cerrada.
async function startRealServer() {
  const system = buildSystem({ seedDemo: true });
  const app = createServer(system, { lang: 'es' });
  const srv = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  const call = async (path, { method = 'GET', headers = {}, body = null } = {}) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };
  return { call, close: () => new Promise((r) => srv.close(r)) };
}

test('AUD-SEC-02 cerrado: sin sesion, /attention/inbound rechaza con 401 (antes aceptaba cualquier request anonimo)', async () => {
  const { call, close } = await startRealServer();
  try {
    const res = await call('/attention/inbound', { method: 'POST', body: { channel: 'simulacion', from: '15555550zzz', text: 'quiero comprar 10 cajas' } });
    assert.equal(res.status, 401);
    assert.equal(res.json.error.code, 'E_NO_PROFILE');
  } finally {
    await close();
  }
});

test('con sesion valida (token real de login), /attention/inbound funciona', async () => {
  const { call, close } = await startRealServer();
  try {
    const login = await call('/auth/login', { method: 'POST', body: seedCreds('coordatencion') });
    assert.equal(login.status, 200);
    const res = await call('/attention/inbound', {
      method: 'POST',
      headers: { Authorization: `Bearer ${login.json.token}` },
      body: { channel: 'simulacion', from: '15555550demo', text: 'hola, que producto es la locion de lavanda?' },
    });
    assert.equal(res.status, 200);
  } finally {
    await close();
  }
});
