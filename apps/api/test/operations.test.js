import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';

// Tests de las rutas de OPERACION (compras, impacto de receta, aprobaciones,
// inventario). Pegan contra el servidor real por HTTP, igual que catalog.test.js.
async function startTestServer() {
  const system = buildSystem({ seedDemo: true });
  const app = createServer(system, { lang: 'es', allowHeaderAuth: true });
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  const call = async (path, { method = 'GET', profile = null, body = null } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(profile ? { 'x-profile': profile } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };
  return { system, call, close: () => new Promise((r) => srv.close(r)) };
}

test('GET /purchase-planning: proyeccion sobre insumos con historial; anonimo 401', async () => {
  const { call, close } = await startTestServer();
  try {
    const anon = await call('/purchase-planning');
    assert.equal(anon.status, 401);

    const res = await call('/purchase-planning?month=8', { profile: 'gerente_planta' });
    assert.equal(res.status, 200);
    assert.equal(res.json.params.month, 8);
    // Solo insumos con historial de consumo (FRASCO-500, AGUA-DEST, ESENCIA-LAV).
    const codes = res.json.suggestions.map((s) => s.code);
    assert.ok(codes.includes('FRASCO-500'), 'debe proyectar el frasco');
    const frasco = res.json.suggestions.find((s) => s.code === 'FRASCO-500');
    assert.ok(frasco.projected > 0, 'la proyeccion estacional del frasco es > 0');
    assert.equal(frasco.on_hand, 5000, 'onHand = saldo de deposito del ledger');
    // No proyecta productos terminados (LOCION no es insumo).
    assert.ok(!codes.includes('LOCION-LAV-500'));
  } finally {
    await close();
  }
});

test('GET /purchase-planning: estacionalidad != null cuando el mes objetivo tiene historia', async () => {
  const { call, close } = await startTestServer();
  try {
    const res = await call('/purchase-planning?month=8', { profile: 'gerente_planta' });
    const frasco = res.json.suggestions.find((s) => s.code === 'FRASCO-500');
    // Agosto tiene datos (2024-08, 2025-08) -> seasonal debe calcularse.
    assert.ok(frasco.seasonal != null && frasco.seasonal > 0);
  } finally {
    await close();
  }
});

test('GET /products/:id/impact: el semielaborado arrastra al terminado en cadena', async () => {
  const { system, call, close } = await startTestServer();
  try {
    const base = system.store.findOne('products', (p) => p.code === 'BASE-LAV');
    const res = await call('/products/' + base.id + '/impact', { profile: 'encargado_fabrica' });
    assert.equal(res.status, 200);
    // La locion usa la base -> debe aparecer como afectada.
    const codes = res.json.affected.map((a) => a.code);
    assert.ok(codes.includes('LOCION-LAV-500'), 'cambiar la base impacta la locion');
    assert.ok(res.json.affected_count >= 1);
  } finally {
    await close();
  }
});

test('GET /products/:id/impact: un terminado sin consumidores no afecta a nadie', async () => {
  const { system, call, close } = await startTestServer();
  try {
    const term = system.store.findOne('products', (p) => p.code === 'LOCION-LAV-500');
    const res = await call('/products/' + term.id + '/impact', { profile: 'encargado_fabrica' });
    assert.equal(res.status, 200);
    assert.equal(res.json.affected_count, 0, 'nadie consume el terminado final');
  } finally {
    await close();
  }
});

test('GET /operations/approvals: bandeja vacia al inicio; anonimo 401', async () => {
  const { call, close } = await startTestServer();
  try {
    const anon = await call('/operations/approvals');
    assert.equal(anon.status, 401);
    const res = await call('/operations/approvals', { profile: 'gerente_planta' });
    assert.equal(res.status, 200);
    assert.equal(res.json.status, 'pending');
    assert.ok(Array.isArray(res.json.approvals));
  } finally {
    await close();
  }
});

test('GET /operations/inventory: iniciar una toma congela el deposito y aparece como sesion', async () => {
  const { call, close } = await startTestServer();
  try {
    const before = await call('/operations/inventory', { profile: 'encargado_deposito' });
    assert.equal(before.status, 200);
    assert.equal(before.json.deposito_frozen, false);
    assert.equal(before.json.sessions.length, 0);

    // Iniciar la toma via el motor (endpoint existente).
    const run = await call('/runs', { method: 'POST', profile: 'encargado_deposito', body: { pipeline_slug: 'toma_inventario_fisico', context: {} } });
    assert.equal(run.status, 201);

    const after = await call('/operations/inventory', { profile: 'encargado_deposito' });
    assert.equal(after.json.deposito_frozen, true, 'la etapa congelado dispara warehouse_freeze');
    assert.equal(after.json.sessions.length, 1);
    assert.equal(after.json.sessions[0].pipeline_slug, 'toma_inventario_fisico');
  } finally {
    await close();
  }
});
