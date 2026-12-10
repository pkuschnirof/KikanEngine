import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';

// Drilldown de error del Tablero (PND-044 P2): /runs/:id expone los errores de ejecucion de la
// corrida desde los DOS canales del motor -- run_events kind 'action_error' (accion que lanza)
// y workflow_execution_log status 'error' (accion que devuelve out.ok===false). Asi el Tablero
// muestra POR QUE una corrida quedo trabada, no solo un chip generico.

async function startTestServer() {
  const system = buildSystem();
  const app = createServer(system, { lang: 'es', allowHeaderAuth: true });
  const srv = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  const call = async (path, { profile = 'administrador' } = {}) => {
    const res = await fetch(base + path, { headers: { 'Content-Type': 'application/json', ...(profile ? { 'x-profile': profile } : {}) } });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };
  return { system, call, close: () => new Promise((r) => srv.close(r)) };
}

test('/runs/:id: sin errores devuelve errors vacio', async () => {
  const { system, call, close } = await startTestServer();
  try {
    const run = system.store.insert('pipeline_runs', { pipeline_slug: 'x', current_stage: 's', run_status: 'active', context: {}, created_at: new Date().toISOString() });
    const res = await call(`/runs/${run.id}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.json.errors, []);
  } finally {
    await close();
  }
});

test('/runs/:id: expone los errores de ejecucion de ambos canales, ordenados por tiempo', async () => {
  const { system, call, close } = await startTestServer();
  try {
    const store = system.store;
    const run = store.insert('pipeline_runs', { pipeline_slug: 'x', current_stage: 's', run_status: 'active', context: {}, created_at: new Date().toISOString() });
    // Canal 1: una accion que lanzo (continue_on_error=false) -> run_events kind action_error.
    store.insert('run_events', { run_id: run.id, level: 'error', kind: 'action_error', data: { action_type: 'transfer_stock_w2w', error: 'stock insuficiente' }, at: '2026-08-23T10:00:00.000Z' });
    // Canal 2: una accion que devolvio out.ok===false -> workflow_execution_log status error.
    store.insert('workflow_execution_log', { run_id: run.id, action_type: 'plugin', event: 'on_complete', status: 'error', out: { ok: false, note: 'plugin_no_registrado', plugin: 'no_existe' }, at: '2026-08-23T10:01:00.000Z' });
    // Ruido: un log OK del mismo run NO debe aparecer como error.
    store.insert('workflow_execution_log', { run_id: run.id, action_type: 'plugin', event: 'on_enter', status: 'ok', out: { ok: true }, at: '2026-08-23T09:59:00.000Z' });

    const res = await call(`/runs/${run.id}`);
    assert.equal(res.status, 200);
    assert.equal(res.json.errors.length, 2, 'solo los dos errores, no el log ok');
    // ordenados por at ascendente
    assert.equal(res.json.errors[0].action_type, 'transfer_stock_w2w');
    assert.equal(res.json.errors[0].error, 'stock insuficiente');
    assert.equal(res.json.errors[1].error, 'plugin_no_registrado'); // toma out.note cuando no hay out.error
  } finally {
    await close();
  }
});
