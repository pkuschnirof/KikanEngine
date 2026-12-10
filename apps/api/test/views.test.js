import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { createMemoryStore } from '../src/data/memoryStore.js';
import { DEFS_ROOT } from '../src/catalog/loader.js';
import { validateViewDef, runView, tableCatalog } from '../src/domain/views.js';

// Vistas generativas: motor puro (validacion + ejecucion) + rutas por HTTP contra el servicio
// real. Auto-registro como funcionalidad de subdominio (gateado por dominio/subdominio). Los
// tests que crean vistas las borran al terminar y restauran la config de dominios: cero residuo.

// ---------- Motor puro ----------
test('motor: valida y ejecuta join single + join count + filtro + orden + paginacion', () => {
  const store = createMemoryStore();
  const pA = store.insert('products', { code: 'a', name: 'Alfa', base_uom: 'u', active: 1 });
  const pB = store.insert('products', { code: 'b', name: 'Beta', base_uom: 'kg', active: 0 });
  store.insert('recipes', { output_product_id: pA.id, name: 'Receta Alfa' });
  store.insert('product_presentations', { product_id: pA.id, level_name: 'Caja' });
  store.insert('product_presentations', { product_id: pA.id, level_name: 'Frasco' });

  const def = validateViewDef(store, {
    slug: 'v_test', base: 'products',
    joins: [
      { alias: 'receta', table: 'recipes', on: { local: 'id', foreign: 'output_product_id' }, single: true },
      { alias: 'pres', table: 'product_presentations', on: { local: 'id', foreign: 'product_id' }, single: false },
    ],
    columns: [
      { key: 'code', source: 'base' },
      { key: 'name', source: 'base' },
      { key: 'name', source: 'receta', label: 'Receta' },
      { key: 'count', source: 'pres', agg: 'count', label: 'Presentaciones' },
    ],
    filters: [{ key: 'active', source: 'base', op: 'eq', param: 'active' }],
    sort: { key: 'name', source: 'base', dir: 'asc' },
  });

  const all = runView(store, def, {});
  assert.equal(all.meta.total, 2, 'sin filtro: las dos filas');
  assert.equal(all.data[0].code, 'a', 'orden por nombre asc: Alfa primero');

  const filtered = runView(store, def, { params: { active: '1' } });
  assert.equal(filtered.meta.total, 1, 'filtro active=1: solo Alfa');
  assert.equal(filtered.data[0].code, 'a');
  assert.equal(filtered.data[0]['receta.name'], 'Receta Alfa', 'join single trae la receta');
  assert.equal(filtered.data[0]['pres.count'], 2, 'join count cuenta las presentaciones');

  // Filtro con param NO provisto -> inerte (no filtra): vuelven las dos.
  const inert = runView(store, def, { params: {} });
  assert.equal(inert.meta.total, 2);

  const page = runView(store, def, { limit: 1, offset: 1 });
  assert.equal(page.data.length, 1);
  assert.equal(page.data[0].code, 'b', 'segunda pagina: Beta');
  assert.equal(page.meta.has_more, false);
  assert.equal(page.meta.total, 2);
});

test('motor: filtro multi-columna (keys) matchea por OR entre columnas', () => {
  const store = createMemoryStore();
  store.insert('products', { code: 'ABC', name: 'Alfa', base_uom: 'u', active: 1 });
  store.insert('products', { code: 'XYZ', name: 'Beta', base_uom: 'u', active: 1 });
  const def = validateViewDef(store, {
    slug: 'v_multi', base: 'products',
    columns: [{ key: 'code', source: 'base' }, { key: 'name', source: 'base' }],
    filters: [{ keys: ['name', 'code'], source: 'base', op: 'contains', param: 'q' }],
  });
  assert.equal(def.filters[0].keys.length, 2, 'la validacion conserva keys[] (busqueda multi-columna)');
  assert.equal(def.filters[0].key, 'name', 'el primer campo queda tambien en key (retrocompatible)');
  // Matchea por nombre.
  assert.equal(runView(store, def, { params: { q: 'alfa' } }).meta.total, 1);
  // Matchea por codigo (la OTRA columna del OR): sin multi-key esto daria 0.
  const byCode = runView(store, def, { params: { q: 'xyz' } });
  assert.equal(byCode.meta.total, 1);
  assert.equal(byCode.data[0].code, 'XYZ');
  // Un termino que no esta en ninguna columna -> nada.
  assert.equal(runView(store, def, { params: { q: 'zzz' } }).meta.total, 0);
});

