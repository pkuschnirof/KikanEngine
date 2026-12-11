import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { mailbox } from '../src/data/mailbox.js';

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

test('seed de catalogo demo: productos con roles, semielaborado y arbol de presentaciones', () => {
  const { store } = buildSystem({ seedDemo: true });
  const prods = store.all('products');
  assert.ok(prods.length >= 8, 'debe sembrar el catalogo demo');

  const semi = store.findOne('products', (p) => p.code === 'BASE-LAV');
  assert.ok(semi, 'debe existir el semielaborado BASE-LAV');
  assert.equal(semi.is_semifinished, 1);
  assert.equal(semi.is_material, 1);
  assert.equal(semi.is_finished, 1);

  const term = store.findOne('products', (p) => p.code === 'LOCION-LAV-500');
  const pres = store.find('product_presentations', (x) => x.product_id === term.id);
  assert.equal(pres.length, 3, 'Caja -> Paquete -> Frasco');
  const frasco = pres.find((x) => x.level_name.startsWith('Frasco'));
  const paquete = pres.find((x) => x.level_name.startsWith('Paquete'));
  assert.equal(frasco.parent_id, paquete.id, 'el frasco cuelga del paquete');
});

test('seed idempotente: dos arranques no duplican productos ni presentaciones', () => {
  const { store } = buildSystem({ seedDemo: true });
  const locion = store.all('products').filter((p) => p.code === 'LOCION-LAV-500').length;
  const pres = store.all('product_presentations').length;
  assert.equal(locion, 1);
  // 3 presentaciones del unico producto con arbol
  assert.equal(pres, 3);
});

test('receta multinivel: la locion consume el semielaborado BASE-LAV', () => {
  const { store } = buildSystem({ seedDemo: true });
  const term = store.findOne('products', (p) => p.code === 'LOCION-LAV-500');
  const recipe = store.findOne('recipes', (r) => r.output_product_id === term.id);
  assert.ok(recipe, 'la locion debe tener receta');
  const items = store.find('recipe_items', (it) => it.recipe_id === recipe.id);
  const base = store.findOne('products', (p) => p.code === 'BASE-LAV');
  assert.ok(items.some((it) => it.component_product_id === base.id), 'la receta usa el semielaborado');
});

test('GET /products: lista para cualquier perfil autenticado; anonimo 401', async () => {
  const { call, close } = await startTestServer();
  try {
    const anon = await call('/products');
    assert.equal(anon.status, 401);
    assert.equal(anon.json.error.code, 'E_NO_PROFILE');

    const dep = await call('/products', { profile: 'encargado_deposito' });
    assert.equal(dep.status, 200);
    assert.ok(dep.json.some((p) => p.code === 'LOCION-LAV-500'));

    const q = await call('/products?q=lavanda', { profile: 'encargado_deposito' });
    assert.ok(q.json.every((p) => (p.name + p.code).toLowerCase().includes('lav')));
  } finally {
    await close();
  }
});

test('GET /products/:id: detalle con presentaciones y receta expandida', async () => {
  const { system, call, close } = await startTestServer();
  try {
    const term = system.store.findOne('products', (p) => p.code === 'LOCION-LAV-500');
    const res = await call('/products/' + term.id, { profile: 'encargado_fabrica' });
    assert.equal(res.status, 200);
    assert.equal(res.json.presentations.length, 3);
    assert.ok(res.json.recipe);
    assert.ok(res.json.recipe.items.some((it) => it.component_code === 'BASE-LAV'));
  } finally {
    await close();
  }
});

test('GET /stock: consolidado = suma del ledger por ubicacion', async () => {
  const { system, call, close } = await startTestServer();
  try {
    const res = await call('/stock', { profile: 'encargado_deposito' });
    assert.equal(res.status, 200);
    // Nueva forma: { columns, rows }. Las columnas de fabrica estan siempre presentes.
    assert.ok(Array.isArray(res.json.columns) && res.json.columns.some((c) => c.key === 'deposito'));
    const frasco = res.json.rows.find((r) => r.code === 'FRASCO-500');
    assert.equal(frasco.deposito, 5000);
    assert.equal(frasco.cells.deposito, 5000);
    assert.equal(frasco.total, 5000);
    const locion = res.json.rows.find((r) => r.code === 'LOCION-LAV-500');
    assert.equal(locion.reparto, 240);

    // debe coincidir con balance() del store (fuente: ledger)
    const term = system.store.findOne('products', (p) => p.code === 'LOCION-LAV-500');
    assert.equal(locion.total, system.store.balance(term.id, null));
  } finally {
    await close();
  }
});

