import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { DEFS_ROOT } from '../src/catalog/loader.js';

// Diseñador visual + Danger Zone: candados de guardas sensibles.
// Verifica el contrato del SERVER (el candado vive en el motor, no en la pantalla):
//  - listar guardas con su estado de candado,
//  - rechazar quitar una guarda candado desde la estructura (E_GUARD_LOCKED),
//  - deshabilitar el candado en la Danger Zone requiere confirm,
//  - con el candado deshabilitado, el guardado de estructura procede,
//  - editar presentacion (color de etapa) sin tocar guardas siempre procede.
//
// Aislamiento: los tests de estructura operan sobre un kawa TEMPORAL (zz_designer_test),
// copia de lote_fabricacion, para no competir por el mismo archivo con admin.test.js
// (node --test corre los archivos en procesos paralelos).

const SRC_FILE = join(DEFS_ROOT, 'pipelines', 'lote_fabricacion.json');
const TMP_SLUG = 'zz_designer_test';
const TMP_FILE = join(DEFS_ROOT, 'pipelines', `${TMP_SLUG}.json`);
// Estado de candados AISLADO por proceso: node --test corre los archivos en paralelo y el
// guard_locks.json compartido hacia titilar este test (lo escribia/borraba mientras otro proceso
// lo leia). Con YERP_GUARD_LOCKS_FILE apuntando a un archivo propio, este test no compite con
// nadie por el default. Se setea antes de levantar cualquier server (guardLocks lo lee lazy).
const LOCKS_FILE = join(DEFS_ROOT, 'pipelines', 'zz_designer_guard_locks.json');
process.env.YERP_GUARD_LOCKS_FILE = LOCKS_FILE;

function writeTempPipe() {
  const def = JSON.parse(readFileSync(SRC_FILE, 'utf8'));
  def.slug = TMP_SLUG;
  writeFileSync(TMP_FILE, JSON.stringify(def, null, 2) + '\n', 'utf8');
}
function cleanupTemp() { if (existsSync(TMP_FILE)) rmSync(TMP_FILE); }
function cleanupLocks() { if (existsSync(LOCKS_FILE)) rmSync(LOCKS_FILE); }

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

test('guard-locks: lista las guardas sensibles con candado puesto por defecto', async () => {
  cleanupLocks();
  const { call, close } = await startTestServer();
  try {
    const anon = await call('/admin/config/guard-locks');
    assert.equal(anon.status, 401, 'sin perfil -> 401');

    const denied = await call('/admin/config/guard-locks', { profile: 'encargado_fabrica' });
    assert.equal(denied.status, 403, 'no-admin -> 403');

    const res = await call('/admin/config/guard-locks', { profile: 'administrador' });
    assert.equal(res.status, 200);
    const opp = res.json.guards.find((g) => g.name === 'opposition');
    assert.ok(opp, 'aparece la guarda opposition');
    assert.equal(opp.locked, true, 'por defecto el candado esta puesto');
    assert.ok(res.json.guards.some((g) => g.name === 'requires_production_lot'));
  } finally {
    await close();
    cleanupLocks();
  }
});

test('estructura: quitar una guarda candado se rechaza (E_GUARD_LOCKED) y no toca el disco', async () => {
  cleanupLocks();
  writeTempPipe();
  const original = readFileSync(TMP_FILE, 'utf8');
  const { call, close } = await startTestServer();
  try {
    const full = await call(`/admin/config/pipelines/${TMP_SLUG}`, { profile: 'administrador' });
    assert.equal(full.status, 200);
    const def = full.json;
    const task = def.tasks.find((t) => t.key === 'entregar_insumos');
    assert.ok(task.guards.includes('opposition'), 'precondicion: la tarea tiene la guarda opposition');

    const tasks = def.tasks.map((t) => (t.key === 'entregar_insumos' ? { ...t, guards: t.guards.filter((g) => g !== 'opposition') } : t));
    const res = await call(`/admin/config/pipelines/${TMP_SLUG}/structure`, {
      method: 'PUT', profile: 'administrador',
      body: { stages: def.stages, tasks, workflow_actions: def.workflow_actions },
    });
    assert.equal(res.status, 409, 'rechazado por candado');
    assert.equal(res.json.error.code, 'E_GUARD_LOCKED');
    assert.ok(res.json.error.fix.toLowerCase().includes('danger zone'), 'el fix apunta a la Danger Zone');

    assert.equal(readFileSync(TMP_FILE, 'utf8'), original, 'el archivo del kawa quedo intacto');
  } finally {
    await close();
    cleanupTemp();
    cleanupLocks();
  }
});

