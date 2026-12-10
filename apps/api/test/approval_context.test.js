import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { getApprovalView, resolveApprovalView, listApprovalViews } from '../src/engine/approval_views/index.js';

// Contexto de decision de una aprobacion: cada tarea de aprobacion declara (configurable) un
// plugin de VISTA (approval_view, drop-in en engine/approval_views) que arma la info necesaria
// para decidir dentro del modal. Ej cambio de receta: receta vigente vs propuesta + motivo.
// Se asevera el registro (unit) y el flujo REAL por HTTP hasta la aprobacion.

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

test('registro de vistas: default + recipe_change cargados como plugins drop-in', () => {
  assert.ok(getApprovalView('default'), 'la vista generica default esta registrada');
  assert.ok(getApprovalView('recipe_change'), 'la vista recipe_change esta registrada');
  const slugs = listApprovalViews().map((v) => v.slug);
  assert.ok(slugs.includes('default') && slugs.includes('recipe_change'));
});

test('resolveApprovalView: explicito manda > convencion por template > default', () => {
  assert.equal(resolveApprovalView({ approval_view: 'recipe_change' }), 'recipe_change');
  assert.equal(resolveApprovalView({ template_slug: 'aprobacion_cambio_receta' }), 'recipe_change');
  assert.equal(resolveApprovalView({ template_slug: 'aprobacion_mermas' }), 'default');
  assert.equal(resolveApprovalView({}), 'default');
});

test('vista generica (default): arma bloques con el contexto de la corrida (merma/tolerancia)', () => {
  const view = getApprovalView('default');
  const out = view.build({ template_slug: 'aprobacion_mermas' }, { run: { context: { waste_pct: 12.5, tolerance_pct: 5 } } });
  assert.ok(Array.isArray(out.blocks) && out.blocks.length > 0);
  const fields = out.blocks.find((b) => b.type === 'fields');
  assert.ok(fields, 'hay un bloque de campos');
  assert.ok(fields.rows.some((r) => r.k === 'Merma'), 'incluye la merma');
});

test('task-plugins: el selector del disenador lista las vistas de aprobacion disponibles', async () => {
  const { call, close } = await startTestServer();
  try {
    const res = await call('/admin/config/task-plugins', { profile: 'administrador' });
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.json.approval_views), 'expone approval_views');
    const slugs = res.json.approval_views.map((v) => v.slug);
    assert.ok(slugs.includes('recipe_change') && slugs.includes('default'));
  } finally {
    await close();
  }
});

test('cambio de receta end-to-end: la aprobacion trae vigente vs propuesta + motivo', async () => {
  const { system, call, close } = await startTestServer();
  try {
    const store = system.store;
    const recipe = store.all('recipes')[0];
    assert.ok(recipe, 'el seed trae al menos una receta');
    const outId = recipe.output_product_id;
    const curItems = store.find('recipe_items', (it) => Number(it.recipe_id) === Number(recipe.id));
    assert.ok(curItems.length > 0, 'la receta tiene componentes');

    // 1) Arrancar cambio_receta con el producto (igual que el launcher del frontend).
    const created = await call('/runs', {
      method: 'POST', profile: 'encargado_fabrica',
      body: { pipeline_slug: 'cambio_receta', context: { recipe_id: recipe.id, output_product_id: outId, new_version: (recipe.active_version || recipe.version || 1) + 1 } },
    });
    assert.equal(created.status, 201);
    const runId = created.json.id;

    // 2) Ejecutar "editar_receta" desde la cola con la formula editada + motivo.
    let wl = await call('/me/worklist', { profile: 'encargado_fabrica' });
    const edit = wl.json.items.find((i) => i.task_key === 'editar_receta');
    assert.ok(edit, 'la tarea editar_receta esta en la cola de fabrica');
    assert.equal(edit.form.exec_view, 'recipe_editor', 'abre el editor de recetas');
    const proposed_items = curItems.map((it, idx) => ({ component_product_id: it.component_product_id, qty: Number(it.qty) + (idx === 0 ? 7 : 0), uom: it.uom || 'u' }));
    const done = await call('/worklist/' + edit.id + '/complete', {
      method: 'POST', profile: 'encargado_fabrica',
      body: { result: { proposed_name: recipe.name, proposed_yield: recipe.yield_qty || 1, proposed_items, proposed_reason: 'Ajuste de formula por prueba automatica' } },
    });
    assert.equal(done.status, 200);

    // 3) Ejecutar "revisar_impacto" -> avanza a aprobacion (on_enter crea la solicitud).
    wl = await call('/me/worklist', { profile: 'encargado_fabrica' });
    const rev = wl.json.items.find((i) => i.task_key === 'revisar_impacto');
    assert.ok(rev, 'la tarea revisar_impacto esta en la cola');
    await call('/worklist/' + rev.id + '/complete', { method: 'POST', profile: 'encargado_fabrica', body: { result: {} } });

    // 4) La aprobacion existe, con su approval_view declarado.
    const appr = await call('/approvals?status=pending', { profile: 'gerente_planta' });
    const a = (appr.json || []).find((x) => x.run_id === runId);
    assert.ok(a, 'se creo la aprobacion del cambio de receta');
    assert.equal(a.approval_view, 'recipe_change', 'la aprobacion guardo su vista configurada');

    // 5) El contexto del modal: vigente + propuesta (con diff) + motivo.
    const ctx = await call('/approvals/' + a.id + '/context', { profile: 'gerente_planta' });
    assert.equal(ctx.status, 200);
    assert.equal(ctx.json.approval_view, 'recipe_change');
    const tables = ctx.json.blocks.filter((b) => b.type === 'table');
    assert.ok(tables.some((t) => t.label === 'Receta vigente'), 'muestra la receta vigente');
    const prop = tables.find((t) => t.label === 'Cambio propuesto');
    assert.ok(prop && prop.rows.length > 0, 'muestra el cambio propuesto');
    assert.ok(Array.isArray(prop.row_tags) && prop.row_tags.includes('change'), 'marca el componente modificado');
    const notes = ctx.json.blocks.filter((b) => b.type === 'note');
    assert.ok(notes.some((n) => /prueba automatica/i.test(n.text || '')), 'muestra el motivo del cambio');
  } finally {
    await close();
  }
});
