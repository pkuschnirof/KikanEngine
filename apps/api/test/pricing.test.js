import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { resolvePrice, activeVersion, validatePublishWindow, priceStamp, priceFields } from '../src/domain/pricing.js';
import { handler as resolvePriceAction } from '../src/engine/plugins/resolve_price.plugin.js';
import { handler as transferAction } from '../src/engine/plugins/transfer_stock_w2w.plugin.js';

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

// Fixture: un producto terminado con presentacion "Caja x100".
function seedProduct(store) {
  const prod = store.insert('products', { code: 'LOC-500', name: 'Locion 500ml', is_finished: 1, base_uom: 'u', active: 1 });
  const caja = store.insert('product_presentations', { product_id: prod.id, parent_id: null, level_name: 'Caja x100', barcode: '779000001', qty_per_parent: 1 });
  return { prod, caja };
}

// ---------------- Unit: resolucion de dominio ----------------

test('pricing (dominio): resuelve el precio de la version vigente por ventana', () => {
  const { store } = buildSystem();
  const { prod } = seedProduct(store);
  const pl = store.insert('price_lists', { code: 'minorista', name: 'Minorista', currency: 'ARS', active: 1 });
  // v1 vigente desde 2026-01-01 (abierta)
  const v1 = store.insert('price_list_versions', { price_list_id: pl.id, version: 1, status: 'published', effective_from: '2026-01-01', effective_to: null });
  store.insert('price_list_items', { version_id: v1.id, product_id: prod.id, presentation_id: null, unit_price: 1000 });

  const r = resolvePrice(store, { list: 'minorista', product_id: prod.id, at: '2026-06-01' });
  assert.equal(r.unit_price, 1000);
  assert.equal(r.version, 1);
  assert.equal(r.derived, false);

  // antes de la vigencia -> null
  assert.equal(resolvePrice(store, { list: 'minorista', product_id: prod.id, at: '2025-12-31' }), null);
});

test('pricing (dominio): version nueva supersede a la anterior por fecha', () => {
  const { store } = buildSystem();
  const { prod } = seedProduct(store);
  const pl = store.insert('price_lists', { code: 'minorista', name: 'Minorista', active: 1 });
  const v1 = store.insert('price_list_versions', { price_list_id: pl.id, version: 1, status: 'published', effective_from: '2026-01-01', effective_to: '2026-07-01' });
  store.insert('price_list_items', { version_id: v1.id, product_id: prod.id, presentation_id: null, unit_price: 1000 });
  const v2 = store.insert('price_list_versions', { price_list_id: pl.id, version: 2, status: 'published', effective_from: '2026-07-01', effective_to: null });
  store.insert('price_list_items', { version_id: v2.id, product_id: prod.id, presentation_id: null, unit_price: 1200 });

  assert.equal(resolvePrice(store, { list: 'minorista', product_id: prod.id, at: '2026-06-15' }).unit_price, 1000);
  assert.equal(resolvePrice(store, { list: 'minorista', product_id: prod.id, at: '2026-08-01' }).unit_price, 1200);
  assert.equal(activeVersion(store, pl.id, '2026-08-01').version, 2);
});

test('pricing (dominio): validatePublishWindow rechaza publicar hacia atras', () => {
  const { store } = buildSystem();
  const pl = store.insert('price_lists', { code: 'x', name: 'X', active: 1 });
  store.insert('price_list_versions', { price_list_id: pl.id, version: 1, status: 'published', effective_from: '2026-07-01', effective_to: null });
  const v2 = store.insert('price_list_versions', { price_list_id: pl.id, version: 2, status: 'draft' });
  const bad = validatePublishWindow(store, v2, '2026-05-01');
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'E_PRICE_WINDOW');
  const good = validatePublishWindow(store, v2, '2026-09-01');
  assert.equal(good.ok, true);
});

// ---------------- HTTP: ABM + ciclo de vida ----------------

