import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { applyMapping, runTransform, validateMapping, parseCsv, csvToRows } from '../src/domain/etl.js';
import { listConnectors, getConnector } from '../src/engine/connectors/registry.js';
import { handler as etlSync } from '../src/engine/plugins/etl_sync.plugin.js';
import { handler as etlExtract } from '../src/engine/plugins/etl_extract.plugin.js';
import { handler as etlTransform } from '../src/engine/plugins/etl_transform.plugin.js';
import { handler as etlLoad } from '../src/engine/plugins/etl_load.plugin.js';
import { getPlugin } from '../src/engine/actions/registry.js';

async function startTestServer() {
  const system = buildSystem();
  const app = createServer(system, { lang: 'es', allowHeaderAuth: true });
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  const call = async (path, { method = 'GET', profile = null } = {}) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(profile ? { 'x-profile': profile } : {}) } });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };
  return { system, call, close: () => new Promise((r) => srv.close(r)) };
}

// ---------------- Transform (nucleo puro) ----------------

test('etl (transform): mapea rename/const/default/type y separa las columnas no mapeadas', () => {
  const { mapped, extras } = applyMapping(
    { Codigo: 'A1', Nombre: 'Cosa', Precio: '12.5', Marca: 'Acme' },
    { fields: [
      { from: 'Codigo', to: 'code' },
      { from: 'Nombre', to: 'name' },
      { from: 'Precio', to: 'price', type: 'number' },
      { to: 'active', const: 1 },
      { from: 'UOM', to: 'base_uom', default: 'u' },
    ] },
  );
  assert.equal(mapped.code, 'A1');
  assert.equal(mapped.price, 12.5); // coerced a number
  assert.equal(mapped.active, 1); // const
  assert.equal(mapped.base_uom, 'u'); // default (UOM ausente)
  assert.deepEqual(extras, { Marca: 'Acme' }); // no mapeada -> extra (candidata a atributo)
});

test('etl (transform): validateMapping rechaza formas invalidas', () => {
  assert.equal(validateMapping(null).ok, false);
  assert.equal(validateMapping({ fields: [] }).ok, false);
  assert.equal(validateMapping({ fields: [{ from: 'x' }] }).ok, false); // sin "to"
  assert.equal(validateMapping({ fields: [{ to: 'y' }] }).ok, false); // sin origen
  assert.equal(validateMapping({ fields: [{ to: 'y', const: 1 }] }).ok, true);
  const stats = runTransform([{ a: 1 }, { a: 2 }], { fields: [{ from: 'a', to: 'b' }] }).stats;
  assert.deepEqual(stats, { in: 2, out: 2 });
});

// ---------------- CSV (planillas) ----------------

test('etl (csv): parseCsv maneja comillas, comas y saltos de linea dentro de campos', () => {
  const text = 'code,name,note\nA1,"Locion, 500ml","linea1\nlinea2"\nA2,Simple,ok\n';
  const rows = csvToRows(text);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].code, 'A1');
  assert.equal(rows[0].name, 'Locion, 500ml'); // coma dentro de comillas no parte el campo
  assert.equal(rows[0].note, 'linea1\nlinea2'); // salto de linea dentro de comillas
  assert.equal(rows[1].name, 'Simple');
  // comilla escapada "" y CSV vacio
  assert.equal(parseCsv('a\n"di ""x"" jo"')[1][0], 'di "x" jo');
  assert.deepEqual(csvToRows(''), []);
});

test('etl (csv): el conector csv alimenta un etl_sync hacia el catalogo', async () => {
  const { store } = buildSystem();
  const x = { store, user: { id: 1 } };
  const r = await etlSync({
    source: { connector: 'csv', text: 'Codigo,Nombre,Marca\nCSV-1,Producto CSV,Acme\nCSV-2,Otro CSV,Beta\n' },
    mapping: { fields: [{ from: 'Codigo', to: 'code' }, { from: 'Nombre', to: 'name' }] },
    target: { connector: 'catalog_products', key: 'code' },
  }, x);
  assert.equal(r.extracted, 2);
  assert.equal(r.load.inserted, 2);
  const p = store.findOne('products', (p0) => p0.code === 'CSV-1');
  assert.equal(p.name, 'Producto CSV');
  assert.equal(p.attributes_json.Marca, 'Acme'); // columna no mapeada -> auto-atributo
});

