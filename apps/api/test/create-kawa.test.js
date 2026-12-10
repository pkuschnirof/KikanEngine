import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { DEFS_ROOT } from '../src/catalog/loader.js';

// P3 (Crear/Borrar Kawa desde el server) + P4 (persistencia de ui_layout del lienzo).
// El candado de admin vive en el server; el alta valida slug y evita conflictos; el
// borrado respeta los candados de guardas. Todo sobre archivos reales de definitions/.

const NEW_SLUG = 'zz_api_crear_kawa_test';
const NEW_FILE = join(DEFS_ROOT, 'pipelines', `${NEW_SLUG}.json`);
const LAYOUT_SLUG = 'zz_api_layout_test';
const LAYOUT_FILE = join(DEFS_ROOT, 'pipelines', `${LAYOUT_SLUG}.json`);
const SRC_FILE = join(DEFS_ROOT, 'pipelines', 'lote_fabricacion.json');
const LOCKS_FILE = join(DEFS_ROOT, 'guard_locks.json');

function cleanup() {
  for (const f of [NEW_FILE, LAYOUT_FILE]) if (existsSync(f)) rmSync(f);
}
function cleanupLocks() { if (existsSync(LOCKS_FILE)) rmSync(LOCKS_FILE); }
function writeLayoutPipe() {
  const def = JSON.parse(readFileSync(SRC_FILE, 'utf8'));
  def.slug = LAYOUT_SLUG;
  writeFileSync(LAYOUT_FILE, JSON.stringify(def, null, 2) + '\n', 'utf8');
}

async function startTestServer() {
  const system = buildSystem();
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

test('Crear Kawa: POST crea una ficha minima valida y niega al no-admin', async () => {
  cleanup();
  const { call, close } = await startTestServer();
  try {
    // Sin perfil -> 401, sin escribir nada.
    const anon = await call('/admin/config/pipelines', { method: 'POST', body: { slug: NEW_SLUG, name: 'X' } });
    assert.equal(anon.status, 401);
    assert.ok(!existsSync(NEW_FILE), 'anon no escribio archivo');

    // No-admin -> 403.
    const denied = await call('/admin/config/pipelines', { method: 'POST', profile: 'encargado_deposito', body: { slug: NEW_SLUG, name: 'X' } });
    assert.equal(denied.status, 403);
    assert.ok(!existsSync(NEW_FILE), 'no-admin no escribio archivo');

    // Admin -> 201 con estructura minima (2 etapas, 0 tareas).
    const ok = await call('/admin/config/pipelines', { method: 'POST', profile: 'administrador', body: { slug: NEW_SLUG, name: 'Control de calidad' } });
    assert.equal(ok.status, 201);
    assert.equal(ok.json.slug, NEW_SLUG);
    assert.ok(ok.json.stages.length >= 2, 'nace con etapa activa + terminal');
    assert.equal((ok.json.tasks || []).length, 0);
    assert.ok(existsSync(NEW_FILE), 'el archivo quedo en disco');

    // Aparece en el listado y se puede leer completo.
    const full = await call('/admin/config/pipelines/' + NEW_SLUG, { profile: 'administrador' });
    assert.equal(full.status, 200);
    assert.equal(full.json.name_i18n.es, 'Control de calidad');
  } finally {
    await close();
    cleanup();
  }
});

test('Crear Kawa: slug repetido -> 409, y slug invalido -> 400', async () => {
  cleanup();
  const { call, close } = await startTestServer();
  try {
    const first = await call('/admin/config/pipelines', { method: 'POST', profile: 'administrador', body: { slug: NEW_SLUG, name: 'Uno' } });
    assert.equal(first.status, 201);

    const dup = await call('/admin/config/pipelines', { method: 'POST', profile: 'administrador', body: { slug: NEW_SLUG, name: 'Otro' } });
    assert.equal(dup.status, 409, 'slug repetido es conflicto');

    const bad = await call('/admin/config/pipelines', { method: 'POST', profile: 'administrador', body: { slug: '../hack', name: 'Malo' } });
    assert.equal(bad.status, 400, 'slug con path traversal se rechaza como validacion');
  } finally {
    await close();
    cleanup();
  }
});

test('Borrar Kawa: DELETE quita la ficha del disco (kawa sin candados)', async () => {
  cleanup();
  const { call, close } = await startTestServer();
  try {
    await call('/admin/config/pipelines', { method: 'POST', profile: 'administrador', body: { slug: NEW_SLUG, name: 'Temporal' } });
    assert.ok(existsSync(NEW_FILE));

    const del = await call('/admin/config/pipelines/' + NEW_SLUG, { method: 'DELETE', profile: 'administrador' });
    assert.equal(del.status, 200);
    assert.equal(del.json.deleted, true);
    assert.ok(!existsSync(NEW_FILE), 'el archivo se borro');

    const gone = await call('/admin/config/pipelines/' + NEW_SLUG, { profile: 'administrador' });
    assert.equal(gone.status, 404, 'ya no existe');
  } finally {
    await close();
    cleanup();
  }
});

test('Lienzo: guardar estructura con ui_layout lo persiste saneado (descarta coords no numericas)', async () => {
  cleanupLocks();
  writeLayoutPipe();
  const { call, close } = await startTestServer();
  try {
    const before = await call('/admin/config/pipelines/' + LAYOUT_SLUG, { profile: 'administrador' });
    assert.equal(before.status, 200);

    const res = await call('/admin/config/pipelines/' + LAYOUT_SLUG + '/structure', {
      method: 'PUT', profile: 'administrador',
      body: {
        stages: before.json.stages,
        tasks: before.json.tasks,
        workflow_actions: before.json.workflow_actions,
        ui_layout: {
          'stage:insumos_pedidos': { x: 120, y: 40 },
          'stage:basura': { x: 'no-numero', y: 10 }, // debe descartarse
        },
      },
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json.ui_layout['stage:insumos_pedidos'], { x: 120, y: 40 }, 'la posicion valida quedo');
    assert.ok(!res.json.ui_layout['stage:basura'], 'la coordenada no numerica se descarto');

    // Persistio en disco (sobrevive a un reload del catalogo).
    const onDisk = JSON.parse(readFileSync(LAYOUT_FILE, 'utf8'));
    assert.deepEqual(onDisk.ui_layout['stage:insumos_pedidos'], { x: 120, y: 40 });
  } finally {
    await close();
    cleanup();
    cleanupLocks();
  }
});