test('pricing (ABM): crear lista, cargar version, publicar, resolver -- por producto y presentacion', async () => {
  const { system, call, close } = await startTestServer();
  try {
    const { prod, caja } = seedProduct(system.store);

    // crear lista
    const created = await call('/price-lists', { method: 'POST', profile: 'administrador', body: { code: 'minorista', name: 'Minorista' } });
    assert.equal(created.status, 201);
    const listId = created.json.id;

    // duplicado + code invalido
    assert.equal((await call('/price-lists', { method: 'POST', profile: 'administrador', body: { code: 'minorista', name: 'Otra' } })).status, 409);
    assert.equal((await call('/price-lists', { method: 'POST', profile: 'administrador', body: { code: 'Mal Code', name: 'x' } })).status, 400);

    // version draft con precio base y precio por presentacion
    const draft = await call(`/price-lists/${listId}/versions`, {
      method: 'POST', profile: 'administrador',
      body: { effective_from: '2026-01-01', items: [
        { product_id: prod.id, unit_price: 1000 },
        { product_id: prod.id, presentation_id: caja.id, unit_price: 90000 },
      ] },
    });
    assert.equal(draft.status, 201);
    assert.equal(draft.json.items.length, 2);
    const vId = draft.json.id;

    // publicar
    const pub = await call(`/price-list-versions/${vId}/publish`, { method: 'POST', profile: 'administrador', body: {} });
    assert.equal(pub.status, 200);
    assert.equal(pub.json.status, 'published');

    // resolver precio base
    const base = await call(`/price/resolve?list=minorista&product=${prod.id}&at=2026-06-01`, { profile: 'administrador' });
    assert.equal(base.status, 200);
    assert.equal(base.json.unit_price, 1000);
    assert.equal(base.json.derived, false);

    // resolver por presentacion (precio propio)
    const perCaja = await call(`/price/resolve?list=minorista&product=${prod.id}&presentation=${caja.id}&at=2026-06-01`, { profile: 'administrador' });
    assert.equal(perCaja.json.unit_price, 90000);
    assert.equal(perCaja.json.derived, false);

    // presentacion sin precio propio -> cae al base marcado derived
    const otra = system.store.insert('product_presentations', { product_id: prod.id, parent_id: caja.id, level_name: 'Frasco', qty_per_parent: 100 });
    const perFrasco = await call(`/price/resolve?list=minorista&product=${prod.id}&presentation=${otra.id}&at=2026-06-01`, { profile: 'administrador' });
    assert.equal(perFrasco.json.unit_price, 1000);
    assert.equal(perFrasco.json.derived, true);

    // antes de vigencia -> 404
    const early = await call(`/price/resolve?list=minorista&product=${prod.id}&at=2025-06-01`, { profile: 'administrador' });
    assert.equal(early.status, 404);
    assert.equal(early.json.error.code, 'E_PRICE_NOT_FOUND');

    // una version publicada es INMUTABLE
    const edit = await call(`/price-list-versions/${vId}`, { method: 'PUT', profile: 'administrador', body: { notes: 'x' } });
    assert.equal(edit.status, 409);
    assert.equal(edit.json.error.code, 'E_PRICE_LOCKED');
  } finally {
    await close();
  }
});