// ---------------- Registro de conectores ----------------

test('etl (conectores): estan registrados los built-in y los externos credencial-gated', () => {
  buildSystem(); // dispara la carga drop-in de conectores
  const list = listConnectors();
  const slugs = list.map((c) => c.slug);
  assert.ok(slugs.includes('memory'));
  assert.ok(slugs.includes('catalog_products'));
  assert.ok(slugs.includes('google_sheets'));

  const gs = list.find((c) => c.slug === 'google_sheets');
  assert.equal(gs.requires_credentials, true);
  assert.equal(gs.implemented, false, 'un externo sin credenciales no figura como implementado');

  const cat = list.find((c) => c.slug === 'catalog_products');
  assert.equal(cat.implemented, true);
  assert.equal(cat.can_read && cat.can_write, true);
});

test('etl (conectores): un conector externo sin credenciales falla accionable, no finge', async () => {
  buildSystem();
  const gs = getConnector('google_sheets');
  await assert.rejects(() => gs.read({}, {}), (e) => e.code === 'E_CONNECTOR_NOT_CONFIGURED');
});

// ---------------- etl_sync end-to-end (impacto real) ----------------

test('etl_sync: extrae de memoria, transforma y carga en el catalogo (con auto-atributo)', async () => {
  const { store } = buildSystem();
  const x = { store, user: { id: 1 } };
  const cfg = {
    source: { connector: 'memory', rows: [{ Codigo: 'ETL-1', Nombre: 'Producto ETL', UOM: 'L', Marca: 'Acme', Lote: 'X9' }] },
    mapping: { fields: [
      { from: 'Codigo', to: 'code' },
      { from: 'Nombre', to: 'name' },
      { from: 'UOM', to: 'base_uom', default: 'u' },
    ] },
    target: { connector: 'catalog_products', key: 'code' },
  };
  const r1 = await etlSync(cfg, x);
  assert.equal(r1.extracted, 1);
  assert.equal(r1.load.inserted, 1);

  const p = store.findOne('products', (x0) => x0.code === 'ETL-1');
  assert.ok(p, 'el producto se cargo en el catalogo');
  assert.equal(p.name, 'Producto ETL');
  assert.equal(p.base_uom, 'L');
  // columnas no mapeadas (Marca, Lote) -> attributes_json (auto-atributo, campo nuevo como dato)
  assert.equal(p.attributes_json.Marca, 'Acme');
  assert.equal(p.attributes_json.Lote, 'X9');

  // segunda corrida con el mismo code -> UPDATE, no duplica
  cfg.source.rows = [{ Codigo: 'ETL-1', Nombre: 'Producto ETL v2', UOM: 'L' }];
  const r2 = await etlSync(cfg, x);
  assert.equal(r2.load.updated, 1);
  assert.equal(r2.load.inserted, 0);
  assert.equal(store.find('products', (x0) => x0.code === 'ETL-1').length, 1);
  assert.equal(store.findOne('products', (x0) => x0.code === 'ETL-1').name, 'Producto ETL v2');
});

test('etl_sync: dry_run previsualiza sin escribir; conector inexistente falla accionable', async () => {
  const { store } = buildSystem();
  const x = { store, user: { id: 1 } };
  const before = store.all('products').length;
  const dry = await etlSync({
    source: { connector: 'memory', rows: [{ c: 'D1' }] },
    mapping: { fields: [{ from: 'c', to: 'code' }] },
    target: { connector: 'catalog_products' },
    dry_run: true,
  }, x);
  assert.equal(dry.dry_run, true);
  assert.equal(dry.transformed, 1);
  assert.equal(store.all('products').length, before, 'dry_run no escribe');

  await assert.rejects(
    () => etlSync({ source: { connector: 'no_existe' }, mapping: { fields: [{ from: 'a', to: 'b' }] }, target: { connector: 'memory' } }, x),
    (e) => e.code === 'E_CONNECTOR_NOT_FOUND',
  );
});

// ---------------- ETL granular: extract -> transform -> load encadenados ----------------

