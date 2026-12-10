import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';

// Cambio de receta ejecutado por la Cola (modelo de ejecucion por workflow):
//  - El step editar_receta se completa DESDE LA COLA con la formula editada en su RESULT
//    (proposed_items/yield/name); el motor la mezcla en el contexto de la corrida.
//  - Un validador de integridad (validate_recipe_edit) rechaza al dar Done una formula
//    incoherente (vacia, cantidades <= 0, auto-ciclo).
//  - La version nueva se APLICA recien cuando el Gerente aprueba: la vigente no se pisa.

const fabrica = { id: 2, roles: [{ location_scope: 'fabrica' }] };
const gerente = { id: 3, roles: [{ location_scope: 'global' }] };

function pendingApproval(store, runId) {
  return store.findOne('approval_requests', (r) => r.run_id === runId && r.status === 'pending');
}
function itemsOf(store, recipeId) {
  return store.find('recipe_items', (r) => r.recipe_id === recipeId)
    .map((r) => ({ component_product_id: r.component_product_id, qty: r.qty }))
    .sort((a, b) => a.component_product_id - b.component_product_id);
}

test('cambio de receta: la formula editada se aplica SOLO tras la aprobacion del Gerente', async () => {
  const { kawa, store } = buildSystem({ seedDemo: true });
  const base = store.findOne('products', (p) => p.code === 'BASE-LAV');
  const agua = store.findOne('products', (p) => p.code === 'AGUA-DEST');
  const alcohol = store.findOne('products', (p) => p.code === 'ALCOHOL-96');
  const recipe = store.findOne('recipes', (r) => r.output_product_id === base.id);
  const before = itemsOf(store, recipe.id);
  assert.equal(before.length, 3, 'la receta semilla tiene 3 componentes');

  // Propone una formula nueva: solo agua + alcohol, cantidades distintas, y rinde/nombre nuevos.
  const proposed_items = [
    { component_product_id: agua.id, qty: 70, uom: 'L' },
    { component_product_id: alcohol.id, qty: 30, uom: 'L' },
  ];
  // El launcher crea la corrida con el CONTEXTO del producto (sin la formula); la formula
  // editada viaja en el RESULT del step editar_receta que se completa desde la Cola.
  const run = await kawa.startRun('cambio_receta', {
    context: { recipe_id: recipe.id, output_product_id: base.id, new_version: 2 },
    user: fabrica,
  });

  await kawa.completeTask(run.id, 'editar_receta', {
    user: fabrica,
    result: { proposed_items, proposed_yield: 120, proposed_name: 'Base lavanda v2' },
  });
  await kawa.completeTask(run.id, 'revisar_impacto', { user: fabrica });

  // ANTES de aprobar: la vigente NO se toca (la version nueva queda en espera).
  const midway = itemsOf(store, recipe.id);
  assert.deepEqual(midway, before, 'la receta vigente sigue intacta hasta la aprobacion');
  const recMid = store.get('recipes', recipe.id);
  assert.equal(recMid.active_version, 1, 'sigue vigente la v1 hasta aprobar');

  const req = pendingApproval(store, run.id);
  assert.ok(req, 'quedo una aprobacion pendiente del Gerente');
  await kawa.decideApproval(req.id, { decision: 'approve', user: gerente });

  // DESPUES de aprobar: la formula editada quedo aplicada.
  const after = itemsOf(store, recipe.id);
  assert.deepEqual(after, [
    { component_product_id: agua.id, qty: 70 },
    { component_product_id: alcohol.id, qty: 30 },
  ], 'la formula quedo reemplazada por la propuesta');
  const recAfter = store.get('recipes', recipe.id);
  assert.equal(recAfter.active_version, 2, 'la version nueva quedo activa');
  assert.equal(recAfter.yield_qty, 120);
  assert.equal(recAfter.name, 'Base lavanda v2');
  assert.equal(store.get('pipeline_runs', run.id).run_status, 'completed');
});

test('cambio de receta: el validador de integridad rechaza dar Done con una formula vacia', async () => {
  const { kawa, store } = buildSystem({ seedDemo: true });
  const base = store.findOne('products', (p) => p.code === 'BASE-LAV');
  const recipe = store.findOne('recipes', (r) => r.output_product_id === base.id);

  const run = await kawa.startRun('cambio_receta', {
    context: { recipe_id: recipe.id, output_product_id: base.id, new_version: 3 },
    user: fabrica,
  });
  // Sin componentes -> el motor rechaza el complete (validate_recipe_edit) y la corrida no avanza.
  await assert.rejects(
    () => kawa.completeTask(run.id, 'editar_receta', { user: fabrica, result: { proposed_yield: 1, proposed_items: [] } }),
    (e) => e.code === 'E_TASK_INVALID',
  );
  assert.equal(store.get('pipeline_runs', run.id).current_stage, 'propuesta', 'un Done invalido no avanza la corrida');
});