test('pricing (ABM): publicar v2 supersede v1; publicar hacia atras se rechaza', async () => {
  const { system, call, close } = await startTestServer();
  try {
    const { prod } = seedProduct(system.store);
    const listId = (await call('/price-lists', { method: 'POST', profile: 'administrador', body: { code: 'mayorista', name: 'Mayorista' } })).json.id;
    const v1 = (await call(`/price-lists/${listId}/versions`, { method: 'POST', profile: 'administrador', body: { effective_from: '2026-01-01', items: [{ product_id: prod.id, unit_price: 800 }] } })).json.id;
    await call(`/price-list-versions/${v1}/publish`, { method: 'POST', profile: 'administrador', body: {} });

    const v2 = (await call(`/price-lists/${listId}/versions`, { method: 'POST', profile: 'administrador', body: { effective_from: '2026-07-01', items: [{ product_id: prod.id, unit_price: 950 }] } })).json.id;
    const pub2 = await call(`/price-list-versions/${v2}/publish`, { method: 'POST', profile: 'administrador', body: {} });
    assert.equal(pub2.status, 200);

    // v1 quedo con ventana cerrada en 2026-07-01 (supersede)
    const versions = (await call(`/price-lists/${listId}/versions`, { profile: 'administrador' })).json;
    const rowV1 = versions.find((x) => x.version === 1);
    assert.equal(rowV1.effective_to, '2026-07-01');

    // resolucion cruza la ventana correctamente
    assert.equal((await call(`/price/resolve?list=mayorista&product=${prod.id}&at=2026-06-15`, { profile: 'administrador' })).json.unit_price, 800);
    assert.equal((await call(`/price/resolve?list=mayorista&product=${prod.id}&at=2026-08-01`, { profile: 'administrador' })).json.unit_price, 950);

    // publicar una v3 hacia atras -> E_PRICE_WINDOW
    const v3 = (await call(`/price-lists/${listId}/versions`, { method: 'POST', profile: 'administrador', body: { effective_from: '2026-05-01', items: [{ product_id: prod.id, unit_price: 700 }] } })).json.id;
    const pub3 = await call(`/price-list-versions/${v3}/publish`, { method: 'POST', profile: 'administrador', body: {} });
    assert.equal(pub3.status, 400);
    assert.equal(pub3.json.error.code, 'E_PRICE_WINDOW');
  } finally {
    await close();
  }
});

test('pricing (guardas): no-admin sin permiso abm no crea listas (403); validaciones de items', async () => {
  const { system, call, close } = await startTestServer();
  try {
    const { prod, caja } = seedProduct(system.store);
    const otro = system.store.insert('products', { code: 'OTRO', name: 'Otro', active: 1 });

    // el candado vive en el server: un perfil operativo sin abm.* recibe 403
    const denied = await call('/price-lists', { method: 'POST', profile: 'encargado_reparto', body: { code: 'z', name: 'Z' } });
    assert.equal(denied.status, 403);

    const listId = (await call('/price-lists', { method: 'POST', profile: 'administrador', body: { code: 'canal', name: 'Canal' } })).json.id;

    // precio negativo -> 400
    const neg = await call(`/price-lists/${listId}/versions`, { method: 'POST', profile: 'administrador', body: { effective_from: '2026-01-01', items: [{ product_id: prod.id, unit_price: -5 }] } });
    assert.equal(neg.status, 400);

    // presentacion de OTRO producto -> 400
    const mism = await call(`/price-lists/${listId}/versions`, { method: 'POST', profile: 'administrador', body: { effective_from: '2026-01-01', items: [{ product_id: otro.id, presentation_id: caja.id, unit_price: 10 }] } });
    assert.equal(mism.status, 400);
  } finally {
    await close();
  }
});

test('resolve_price (plugin): estampa precio+version en la transaccion; fail-closed sin precio', async () => {
  const { store } = buildSystem();
  const { prod } = seedProduct(store);
  const pl = store.insert('price_lists', { code: 'minorista', name: 'Minorista', currency: 'ARS', active: 1 });
  const v1 = store.insert('price_list_versions', { price_list_id: pl.id, version: 1, status: 'published', effective_from: '2026-01-01', effective_to: null });
  store.insert('price_list_items', { version_id: v1.id, product_id: prod.id, presentation_id: null, unit_price: 1000 });
  const x = { store, user: { id: 1 } };

  // resuelve + estampa qty*precio como total de linea, con la version (auditabilidad)
  const r = await resolvePriceAction({ list: 'minorista', product_id: prod.id, qty: 3, at: '2026-06-01' }, x);
  assert.equal(r.resolved, true);
  assert.equal(r.unit_price, 1000);
  assert.equal(r.version_id, v1.id);
  assert.equal(r.line_total, 3000);

  // fail-closed por defecto: sin precio vigente (fecha previa) no deja avanzar
  await assert.rejects(
    () => resolvePriceAction({ list: 'minorista', product_id: prod.id, at: '2025-01-01' }, x),
    (e) => e.code === 'E_PRICE_NOT_FOUND',
  );
  // required:false lo vuelve tolerante
  const soft = await resolvePriceAction({ list: 'minorista', product_id: prod.id, at: '2025-01-01', required: false }, x);
  assert.equal(soft.resolved, false);
});