test('danger zone: deshabilitar requiere confirm; luego el guardado de estructura procede', async () => {
  cleanupLocks();
  writeTempPipe();
  const { call, close } = await startTestServer();
  try {
    const noConfirm = await call('/admin/config/guard-locks/opposition/disable', { method: 'POST', profile: 'administrador', body: {} });
    assert.equal(noConfirm.status, 400);
    assert.equal(noConfirm.json.error.code, 'E_CONFIRM_REQUIRED');

    const disabled = await call('/admin/config/guard-locks/opposition/disable', { method: 'POST', profile: 'administrador', body: { confirm: true } });
    assert.equal(disabled.status, 200);
    assert.equal(disabled.json.guards.find((g) => g.name === 'opposition').locked, false);
    assert.ok(existsSync(LOCKS_FILE), 'el estado de candados se persiste en disco');

    const full = await call(`/admin/config/pipelines/${TMP_SLUG}`, { profile: 'administrador' });
    const tasks = full.json.tasks.map((t) => (t.key === 'entregar_insumos' ? { ...t, guards: t.guards.filter((g) => g !== 'opposition') } : t));
    const saved = await call(`/admin/config/pipelines/${TMP_SLUG}/structure`, {
      method: 'PUT', profile: 'administrador',
      body: { stages: full.json.stages, tasks, workflow_actions: full.json.workflow_actions },
    });
    assert.equal(saved.status, 200, 'con el candado deshabilitado, el guardado procede');
    const onDisk = JSON.parse(readFileSync(TMP_FILE, 'utf8'));
    const t2 = onDisk.tasks.find((t) => t.key === 'entregar_insumos');
    assert.ok(!t2.guards.includes('opposition'), 'la guarda quedo removida en disco');

    const enabled = await call('/admin/config/guard-locks/opposition/enable', { method: 'POST', profile: 'administrador' });
    assert.equal(enabled.json.guards.find((g) => g.name === 'opposition').locked, true);
  } finally {
    await close();
    cleanupTemp();
    cleanupLocks();
  }
});

test('estructura: editar presentacion de una etapa (color) sin tocar guardas siempre procede', async () => {
  cleanupLocks();
  writeTempPipe();
  const { call, close } = await startTestServer();
  try {
    const full = await call(`/admin/config/pipelines/${TMP_SLUG}`, { profile: 'administrador' });
    const stages = full.json.stages.map((s) => (s.slug === 'planificado' ? { ...s, color: '#123456' } : s));
    const res = await call(`/admin/config/pipelines/${TMP_SLUG}/structure`, {
      method: 'PUT', profile: 'administrador',
      body: { stages, tasks: full.json.tasks, workflow_actions: full.json.workflow_actions },
    });
    assert.equal(res.status, 200);
    const onDisk = JSON.parse(readFileSync(TMP_FILE, 'utf8'));
    assert.equal(onDisk.stages.find((s) => s.slug === 'planificado').color, '#123456');
    const t = onDisk.tasks.find((x) => x.key === 'entregar_insumos');
    assert.ok(t.guards.includes('opposition') && t.guards.includes('requires_production_lot'), 'las guardas siguen intactas');
  } finally {
    await close();
    cleanupTemp();
    cleanupLocks();
  }
});

test('estructura: agregar una etapa nueva y reordenar persiste en disco', async () => {
  cleanupLocks();
  writeTempPipe();
  const { call, close } = await startTestServer();
  try {
    const full = await call(`/admin/config/pipelines/${TMP_SLUG}`, { profile: 'administrador' });
    const stages = full.json.stages.slice().sort((a, b) => a.sort_order - b.sort_order);
    // 1) agregar una etapa nueva al final del lienzo
    const withNew = [...stages, { slug: 'control_calidad', stage_type: 'active', sort_order: stages.length + 1, color: '#c8a24a', name_i18n: { es: 'Control de calidad' } }];
    // 2) reordenar: intercambiar las dos primeras (solo cambia sort_order, no anclajes de guardas)
    const a = withNew.find((s) => s.sort_order === 1);
    const b = withNew.find((s) => s.sort_order === 2);
    a.sort_order = 2; b.sort_order = 1;
    const res = await call(`/admin/config/pipelines/${TMP_SLUG}/structure`, {
      method: 'PUT', profile: 'administrador',
      body: { stages: withNew, tasks: full.json.tasks, workflow_actions: full.json.workflow_actions },
    });
    assert.equal(res.status, 200, 'agregar+reordenar procede: no se toca ningun anclaje de guarda candado');
    const onDisk = JSON.parse(readFileSync(TMP_FILE, 'utf8'));
    assert.ok(onDisk.stages.some((s) => s.slug === 'control_calidad'), 'la etapa nueva quedo en disco');
    assert.equal(onDisk.stages.find((s) => s.slug === b.slug).sort_order, 1, 'el reorden se persiste');
  } finally {
    await close(); cleanupTemp(); cleanupLocks();
  }
});