test('motor: rechaza base fuera del whitelist, alias duplicado y vista sin columnas', () => {
  const store = createMemoryStore();
  assert.throws(
    () => validateViewDef(store, { slug: 'x', base: 'run_tasks', columns: [{ key: 'id', source: 'base' }] }),
    (e) => e.code === 'E_VALIDATION',
    'run_tasks no es una tabla consultable',
  );
  assert.throws(
    () => validateViewDef(store, { slug: 'x', base: 'products', columns: [] }),
    (e) => e.code === 'E_VALIDATION',
    'una vista necesita al menos una columna',
  );
  assert.throws(
    () => validateViewDef(store, {
      slug: 'x', base: 'products',
      joins: [
        { alias: 'r', table: 'recipes', on: { local: 'id', foreign: 'output_product_id' } },
        { alias: 'r', table: 'locations', on: { local: 'id', foreign: 'id' } },
      ],
      columns: [{ key: 'code', source: 'base' }],
    }),
    (e) => e.code === 'E_VALIDATION',
    'alias de join duplicado',
  );
});

test('motor: catalogo de tablas trae las tablas consultables con columnas', () => {
  const store = createMemoryStore();
  store.insert('products', { code: 'a', name: 'Alfa', attributes_json: { color: 'rojo' } });
  const cat = tableCatalog(store);
  const products = cat.find((t) => t.table === 'products');
  assert.ok(products, 'products figura en el catalogo');
  assert.equal(products.count, 1);
  assert.ok(products.columns.some((c) => c.key === 'code'), 'infiere la columna code de las filas');
  // No expone tablas internas del motor.
  assert.ok(!cat.some((t) => t.table === 'run_tasks'), 'no expone run_tasks');
});