// ---------------- Transaccion <-> version de precio (estampado en el ledger) ----------------

// Helper: lista publicada con un precio base para el producto.
function seedPublishedList(store, prod, { code = 'minorista', unit_price = 1000, from = '2026-01-01' } = {}) {
  const pl = store.insert('price_lists', { code, name: code, currency: 'ARS', active: 1 });
  const v = store.insert('price_list_versions', { price_list_id: pl.id, version: 1, status: 'published', effective_from: from, effective_to: null });
  store.insert('price_list_items', { version_id: v.id, product_id: prod.id, presentation_id: null, unit_price });
  return { pl, v };
}

test('priceStamp (dominio): arma el snapshot con version, unit_price y total de linea', () => {
  const { store } = buildSystem();
  const { prod } = seedProduct(store);
  const { v } = seedPublishedList(store, prod, { unit_price: 1200 });
  const stamp = priceStamp(store, { list: 'minorista', product_id: prod.id, qty: 4, at: '2026-06-01' });
  assert.equal(stamp.price_version_id, v.id);
  assert.equal(stamp.price_version, 1);
  assert.equal(stamp.unit_price, 1200);
  assert.equal(stamp.line_total, 4800);
  assert.equal(stamp.price_derived, false);
  // sin precio vigente -> null (el llamador decide fail-closed)
  assert.equal(priceStamp(store, { list: 'minorista', product_id: prod.id, qty: 1, at: '2025-01-01' }), null);
});

test('priceFields (dominio): opt-in, solo copia lo definido y normaliza numericos', () => {
  assert.deepEqual(priceFields({}), {});
  assert.deepEqual(priceFields({ product_id: 5, qty: 2 }), {}); // ninguna clave de precio
  const pf = priceFields({ price_version_id: '7', unit_price: '1000', line_total: '2000', price_list_code: 'minorista', price_derived: 1, currency: 'ARS' });
  assert.equal(pf.price_version_id, 7); // Number
  assert.equal(pf.unit_price, 1000);
  assert.equal(pf.line_total, 2000);
  assert.equal(pf.price_list_code, 'minorista');
  assert.equal(pf.price_derived, true);
  assert.equal(pf.currency, 'ARS');
});

test('resolve_price (plugin): deja el snapshot en el contexto de la corrida para las acciones siguientes', async () => {
  const { store } = buildSystem();
  const { prod } = seedProduct(store);
  const { v } = seedPublishedList(store, prod, { unit_price: 1000 });
  // corrida real: resolve_price debe persistir el snapshot en su contexto
  const run = store.insert('pipeline_runs', { pipeline_slug: 'x', current_stage: 's', run_status: 'active', context: { product_id: prod.id }, created_at: new Date().toISOString() });
  const x = { store, run, user: { id: 1 } };
  await resolvePriceAction({ list: 'minorista', product_id: prod.id, qty: 3, at: '2026-06-01' }, x);
  const ctx = store.get('pipeline_runs', run.id).context;
  assert.equal(ctx.price_version_id, v.id);
  assert.equal(ctx.unit_price, 1000);
  assert.equal(ctx.line_total, 3000);
  assert.equal(ctx.product_id, prod.id); // no pisa lo que ya habia
});