test('estructura: quitar una etapa que arrastra una tarea de guarda candado se rechaza', async () => {
  cleanupLocks();
  writeTempPipe();
  const original = readFileSync(TMP_FILE, 'utf8');
  const { call, close } = await startTestServer();
  try {
    const full = await call(`/admin/config/pipelines/${TMP_SLUG}`, { profile: 'administrador' });
    // La etapa insumos_pedidos contiene entregar_insumos (opposition + requires_production_lot, candado).
    // Quitar la etapa arrastra esa tarea -> se pierde el anclaje de la guarda -> debe rechazarse.
    const stages = full.json.stages.filter((s) => s.slug !== 'insumos_pedidos');
    const tasks = full.json.tasks.filter((t) => t.stage_slug !== 'insumos_pedidos');
    const was = full.json.workflow_actions.filter((w) => w.phase_key !== 'insumos_pedidos');
    const res = await call(`/admin/config/pipelines/${TMP_SLUG}/structure`, {
      method: 'PUT', profile: 'administrador',
      body: { stages, tasks, workflow_actions: was },
    });
    assert.equal(res.status, 409, 'quitar la etapa borra una tarea con guarda candado -> rechazado');
    assert.equal(res.json.error.code, 'E_GUARD_LOCKED');
    assert.equal(readFileSync(TMP_FILE, 'utf8'), original, 'el kawa quedo intacto en disco');
  } finally {
    await close(); cleanupTemp(); cleanupLocks();
  }
});

test('estructura: quitar una etapa SIN guardas candado procede (cascade de tareas y acciones)', async () => {
  cleanupLocks();
  writeTempPipe();
  const { call, close } = await startTestServer();
  try {
    const full = await call(`/admin/config/pipelines/${TMP_SLUG}`, { profile: 'administrador' });
    // La etapa desperdicios: su tarea asentar_desperdicio no tiene guardas candado.
    const stages = full.json.stages.filter((s) => s.slug !== 'desperdicios');
    const tasks = full.json.tasks.filter((t) => t.stage_slug !== 'desperdicios');
    const was = full.json.workflow_actions.filter((w) => w.phase_key !== 'desperdicios');
    const res = await call(`/admin/config/pipelines/${TMP_SLUG}/structure`, {
      method: 'PUT', profile: 'administrador',
      body: { stages, tasks, workflow_actions: was },
    });
    assert.equal(res.status, 200, 'quitar una etapa sin guardas candado procede');
    const onDisk = JSON.parse(readFileSync(TMP_FILE, 'utf8'));
    assert.ok(!onDisk.stages.some((s) => s.slug === 'desperdicios'), 'la etapa se fue del disco');
    assert.ok(!onDisk.tasks.some((t) => t.stage_slug === 'desperdicios'), 'sus tareas tambien (cascade)');
    assert.ok(!onDisk.workflow_actions.some((w) => w.phase_key === 'desperdicios'), 'sus acciones tambien (cascade)');
  } finally {
    await close(); cleanupTemp(); cleanupLocks();
  }
});

test('paleta: distingue acciones implementadas de cascarones (honestidad)', async () => {
  const { call, close } = await startTestServer();
  try {
    const res = await call('/admin/config/actions', { profile: 'administrador' });
    assert.equal(res.status, 200);
    const bySlug = new Map(res.json.map((a) => [a.slug, a]));

    const recv = bySlug.get('receive_goods');
    assert.ok(recv, 'receive_goods esta en la paleta');
    assert.equal(recv.implemented, true, 'receive_goods esta implementada');
    assert.equal(recv.binding, 'receive_goods', 'expone el binding al motor');

    // Un cascaron conocido: no lo backfilleamos, no tiene plugin -> no implementado.
    const hollow = bySlug.get('recall_initiate');
    assert.ok(hollow, 'recall_initiate esta en la paleta');
    assert.equal(hollow.implemented, false, 'recall_initiate es un cascaron (sin cuerpo)');

    // El motor tiene AMBOS grupos: no todas verdes ni todas rojas (honestidad real).
    const impl = res.json.filter((a) => a.implemented).length;
    assert.ok(impl > 0 && impl < res.json.length, `hay implementadas y cascarones (impl=${impl}/${res.json.length})`);

    // Los verbos mobile (scan/firma) tambien son ejecutables: el motor crea el intent.
    const scan = bySlug.get('scan_barcode_single');
    assert.equal(scan.implemented, true, 'los verbos mobile estan implementados (crean intent)');
  } finally {
    await close();
  }
});

