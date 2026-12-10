import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { runConfigDoctor } from '../src/domain/configDoctor.js';

async function startTestServer() {
  const system = buildSystem();
  const app = createServer(system, { lang: 'es', allowHeaderAuth: true });
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  const call = async (path, { profile = null } = {}) => {
    const res = await fetch(base + path, { headers: { ...(profile ? { 'x-profile': profile } : {}) } });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };
  return { system, call, close: () => new Promise((r) => srv.close(r)) };
}

test('configDoctor: la config semilla esta sana (ok, 0 errores)', () => {
  const r = runConfigDoctor(buildSystem());
  assert.equal(r.ok, true, 'los 6 kawas semilla deben pasar el doctor: ' + JSON.stringify(r.findings));
  assert.equal(r.summary.errors, 0);
  assert.ok(r.summary.pipelines > 0 && r.summary.tasks > 0 && r.summary.actions > 0);
});

test('configDoctor: detecta cada clase de defecto (prueba que se pone en rojo)', () => {
  const system = buildSystem();
  // Inyecta un kawa deliberadamente roto en el catalogo vivo.
  system.catalog.pipelines.set('doctor_broken', {
    slug: 'doctor_broken',
    stages: [{ slug: 'a' }],
    tasks: [
      { key: 't1', stage_slug: 'nope', exec_view: 'inexistente', validator: 'validate_nope' },
    ],
    workflow_actions: [
      { phase_key: 'ghost', action_type: 'plugin', config_json: { plugin: 'no_such_plugin' } },
      { phase_key: 'a', action_type: 'unknown_type', config_json: {} },
      { phase_key: 'a', action_type: 'slack_approval', config_json: { approval_view: 'nope_view' } },
    ],
  });
  const r = runConfigDoctor(system);
  assert.equal(r.ok, false);
  const codes = new Set(r.findings.filter((f) => f.where.startsWith('doctor_broken')).map((f) => f.code));
  for (const expected of ['E_STAGE_REF', 'E_EXEC_VIEW', 'W_VALIDATOR', 'E_PHASE_REF', 'E_PLUGIN_MISSING', 'E_ACTION_TYPE', 'W_APPROVAL_VIEW']) {
    assert.ok(codes.has(expected), `el doctor debe detectar ${expected} (detecto: ${[...codes].join(', ')})`);
  }
});

test('configDoctor (HTTP): admin obtiene el reporte; no-admin 403', async () => {
  const { call, close } = await startTestServer();
  try {
    const res = await call('/admin/config/doctor', { profile: 'administrador' });
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.ok(res.json.summary && Array.isArray(res.json.findings));

    const denied = await call('/admin/config/doctor', { profile: 'encargado_reparto' });
    assert.equal(denied.status, 403);
  } finally {
    await close();
  }
});