test('etl granular: extract -> transform -> load encadenados por el contexto cargan el catalogo', async () => {
  const { store } = buildSystem();
  // corrida real: cada paso deja/toma su lote en el contexto (como en un kawa)
  const run = store.insert('pipeline_runs', { pipeline_slug: 'import', current_stage: 's', run_status: 'active', context: {}, created_at: new Date().toISOString() });
  const x = { store, run, user: { id: 1 } };

  const e = await etlExtract({ source: { connector: 'memory', rows: [{ Codigo: 'G-1', Nombre: 'Granular uno', Marca: 'Acme' }, { Codigo: 'G-2', Nombre: 'Granular dos' }] } }, x);
  assert.equal(e.extracted, 2);
  assert.equal(e.into, 'etl_rows');
  // el lote crudo quedo en el contexto para el paso siguiente
  assert.equal(store.get('pipeline_runs', run.id).context.etl_rows.length, 2);

  const t = await etlTransform({ mapping: { fields: [{ from: 'Codigo', to: 'code' }, { from: 'Nombre', to: 'name' }] } }, x);
  assert.equal(t.transformed, 2);
  // el lote transformado piso el contexto (mismo into por default)
  assert.equal(store.get('pipeline_runs', run.id).context.etl_rows[0].code, 'G-1');

  const l = await etlLoad({ target: { connector: 'catalog_products', key: 'code' } }, x);
  assert.equal(l.loaded, 2);
  assert.equal(l.load.inserted, 2);

  const p = store.findOne('products', (p0) => p0.code === 'G-1');
  assert.equal(p.name, 'Granular uno');
  assert.equal(p.attributes_json.Marca, 'Acme'); // columna no mapeada -> auto-atributo, igual que etl_sync
});

test('etl granular: transform valida el mapping; load dry_run no escribe; rows explicitas evitan el contexto', async () => {
  const { store } = buildSystem();
  const x = { store, user: { id: 1 } }; // sin corrida: se usa cfg.rows explicito

  // mapping invalido -> ForgeError, no transforma a medias
  await assert.rejects(() => etlTransform({ rows: [{ a: 1 }], mapping: { fields: [{ from: 'a' }] } }, x), (err) => err.code === 'E_ETL_MAPPING');

  // rows explicitas (sin contexto): transform devuelve el lote sin persistir
  const t = await etlTransform({ rows: [{ a: 1 }, { a: 2 }], mapping: { fields: [{ from: 'a', to: 'code' }] } }, x);
  assert.equal(t.transformed, 2);
  assert.equal(t.sample[0].code, 1);

  // load dry_run: previsualiza sin escribir
  const before = store.all('products').length;
  const dry = await etlLoad({ rows: t.sample, target: { connector: 'catalog_products', key: 'code' }, dry_run: true }, x);
  assert.equal(dry.dry_run, true);
  assert.equal(dry.to_load, 2);
  assert.equal(store.all('products').length, before, 'dry_run no escribe');

  // conector inexistente -> accionable
  await assert.rejects(() => etlExtract({ source: { connector: 'no_existe' } }, x), (err) => err.code === 'E_CONNECTOR_NOT_FOUND');
  await assert.rejects(() => etlLoad({ rows: [], target: { connector: 'no_existe' } }, x), (err) => err.code === 'E_CONNECTOR_NOT_FOUND');
});

test('etl granular: los tres plugins quedan registrados drop-in en el motor', () => {
  buildSystem(); // dispara la carga de plugins
  assert.equal(typeof getPlugin('etl_extract'), 'function');
  assert.equal(typeof getPlugin('etl_transform'), 'function');
  assert.equal(typeof getPlugin('etl_load'), 'function');
});

// ---------------- Descubrimiento HTTP ----------------

test('etl (HTTP): /admin/etl/connectors lista registrados + fuentes/destinos; no-admin 403', async () => {
  const { call, close } = await startTestServer();
  try {
    const res = await call('/admin/etl/connectors', { profile: 'administrador' });
    assert.equal(res.status, 200);
    assert.ok(res.json.registered.some((c) => c.slug === 'catalog_products'));
    assert.ok(res.json.sources.some((s) => s.slug === 'google_sheets'));
    assert.ok(res.json.sinks.some((s) => s.slug === 'afip'));

    const denied = await call('/admin/etl/connectors', { profile: 'encargado_fabrica' });
    assert.equal(denied.status, 403);
  } finally {
    await close();
  }
});
