// Fidelidad del proyector relacional 3NF (modulo puro, sin DB -> corre siempre en CI).
// Verifica la reconciliacion de asimetrias productor/consumidor (SQ 7): renames de campo,
// PK compuestas, coercion de tipos y cobertura total de las tablas del esquema.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SPECS, PROJECTION_ORDER, projectRow, upsertSql, deleteSql } from '../src/data/relationalProjector.js';

function cols(engineTable, row) {
  const p = projectRow(engineTable, row);
  const map = {};
  p.columns.forEach((c, i) => (map[c] = p.values[i]));
  return { p, map };
}

test('renames de campo objeto -> *_json', () => {
  const { map } = cols('pipeline_runs', { id: 1, pipeline_slug: 'x', current_stage: 's', run_status: 'active', context: { a: 1 } });
  assert.equal(map.context_json, JSON.stringify({ a: 1 }));
  assert.ok(!('context' in map), 'no debe quedar la columna context sin sufijo');

  assert.equal(cols('run_tasks', { id: 1, run_id: 1, result: { ok: true } }).map.result_json, JSON.stringify({ ok: true }));
  assert.equal(cols('run_events', { id: 1, run_id: 1, kind: 'k', data: { z: 2 } }).map.data_json, JSON.stringify({ z: 2 }));
  assert.equal(cols('workflow_execution_log', { id: 1, run_id: 1, out: { r: 1 } }).map.out_json, JSON.stringify({ r: 1 }));
});

test('sazanami_runs: trigger_payload/steps/step_outputs -> *_json', () => {
  const { map } = cols('sazanami_runs', { id: 1, recipe_slug: 's', trigger_payload: { p: 1 }, steps: [1, 2], step_outputs: [{ o: 1 }] });
  assert.equal(map.trigger_payload_json, JSON.stringify({ p: 1 }));
  assert.equal(map.steps_json, JSON.stringify([1, 2]));
  assert.equal(map.step_outputs_json, JSON.stringify([{ o: 1 }]));
});

test('snapshot_corrections: from/to/at -> from_qty/to_qty/corrected_at', () => {
  const { map } = cols('snapshot_corrections', { id: 1, product_id: 5, location_kind: 'deposito', from: 10, to: 8, at: '2026-08-19T17:00:00.000Z' });
  assert.equal(map.from_qty, 10);
  assert.equal(map.to_qty, 8);
  assert.equal(map.corrected_at, '2026-08-19 17:00:00');
  assert.ok(!('from' in map) && !('to' in map) && !('at' in map));
});

test('warehouse_freezes: at -> frozen_at', () => {
  const { map } = cols('warehouse_freezes', { id: 1, location_kind: 'deposito', run_id: 3, status: 'frozen', at: '2026-08-19T17:05:09.500Z' });
  assert.equal(map.frozen_at, '2026-08-19 17:05:09');
  assert.ok(!('at' in map));
});

test('PK compuesta: user_profiles descarta el id sintetico del store', () => {
  const { p, map } = cols('user_profiles', { id: 42, user_id: 1, profile_id: 5 });
  assert.deepEqual(p.columns.sort(), ['profile_id', 'user_id']);
  assert.ok(!('id' in map), 'user_profiles no tiene columna id en el esquema relacional');
  assert.deepEqual(p.pk, ['user_id', 'profile_id']);
});

test('PK compuesta: stock_snapshots descarta id y usa (product_id, location_kind)', () => {
  const { p, map } = cols('stock_snapshots', { id: 9, product_id: 7, location_kind: 'fabrica', qty: 3, recomputed_at: '2026-08-19T00:00:00Z' });
  assert.ok(!('id' in map));
  assert.deepEqual(p.pk, ['product_id', 'location_kind']);
});

test('coercion de tipos: boolean -> 1/0, ISO -> DATETIME, objeto json -> string', () => {
  const { map } = cols('products', { id: 1, code: 'P1', name: 'Agua', is_material: true, is_finished: false, attributes_json: { lote: 'A' }, active: true, created_at: '2026-08-19T12:34:56.789Z' });
  assert.equal(map.is_material, 1);
  assert.equal(map.is_finished, 0);
  assert.equal(map.active, 1);
  assert.equal(map.attributes_json, JSON.stringify({ lote: 'A' }));
  assert.equal(map.created_at, '2026-08-19 12:34:56');
});

