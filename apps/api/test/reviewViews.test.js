import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { handler as bomImpact } from '../src/engine/plugins/bom_impact.plugin.js';
import { getReviewView, resolveReviewView, listReviewViews } from '../src/engine/review_views/index.js';

async function startTestServer() {
  const system = buildSystem();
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

test('review_views: los plugins drop-in estan registrados', () => {
  buildSystem();
  assert.equal(typeof getReviewView('recipe_impact')?.build, 'function');
  assert.equal(typeof getReviewView('purchase_suggestion')?.build, 'function');
  assert.equal(typeof getReviewView('default')?.build, 'function');
  assert.equal(resolveReviewView({ review_view: 'recipe_impact' }), 'recipe_impact');
  assert.equal(resolveReviewView({}), 'default'); // sin declarar -> default
  assert.ok(listReviewViews().some((v) => v.slug === 'recipe_impact'));
});

test('bom_impact: persiste el impacto en el contexto de la corrida (para la vista de revision)', () => {
  const { store } = buildSystem();
  // A es componente de la receta de B (B depende de A en cadena)
  const A = store.insert('products', { code: 'A', name: 'Base A', is_semifinished: 1, active: 1 });
  const B = store.insert('products', { code: 'B', name: 'Final B', is_finished: 1, active: 1 });
  const recA = store.insert('recipes', { output_product_id: A.id, version: 1, active_version: 1 });
  const recB = store.insert('recipes', { output_product_id: B.id, version: 1, active_version: 1 });
  store.insert('recipe_items', { recipe_id: recB.id, component_product_id: A.id, qty: 2, uom: 'u' });
  store.insert('production_lots', { product_id: B.id, status: 'open' });

  const run = store.insert('pipeline_runs', { pipeline_slug: 'cambio_receta', current_stage: 'impacto', run_status: 'active', context: { product_id: A.id, recipe_id: recA.id, new_version: 2 }, created_at: new Date().toISOString() });
  const out = bomImpact({ recipe_id: recA.id }, { store, run, user: { id: 1 } });
  assert.deepEqual(out.affected_products, [B.id]);
  const ctx = store.get('pipeline_runs', run.id).context;
  assert.deepEqual(ctx.impact_affected, [B.id]);
  assert.deepEqual(ctx.impact_open_lots, out.open_lots);
});

test('review (HTTP): /worklist/:id/review arma la vista de impacto de receta (bloques)', async () => {
  const { system, call, close } = await startTestServer();
  try {
    const store = system.store;
    const B = store.insert('products', { code: 'FIN-B', name: 'Final B', is_finished: 1, active: 1 });
    const A = store.insert('products', { code: 'SEMI-A', name: 'Base A', is_semifinished: 1, active: 1 });
    const run = store.insert('pipeline_runs', { pipeline_slug: 'cambio_receta', current_stage: 'impacto', run_status: 'active', context: { product_id: A.id, new_version: 2, impact_affected: [B.id], impact_open_lots: [77] }, created_at: new Date().toISOString() });
    const w = store.insert('work_queue', { origin: 'task', status: 'pending', run_id: run.id, kawa_slug: 'cambio_receta', task_key: 'revisar_impacto', surface: 'desktop', created_at: new Date().toISOString() });

    const res = await call(`/worklist/${w.id}/review`, { profile: 'encargado_fabrica' });
    assert.equal(res.status, 200);
    assert.equal(res.json.review_view, 'recipe_impact');
    // hay un bloque tabla con el producto afectado y una nota por el lote abierto
    const table = res.json.blocks.find((b) => b.type === 'table');
    assert.ok(table, 'trae la tabla de afectados');
    assert.ok(table.rows.some((r) => String(r[0]).includes('Final B')));
    assert.ok(res.json.blocks.some((b) => b.type === 'note' && /lote/i.test(b.text)));
  } finally {
    await close();
  }
});

test('review (HTTP): /worklist/:id/review arma la sugerencia de compra (tabla necesidad vs stock)', async () => {
  const { system, call, close } = await startTestServer();
  try {
    const store = system.store;
    const p = store.insert('products', { code: 'MP-Z', name: 'Insumo Z', is_material: 1, active: 1 });
    const run = store.insert('pipeline_runs', { pipeline_slug: 'planificacion_compras', current_stage: 'revision', run_status: 'active', context: { purchase_suggestions: [{ product_id: p.id, need: 100, on_hand: 20, to_buy: 88 }] }, created_at: new Date().toISOString() });
    const w = store.insert('work_queue', { origin: 'task', status: 'pending', run_id: run.id, kawa_slug: 'planificacion_compras', task_key: 'revisar_sugerencia', surface: 'desktop', created_at: new Date().toISOString() });

    const res = await call(`/worklist/${w.id}/review`, { profile: 'gerente_planta' });
    assert.equal(res.status, 200);
    assert.equal(res.json.review_view, 'purchase_suggestion');
    const table = res.json.blocks.find((b) => b.type === 'table');
    assert.ok(table.rows.some((r) => String(r[0]).includes('Insumo Z') && r[3] === '88'));
  } finally {
    await close();
  }
});

test('review (HTTP): el disenador ofrece exec_view review + la lista de review_views', async () => {
  const { call, close } = await startTestServer();
  try {
    const res = await call('/admin/config/task-plugins', { profile: 'administrador' });
    assert.equal(res.status, 200);
    assert.ok(res.json.exec_views.some((v) => v.value === 'review'));
    assert.ok(res.json.review_views.some((v) => v.slug === 'recipe_impact'));
    assert.ok(res.json.review_views.some((v) => v.slug === 'purchase_suggestion'));
  } finally {
    await close();
  }
});