test('GET /stock/:id/movements: devuelve los asientos del producto', async () => {
  const { system, call, close } = await startTestServer();
  try {
    const frasco = system.store.findOne('products', (p) => p.code === 'FRASCO-500');
    const res = await call('/stock/' + frasco.id + '/movements', { profile: 'encargado_deposito' });
    assert.equal(res.status, 200);
    assert.equal(res.json.product.code, 'FRASCO-500');
    assert.ok(res.json.movements.length >= 1);
    assert.equal(res.json.movements[0].location_kind, 'deposito');
  } finally {
    await close();
  }
});

test('ABM productos: administrador crea; perfil operativo recibe 403; duplicado 409', async () => {
  const { call, close } = await startTestServer();
  try {
    const denied = await call('/products', { method: 'POST', profile: 'encargado_deposito', body: { code: 'X-1', name: 'X' } });
    assert.equal(denied.status, 403);
    assert.equal(denied.json.error.code, 'E_NOT_ALLOWED');

    const created = await call('/products', { method: 'POST', profile: 'administrador', body: { code: 'CREMA-200', name: 'Crema corporal 200ml', base_uom: 'u', is_finished: true, reorder_point: 100 } });
    assert.equal(created.status, 201);
    assert.equal(created.json.code, 'CREMA-200');
    assert.equal(created.json.is_finished, true);

    const dup = await call('/products', { method: 'POST', profile: 'administrador', body: { code: 'CREMA-200', name: 'Otra' } });
    assert.equal(dup.status, 409);
    assert.equal(dup.json.error.code, 'E_DUPLICATE');
  } finally {
    await close();
  }
});

test('ABM productos: editar un producto existente (PUT) actualiza campos', async () => {
  const { system, call, close } = await startTestServer();
  try {
    const term = system.store.findOne('products', (p) => p.code === 'LOCION-LAV-500');
    const res = await call('/products/' + term.id, { method: 'PUT', profile: 'administrador', body: { reorder_point: 500, name: 'Locion lavanda 500ml (premium)' } });
    assert.equal(res.status, 200);
    assert.equal(res.json.reorder_point, 500);
    assert.equal(res.json.name, 'Locion lavanda 500ml (premium)');
  } finally {
    await close();
  }
});

test('ABM presentaciones: crear una presentacion y rechazar barcode duplicado', async () => {
  const { system, call, close } = await startTestServer();
  try {
    const term = system.store.findOne('products', (p) => p.code === 'LOCION-LAV-500');
    const ok = await call('/presentations', { method: 'POST', profile: 'administrador', body: { product_id: term.id, level_name: 'Pallet x50', qty_per_parent: 50, barcode: 'TEST-10099' } });
    assert.equal(ok.status, 201);

    const dup = await call('/presentations', { method: 'POST', profile: 'administrador', body: { product_id: term.id, level_name: 'Otra', barcode: 'TEST-10099' } });
    assert.equal(dup.status, 409);
    assert.equal(dup.json.error.code, 'E_DUPLICATE');
  } finally {
    await close();
  }
});

test('resolve barcode->producto: presentacion frasco (1u) y caja (100u) por unidades base', async () => {
  const { call, close } = await startTestServer();
  try {
    // Frasco: hoja del arbol -> 1 unidad base.
    const frasco = await call('/resolve?barcode=TEST-10002', { profile: 'encargado_deposito' });
    assert.equal(frasco.status, 200);
    assert.equal(frasco.json.matched, 'presentation');
    assert.equal(frasco.json.product.code, 'LOCION-LAV-500');
    assert.equal(frasco.json.base_units_per_scan, 1);

    // Caja x100: raiz del arbol -> 100 unidades base (Paquete x10 * Frasco x10).
    const caja = await call('/resolve?barcode=TEST-10019', { profile: 'encargado_deposito' });
    assert.equal(caja.status, 200);
    assert.equal(caja.json.base_units_per_scan, 100);

    // Paquete x10 -> 10 unidades base.
    const paq = await call('/resolve?barcode=TEST-10026', { profile: 'encargado_deposito' });
    assert.equal(paq.json.base_units_per_scan, 10);
  } finally {
    await close();
  }
});

