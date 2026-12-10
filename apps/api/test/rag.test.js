// BD RAG: ingesta desde el estado del ERP + recuperacion BM25-lite y su endpoint HTTP.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { tokenize, buildRagDocuments, reindexRag, queryRag } from '../src/domain/rag.js';

async function startTestServer() {
  const system = buildSystem({ seedDemo: true });
  const app = createServer(system, { lang: 'es', allowHeaderAuth: true });
  const srv = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  const call = async (path, { method = 'GET', profile = null, body = null } = {}) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(profile ? { 'x-profile': profile } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };
  return { system, call, close: () => new Promise((r) => srv.close(r)) };
}

test('tokenize: minusculas, sin acentos, sin stopwords, len>=2', () => {
  assert.deepEqual(tokenize('Loción de Lavanda 500ml'), ['locion', 'lavanda', '500ml']);
  assert.deepEqual(tokenize('el de la y a'), [], 'solo stopwords -> vacio');
});

test('ingesta: el corpus cubre productos, recetas, presentaciones, ubicaciones, circuitos y vistas', () => {
  const system = buildSystem({ seedDemo: true });
  const docs = buildRagDocuments(system);
  const kinds = new Set(docs.map((d) => d.kind));
  for (const k of ['product', 'recipe', 'location', 'pipeline', 'view']) assert.ok(kinds.has(k), `falta kind ${k} en el corpus`);
  assert.ok(docs.some((d) => d.ref === 'product:' + system.store.findOne('products', (p) => p.code === 'LOCION-LAV-500').id));
  // la vista de ejemplo committeada se ingesta y describe su forma (tablas + columnas)
  const vdoc = docs.find((d) => d.ref === 'view:catalogo_productos');
  assert.ok(vdoc, 'la vista catalogo_productos debe estar en el corpus');
  assert.match(vdoc.text, /products/, 'el doc de la vista nombra su tabla base');
});

test('reindex idempotente: dos corridas no duplican (upsert por ref)', () => {
  const system = buildSystem({ seedDemo: true }); // ya reindexado en bootstrap
  const before = system.store.all('rag_documents').length;
  const r2 = reindexRag(system);
  const after = system.store.all('rag_documents').length;
  assert.equal(before, after, 'no debe crecer el corpus al reindexar');
  assert.equal(r2.created, 0, 'la segunda corrida no crea, solo actualiza');
});

test('queryRag: recupera el producto correcto por nombre y ordena por score', () => {
  const system = buildSystem({ seedDemo: true });
  const out = queryRag(system, 'locion de lavanda', { k: 3 });
  assert.ok(out.results.length >= 1);
  assert.ok(out.results[0].score > 0);
  // el doc del producto o su receta debe estar entre los primeros
  assert.ok(out.results.some((r) => /LOCION-LAV-500|lavanda/i.test(r.title + r.snippet)));
});

test('queryRag: filtro por kind acota el corpus', () => {
  const system = buildSystem({ seedDemo: true });
  const out = queryRag(system, 'lavanda', { k: 5, kind: 'recipe' });
  assert.ok(out.results.every((r) => r.kind === 'recipe'));
});

test('HTTP /rag/query: autenticado devuelve resultados fundados; anonimo 401; sin q 400', async () => {
  const { call, close } = await startTestServer();
  try {
    const anon = await call('/rag/query?q=lavanda');
    assert.equal(anon.status, 401);

    const ok = await call('/rag/query?q=' + encodeURIComponent('donde hay frascos'), { profile: 'encargado_deposito' });
    assert.equal(ok.status, 200);
    assert.ok(Array.isArray(ok.json.results));
    assert.ok(ok.json.results.some((r) => /frasco/i.test(r.title + r.snippet)), 'debe encontrar el frasco');

    const noq = await call('/rag/query', { profile: 'encargado_deposito' });
    assert.equal(noq.status, 400);
  } finally {
    await close();
  }
});

test('queryRag: recupera una vista por su titulo con el filtro kind=view', () => {
  const system = buildSystem({ seedDemo: true });
  const out = queryRag(system, 'catalogo de productos', { k: 5, kind: 'view' });
  assert.ok(out.results.length >= 1, 'debe recuperar al menos una vista');
  assert.ok(out.results.every((r) => r.kind === 'view'));
  assert.ok(out.results.some((r) => r.ref === 'view:catalogo_productos'));
});

test('HTTP: crear una vista reindexa el corpus (auto-registro en la RAG) y borrarla lo saca', async () => {
  const { call, close } = await startTestServer();
  const slug = 'zz_rag_view_test';
  try {
    // Antes de crearla, el asistente no la conoce.
    const pre = await call('/rag/query?q=' + encodeURIComponent('reporte auditoria rag') + '&kind=view', { profile: 'administrador' });
    assert.equal(pre.status, 200);
    assert.ok(!pre.json.results.some((r) => r.ref === `view:${slug}`), 'no debe existir antes de crearla');

    // Crear la vista via el ABM -> el choke-point auditConfig(entity:view) reindexa el corpus.
    const created = await call('/admin/views', {
      method: 'POST', profile: 'administrador',
      body: {
        slug,
        title_i18n: { es: 'Reporte auditoria RAG' },
        description_i18n: { es: 'Vista de prueba para el reindex del asistente.' },
        domain: 'erp', module: 'stock', base: 'products',
        columns: [{ key: 'name', source: 'base', label_i18n: { es: 'Nombre' } }],
        sort: { key: 'name', source: 'base', dir: 'asc' },
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));

    // Ahora el asistente SI la encuentra -> el reindex ocurrio de verdad al crear.
    const post = await call('/rag/query?q=' + encodeURIComponent('reporte auditoria rag') + '&kind=view', { profile: 'administrador' });
    assert.equal(post.status, 200);
    assert.ok(post.json.results.some((r) => r.ref === `view:${slug}`), 'la vista nueva debe aparecer en el corpus tras crearla');

    // Borrarla tambien reindexa -> sale del corpus.
    const del = await call(`/admin/views/${slug}`, { method: 'DELETE', profile: 'administrador' });
    assert.equal(del.status, 200);
    const after = await call('/rag/query?q=' + encodeURIComponent('reporte auditoria rag') + '&kind=view', { profile: 'administrador' });
    assert.ok(!after.json.results.some((r) => r.ref === `view:${slug}`), 'la vista borrada no debe quedar en el corpus');
  } finally {
    // Limpieza incondicional: la vista de prueba no debe quedar en disco ni en el Map vivo.
    await call(`/admin/views/${slug}`, { method: 'DELETE', profile: 'administrador' }).catch(() => {});
    await close();
  }
});

test('HTTP /rag/reindex: administrador reindexa; operativo 403', async () => {
  const { call, close } = await startTestServer();
  try {
    const denied = await call('/rag/reindex', { method: 'POST', profile: 'encargado_deposito' });
    assert.equal(denied.status, 403);

    const ok = await call('/rag/reindex', { method: 'POST', profile: 'administrador' });
    assert.equal(ok.status, 200);
    assert.ok(ok.json.total >= 1);
  } finally {
    await close();
  }
});
