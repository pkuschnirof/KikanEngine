import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';

// Una credencial de integracion que NUNCA se emitio: el valor es inventado y el nombre de
// la constante no lo anuncia como clave, porque no lo es.
const NOT_ISSUED = 'yerp_claveinventada';

// Levanta el servicio real (mismo patron que admin.test.js) con soporte de api_key.
async function startTestServer() {
  const system = buildSystem();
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

// Crea una api_key via la consola admin y devuelve el texto plano (se muestra una vez).
async function mintKey(call, label = 'Integracion test') {
  const res = await call('/admin/api-keys', { method: 'POST', profile: 'administrador', body: { label } });
  assert.equal(res.status, 201, 'admin debe poder crear una api_key');
  return res.json;
}

test('API externa: sin api_key responde 401 con ForgeError accionable', async () => {
  const { call, close } = await startTestServer();
  try {
    const res = await call('/v1/products');
    assert.equal(res.status, 401);
    assert.equal(res.json.error.code, 'E_NO_API_KEY');
    assert.ok(res.json.error.fix.includes('x-api-key'));
  } finally {
    await close();
  }
});

test('API externa: clave invalida responde 401', async () => {
  const { call, close } = await startTestServer();
  try {
    const res = await call('/v1/products', { apiKey: NOT_ISSUED });
    assert.equal(res.status, 401);
    assert.equal(res.json.error.code, 'E_NO_API_KEY');
  } finally {
    await close();
  }
});

test('gestion de claves: crear devuelve el texto plano UNA vez; listar nunca lo expone', async () => {
  const { call, close } = await startTestServer();
  try {
    const minted = await mintKey(call, 'Compras');
    assert.ok(minted.key && minted.key.startsWith('yerp_'), 'debe devolver la clave en texto plano al crear');
    assert.ok(minted.prefix && minted.key.startsWith(minted.prefix));

    const list = await call('/admin/api-keys', { profile: 'administrador' });
    assert.equal(list.status, 200);
    const row = list.json.find((k) => k.label === 'Compras');
    assert.ok(row, 'la clave debe aparecer en la lista');
    assert.equal(row.key, undefined, 'la lista NO debe incluir el texto plano');
    assert.equal(row.key_hash, undefined, 'la lista NO debe incluir el hash');
    assert.equal(row.active, true);
  } finally {
    await close();
  }
});

test('gestion de claves: un no-admin no puede crear claves (403)', async () => {
  const { call, close } = await startTestServer();
  try {
    const res = await call('/admin/api-keys', { method: 'POST', profile: 'encargado_deposito', body: { label: 'x' } });
    assert.equal(res.status, 403);
    assert.equal(res.json.error.code, 'E_NOT_ADMIN');
  } finally {
    await close();
  }
});

test('API externa: con clave valida lee health, productos, stock y busqueda', async () => {
  const { system, call, close } = await startTestServer();
  try {
    system.store.insert('products', { code: 'AGUA-500', name: 'Agua mineral 500ml', is_material: 1, active: 1, reorder_point: 10 });
    system.store.insert('products', { code: 'ETIQ-01', name: 'Etiqueta frasco', is_material: 1, active: 1 });
    // un asiento de stock para verificar el consolidado
    system.store.appendMovement({ product_id: 1, location_kind: 'deposito', qty: 24 });

    const key = (await mintKey(call)).key;

    const health = await call('/v1/health', { apiKey: key });
    assert.equal(health.status, 200);
    assert.equal(health.json.ok, true);
    assert.equal(health.json.api, 'v1');

    const products = await call('/v1/products', { apiKey: key });
    assert.equal(products.status, 200);
    assert.ok(Array.isArray(products.json.data), 'el listado responde envelope { data, meta }');
    assert.ok(products.json.meta && typeof products.json.meta.total === 'number', 'el envelope trae meta.total');
    assert.ok(products.json.data.some((p) => p.code === 'AGUA-500'));

    const stock = await call('/v1/stock?q=mineral', { apiKey: key });
    assert.equal(stock.status, 200);
    const agua = stock.json.data.find((r) => r.code === 'AGUA-500');
    assert.ok(agua, 'el stock debe incluir el producto filtrado');
    assert.equal(agua.deposito, 24);
    assert.equal(agua.total, 24);
    assert.equal(agua.below_reorder, false);

    const search = await call('/v1/search?q=mineral', { apiKey: key });
    assert.equal(search.status, 200);
    assert.equal(search.json.mode, 'memory'); // sin MariaDB, fallback en memoria
    assert.ok(search.json.data.some((p) => p.code === 'AGUA-500'));
    assert.ok(!search.json.data.some((p) => p.code === 'ETIQ-01'));
  } finally {
    await close();
  }
});

test('API externa: paginacion del lado servidor (limit/offset) con meta estable', async () => {
  const { system, call, close } = await startTestServer();
  try {
    // 12 productos deterministas para probar paginado.
    for (let i = 1; i <= 12; i++) {
      system.store.insert('products', { code: `PAG-${String(i).padStart(2, '0')}`, name: `Producto paginado ${i}`, is_material: 1, active: 1 });
    }
    const key = (await mintKey(call)).key;

    const p1 = await call('/v1/products?q=paginado&limit=5&offset=0', { apiKey: key });
    assert.equal(p1.status, 200);
    assert.equal(p1.json.data.length, 5, 'la primera pagina trae exactamente limit filas');
    assert.equal(p1.json.meta.total, 12);
    assert.equal(p1.json.meta.limit, 5);
    assert.equal(p1.json.meta.offset, 0);
    assert.equal(p1.json.meta.has_more, true);

    const p3 = await call('/v1/products?q=paginado&limit=5&offset=10', { apiKey: key });
    assert.equal(p3.json.data.length, 2, 'la ultima pagina trae el resto');
    assert.equal(p3.json.meta.has_more, false);

    // Orden estable por id: la pagina 2 no repite ids de la pagina 1.
    const p2 = await call('/v1/products?q=paginado&limit=5&offset=5', { apiKey: key });
    const ids1 = new Set(p1.json.data.map((x) => x.id));
    assert.ok(p2.json.data.every((x) => !ids1.has(x.id)), 'las paginas no se solapan');

    // El tope de pagina protege al servidor: un limit gigante se recorta a MAX_LIMIT.
    const big = await call('/v1/products?limit=99999', { apiKey: key });
    assert.equal(big.json.meta.limit, 500);
  } finally {
    await close();
  }
});

test('API externa: filtros de products (role/active) y stock (below_reorder)', async () => {
  const { system, call, close } = await startTestServer();
  try {
    const mat = system.store.insert('products', { code: 'INS-1', name: 'Insumo uno', is_material: 1, active: 1, reorder_point: 100 });
    system.store.insert('products', { code: 'FIN-1', name: 'Terminado uno', is_finished: 1, active: 1, reorder_point: 0 });
    system.store.insert('products', { code: 'OLD-1', name: 'Inactivo uno', is_material: 1, active: 0 });
    system.store.appendMovement({ product_id: mat.id, location_kind: 'deposito', qty: 10 }); // 10 < 100 => bajo minimo

    const key = (await mintKey(call)).key;

    const finished = await call('/v1/products?role=finished', { apiKey: key });
    assert.ok(finished.json.data.every((p) => p.is_finished), 'role=finished solo trae terminados');
    assert.ok(finished.json.data.some((p) => p.code === 'FIN-1'));
    assert.ok(!finished.json.data.some((p) => p.code === 'INS-1'));

    const actives = await call('/v1/products?active=true', { apiKey: key });
    assert.ok(!actives.json.data.some((p) => p.code === 'OLD-1'), 'active=true excluye inactivos');

    const below = await call('/v1/stock?below_reorder=true', { apiKey: key });
    assert.ok(below.json.data.some((r) => r.code === 'INS-1'), 'below_reorder trae el que esta bajo minimo');
    assert.ok(below.json.data.every((r) => r.below_reorder === true));
  } finally {
    await close();
  }
});

test('API externa: una clave revocada deja de funcionar (401)', async () => {
  const { call, close } = await startTestServer();
  try {
    const minted = await mintKey(call, 'Temporal');
    // funciona antes de revocar
    const before = await call('/v1/health', { apiKey: minted.key });
    assert.equal(before.status, 200);

    const revoke = await call(`/admin/api-keys/${minted.id}/revoke`, { method: 'POST', profile: 'administrador' });
    assert.equal(revoke.status, 200);
    assert.equal(revoke.json.active, false);

    const after = await call('/v1/health', { apiKey: minted.key });
    assert.equal(after.status, 401);
    assert.equal(after.json.error.code, 'E_NO_API_KEY');
  } finally {
    await close();
  }
});