test('resolve barcode: codigo desconocido 404 con ForgeError accionable; sin codigo 400', async () => {
  const { call, close } = await startTestServer();
  try {
    const unknown = await call('/resolve?barcode=TEST-00000', { profile: 'encargado_deposito' });
    assert.equal(unknown.status, 404);
    assert.equal(unknown.json.error.code, 'E_BARCODE_UNKNOWN');
    assert.ok(unknown.json.error.fix, 'el error trae un fix accionable');

    const empty = await call('/resolve', { profile: 'encargado_deposito' });
    assert.equal(empty.status, 400);

    const anon = await call('/resolve?barcode=TEST-10002');
    assert.equal(anon.status, 401);
  } finally {
    await close();
  }
});

test('resolve barcode: fallback por code de producto cuando el insumo se etiqueta directo', async () => {
  const { call, close } = await startTestServer();
  try {
    const byCode = await call('/resolve?barcode=FRASCO-500', { profile: 'encargado_deposito' });
    assert.equal(byCode.status, 200);
    assert.equal(byCode.json.matched, 'product');
    assert.equal(byCode.json.product.code, 'FRASCO-500');
    assert.equal(byCode.json.base_units_per_scan, 1);
  } finally {
    await close();
  }
});

test('ABM recetas: administrador crea receta con items; ciclo propio 400; operativo 403', async () => {
  const { system, call, close } = await startTestServer();
  try {
    const admin = { method: 'POST', profile: 'administrador' };
    // Producto nuevo sin receta + un insumo.
    const out = await call('/products', { ...admin, body: { code: 'CREMA-X', name: 'Crema X', is_finished: true } });
    const comp = system.store.findOne('products', (p) => p.code === 'AGUA-DEST');

    const denied = await call('/recipes', { method: 'POST', profile: 'encargado_fabrica', body: { output_product_id: out.json.id, items: [] } });
    assert.equal(denied.status, 403);

    const cycle = await call('/recipes', { ...admin, body: { output_product_id: out.json.id, items: [{ component_product_id: out.json.id, qty: 1 }] } });
    assert.equal(cycle.status, 400);
    assert.equal(cycle.json.error.code, 'E_RECIPE_CYCLE');

    const created = await call('/recipes', { ...admin, body: { output_product_id: out.json.id, name: 'Receta Crema X', yield_qty: 50, items: [{ component_product_id: comp.id, qty: 30, uom: 'L' }] } });
    assert.equal(created.status, 201);
    assert.equal(created.json.items.length, 1);
    assert.equal(created.json.items[0].component_code, 'AGUA-DEST');

    // Duplicado: el mismo producto ya tiene receta -> 409.
    const dup = await call('/recipes', { ...admin, body: { output_product_id: out.json.id, items: [] } });
    assert.equal(dup.status, 409);
  } finally {
    await close();
  }
});

test('ABM recetas: PUT reemplaza la formula (items) y DELETE la elimina', async () => {
  const { system, call, close } = await startTestServer();
  try {
    const admin = { method: 'POST', profile: 'administrador' };
    const out = await call('/products', { ...admin, body: { code: 'CREMA-Y', name: 'Crema Y', is_finished: true } });
    const agua = system.store.findOne('products', (p) => p.code === 'AGUA-DEST');
    const alcohol = system.store.findOne('products', (p) => p.code === 'ALCOHOL-96');
    const created = await call('/recipes', { ...admin, body: { output_product_id: out.json.id, items: [{ component_product_id: agua.id, qty: 10 }] } });
    const rid = created.json.id;

    const put = await call('/recipes/' + rid, { method: 'PUT', profile: 'administrador', body: { yield_qty: 80, items: [{ component_product_id: alcohol.id, qty: 5, uom: 'L' }] } });
    assert.equal(put.status, 200);
    assert.equal(put.json.yield_qty, 80);
    assert.equal(put.json.items.length, 1);
    assert.equal(put.json.items[0].component_code, 'ALCOHOL-96');

    const del = await call('/recipes/' + rid, { method: 'DELETE', profile: 'administrador' });
    assert.equal(del.status, 200);
    assert.equal(system.store.findOne('recipes', (x) => x.id === rid), null);
    assert.equal(system.store.find('recipe_items', (x) => x.recipe_id === rid).length, 0, 'no deja items huerfanos');
  } finally {
    await close();
  }
});