test('lista blanca: campos del motor fuera del esquema se descartan', () => {
  // recipes: 'activated_at' lo agrega activate_recipe_version pero NO es columna.
  const { map } = cols('recipes', { id: 1, output_product_id: 2, version: 1, active_version: 2, activated_at: '2026-08-19T00:00:00Z', status: 'active' });
  assert.ok(!('activated_at' in map), 'activated_at no es columna: se descarta');
  assert.equal(map.active_version, 2);
  // pipeline_runs: un campo interno como _marker se descarta.
  assert.ok(!('_marker' in cols('pipeline_runs', { id: 1, pipeline_slug: 'x', current_stage: 's', run_status: 'active', _marker: 'zzz' }).map));
});

test('valores null preservados; undefined omitido', () => {
  const { map } = cols('production_lots', { id: 1, code: 'L1', product_id: 2, recipe_id: null, planned_qty: 10, status: 'planned', closed_at: undefined });
  assert.equal(map.recipe_id, null);
  assert.ok(!('closed_at' in map), 'undefined no se incluye');
});

test('upsertSql: ON DUPLICATE actualiza no-PK y placeholders coinciden', () => {
  const p = projectRow('products', { id: 1, code: 'P1', name: 'Agua' });
  const sql = upsertSql(p);
  assert.match(sql, /INSERT INTO `products`/);
  assert.match(sql, /ON DUPLICATE KEY UPDATE/);
  assert.doesNotMatch(sql, /UPDATE.*`id` = VALUES\(`id`\)/, 'no debe actualizar la PK id');
  assert.equal((sql.match(/\?/g) || []).length, p.columns.length);
});

test('upsertSql: user_profiles (todo PK) no-op idempotente valido', () => {
  const p = projectRow('user_profiles', { id: 3, user_id: 1, profile_id: 2 });
  const sql = upsertSql(p);
  assert.match(sql, /ON DUPLICATE KEY UPDATE/); // no rompe aunque todo sea PK
});

test('deleteSql: WHERE por PK, con inversion de rename', () => {
  const d1 = deleteSql('warehouse_freezes', { id: 5, at: '2026-08-19T00:00:00Z' });
  assert.equal(d1.sql, 'DELETE FROM `warehouse_freezes` WHERE `id` = ?');
  assert.deepEqual(d1.values, [5]);

  const d2 = deleteSql('user_profiles', { id: 9, user_id: 1, profile_id: 2 });
  assert.equal(d2.sql, 'DELETE FROM `user_profiles` WHERE `user_id` = ? AND `profile_id` = ?');
  assert.deepEqual(d2.values, [1, 2]);

  // Sin PK completa: no borra (evita borrado masivo accidental).
  assert.equal(deleteSql('stock_snapshots', { qty: 1 }), null);
});

test('cobertura SQ 7: todas las tablas del esquema 0001/0003/0005/0006 tienen proyeccion', () => {
  const schemaTables = [
    'users', 'profiles', 'user_profiles', 'locations', 'products', 'product_presentations',
    'price_lists', 'price_list_versions', 'price_list_items', // listas de precio (migracion 0006)
    'recipes', 'recipe_items', 'production_lots', 'stock_movements', 'stock_snapshots',
    'snapshot_corrections', 'consumption_history', 'pipeline_runs', 'run_tasks', 'mobile_intents',
    'approval_requests', 'run_events', 'workflow_execution_log', 'warehouse_freezes', 'notifications',
    'sazanami_runs', 'sazanami_dlq', 'tenant_branding', 'mrp_alerts',
    'rag_documents', // BD RAG (migracion 0005): corpus consultable por SQL + FULLTEXT
  ];
  for (const t of schemaTables) {
    assert.ok(SPECS[t], `falta spec de proyeccion para la tabla ${t}`);
    assert.equal(SPECS[t].target, t);
    assert.ok(PROJECTION_ORDER.includes(t), `${t} no esta en el orden FK-seguro`);
  }
  assert.equal(PROJECTION_ORDER.length, schemaTables.length, 'PROJECTION_ORDER y esquema deben tener el mismo tamano');
});