// ---------- HTTP ----------
async function startTestServer() {
  const system = buildSystem({ seedDemo: true });
  const app = createServer(system, { lang: 'es', allowHeaderAuth: true });
  const srv = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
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

const TEST_SLUG = 'vista_prueba_e2e';
const TEST_FILE = join(DEFS_ROOT, 'views', `${TEST_SLUG}.json`);
const DOMAIN_CFG = join(DEFS_ROOT, 'domain_config.json');
function cleanup() {
  for (const f of [TEST_FILE, DOMAIN_CFG]) { try { if (existsSync(f)) rmSync(f); } catch { /* noop */ } }
}

test('http: el catalogo de tablas exige administrador', async () => {
  const { call, close } = await startTestServer();
  try {
    const anon = await call('/admin/views/tables');
    assert.equal(anon.status, 401, 'sin perfil -> 401');
    const noAdmin = await call('/admin/views/tables', { profile: 'encargado_deposito' });
    assert.equal(noAdmin.status, 403, 'perfil operativo -> 403');
    const admin = await call('/admin/views/tables', { profile: 'administrador' });
    assert.equal(admin.status, 200);
    assert.ok(admin.json.tables.some((t) => t.table === 'products'));
  } finally { await close(); cleanup(); }
});

test('http: crear vista (admin), listarla, ejecutar su data y filtrarla', async () => {
  const { call, close } = await startTestServer();
  try {
    cleanup();
    // No-admin no puede crear.
    const forbidden = await call('/admin/views', { method: 'POST', profile: 'encargado_deposito', body: { slug: TEST_SLUG, base: 'products', columns: [{ key: 'code', source: 'base' }] } });
    assert.equal(forbidden.status, 403);

    // Admin crea una vista de productos con su receta.
    const created = await call('/admin/views', {
      method: 'POST', profile: 'administrador',
      body: {
        slug: TEST_SLUG, title: 'Prueba', domain: 'erp', module: 'stock', base: 'products',
        joins: [{ alias: 'receta', table: 'recipes', on: { local: 'id', foreign: 'output_product_id' }, single: true }],
        columns: [
          { key: 'code', source: 'base', label: 'Codigo' },
          { key: 'name', source: 'base', label: 'Nombre' },
          { key: 'name', source: 'receta', label: 'Receta' },
        ],
        filters: [{ key: 'name', source: 'base', op: 'contains', param: 'q' }],
        sort: { key: 'name', source: 'base', dir: 'asc' },
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    assert.ok(existsSync(TEST_FILE), 'la definicion quedo persistida en disco');

    // Aparece en el listado visible (auto-registro en el subdominio stock).
    const list = await call('/views', { profile: 'administrador' });
    assert.equal(list.status, 200);
    assert.ok(list.json.views.some((v) => v.slug === TEST_SLUG), 'la vista figura en /views');

    // Ejecuta su data: envelope paginado con las columnas declaradas.
    const data = await call(`/views/${TEST_SLUG}/data`, { profile: 'administrador' });
    assert.equal(data.status, 200);
    assert.ok(Array.isArray(data.json.data) && data.json.data.length > 0, 'trae filas del catalogo demo');
    assert.ok(data.json.columns.some((c) => c.key === 'receta.name'), 'incluye la columna del join');
    assert.ok('meta' in data.json && 'total' in data.json.meta, 'envelope con meta');

    // Filtro por texto: q reduce el conjunto.
    const total = data.json.meta.total;
    const filtered = await call(`/views/${TEST_SLUG}/data?q=zzz_no_existe`, { profile: 'administrador' });
    assert.equal(filtered.json.meta.total, 0, 'un q inexistente no matchea nada');
    assert.ok(total > 0);

    // Editar la vista (agrega columna). Persiste.
    const edited = await call(`/admin/views/${TEST_SLUG}`, {
      method: 'PUT', profile: 'administrador',
      body: { columns: [{ key: 'code', source: 'base' }, { key: 'name', source: 'base' }, { key: 'base_uom', source: 'base' }] },
    });
    assert.equal(edited.status, 200);
    assert.equal(edited.json.columns.length, 3);

    // Borrar: limpia el Map y el disco.
    const del = await call(`/admin/views/${TEST_SLUG}`, { method: 'DELETE', profile: 'administrador' });
    assert.equal(del.status, 200);
    assert.ok(!existsSync(TEST_FILE), 'la definicion se borro del disco');
    const gone = await call(`/views/${TEST_SLUG}`, { profile: 'administrador' });
    assert.equal(gone.status, 404);
  } finally { await close(); cleanup(); }
});

test('http: la vista "catalogo" iguala 1:1 a /products (misma grilla + busqueda name/code)', async () => {
  // Fase 4 de las vistas generativas: la pantalla Catalogo se sirve desde la vista declarativa
  // "catalogo" en vez de /products. Este test es el gate 1:1 ANTES de reemplazar: mismo conjunto,
  // mismo orden, mismas celdas relevantes para la pantalla, y misma semantica de busqueda (q sobre
  // nombre O codigo). Si la vista divergiera de /products, este test se pone en rojo.
  const { call, close } = await startTestServer();
  try {
    const roles = (r) => [!!r.is_material, !!r.is_semifinished, !!r.is_finished].join(',');
    const prods = await call('/products', { profile: 'administrador' });
    assert.equal(prods.status, 200);
    const view = await call('/views/catalogo/data?limit=500', { profile: 'administrador' });
    assert.equal(view.status, 200);
    assert.equal(view.json.data.length, prods.json.length, 'misma cantidad de filas que /products');
    assert.ok(prods.json.length >= 8, 'el demo tiene el catalogo sembrado');
    for (let i = 0; i < prods.json.length; i++) {
      const p = prods.json[i];
      const v = view.json.data[i];
      assert.equal(v.id, p.id, `fila ${i}: mismo id (mismo orden)`);
      assert.equal(v.name, p.name, `fila ${i}: mismo nombre`);
      assert.equal(v.code, p.code, `fila ${i}: mismo codigo`);
      assert.equal(v.base_uom, p.base_uom, `fila ${i}: misma unidad`);
      assert.equal(roles(v), roles(p), `fila ${i}: mismos roles (insumo/semielaborado/terminado)`);
      assert.equal(Number(v.reorder_point || 0), Number(p.reorder_point || 0), `fila ${i}: mismo punto de reposicion`);
    }
    // Busqueda: q sobre NOMBRE (lavanda), sobre CODIGO (FRASCO) y mixto (base) da el MISMO
    // conjunto que /products -> el multi-key OR reproduce el buscador actual.
    for (const q of ['lavanda', 'FRASCO', 'base']) {
      const pf = await call('/products?q=' + q, { profile: 'administrador' });
      const vf = await call('/views/catalogo/data?limit=500&q=' + q, { profile: 'administrador' });
      const pIds = pf.json.map((x) => x.id).sort((a, b) => a - b);
      const vIds = vf.json.data.map((x) => x.id).sort((a, b) => a - b);
      assert.deepEqual(vIds, pIds, `q="${q}": la vista devuelve el mismo conjunto que /products`);
      assert.ok(pIds.length > 0, `q="${q}" matchea al menos un producto del demo`);
    }
  } finally { await close(); }
});

test('http: la vista "recetas" iguala 1:1 a /recipes (mismo orden + celdas de la grilla)', async () => {
  // Fase 4 de las vistas generativas: la pantalla Recetas se sirve desde la vista declarativa
  // "recetas" (base recipes + join products para nombre/codigo + count de recipe_items) en vez de
  // /recipes. Gate 1:1 ANTES de reemplazar: mismo conjunto, mismo orden y las mismas celdas que
  // muestra la grilla (producto de salida, receta, rinde, cantidad de componentes, version). Si la
  // vista divergiera de /recipes, este test se pone en rojo.
  const { call, close } = await startTestServer();
  try {
    const recs = await call('/recipes', { profile: 'administrador' });
    assert.equal(recs.status, 200);
    const view = await call('/views/recetas/data?limit=500', { profile: 'administrador' });
    assert.equal(view.status, 200);
    assert.equal(view.json.data.length, recs.json.length, 'misma cantidad de filas que /recipes');
    assert.ok(recs.json.length >= 2, 'el demo tiene recetas sembradas (semielaborado + terminado)');
    for (let i = 0; i < recs.json.length; i++) {
      const r = recs.json[i];
      const v = view.json.data[i];
      assert.equal(v.id, r.id, `fila ${i}: mismo id (mismo orden)`);
      assert.equal(v['out.name'], r.output_name, `fila ${i}: mismo producto de salida`);
      assert.equal(v['out.code'], r.output_code, `fila ${i}: mismo codigo de salida`);
      assert.equal(v.name, r.name, `fila ${i}: mismo nombre de receta`);
      assert.equal(Number(v.yield_qty), Number(r.yield_qty), `fila ${i}: mismo rinde`);
      assert.equal(v['comp.count'], (r.items || []).length, `fila ${i}: misma cantidad de componentes`);
      assert.equal(v.active_version || v.version, r.active_version || r.version, `fila ${i}: misma version`);
    }
  } finally { await close(); }
});

test('motor: agg sum sobre un join suma el campo numerico de las filas relacionadas', () => {
  const store = createMemoryStore();
  const p = store.insert('products', { code: 'x', name: 'X', base_uom: 'u' });
  store.insert('stock_movements', { product_id: p.id, location_kind: 'deposito', qty: 10 });
  store.insert('stock_movements', { product_id: p.id, location_kind: 'deposito', qty: 5 });
  store.insert('stock_movements', { product_id: p.id, location_kind: 'fabrica', qty: 3 });
  const def = validateViewDef(store, {
    slug: 'v_sum', base: 'products',
    joins: [{ alias: 'mov', table: 'stock_movements', on: { local: 'id', foreign: 'product_id' }, single: false }],
    columns: [
      { key: 'code', source: 'base' },
      { key: 'total', source: 'mov', agg: 'sum', field: 'qty', label: 'Total' },
    ],
  });
  assert.equal(def.columns[1].agg, 'sum');
  assert.equal(def.columns[1].field, 'qty');
  const out = runView(store, def, {});
  assert.equal(out.data[0]['mov.total'], 18, 'suma 10+5+3 de todas las filas del join');
  // agg sum sin field -> rechazo.
  assert.throws(() => validateViewDef(store, {
    slug: 'v_bad', base: 'products',
    joins: [{ alias: 'mov', table: 'stock_movements', on: { local: 'id', foreign: 'product_id' } }],
    columns: [{ source: 'mov', agg: 'sum' }],
  }), (e) => e.code === 'E_VALIDATION');
});

test('motor: columna pivot expande en una columna por valor discriminador (SUM por ubicacion)', () => {
  const store = createMemoryStore();
  const p = store.insert('products', { code: 'x', name: 'X', base_uom: 'u' });
  store.insert('stock_movements', { product_id: p.id, location_kind: 'deposito', qty: 100 });
  store.insert('stock_movements', { product_id: p.id, location_kind: 'deposito', qty: -30 });
  store.insert('stock_movements', { product_id: p.id, location_kind: 'fabrica', qty: 12 });
  store.insert('stock_movements', { product_id: p.id, location_kind: 'cuarentena', qty: 7 }); // kind extra (data)
  store.insert('locations', { kind: 'transito', name: 'Transito' }); // kind extra (values_from), sin movimientos
  const def = validateViewDef(store, {
    slug: 'v_pivot', base: 'products',
    joins: [{ alias: 'mov', table: 'stock_movements', on: { local: 'id', foreign: 'product_id' }, single: false }],
    columns: [
      { key: 'code', source: 'base' },
      {
        pivot: true, source: 'mov', pivot_on: 'location_kind', agg: 'sum', field: 'qty',
        fixed_values: ['deposito', 'fabrica', 'reparto'], values_from: { table: 'locations', field: 'kind' },
        value_labels: { deposito: { es: 'Deposito' } }, label: 'Por ubicacion',
      },
    ],
  });
  assert.equal(def.columns[1].pivot, true);
  const out = runView(store, def, {});
  // Columnas de salida: fixed (en orden) + extras (cuarentena, transito) ordenados alfabeticamente.
  const pivotCols = out.columns.filter((c) => c.pivot_value);
  assert.deepEqual(pivotCols.map((c) => c.pivot_value), ['deposito', 'fabrica', 'reparto', 'cuarentena', 'transito']);
  const row = out.data[0];
  assert.equal(row['mov.location_kind.deposito'], 70, 'deposito = 100 + (-30)');
  assert.equal(row['mov.location_kind.fabrica'], 12);
  assert.equal(row['mov.location_kind.reparto'], 0, 'kind fijo sin movimientos -> 0');
  assert.equal(row['mov.location_kind.cuarentena'], 7, 'kind extra descubierto en la data');
  assert.equal(row['mov.location_kind.transito'], 0, 'kind extra de values_from sin movimientos -> 0');
  // La etiqueta viene de value_labels cuando existe; si no, se humaniza el valor.
  assert.equal(pivotCols[0].label_i18n.es, 'Deposito');
  assert.equal(pivotCols[3].label_i18n.es, 'Cuarentena', 'valor sin label -> humanizado');
});

test('http: la vista "inventario" iguala 1:1 a /stock (celdas por ubicacion + total + bajo minimo)', async () => {
  // Fase 4 de las vistas generativas: el stock consolidado se sirve desde la vista declarativa
  // "inventario" (base products + join stock_movements pivoteado por location_kind con agg SUM) en
  // vez del calculo a mano de /stock. Gate 1:1 ANTES de reemplazar: mismo conjunto, mismo orden,
  // misma celda por ubicacion, mismo total y misma condicion de bajo-minimo. Si la vista divergiera
  // de /stock, este test se pone en rojo.
  const { call, close } = await startTestServer();
  try {
    const stock = await call('/stock', { profile: 'administrador' });
    assert.equal(stock.status, 200);
    const view = await call('/views/inventario/data?limit=500', { profile: 'administrador' });
    assert.equal(view.status, 200);
    assert.equal(view.json.data.length, stock.json.rows.length, 'misma cantidad de filas que /stock');
    assert.ok(stock.json.rows.length >= 8, 'el demo tiene stock sembrado');
    // Las columnas de ubicacion de /stock deben aparecer como columnas pivot en la vista.
    const viewPivotKinds = view.json.columns.filter((c) => c.pivot_value).map((c) => c.pivot_value);
    for (const c of stock.json.columns) {
      assert.ok(viewPivotKinds.includes(c.key), `la vista trae la columna de ubicacion "${c.key}"`);
    }
    let nonZero = 0;
    for (let i = 0; i < stock.json.rows.length; i++) {
      const s = stock.json.rows[i];
      const v = view.json.data[i];
      assert.equal(v.id, s.product_id, `fila ${i}: mismo producto (mismo orden)`);
      assert.equal(v.name, s.name, `fila ${i}: mismo nombre`);
      assert.equal(v.code, s.code, `fila ${i}: mismo codigo`);
      assert.equal(v.base_uom, s.base_uom, `fila ${i}: misma unidad`);
      for (const c of stock.json.columns) {
        assert.equal(v[`mov.location_kind.${c.key}`], s.cells[c.key], `fila ${i}: celda "${c.key}" igual al ledger`);
      }
      assert.equal(v['mov.total'], s.total, `fila ${i}: mismo total consolidado`);
      // below_reorder se deriva del total vs el punto de reposicion (misma condicion que /stock).
      const belowInView = Number(v['mov.total']) < Number(v.reorder_point || 0);
      assert.equal(belowInView, s.below_reorder, `fila ${i}: misma condicion de bajo minimo`);
      if (Number(s.total) !== 0) nonZero++;
    }
    assert.ok(nonZero > 0, 'al menos un producto con stock (el gate no es trivialmente cero)');
  } finally { await close(); }
});

test('http: una vista de un subdominio apagado deja de ofrecerse (auto-registro gateado)', async () => {
  const { call, close } = await startTestServer();
  try {
    cleanup();
    const created = await call('/admin/views', {
      method: 'POST', profile: 'administrador',
      body: { slug: TEST_SLUG, title: 'Prueba', domain: 'erp', module: 'stock', base: 'products', columns: [{ key: 'code', source: 'base' }] },
    });
    assert.equal(created.status, 201);

    // Visible con stock habilitado.
    let list = await call('/views', { profile: 'administrador' });
    assert.ok(list.json.views.some((v) => v.slug === TEST_SLUG), 'visible con stock ON');

    // Apago el subdominio stock -> la vista desaparece del listado visible.
    const off = await call('/admin/config/domains', { method: 'PUT', profile: 'administrador', body: { subdomains: { stock: false } } });
    assert.equal(off.status, 200);
    list = await call('/views', { profile: 'administrador' });
    assert.ok(!list.json.views.some((v) => v.slug === TEST_SLUG), 'oculta con stock OFF');

    // El admin igual la administra (defs completas).
    const adminList = await call('/admin/views', { profile: 'administrador' });
    assert.ok(adminList.json.views.some((v) => v.slug === TEST_SLUG), 'el admin la ve para administrarla');

    await call(`/admin/views/${TEST_SLUG}`, { method: 'DELETE', profile: 'administrador' });
  } finally { await close(); cleanup(); }
});
