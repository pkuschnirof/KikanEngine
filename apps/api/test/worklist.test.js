import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { getPlugin } from '../src/engine/actions/registry.js';

// Cola de trabajo UNIFICADA (worklist): la unica cola de ejecucion de steps manuales,
// compartida por escritorio y celular. El motor la llena via el plugin enqueue_task al
// materializar cada etapa; el targeting de dispositivo (surface) decide donde se opera;
// al dar "Done" el motor valida (plugin validate_task). Todo se asevera por HTTP contra el
// servidor real + estado del store -> simetria productor/consumidor (SQ 7).
async function startTestServer() {
  const system = buildSystem({ seedDemo: true });
  const app = createServer(system, { lang: 'es', allowHeaderAuth: true });
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  const call = async (path, { method = 'GET', profile = null, userId = null, body = null } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(profile ? { 'x-profile': profile } : {}),
        ...(userId != null ? { 'x-user-id': String(userId) } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };
  return { system, call, close: () => new Promise((r) => srv.close(r)) };
}

test('enqueue_task: al iniciar un kawa mobile, los steps manuales se encolan al perfil responsable con surface mobile', async () => {
  const { call, close } = await startTestServer();
  try {
    const created = await call('/runs', { method: 'POST', profile: 'encargado_deposito', body: { pipeline_slug: 'entrada_insumos_deposito', context: {} } });
    assert.equal(created.status, 201);

    const wl = await call('/me/worklist?surface=mobile', { profile: 'encargado_deposito' });
    assert.equal(wl.status, 200);
    const keys = wl.json.items.map((i) => i.task_key).sort();
    assert.deepEqual(keys, ['escanear_bulto', 'firmar_recepcion'], 'ambos steps del kawa mobile quedaron en la cola');
    for (const it of wl.json.items) {
      assert.equal(it.surface, 'mobile');
      assert.equal(it.assigned_profile, 'encargado_deposito');
      assert.ok(it.form && it.form.action_type, 'cada item trae el descriptor de form para abrir la pantalla exacta');
    }
    const scan = wl.json.items.find((i) => i.task_key === 'escanear_bulto');
    assert.equal(scan.kind, 'scan');
    assert.equal(scan.form.action_type, 'scan_barcode');

    // La misma cola, pedida como escritorio, NO muestra los steps mobile.
    const desk = await call('/me/worklist?surface=desktop', { profile: 'encargado_deposito' });
    assert.equal(desk.json.items.filter((i) => i.task_key === 'escanear_bulto').length, 0);
  } finally {
    await close();
  }
});

test('targeting de dispositivo: un step de escritorio (planificar lote) se encola con surface desktop, no en la vista mobile', async () => {
  const { call, close } = await startTestServer();
  try {
    await call('/runs', { method: 'POST', profile: 'encargado_fabrica', body: { pipeline_slug: 'lote_fabricacion', context: { lot_id: 'L1' } } });

    const desk = await call('/me/worklist?surface=desktop', { profile: 'encargado_fabrica' });
    const plan = desk.json.items.find((i) => i.task_key === 'planificar_lote');
    assert.ok(plan, 'el step de planificacion (escritorio) esta en la cola de fabrica');
    assert.equal(plan.surface, 'desktop');
    assert.equal(plan.kind, 'form');

    const mob = await call('/me/worklist?surface=mobile', { profile: 'encargado_fabrica' });
    assert.equal(mob.json.items.filter((i) => i.task_key === 'planificar_lote').length, 0, 'no aparece en la superficie mobile');
  } finally {
    await close();
  }
});

test('cola compartida: la bandeja mobile y /me/worklist leen la MISMA cola (un solo origen)', async () => {
  const { call, close } = await startTestServer();
  try {
    await call('/runs', { method: 'POST', profile: 'encargado_deposito', body: { pipeline_slug: 'entrada_insumos_deposito', context: {} } });
    const inbox = await call('/mobile/inbox', { profile: 'encargado_deposito' });
    const wl = await call('/me/worklist?surface=mobile', { profile: 'encargado_deposito' });
    const inboxKeys = inbox.json.intents.map((i) => i.task_key).sort();
    const wlKeys = wl.json.items.map((i) => i.task_key).sort();
    assert.deepEqual(inboxKeys, wlKeys, 'celular y consola ven exactamente los mismos steps pendientes');
  } finally {
    await close();
  }
});

test('validate_task: dar "Done" sin los datos requeridos se rechaza; con ellos se completa y sale de la cola', async () => {
  const { call, close } = await startTestServer();
  try {
    await call('/runs', { method: 'POST', profile: 'encargado_deposito', body: { pipeline_slug: 'entrada_insumos_deposito', context: {} } });
    const wl = await call('/me/worklist?surface=mobile', { profile: 'encargado_deposito' });
    const scan = wl.json.items.find((i) => i.task_key === 'escanear_bulto');

    // Sin el codigo requerido -> 422 (el motor valida antes de dar por hecho el step).
    const bad = await call(`/worklist/${scan.id}/complete`, { method: 'POST', profile: 'encargado_deposito', body: { result: {} } });
    assert.equal(bad.status, 422);
    assert.equal(bad.json.error.code, 'E_TASK_INVALID');

    // Con el codigo -> se completa y el item deja de estar pendiente en la cola.
    const ok = await call(`/worklist/${scan.id}/complete`, { method: 'POST', profile: 'encargado_deposito', body: { result: { code: 'TEST-10002' } } });
    assert.equal(ok.status, 200);
    const after = await call('/me/worklist?surface=mobile', { profile: 'encargado_deposito' });
    assert.equal(after.json.items.filter((i) => i.task_key === 'escanear_bulto').length, 0, 'el step completado salio de la cola');
  } finally {
    await close();
  }
});

test('/me/worklist exige perfil (anonimo 401)', async () => {
  const { call, close } = await startTestServer();
  try {
    const anon = await call('/me/worklist');
    assert.equal(anon.status, 401);
  } finally {
    await close();
  }
});

test('cola GLOBAL (admin, scope=all): agrupa por perfil los steps de TODOS los grupos, con sus usuarios', async () => {
  const { call, close } = await startTestServer();
  try {
    // Dos corridas que encolan a grupos distintos (deposito y fabrica).
    await call('/runs', { method: 'POST', profile: 'encargado_deposito', body: { pipeline_slug: 'entrada_insumos_deposito', context: {} } });
    await call('/runs', { method: 'POST', profile: 'encargado_fabrica', body: { pipeline_slug: 'lote_fabricacion', context: { lot_id: 'L9' } } });

    const all = await call('/me/worklist?scope=all', { profile: 'administrador' });
    assert.equal(all.status, 200);
    assert.equal(all.json.scope, 'all');

    const byProfile = Object.fromEntries(all.json.groups.map((g) => [g.profile, g]));
    assert.ok(byProfile.encargado_deposito, 'hay grupo de deposito');
    assert.ok(byProfile.encargado_fabrica, 'hay grupo de fabrica');

    // El grupo de deposito tiene los steps del kawa mobile y lista a su usuario.
    const depKeys = byProfile.encargado_deposito.items.map((i) => i.task_key);
    assert.ok(depKeys.includes('escanear_bulto'), 'el step de deposito esta en su grupo');
    assert.ok(byProfile.encargado_deposito.users.some((u) => u.username === 'deposito'), 'lista al usuario del grupo');

    // El grupo de fabrica tiene el step de planificacion (escritorio).
    const fabKeys = byProfile.encargado_fabrica.items.map((i) => i.task_key);
    assert.ok(fabKeys.includes('planificar_lote'), 'el step de fabrica esta en su grupo');

    // El total coincide con la suma de los grupos (una sola verdad).
    const sum = all.json.groups.reduce((n, g) => n + g.count, 0);
    assert.equal(all.json.total, sum);
  } finally {
    await close();
  }
});

test('cola GLOBAL exige administrador: un operativo con scope=all recibe 403', async () => {
  const { call, close } = await startTestServer();
  try {
    const denied = await call('/me/worklist?scope=all', { profile: 'encargado_deposito' });
    assert.equal(denied.status, 403);
    assert.equal(denied.json.error.code, 'E_NOT_ADMIN');
  } finally {
    await close();
  }
});

// --- Adjudicacion (claim) first-come-first-served: la tarea se ofrece a todos los usuarios
// del perfil resolutor; el primero que la toma manda. ---

// Devuelve los dos usuarios (ids) del perfil encargado_deposito para simular dos personas.
async function twoDepositoUsers(call) {
  const d = await call('/identity/users?profile=encargado_deposito', { profile: 'administrador' });
  assert.equal(d.status, 200);
  assert.ok(d.json.users.length >= 2, 'hay al menos dos usuarios en el perfil deposito');
  return d.json.users.map((u) => u.id);
}

// Crea un kawa DESECHABLE con una tarea manual reservada a un usuario, tal como lo hace el
// diseñador (crear kawa + guardar estructura con assigned_user). Asi probamos la asignacion
// a persona sin tocar las definiciones reales del proyecto. Devuelve { slug, cleanup }.
async function throwawayReservedKawa(call, taskKey, userId, profile) {
  const slug = 'zz_test_reserva_' + userId;
  await call(`/admin/config/pipelines/${slug}`, { method: 'DELETE', profile: 'administrador' }); // limpia residuo de una corrida previa
  const created = await call('/admin/config/pipelines', { method: 'POST', profile: 'administrador', body: { slug, name: 'Reserva test' } });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const stages = [
    { slug: 'inicio', stage_type: 'active', sort_order: 1, name_i18n: { es: 'Inicio' } },
    { slug: 'hecho', stage_type: 'won', sort_order: 2, name_i18n: { es: 'Hecho' } },
  ];
  const tasks = [{
    key: taskKey, stage_slug: 'inicio', name_i18n: { es: 'Revisar' },
    assign_mode: 'profile', assigned_profile: profile, assigned_user: userId,
    required: true, validate: { required_fields: [] },
  }];
  const put = await call(`/admin/config/pipelines/${slug}/structure`, {
    method: 'PUT', profile: 'administrador', body: { stages, tasks, workflow_actions: [] },
  });
  assert.equal(put.status, 200, JSON.stringify(put.json));
  return { slug, cleanup: () => call(`/admin/config/pipelines/${slug}`, { method: 'DELETE', profile: 'administrador' }) };
}

test('claim first-come-first-served: el primero que toma la tarea manda; el segundo recibe 409', async () => {
  const { call, close } = await startTestServer();
  try {
    const [uA, uB] = await twoDepositoUsers(call);
    await call('/runs', { method: 'POST', profile: 'encargado_deposito', userId: uA, body: { pipeline_slug: 'entrada_insumos_deposito', context: {} } });
    const wl = await call('/me/worklist?surface=mobile', { profile: 'encargado_deposito', userId: uA });
    const scan = wl.json.items.find((i) => i.task_key === 'escanear_bulto');
    assert.equal(scan.claimed_by, null, 'arranca libre');

    // Usuario A la toma primero -> ok, queda como claimed_by A.
    const takeA = await call(`/worklist/${scan.id}/claim`, { method: 'POST', profile: 'encargado_deposito', userId: uA });
    assert.equal(takeA.status, 200);
    assert.equal(takeA.json.item.claimed_by, uA);

    // Usuario B intenta tomarla -> 409, sigue siendo de A (el primero manda).
    const takeB = await call(`/worklist/${scan.id}/claim`, { method: 'POST', profile: 'encargado_deposito', userId: uB });
    assert.equal(takeB.status, 409);
    assert.equal(takeB.json.error.code, 'E_ALREADY_CLAIMED');
    assert.equal(takeB.json.claimed_by, uA);

    // B tampoco puede completarla (no puede cerrar lo que tomo otro).
    const doneB = await call(`/worklist/${scan.id}/complete`, { method: 'POST', profile: 'encargado_deposito', userId: uB, body: { result: { code: 'TEST-10002' } } });
    assert.equal(doneB.status, 409);
    assert.equal(doneB.json.error.code, 'E_ALREADY_CLAIMED');

    // A la completa con los datos -> 200 y sale de la cola.
    const doneA = await call(`/worklist/${scan.id}/complete`, { method: 'POST', profile: 'encargado_deposito', userId: uA, body: { result: { code: 'TEST-10002' } } });
    assert.equal(doneA.status, 200);
    const after = await call('/me/worklist?surface=mobile', { profile: 'encargado_deposito', userId: uA });
    assert.equal(after.json.items.filter((i) => i.task_key === 'escanear_bulto').length, 0);
  } finally {
    await close();
  }
});

test('release: quien tomo la tarea la puede liberar; luego otro usuario del perfil la puede tomar', async () => {
  const { call, close } = await startTestServer();
  try {
    const [uA, uB] = await twoDepositoUsers(call);
    await call('/runs', { method: 'POST', profile: 'encargado_deposito', userId: uA, body: { pipeline_slug: 'entrada_insumos_deposito', context: {} } });
    const wl = await call('/me/worklist?surface=mobile', { profile: 'encargado_deposito', userId: uA });
    const scan = wl.json.items.find((i) => i.task_key === 'escanear_bulto');

    await call(`/worklist/${scan.id}/claim`, { method: 'POST', profile: 'encargado_deposito', userId: uA });
    // B no puede liberar lo de A.
    const relB = await call(`/worklist/${scan.id}/release`, { method: 'POST', profile: 'encargado_deposito', userId: uB });
    assert.equal(relB.status, 403);
    assert.equal(relB.json.error.code, 'E_NOT_CLAIMER');
    // A la libera -> vuelve al pool.
    const relA = await call(`/worklist/${scan.id}/release`, { method: 'POST', profile: 'encargado_deposito', userId: uA });
    assert.equal(relA.status, 200);
    assert.equal(relA.json.item.claimed_by, null);
    // Ahora B la puede tomar (el primero manda, pero A la solto).
    const takeB = await call(`/worklist/${scan.id}/claim`, { method: 'POST', profile: 'encargado_deposito', userId: uB });
    assert.equal(takeB.status, 200);
    assert.equal(takeB.json.item.claimed_by, uB);
  } finally {
    await close();
  }
});

test('claim: un usuario de OTRO perfil no puede tomar una tarea que no es de su perfil resolutor (403)', async () => {
  const { call, close } = await startTestServer();
  try {
    await call('/runs', { method: 'POST', profile: 'encargado_deposito', body: { pipeline_slug: 'entrada_insumos_deposito', context: {} } });
    const wl = await call('/me/worklist?surface=mobile', { profile: 'encargado_deposito' });
    const scan = wl.json.items.find((i) => i.task_key === 'escanear_bulto');
    // Fabrica intenta tomar una tarea de deposito -> control por oposicion, 403.
    const bad = await call(`/worklist/${scan.id}/claim`, { method: 'POST', profile: 'encargado_fabrica' });
    assert.equal(bad.status, 403);
    assert.equal(bad.json.error.code, 'E_NOT_RESOLVER');
  } finally {
    await close();
  }
});

test('admin transversal: puede tomar y completar una tarea de OTRO perfil (bypass de oposicion)', async () => {
  const { call, close } = await startTestServer();
  try {
    await call('/runs', { method: 'POST', profile: 'encargado_deposito', body: { pipeline_slug: 'entrada_insumos_deposito', context: {} } });
    // El admin ve la cola global y toma un step del grupo deposito (super-rol transversal).
    const all = await call('/me/worklist?scope=all', { profile: 'administrador' });
    const dep = all.json.groups.find((g) => g.profile === 'encargado_deposito');
    const scan = dep.items.find((i) => i.task_key === 'escanear_bulto');
    assert.ok(scan, 'el step de deposito aparece en la cola global del admin');

    const take = await call(`/worklist/${scan.id}/claim`, { method: 'POST', profile: 'administrador' });
    assert.equal(take.status, 200, JSON.stringify(take.json));

    const done = await call(`/worklist/${scan.id}/complete`, { method: 'POST', profile: 'administrador', body: { result: { code: 'TEST-10002' } } });
    assert.equal(done.status, 200, JSON.stringify(done.json));

    // La excepcion es SOLO admin: un operativo de OTRO perfil sigue sin poder tomarla.
    await call('/runs', { method: 'POST', profile: 'encargado_deposito', body: { pipeline_slug: 'entrada_insumos_deposito', context: {} } });
    const wl2 = await call('/me/worklist?surface=mobile', { profile: 'encargado_deposito' });
    const scan2 = wl2.json.items.find((i) => i.task_key === 'escanear_bulto');
    const bad = await call(`/worklist/${scan2.id}/claim`, { method: 'POST', profile: 'encargado_fabrica' });
    assert.equal(bad.status, 403);
    assert.equal(bad.json.error.code, 'E_NOT_RESOLVER');
  } finally {
    await close();
  }
});

test('config/task-plugins: lista exec_views + validators drop-in (para los selectores del disenador)', async () => {
  const { call, close } = await startTestServer();
  try {
    // Solo administrador (el router /admin exige requireAdmin).
    const denied = await call('/admin/config/task-plugins', { profile: 'encargado_deposito' });
    assert.equal(denied.status, 403);

    const tp = await call('/admin/config/task-plugins', { profile: 'administrador' });
    assert.equal(tp.status, 200);
    assert.ok(tp.json.exec_views.some((v) => v.value === 'recipe_editor'), 'expone la vista recipe_editor');
    assert.ok(tp.json.exec_views.some((v) => v.value === 'form'), 'expone la vista form');
    const vslugs = tp.json.validators.map((v) => v.slug);
    assert.ok(vslugs.includes('validate_task'), 'incluye el validador default');
    assert.ok(vslugs.includes('validate_recipe_edit'), 'incluye los validadores drop-in reales');
    assert.ok(vslugs.every((s) => s.startsWith('validate_')), 'la lista es solo de validadores');
    for (const v of tp.json.validators) assert.ok(v.label, 'cada validador trae etiqueta legible');
  } finally {
    await close();
  }
});

test('identity: /identity/users lista las personas de un perfil (para el selector "quien sos")', async () => {
  const { call, close } = await startTestServer();
  try {
    const dep = await call('/identity/users?profile=encargado_deposito', { profile: 'encargado_deposito' });
    assert.equal(dep.status, 200);
    const usernames = dep.json.users.map((u) => u.username).sort();
    assert.ok(usernames.includes('deposito') && usernames.includes('deposito2'), 'lista las dos personas del perfil deposito');
    // Cada usuario trae id y nombre para el selector; nunca secretos.
    for (const u of dep.json.users) {
      assert.ok(u.id != null && u.full_name, 'id + nombre presentes');
      assert.equal(u.password_hash, undefined, 'no expone secretos');
    }
  } finally {
    await close();
  }
});

test('catalogo: cambio_receta declara launch.requires=product (abre selector de producto antes de arrancar)', async () => {
  const { call, close } = await startTestServer();
  try {
    const cat = await call('/catalog', { profile: 'administrador' });
    assert.equal(cat.status, 200);
    const cr = cat.json.pipelines.find((p) => p.slug === 'cambio_receta');
    assert.ok(cr, 'cambio_receta esta en el catalogo');
    assert.ok(cr.launch, 'expone metadata launch');
    assert.equal(cr.launch.requires, 'product');
    assert.equal(cr.launch.editor, 'recetas');
    // Un pipeline sin launch lo expone como null (no rompe la UI).
    const otro = cat.json.pipelines.find((p) => p.slug === 'entrada_insumos_deposito');
    assert.equal(otro.launch, null);
  } finally {
    await close();
  }
});

test('taskExecution: automatica vs manual (fuente unica para motor/cola/UI)', async () => {
  const { taskExecution } = await import('../src/engine/workQueue.js');
  assert.equal(taskExecution({ assign_mode: 'automatic' }), 'automatic');
  assert.equal(taskExecution({ assign_mode: 'profile' }), 'manual');
  assert.equal(taskExecution({ assign_mode: 'user' }), 'manual');
  assert.equal(taskExecution({}), 'manual');
});

test('workQueue: taskUser + actorMatchesItem honran la asignacion a usuario vs pool por perfil', async () => {
  const { taskUser, actorMatchesItem } = await import('../src/engine/workQueue.js');
  // taskUser: normaliza a id numerico; vacio/nulo => pool.
  assert.equal(taskUser({ assigned_user: 5 }), 5);
  assert.equal(taskUser({ assigned_user: '7' }), 7);
  assert.equal(taskUser({}), null);
  assert.equal(taskUser({ assigned_user: '' }), null);
  // Pool por perfil: lo ve todo el grupo, no otro perfil.
  assert.equal(actorMatchesItem({ id: 1, profile: 'encargado_deposito' }, { assigned_profile: 'encargado_deposito' }), true);
  assert.equal(actorMatchesItem({ id: 1, profile: 'encargado_fabrica' }, { assigned_profile: 'encargado_deposito' }), false);
  // Reservada a un usuario: SOLO esa persona (aunque compartan perfil).
  assert.equal(actorMatchesItem({ id: 5, profile: 'encargado_deposito' }, { assigned_user: 5, assigned_profile: 'encargado_deposito' }), true);
  assert.equal(actorMatchesItem({ id: 6, profile: 'encargado_deposito' }, { assigned_user: 5, assigned_profile: 'encargado_deposito' }), false);
});

test('asignacion a usuario: una tarea reservada a una persona solo la ve y la opera esa persona', async () => {
  const { call, close } = await startTestServer();
  let cleanup = null;
  try {
    const [uA, uB] = await twoDepositoUsers(call);
    const kawa = await throwawayReservedKawa(call, 'revisar', uA, 'encargado_deposito');
    cleanup = kawa.cleanup;
    await call('/runs', { method: 'POST', profile: 'encargado_deposito', userId: uA, body: { pipeline_slug: kawa.slug, context: {} } });

    // uA (asignado) ve la tarea reservada, con su etiqueta de usuario.
    const wlA = await call('/me/worklist', { profile: 'encargado_deposito', userId: uA });
    const itemA = wlA.json.items.find((i) => i.task_key === 'revisar');
    assert.ok(itemA, 'el usuario asignado ve la tarea reservada');
    assert.equal(itemA.assigned_user, uA);
    assert.ok(itemA.assigned_user_label, 'trae el nombre del usuario reservado');

    // uB (mismo perfil, NO asignado) NO la ve en su cola.
    const wlB = await call('/me/worklist', { profile: 'encargado_deposito', userId: uB });
    assert.equal(wlB.json.items.filter((i) => i.task_key === 'revisar').length, 0, 'otro usuario del mismo perfil no ve la tarea reservada');

    // La cola global del admin la muestra igual, en el grupo del perfil, con su usuario.
    const all = await call('/me/worklist?scope=all', { profile: 'administrador' });
    const dep = all.json.groups.find((g) => g.profile === 'encargado_deposito');
    const itAll = dep.items.find((i) => i.task_key === 'revisar');
    assert.equal(itAll.assigned_user, uA, 'la vista de supervision muestra a quien esta reservada');

    // uB no la puede tomar ni completar: el candado vive en el server.
    const takeB = await call(`/worklist/${itemA.id}/claim`, { method: 'POST', profile: 'encargado_deposito', userId: uB });
    assert.equal(takeB.status, 403);
    assert.equal(takeB.json.error.code, 'E_NOT_RESOLVER');
    const doneB = await call(`/worklist/${itemA.id}/complete`, { method: 'POST', profile: 'encargado_deposito', userId: uB, body: { result: {} } });
    assert.equal(doneB.status, 403);
    assert.equal(doneB.json.error.code, 'E_NOT_RESOLVER');

    // uA la completa -> 200 y sale de la cola.
    const doneA = await call(`/worklist/${itemA.id}/complete`, { method: 'POST', profile: 'encargado_deposito', userId: uA, body: { result: {} } });
    assert.equal(doneA.status, 200);
    const after = await call('/me/worklist', { profile: 'encargado_deposito', userId: uA });
    assert.equal(after.json.items.filter((i) => i.task_key === 'revisar').length, 0);
  } finally {
    if (cleanup) await cleanup();
    await close();
  }
});

test('plugins de orquestacion registrados: enqueue_task, validate_task y validate_recipe_edit', () => {
  buildSystem(); // dispara la carga de plugins desde el directorio
  const enqueue = getPlugin('enqueue_task');
  const validate = getPlugin('validate_task');
  const validateRecipe = getPlugin('validate_recipe_edit');
  assert.equal(typeof enqueue, 'function');
  assert.equal(typeof validate, 'function');
  assert.equal(typeof validateRecipe, 'function');
  assert.deepEqual(validate({ result: {}, required_fields: ['code'] }), { valid: false, missing: ['code'] });
  assert.deepEqual(validate({ result: { code: 'x' }, required_fields: ['code'] }), { valid: true, missing: [] });
  // El validador de receta rechaza formulas incoherentes y acepta una valida.
  assert.equal(validateRecipe({ result: { proposed_yield: 1, proposed_items: [] } }).valid, false);
  assert.equal(validateRecipe({ result: { proposed_yield: 0, proposed_items: [{ component_product_id: 2, qty: 3 }] } }).valid, false);
  assert.equal(validateRecipe({ result: { proposed_yield: 1, proposed_items: [{ component_product_id: 2, qty: 0 }] } }).valid, false);
  assert.equal(validateRecipe({ result: { proposed_yield: 1, proposed_items: [{ component_product_id: 9, qty: 5 }] } }, { run: { context: { output_product_id: 9 } } }).valid, false); // auto-ciclo
  assert.equal(validateRecipe({ result: { proposed_yield: 1, proposed_items: [{ component_product_id: 2, qty: 5 }] } }).valid, true);
});

// --- cambio_receta ejecutado DESDE LA COLA (exec_view=recipe_editor + validador dedicado) ---
async function firstRecipe(call) {
  const d = await call('/recipes', { profile: 'encargado_fabrica' });
  assert.equal(d.status, 200);
  assert.ok(d.json.length > 0, 'el seed demo tiene al menos una receta');
  return d.json[0];
}

test('cambio_receta: editar_receta se encola a Fabrica con exec_view=recipe_editor y validator dedicado', async () => {
  const { call, close } = await startTestServer();
  try {
    const rec = await firstRecipe(call);
    const created = await call('/runs', { method: 'POST', profile: 'encargado_fabrica', body: { pipeline_slug: 'cambio_receta', context: { recipe_id: rec.id, output_product_id: rec.output_product_id, new_version: (rec.active_version || rec.version || 1) + 1 } } });
    assert.equal(created.status, 201);

    const wl = await call('/me/worklist?surface=desktop', { profile: 'encargado_fabrica' });
    const edit = wl.json.items.find((i) => i.task_key === 'editar_receta');
    assert.ok(edit, 'editar_receta esta en la cola de Fabrica');
    assert.equal(edit.form.exec_view, 'recipe_editor', 'la tarea declara la vista de ejecucion');
    assert.equal(edit.form.validator, 'validate_recipe_edit', 'la tarea declara el validador de integridad');
  } finally {
    await close();
  }
});

test('self-healing: un item VIEJO (form sin exec_view) se re-deriva de la definicion viva al leer la cola', async () => {
  const { system, call, close } = await startTestServer();
  try {
    const rec = await firstRecipe(call);
    const created = await call('/runs', { method: 'POST', profile: 'encargado_fabrica', body: { pipeline_slug: 'cambio_receta', context: { recipe_id: rec.id, output_product_id: rec.output_product_id, new_version: 2 } } });
    // Simula un item materializado por una version anterior del motor: el form persistido NO
    // tiene exec_view ni validator (exactamente la forma de la corrida 11 en la base real).
    const item = system.store.findOne('work_queue', (w) => w.run_id === created.json.id && w.task_key === 'editar_receta');
    system.store.update('work_queue', item.id, { form: { kind: 'form', action_type: null, required_fields: [] } });

    // Al leer la cola, el form se re-deriva de la definicion viva -> el item viejo se AUTO-SANA:
    // abre el editor de recetas, no el modal generico "marcalo hecho".
    const wl = await call('/me/worklist?surface=desktop', { profile: 'encargado_fabrica' });
    const edit = wl.json.items.find((i) => i.task_key === 'editar_receta');
    assert.equal(edit.form.exec_view, 'recipe_editor', 'el item viejo abre el editor, no el modal generico para avanzar');
    assert.equal(edit.form.validator, 'validate_recipe_edit', 'recupera tambien el validador declarado por la tarea');

    // Y sigue operando de punta a punta: completarlo mezcla la formula y avanza (no se rompio el flujo).
    const comp = rec.items[0];
    const done = await call(`/worklist/${item.id}/complete`, { method: 'POST', profile: 'encargado_fabrica', body: { result: { proposed_name: rec.name, proposed_yield: rec.yield_qty || 1, proposed_items: [{ component_product_id: comp.component_product_id, qty: 5, uom: comp.uom || 'u' }] } } });
    assert.equal(done.status, 200, JSON.stringify(done.json));
  } finally {
    await close();
  }
});

test('cambio_receta: completar editar_receta desde la Cola mezcla la formula al contexto y avanza a impacto', async () => {
  const { call, close } = await startTestServer();
  try {
    const rec = await firstRecipe(call);
    const created = await call('/runs', { method: 'POST', profile: 'encargado_fabrica', body: { pipeline_slug: 'cambio_receta', context: { recipe_id: rec.id, output_product_id: rec.output_product_id, new_version: (rec.active_version || rec.version || 1) + 1 } } });
    const runId = created.json.id;
    const wl = await call('/me/worklist?surface=desktop', { profile: 'encargado_fabrica' });
    const edit = wl.json.items.find((i) => i.task_key === 'editar_receta');

    const comp = rec.items[0];
    const payload = { proposed_name: rec.name, proposed_yield: rec.yield_qty || 1, proposed_items: [{ component_product_id: comp.component_product_id, qty: 888, uom: comp.uom || 'u' }] };
    const done = await call(`/worklist/${edit.id}/complete`, { method: 'POST', profile: 'encargado_fabrica', body: { result: payload } });
    assert.equal(done.status, 200, JSON.stringify(done.json));

    const run = await call(`/runs/${runId}`, { profile: 'encargado_fabrica' });
    assert.ok(Array.isArray(run.json.context.proposed_items) && run.json.context.proposed_items.some((it) => Number(it.qty) === 888), 'la formula editada quedo en el contexto de la corrida');
    assert.equal(run.json.current_stage, 'impacto', 'el flujo avanzo autonomamente al analisis de impacto');

    const wl2 = await call('/me/worklist?surface=desktop', { profile: 'encargado_fabrica' });
    assert.ok(wl2.json.items.some((i) => i.task_key === 'revisar_impacto'), 'el proximo step manual quedo encolado');
  } finally {
    await close();
  }
});

test('cambio_receta: dar Done con una formula sin componentes se rechaza (422) y no avanza', async () => {
  const { call, close } = await startTestServer();
  try {
    const rec = await firstRecipe(call);
    const created = await call('/runs', { method: 'POST', profile: 'encargado_fabrica', body: { pipeline_slug: 'cambio_receta', context: { recipe_id: rec.id, output_product_id: rec.output_product_id, new_version: 2 } } });
    const runId = created.json.id;
    const wl = await call('/me/worklist?surface=desktop', { profile: 'encargado_fabrica' });
    const edit = wl.json.items.find((i) => i.task_key === 'editar_receta');

    const bad = await call(`/worklist/${edit.id}/complete`, { method: 'POST', profile: 'encargado_fabrica', body: { result: { proposed_yield: 1, proposed_items: [] } } });
    assert.equal(bad.status, 422);
    assert.equal(bad.json.error.code, 'E_TASK_INVALID');

    const run = await call(`/runs/${runId}`, { profile: 'encargado_fabrica' });
    assert.equal(run.json.current_stage, 'propuesta', 'un Done invalido no avanza la corrida');
  } finally {
    await close();
  }
});

// --- Los 5 flujos restantes portados al modelo de ejecucion por Cola (exec_view + validator
// + campos tipados por tarea; menus como visores). Se asevera por HTTP contra el servidor real. ---

test('flujos portados: cada primer step manual declara exec_view + validator en la cola', async () => {
  const { call, close } = await startTestServer();
  try {
    const casos = [
      { slug: 'entrada_insumos_deposito', profile: 'encargado_deposito', task: 'escanear_bulto', exec_view: 'scan' },
      { slug: 'salida_reparto', profile: 'encargado_reparto', task: 'escanear_pt', exec_view: 'scan' },
      { slug: 'lote_fabricacion', profile: 'encargado_fabrica', task: 'planificar_lote', exec_view: 'form' },
      { slug: 'toma_inventario_fisico', profile: 'encargado_deposito', task: 'congelar', exec_view: 'form' },
      { slug: 'planificacion_compras', profile: 'gerente_planta', task: 'revisar_sugerencia', exec_view: 'review' },
    ];
    for (const c of casos) {
      await call('/runs', { method: 'POST', profile: c.profile, body: { pipeline_slug: c.slug, context: {} } });
      const wl = await call('/me/worklist', { profile: c.profile });
      const it = wl.json.items.find((i) => i.task_key === c.task);
      assert.ok(it, `${c.slug}: ${c.task} esta en la cola`);
      assert.equal(it.form.exec_view, c.exec_view, `${c.task} declara exec_view`);
      assert.ok(it.form.validator, `${c.task} declara validator`);
    }
  } finally {
    await close();
  }
});

test('lote_fabricacion: planificar_lote desde la Cola expone campos tipados, mezcla al contexto y avanza a insumos_pedidos', async () => {
  const { call, close } = await startTestServer();
  try {
    const created = await call('/runs', { method: 'POST', profile: 'encargado_fabrica', body: { pipeline_slug: 'lote_fabricacion', context: {} } });
    const runId = created.json.id;
    const wl = await call('/me/worklist?surface=desktop', { profile: 'encargado_fabrica' });
    const plan = wl.json.items.find((i) => i.task_key === 'planificar_lote');
    assert.ok(plan, 'planificar_lote encolado a Fabrica');
    // Los campos tipados que la Cola renderiza (typed form por tarea).
    const byKey = Object.fromEntries((plan.form.fields || []).map((f) => [f.key, f]));
    assert.equal(byKey.product_id.type, 'select');
    assert.equal(byKey.product_id.source, 'products');
    assert.equal(byKey.qty_insumo.type, 'number');
    assert.ok(byKey.pt_product_id && byKey.pt_qty, 'declara producto terminado y cantidad');

    // Ejecutar el step desde la Cola con el payload tipado -> mezcla al contexto y avanza.
    const done = await call(`/worklist/${plan.id}/complete`, { method: 'POST', profile: 'encargado_fabrica', body: { result: { lot_id: 'L-COLA-1', product_id: 10, qty_insumo: 20, pt_product_id: 99, pt_qty: 50, tolerancia_pct: 5 } } });
    assert.equal(done.status, 200, JSON.stringify(done.json));

    const run = await call(`/runs/${runId}`, { profile: 'encargado_fabrica' });
    assert.equal(run.json.context.lot_id, 'L-COLA-1', 'el lote quedo en el contexto de la corrida');
    assert.equal(Number(run.json.context.qty_insumo), 20);
    assert.equal(run.json.current_stage, 'insumos_pedidos', 'el flujo avanzo autonomamente');

    const wl2 = await call('/me/worklist?surface=desktop', { profile: 'encargado_fabrica' });
    assert.ok(wl2.json.items.some((i) => i.task_key === 'pedir_insumos'), 'el proximo step manual quedo encolado');
  } finally {
    await close();
  }
});

test('lote_fabricacion: dar Done a planificar_lote sin producto terminado se rechaza (422) y no avanza', async () => {
  const { call, close } = await startTestServer();
  try {
    const created = await call('/runs', { method: 'POST', profile: 'encargado_fabrica', body: { pipeline_slug: 'lote_fabricacion', context: {} } });
    const runId = created.json.id;
    const wl = await call('/me/worklist?surface=desktop', { profile: 'encargado_fabrica' });
    const plan = wl.json.items.find((i) => i.task_key === 'planificar_lote');
    const bad = await call(`/worklist/${plan.id}/complete`, { method: 'POST', profile: 'encargado_fabrica', body: { result: { product_id: 10, qty_insumo: 20 } } });
    assert.equal(bad.status, 422);
    assert.equal(bad.json.error.code, 'E_TASK_INVALID');
    const run = await call(`/runs/${runId}`, { profile: 'encargado_fabrica' });
    assert.equal(run.json.current_stage, 'planificado', 'un Done invalido no avanza');
  } finally {
    await close();
  }
});

test('toma_inventario_fisico: contar desde la Cola (conteo tipado con diferencia) ramifica a causa', async () => {
  const { call, close } = await startTestServer();
  try {
    const created = await call('/runs', { method: 'POST', profile: 'encargado_deposito', body: { pipeline_slug: 'toma_inventario_fisico', context: {} } });
    const runId = created.json.id;

    // congelar (escritorio): sin datos -> avanza a conteo.
    const wlD = await call('/me/worklist?surface=desktop', { profile: 'encargado_deposito' });
    const congelar = wlD.json.items.find((i) => i.task_key === 'congelar');
    assert.ok(congelar, 'congelar encolado');
    await call(`/worklist/${congelar.id}/complete`, { method: 'POST', profile: 'encargado_deposito', body: { result: {} } });

    // contar (celular): el conteo tipado + delta/tiene_diferencias (que la vista deriva).
    const wlM = await call('/me/worklist?surface=mobile', { profile: 'encargado_deposito' });
    const contar = wlM.json.items.find((i) => i.task_key === 'contar');
    assert.ok(contar, 'contar encolado');
    assert.equal(contar.form.exec_view, 'count');
    const done = await call(`/worklist/${contar.id}/complete`, { method: 'POST', profile: 'encargado_deposito', body: { result: { product_id: 5, counted_qty: 7, system_qty: 10, delta: -3, tiene_diferencias: 1 } } });
    assert.equal(done.status, 200, JSON.stringify(done.json));

    const run = await call(`/runs/${runId}`, { profile: 'encargado_deposito' });
    assert.equal(run.json.current_stage, 'causa', 'con diferencias, el flujo pide documentar la causa');
  } finally {
    await close();
  }
});

test('planificacion_compras: revisar_sugerencia (confirm) desde la Cola cierra el flujo a emitido', async () => {
  const { call, close } = await startTestServer();
  try {
    const created = await call('/runs', { method: 'POST', profile: 'gerente_planta', body: { pipeline_slug: 'planificacion_compras', context: { target_month: 6 } } });
    const runId = created.json.id;
    const wl = await call('/me/worklist', { profile: 'gerente_planta' });
    const rev = wl.json.items.find((i) => i.task_key === 'revisar_sugerencia');
    assert.ok(rev, 'revisar_sugerencia encolado al Gerente');
    const done = await call(`/worklist/${rev.id}/complete`, { method: 'POST', profile: 'gerente_planta', body: { result: {} } });
    assert.equal(done.status, 200);
    const run = await call(`/runs/${runId}`, { profile: 'gerente_planta' });
    assert.equal(run.json.run_status, 'completed', 'la revision cierra la planificacion');
    assert.equal(run.json.current_stage, 'emitido');
  } finally {
    await close();
  }
});

test('validadores drop-in de los flujos: validate_lote_plan, validate_scrap, validate_stocktake_count', () => {
  buildSystem();
  const lote = getPlugin('validate_lote_plan');
  const scrap = getPlugin('validate_scrap');
  const count = getPlugin('validate_stocktake_count');
  assert.equal(typeof lote, 'function');
  assert.equal(typeof scrap, 'function');
  assert.equal(typeof count, 'function');
  // lote: exige insumo + cantidad + producto terminado + cantidad (>0); el lote_id NO se exige aca.
  assert.equal(lote({ result: { product_id: 10, qty_insumo: 20, pt_product_id: 99, pt_qty: 50 } }).valid, true);
  assert.equal(lote({ result: { product_id: 10, qty_insumo: 20 } }).valid, false);
  assert.equal(lote({ result: { product_id: 10, qty_insumo: 0, pt_product_id: 99, pt_qty: 50 } }).valid, false);
  // scrap: cantidad y % no negativos + causa.
  assert.equal(scrap({ result: { merma_qty: 2, merma_pct: 8, merma_causa: 'rotura' } }).valid, true);
  assert.equal(scrap({ result: { merma_qty: 2, merma_pct: 8 } }).valid, false);
  assert.equal(scrap({ result: { merma_qty: -1, merma_pct: 8, merma_causa: 'rotura' } }).valid, false);
  // count: producto + cantidades numericas.
  assert.equal(count({ result: { product_id: 5, counted_qty: 7, system_qty: 10 } }).valid, true);
  assert.equal(count({ result: { counted_qty: 7, system_qty: 10 } }).valid, false);
  // dato EFECTIVO: un campo ya presente en el contexto de la corrida satisface la validacion.
  assert.equal(count({ result: { counted_qty: 7, system_qty: 10 } }, { run: { context: { product_id: 5 } } }).valid, true);
});