test('GET /search: encuentra por nombre y por codigo (fallback en memoria)', async () => {
  const { call, close } = await startTestServer();
  try {
    const byName = await call('/search?q=lavanda', { profile: 'encargado_deposito' });
    assert.equal(byName.status, 200);
    assert.equal(byName.json.mode, 'memory');
    assert.ok(byName.json.results.some((p) => p.code === 'LOCION-LAV-500'));

    const byCode = await call('/search?q=FRASCO', { profile: 'encargado_deposito' });
    assert.ok(byCode.json.results.some((p) => p.code === 'FRASCO-500'));

    // Plural: "frascos" debe encontrar "Frasco vidrio 500ml" (mismo criterio que el RAG).
    const plural = await call('/search?q=frascos', { profile: 'encargado_deposito' });
    assert.ok(plural.json.results.some((p) => p.code === 'FRASCO-500'), 'el plural pliega a singular');

    const empty = await call('/search?q=', { profile: 'encargado_deposito' });
    assert.equal(empty.json.mode, 'empty');
  } finally {
    await close();
  }
});

test('ABM ubicaciones: crear una ubicacion; tipo nuevo valido crea columna; tipo mal formado 400', async () => {
  const { call, close } = await startTestServer();
  try {
    const ok = await call('/locations', { method: 'POST', profile: 'administrador', body: { kind: 'deposito', name: 'Deposito Norte' } });
    assert.equal(ok.status, 201);
    // Un TIPO NUEVO slug-safe (p.ej. "galpon") ahora es valido: crea su columna en Stock.
    const nuevo = await call('/locations', { method: 'POST', profile: 'administrador', body: { kind: 'galpon', name: 'Galpon Sur' } });
    assert.equal(nuevo.status, 201);
    const stock = await call('/stock', { profile: 'encargado_deposito' });
    assert.ok(stock.json.columns.some((c) => c.key === 'galpon'), 'la ubicacion nueva agrega su columna en Stock');
    // Un tipo MAL FORMADO (mayusculas/espacios/simbolos) sigue rechazado.
    const bad = await call('/locations', { method: 'POST', profile: 'administrador', body: { kind: 'Galpon Grande!', name: 'X' } });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error.code, 'E_VALIDATION');
  } finally {
    await close();
  }
});

test('ABM clientes (CRM): lectura autenticada; admin crea/edita; operativo 403; duplicado 409', async () => {
  const { call, close } = await startTestServer();
  try {
    // Lectura: cualquier perfil autenticado ve la cartera de clientes; anonimo 401.
    const anon = await call('/crm/customers');
    assert.equal(anon.status, 401);
    const list = await call('/crm/customers', { profile: 'encargado_deposito' });
    assert.equal(list.status, 200);
    assert.ok(Array.isArray(list.json));

    // Escritura: un perfil operativo (sin abm.*) recibe 403 con ForgeError accionable.
    const denied = await call('/crm/customers', { method: 'POST', profile: 'encargado_deposito', body: { code: 'CLI-X', name: 'X' } });
    assert.equal(denied.status, 403);
    assert.equal(denied.json.error.code, 'E_NOT_ALLOWED');

    // Admin crea; valida campos minimos.
    const bad = await call('/crm/customers', { method: 'POST', profile: 'administrador', body: { name: 'Sin codigo' } });
    assert.equal(bad.status, 400);
    const created = await call('/crm/customers', { method: 'POST', profile: 'administrador', body: { code: 'CLI-010', name: 'Perfumeria Luz', email: mailbox('compras', 'luz.example'), credit_limit: 250000, channel: 'minorista' } });
    assert.equal(created.status, 201);
    assert.equal(created.json.code, 'CLI-010');
    assert.equal(created.json.credit_limit, 250000);
    assert.equal(created.json.active, true);

    // Duplicado por code -> 409.
    const dup = await call('/crm/customers', { method: 'POST', profile: 'administrador', body: { code: 'CLI-010', name: 'Otro' } });
    assert.equal(dup.status, 409);

    // Edicion (PUT): actualiza campos y da de baja (active:false).
    const edited = await call('/crm/customers/' + created.json.id, { method: 'PUT', profile: 'administrador', body: { credit_limit: 400000, active: false } });
    assert.equal(edited.status, 200);
    assert.equal(edited.json.credit_limit, 400000);
    assert.equal(edited.json.active, false);
  } finally {
    await close();
  }
});