test('transaccion<->version: un movimiento valorado estampa version_id + total en el ledger (append-only, inmutable)', async () => {
  const { store } = buildSystem();
  const { prod } = seedProduct(store);
  const { v } = seedPublishedList(store, prod, { unit_price: 500 });
  store.appendMovement({ product_id: prod.id, location_kind: 'fabrica', qty: 50, reason: 'seed' });

  // El kawa resuelve el precio y lo interpola en la cfg de la accion de movimiento
  // (aca simulamos esa interpolacion pasando el snapshot como cfg).
  const stamp = priceStamp(store, { list: 'minorista', product_id: prod.id, qty: 20, at: '2026-06-01' });
  const run = store.insert('pipeline_runs', { pipeline_slug: 'salida', current_stage: 's', run_status: 'active', context: {}, created_at: new Date().toISOString() });
  const out = await transferAction(
    { product_id: prod.id, from_kind: 'fabrica', to_kind: 'reparto', qty: 20, ...stamp },
    { store, run, user: { id: 9 } },
  );

  const mOut = store.get('stock_movements', out.out_id);
  const mIn = store.get('stock_movements', out.in_id);
  // ambos asientos quedan asociados a la MISMA version resuelta al momento
  assert.equal(mOut.price_version_id, v.id);
  assert.equal(mIn.price_version_id, v.id);
  assert.equal(mOut.line_total, 10000); // 20 * 500
  assert.equal(mOut.unit_price, 500);
  assert.equal(mOut.price_list_code, 'minorista');

  // append-only: el ledger no se pisa; publicar una lista nueva no toca el asiento viejo.
  const v2 = store.insert('price_list_versions', { price_list_id: v.price_list_id, version: 2, status: 'published', effective_from: '2026-09-01', effective_to: null });
  store.insert('price_list_items', { version_id: v2.id, product_id: prod.id, presentation_id: null, unit_price: 900 });
  assert.equal(store.get('stock_movements', out.out_id).price_version_id, v.id); // sigue en v1
  assert.equal(store.get('stock_movements', out.out_id).unit_price, 500);
});

test('transaccion sin precio: un movimiento normal NO gana campos de precio (retrocompatible)', async () => {
  const { store } = buildSystem();
  const { prod } = seedProduct(store);
  store.appendMovement({ product_id: prod.id, location_kind: 'deposito', qty: 30, reason: 'seed' });
  const run = store.insert('pipeline_runs', { pipeline_slug: 'y', current_stage: 's', run_status: 'active', context: {}, created_at: new Date().toISOString() });
  const out = await transferAction(
    { product_id: prod.id, from_kind: 'deposito', to_kind: 'fabrica', qty: 10 },
    { store, run, user: { id: 1 } },
  );
  const m = store.get('stock_movements', out.out_id);
  assert.equal(m.price_version_id, undefined);
  assert.equal(m.unit_price, undefined);
});

test('pricing (API externa): price-lists y prices por api_key (read-only, envelope)', async () => {
  const { system, call, close } = await startTestServer();
  try {
    const { prod } = seedProduct(system.store);
    const listId = (await call('/price-lists', { method: 'POST', profile: 'administrador', body: { code: 'publica', name: 'Publica' } })).json.id;
    const vId = (await call(`/price-lists/${listId}/versions`, { method: 'POST', profile: 'administrador', body: { effective_from: '2026-01-01', items: [{ product_id: prod.id, unit_price: 1500 }] } })).json.id;
    await call(`/price-list-versions/${vId}/publish`, { method: 'POST', profile: 'administrador', body: {} });

    const key = (await call('/admin/api-keys', { method: 'POST', profile: 'administrador', body: { label: 'Precios' } })).json.key;

    // sin clave -> 401
    assert.equal((await call('/v1/price-lists')).status, 401);

    const lists = await call('/v1/price-lists', { apiKey: key });
    assert.equal(lists.status, 200);
    const row = lists.json.data.find((x) => x.code === 'publica');
    assert.ok(row, 'la lista publicada aparece en la API externa');
    assert.equal(row.current_version, 1);

    const price = await call(`/v1/prices?list=publica&product=${prod.id}&at=2026-06-01`, { apiKey: key });
    assert.equal(price.status, 200);
    assert.equal(price.json.unit_price, 1500);
    assert.equal(price.json.version, 1);

    // capabilities anuncia los endpoints de precio
    const caps = await call('/v1/capabilities', { apiKey: key });
    assert.ok(caps.json.resources.includes('/prices'));
    assert.ok(caps.json.resources.includes('/price-lists'));
  } finally {
    await close();
  }
});
