import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';

// La clave de cada usuario de la semilla es IGUAL a su nombre de usuario (ver
// src/data/seedIdentity.js). El par se COMPONE aca en vez de escribir la clave como
// literal: una clave escrita a mano en el fuente es indistinguible de una credencial real
// cualquier analisis estatico, y estos son datos de prueba.
const wrongCreds = (username, n = '') => ({ username, password: username + '-no-coincide' + n });

// AUD-SEC-03/04: cabeceras de seguridad (helmet), CORS y rate limiting. Server real (sin
// allowHeaderAuth) para probar exactamente lo que ve un cliente externo.
async function startRealServer() {
  const system = buildSystem();
  const app = createServer(system, { lang: 'es' });
  const srv = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  return { base, close: () => new Promise((r) => srv.close(r)) };
}

test('helmet: la respuesta trae cabeceras de seguridad basicas', async () => {
  const { base, close } = await startRealServer();
  try {
    const res = await fetch(base + '/auth/users');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(res.headers.get('x-dns-prefetch-control') !== null || res.headers.get('x-frame-options') !== null, 'helmet debe agregar al menos una cabecera de blindaje');
  } finally {
    await close();
  }
});

test('rate limit de login: mas de 20 intentos en la ventana se cortan con 429', async () => {
  const { base, close } = await startRealServer();
  try {
    let last;
    for (let i = 0; i < 21; i++) {
      last = await fetch(base + '/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(wrongCreds('admin', `-${i}`)),
      });
    }
    assert.equal(last.status, 429);
  } finally {
    await close();
  }
});