test('accion detalle: receive_goods trae contrato real + binding', async () => {
  const { call, close } = await startTestServer();
  try {
    const res = await call('/admin/config/actions/receive_goods', { profile: 'administrador' });
    assert.equal(res.status, 200);
    assert.equal(res.json.implemented, true);
    assert.equal(res.json.binding, 'receive_goods');
    assert.equal(res.json.config_template_json.plugin, 'receive_goods', 'el template arrastra el binding');
    const props = res.json.config_schema_json.properties || {};
    assert.ok(props.product_id && props.qty, 'el contrato pide product_id y qty');
    assert.ok((res.json.config_schema_json.required || []).includes('product_id'), 'product_id es requerido');
  } finally {
    await close();
  }
});

test('catalogo: cada action_type y plugin del motor tiene entrada en la paleta (ningun nodo queda sin resolver)', async () => {
  const { system, close } = await startTestServer();
  try {
    const { actionHandlers, pluginHandlers } = await import('../src/engine/actions/registry.js');
    const { resolveBinding } = await import('../src/engine/actions/capabilities.js');
    const cat = [...system.catalog.actions.values()];
    const catTypes = new Set(cat.map((a) => a.action_type));
    const catBindings = new Set(cat.map((a) => resolveBinding(a)).filter(Boolean));
    // Un nodo de kawa/sazanami resuelve su schema por action_type (primitivas) o por
    // binding de plugin (dominio). Si el motor conoce un verbo que la paleta no expone,
    // ese nodo aparece "sin contenido" en el inspector -> esta es la regresion a evitar.
    const missingTypes = [...actionHandlers.keys()].filter((t) => t !== 'plugin' && !catTypes.has(t));
    const missingPlugins = [...pluginHandlers.keys()].filter((p) => !catBindings.has(p));
    assert.deepEqual(missingTypes, [], 'action_types del motor ausentes de la paleta: ' + missingTypes.join(', '));
    assert.deepEqual(missingPlugins, [], 'plugins del motor ausentes de la paleta: ' + missingPlugins.join(', '));
  } finally {
    await close();
  }
});

test('accion detalle: las primitivas de flujo y plugins de los kawas traen contrato real (dejan de estar vacios)', async () => {
  const { call, close } = await startTestServer();
  try {
    // condition: primitiva de bifurcacion usada por lote_fabricacion -> antes sin catalogo.
    const cond = await call('/admin/config/actions/condition', { profile: 'administrador' });
    assert.equal(cond.status, 200, 'condition esta en la paleta');
    assert.equal(cond.json.implemented, true);
    assert.ok((cond.json.config_schema_json.properties || {}).if, 'condition pide la expresion "if"');

    // bom_impact: plugin de dominio del cambio de receta -> antes sin catalogo.
    const bom = await call('/admin/config/actions/bom_impact', { profile: 'administrador' });
    assert.equal(bom.status, 200);
    assert.equal(bom.json.binding, 'bom_impact', 'bom_impact bindea al plugin');
    assert.ok((bom.json.config_schema_json.properties || {}).recipe_id, 'pide recipe_id');

    // mrp_alert: estaba mal tipado (action_type slack_notify) -> ahora bindea al plugin mrp_alert.
    const mrp = await call('/admin/config/actions/mrp_alert', { profile: 'administrador' });
    assert.equal(mrp.status, 200);
    assert.equal(mrp.json.action_type, 'plugin', 'mrp_alert es de tipo plugin');
    assert.equal(mrp.json.binding, 'mrp_alert', 'y bindea a su plugin, no a slack_notify');
  } finally {
    await close();
  }
});

test('estructura: integridad referencial -> tarea apuntando a etapa inexistente se rechaza', async () => {
  cleanupLocks();
  writeTempPipe();
  const original = readFileSync(TMP_FILE, 'utf8');
  const { call, close } = await startTestServer();
  try {
    const full = await call(`/admin/config/pipelines/${TMP_SLUG}`, { profile: 'administrador' });
    const tasks = full.json.tasks.map((t) => (t.key === 'iniciar_lote' ? { ...t, stage_slug: 'etapa_fantasma' } : t));
    const res = await call(`/admin/config/pipelines/${TMP_SLUG}/structure`, {
      method: 'PUT', profile: 'administrador',
      body: { stages: full.json.stages, tasks, workflow_actions: full.json.workflow_actions },
    });
    assert.equal(res.status, 400);
    assert.equal(res.json.error.code, 'E_VALIDATION');
    assert.equal(readFileSync(TMP_FILE, 'utf8'), original, 'no se persiste una estructura invalida');
  } finally {
    await close();
    cleanupTemp();
    cleanupLocks();
  }
});
