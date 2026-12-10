import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import {
  loadInstanceProfile,
  instanceDescriptor,
  instanceCapabilities,
  moduleEnabled,
  INSTANCES_DIR,
} from '../src/config/instance.js';

// Perfil de instancia (Etapa 1 framework ERP/CRM): una instancia por cliente, mismo
// codigo, distinta config. Se verifica el loader (fail-closed) y la superficie REST v1
// de descubrimiento pegando por HTTP contra el servicio real (patron de external.test.js).
async function startTestServer(instance = null) {
  const system = buildSystem(instance ? { instance } : {});
  const app = createServer(system, { lang: 'es', allowHeaderAuth: true });
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  const call = async (path, { method = 'GET', profile = null, apiKey = null, body = null } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(profile ? { 'x-profile': profile } : {}),
        ...(apiKey ? { 'x-api-key': apiKey } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };
  return { system, call, close: () => new Promise((r) => srv.close(r)) };
}

async function mintKey(call) {
  const res = await call('/admin/api-keys', { method: 'POST', profile: 'administrador', body: { label: 'Integracion instancia' } });
  assert.equal(res.status, 201, 'admin debe poder crear una api_key');
  return res.json.key;
}

const BA = loadInstanceProfile({ path: join(INSTANCES_DIR, 'demo_erp.json') });
const DEMO = loadInstanceProfile({ path: join(INSTANCES_DIR, 'demo_crm.json') });

test('loader: perfil default (desarrollo) resuelve vertical both / entorno uat / modulos base', () => {
  const def = loadInstanceProfile();
  assert.equal(def.client_slug, 'default');
  assert.equal(def.vertical, 'both');
  assert.equal(def.environment, 'uat');
  assert.ok(def.enabled_modules.includes('sistema'));
  assert.ok(Object.isFrozen(def), 'el perfil resuelto es inmutable');
});

test('loader: perfil demo_erp = ERP prd; demo_crm = CRM uat (mismo codigo, distinta config)', () => {
  assert.equal(BA.client_slug, 'demo_erp');
  assert.equal(BA.vertical, 'erp');
  assert.equal(BA.environment, 'prd');
  assert.ok(moduleEnabled(BA, 'stock') && moduleEnabled(BA, 'fabricacion'));
  assert.ok(!moduleEnabled(BA, 'mensajeria'), 'el ERP no habilita mensajeria');
  assert.equal(BA.brand.name, 'Demo ERP');

  assert.equal(DEMO.client_slug, 'demo_crm');
  assert.equal(DEMO.vertical, 'crm');
  assert.equal(DEMO.environment, 'uat');
  assert.ok(moduleEnabled(DEMO, 'mensajeria'));
  assert.ok(!moduleEnabled(DEMO, 'stock'), 'el CRM no habilita stock');
});

test('loader: un perfil NOMBRADO inexistente FALLA (cero dano silencioso, no cae al default)', () => {
  assert.throws(
    () => loadInstanceProfile({ profile: 'cliente_que_no_existe_zzz' }),
    (e) => e.code === 'E_INSTANCE_PROFILE_NOT_FOUND',
    'un perfil nombrado que no se puede leer debe romper el arranque, no degradar en silencio',
  );
});

test('descriptor + capabilities: contrato publico refleja modulos y recursos del vertical', () => {
  const d = instanceDescriptor(BA);
  assert.equal(d.client, 'demo_erp');
  assert.equal(d.vertical, 'erp');
  assert.equal(d.api, 'v1');
  assert.equal(d.brand.name, 'Demo ERP');

  const cap = instanceCapabilities(BA);
  assert.ok(cap.resources.includes('/products') && cap.resources.includes('/stock'), 'stock expone /products y /stock');
  assert.ok(cap.resources.includes('/runs'), 'fabricacion expone /runs');
  assert.ok(cap.modules.includes('sistema'));
});

test('REST v1: /instance y /capabilities exigen api_key (401 sin clave)', async () => {
  const { call, close } = await startTestServer(BA);
  try {
    const noKey = await call('/v1/instance');
    assert.equal(noKey.status, 401);
    assert.equal(noKey.json.error.code, 'E_NO_API_KEY');
    const noKeyCap = await call('/v1/capabilities');
    assert.equal(noKeyCap.status, 401);
  } finally {
    await close();
  }
});

test('REST v1: con clave, /instance describe al cliente y /health trae vertical/entorno', async () => {
  const { call, close } = await startTestServer(BA);
  try {
    const key = await mintKey(call);

    const inst = await call('/v1/instance', { apiKey: key });
    assert.equal(inst.status, 200);
    assert.equal(inst.json.client, 'demo_erp');
    assert.equal(inst.json.vertical, 'erp');
    assert.equal(inst.json.environment, 'prd');
    assert.ok(inst.json.modules.includes('fabricacion'));

    const health = await call('/v1/health', { apiKey: key });
    assert.equal(health.status, 200);
    assert.equal(health.json.client, 'demo_erp');
    assert.equal(health.json.vertical, 'erp');
    assert.equal(health.json.environment, 'prd');

    const cap = await call('/v1/capabilities', { apiKey: key });
    assert.equal(cap.status, 200);
    assert.ok(cap.json.resources.includes('/products'));
    assert.ok(!cap.json.resources.includes('/mensajeria'), 'una instancia ERP no anuncia recursos de mensajeria');
  } finally {
    await close();
  }
});

test('REST v1: una instancia CRM (demo_crm) anuncia otro vertical con la MISMA base de codigo', async () => {
  const { call, close } = await startTestServer(DEMO);
  try {
    const key = await mintKey(call);
    const inst = await call('/v1/instance', { apiKey: key });
    assert.equal(inst.status, 200);
    assert.equal(inst.json.client, 'demo_crm');
    assert.equal(inst.json.vertical, 'crm');
    assert.ok(inst.json.modules.includes('mensajeria'));
    assert.ok(!inst.json.modules.includes('stock'));
  } finally {
    await close();
  }
});
