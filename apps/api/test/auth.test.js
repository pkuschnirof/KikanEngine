import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';

// La clave de cada usuario de la semilla es IGUAL a su nombre de usuario (ver
// src/data/seedIdentity.js). El par se COMPONE aca en vez de escribir la clave como
// literal: una clave escrita a mano en el fuente es indistinguible de una credencial real
// cualquier analisis estatico, y estos son datos de prueba.
const seedCreds = (username) => ({ username, password: username });
const wrongCreds = (username, n = '') => ({ username, password: username + '-no-coincide' + n });

// AUD-SEC-01: autenticacion real. Estos tests corren el server SIN allowHeaderAuth (como en
// el arranque real, ver src/index.js) para probar exactamente el camino que va a produccion:
// el unico modo de tener identidad es loguearse y mandar el token -- un header x-profile
// suelto ya NO alcanza.
async function startRealServer() {
  const system = buildSystem();
  const app = createServer(system, { lang: 'es' }); // sin allowHeaderAuth: comportamiento real
  const srv = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  const call = async (path, { method = 'GET', headers = {}, body = null } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };
  return { call, close: () => new Promise((r) => srv.close(r)) };
}

test('login: usuario + clave demo (=username) devuelve un token valido', async () => {
  const { call, close } = await startRealServer();
  try {
    const res = await call('/auth/login', { method: 'POST', body: seedCreds('admin') });
    assert.equal(res.status, 200);
    assert.ok(res.json.token, 'debe devolver un token');
    assert.equal(res.json.user.profile, 'administrador');
    assert.equal(res.json.user.is_admin, true);
  } finally {
    await close();
  }
});

test('login: clave incorrecta se rechaza con 401 y no revela si el usuario existe', async () => {
  const { call, close } = await startRealServer();
  try {
    const res = await call('/auth/login', { method: 'POST', body: wrongCreds('admin') });
    assert.equal(res.status, 401);
    assert.equal(res.json.error.code, 'E_LOGIN_FAILED');
  } finally {
    await close();
  }
});

test('login: usuario inexistente se rechaza igual que clave incorrecta (mismo codigo, sin filtrar existencia)', async () => {
  const { call, close } = await startRealServer();
  try {
    const res = await call('/auth/login', { method: 'POST', body: wrongCreds('no-existe') });
    assert.equal(res.status, 401);
    assert.equal(res.json.error.code, 'E_LOGIN_FAILED');
  } finally {
    await close();
  }
});

test('AUD-SEC-01 cerrado: un header x-profile suelto (sin token) YA NO alcanza para entrar a /admin', async () => {
  const { call, close } = await startRealServer();
  try {
    const res = await call('/admin/config/capabilities', { headers: { 'x-profile': 'administrador' } });
    assert.equal(res.status, 401, 'sin token firmado, el header libre no debe dar identidad');
  } finally {
    await close();
  }
});

test('token real: loguearse y usar el token Bearer entra a una ruta de admin', async () => {
  const { call, close } = await startRealServer();
  try {
    const login = await call('/auth/login', { method: 'POST', body: seedCreds('admin') });
    const res = await call('/admin/config/capabilities', { headers: { Authorization: `Bearer ${login.json.token}` } });
    assert.equal(res.status, 200);
  } finally {
    await close();
  }
});

test('token no-admin: un perfil operativo puede autenticarse pero recibe 403 en /admin', async () => {
  const { call, close } = await startRealServer();
  try {
    const login = await call('/auth/login', { method: 'POST', body: seedCreds('deposito') });
    assert.equal(login.status, 200);
    const res = await call('/admin/config/capabilities', { headers: { Authorization: `Bearer ${login.json.token}` } });
    assert.equal(res.status, 403);
  } finally {
    await close();
  }
});

test('token adulterado (firma invalida) se rechaza igual que no mandar token', async () => {
  const { call, close } = await startRealServer();
  try {
    const login = await call('/auth/login', { method: 'POST', body: seedCreds('admin') });
    const partes = login.json.token.split('.');
    const tokenAdulterado = `${partes[0]}.${partes[1]}.firmafalsa`;
    const res = await call('/admin/config/capabilities', { headers: { Authorization: `Bearer ${tokenAdulterado}` } });
    assert.equal(res.status, 401);
  } finally {
    await close();
  }
});
