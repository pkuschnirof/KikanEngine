import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { SazanamiEngine } from '../src/engine/sazanami/engine.js';
import { createMemoryStore } from '../src/data/memoryStore.js';
import { handler as snapshotHandler } from '../src/engine/plugins/inventory_snapshot.plugin.js';
import { handler as baselineHandler } from '../src/engine/plugins/inventory_baseline.plugin.js';

const deposito = { id: 1, roles: [{ location_scope: 'deposito' }] };
const fabrica = { id: 2, roles: [{ location_scope: 'fabrica' }] };
const gerente = { id: 3, roles: [{ location_scope: 'global' }] };

function pendingApproval(store, runId) {
  return store.findOne('approval_requests', (r) => r.run_id === runId && r.status === 'pending');
}

test('catalogo declarativo carga los kawas, sazanamis y acciones', () => {
  const { catalog } = buildSystem();
  assert.ok(catalog.pipelines.has('lote_fabricacion'));
  assert.ok(catalog.pipelines.has('toma_inventario_fisico'));
  assert.ok(catalog.pipelines.size >= 6, `pipelines=${catalog.pipelines.size}`);
  assert.ok(catalog.sazanami.size >= 2, `sazanami=${catalog.sazanami.size}`);
  assert.ok(catalog.actions.size >= 90, `actions=${catalog.actions.size}`);
});

test('control por oposicion: Deposito no puede ejecutar una tarea de Fabrica', async () => {
  const { kawa } = buildSystem();
  const run = await kawa.startRun('lote_fabricacion', { context: { lot_id: 'L1' }, user: fabrica });
  await assert.rejects(
    () => kawa.completeTask(run.id, 'planificar_lote', { user: deposito }),
    (e) => e.code === 'E_OPPOSITION_VIOLATION',
  );
});

test('no sale insumo del deposito sin un lote de fabricacion que lo pida', async () => {
  const { kawa } = buildSystem();
  // La planificacion trae insumo y producto terminado, pero SIN numero de lote: la salvaguarda
  // requires_production_lot bloquea el pedido de insumos aunque el lote este planificado.
  const run = await kawa.startRun('lote_fabricacion', { context: { product_id: 10, qty_insumo: 20, pt_product_id: 99, pt_qty: 50 }, user: fabrica });
  await kawa.completeTask(run.id, 'planificar_lote', { user: fabrica });
  await assert.rejects(
    () => kawa.completeTask(run.id, 'pedir_insumos', { user: fabrica }),
    (e) => e.code === 'E_NO_LOT',
  );
});

test('lote de fabricacion: happy path con merma fuera de tolerancia -> aprobacion del Gerente', async () => {
  const { kawa, store } = buildSystem();
  // seed: 100 unidades del insumo (product 10) en deposito
  store.appendMovement({ product_id: 10, location_kind: 'deposito', qty: 100, reason: 'seed' });

  const ctx = {
    product_id: 10, qty_insumo: 20, lot_id: 'L1',
    merma_qty: 2, merma_causa: 'rotura', merma_pct: 8, tolerancia_pct: 5,
    pt_product_id: 99, pt_qty: 50,
  };
  const run = await kawa.startRun('lote_fabricacion', { context: ctx, user: fabrica });

  await kawa.completeTask(run.id, 'planificar_lote', { user: fabrica });
  await kawa.completeTask(run.id, 'pedir_insumos', { user: fabrica });
  await kawa.completeTask(run.id, 'entregar_insumos', { user: deposito }); // dispara transfer deposito->fabrica
  assert.equal(store.balance(10, 'deposito'), 80);
  assert.equal(store.balance(10, 'fabrica'), 20);

  await kawa.completeTask(run.id, 'iniciar_lote', { user: fabrica });
  await kawa.completeTask(run.id, 'asentar_desperdicio', { user: fabrica }); // scrap + condicion

  // merma 8% > tolerancia 5% -> quedo esperando aprobacion del Gerente
  let cur = store.get('pipeline_runs', run.id);
  assert.equal(cur.current_stage, 'aprobacion_mermas');
  const req = pendingApproval(store, run.id);
  assert.ok(req, 'debe existir una solicitud de aprobacion pendiente');

  await kawa.decideApproval(req.id, { decision: 'approve', user: gerente });
  await kawa.completeTask(run.id, 'ingresar_pt', { user: fabrica }); // receive_goods PT

  cur = store.get('pipeline_runs', run.id);
  assert.equal(cur.run_status, 'completed');
  assert.equal(store.balance(10, 'fabrica'), 18); // 20 transferido - 2 de merma
  assert.equal(store.balance(99, 'fabrica'), 50); // producto terminado ingresado
});

test('toma de inventario fisico: freeze -> condicion -> ajuste firmado -> unfreeze', async () => {
  const { kawa, store } = buildSystem();
  store.appendMovement({ product_id: 5, location_kind: 'deposito', qty: 10, reason: 'seed' });

  const run = await kawa.startRun('toma_inventario_fisico', {
    context: { product_id: 5, counted_qty: 7, system_qty: 10, cause: 'faltante', tiene_diferencias: 1, delta: -3 }, user: deposito,
  });
  // al entrar congela el deposito
  assert.ok(store.findOne('warehouse_freezes', (f) => f.status === 'frozen'));

  await kawa.completeTask(run.id, 'congelar', { user: deposito });
  await kawa.completeTask(run.id, 'contar', { user: deposito });
  // reconciliacion es automatica y la condicion detecta diferencias -> pide causa
  let cur = store.get('pipeline_runs', run.id);
  assert.equal(cur.current_stage, 'causa');

  await kawa.completeTask(run.id, 'documentar_causa', { user: deposito });
  const req = pendingApproval(store, run.id);
  assert.ok(req, 'la aprobacion de mermas espera al Gerente');
  await kawa.decideApproval(req.id, { decision: 'approve', user: gerente });

  cur = store.get('pipeline_runs', run.id);
  assert.equal(cur.run_status, 'completed');
  assert.equal(store.balance(5, 'deposito'), 7); // 10 - 3 de ajuste
  // el ajuste dejo asiento firmado y se descongelo
  assert.ok(store.findOne('stock_movements', (m) => m.product_id === 5 && m.qty === -3 && m.reason === 'stocktake'));
  assert.ok(store.findOne('warehouse_freezes', (f) => f.status === 'released'));
});

test('toma de inventario: al cerrar deja baseline de stock con cutoff para el nocturno incremental', async () => {
  const { kawa, store } = buildSystem();
  store.appendMovement({ product_id: 5, location_kind: 'deposito', qty: 10, reason: 'seed' });

  const run = await kawa.startRun('toma_inventario_fisico', {
    context: { product_id: 5, counted_qty: 7, system_qty: 10, cause: 'faltante', tiene_diferencias: 1, delta: -3 }, user: deposito,
  });
  await kawa.completeTask(run.id, 'congelar', { user: deposito });
  await kawa.completeTask(run.id, 'contar', { user: deposito });
  await kawa.completeTask(run.id, 'documentar_causa', { user: deposito });
  const req = pendingApproval(store, run.id);
  await kawa.decideApproval(req.id, { decision: 'approve', user: gerente });

  const cur = store.get('pipeline_runs', run.id);
  assert.equal(cur.run_status, 'completed');

  // El baseline se escribe al cerrar y refleja el saldo YA reconciliado (7), no el previo (10).
  const base = store.findOne('stock_baselines', (b) => b.product_id === 5 && b.location_kind === 'deposito');
  assert.ok(base, 'debe existir baseline de deposito tras cerrar la toma');
  assert.equal(base.qty, 7);
  // El cutoff cubre el asiento de ajuste (-3): el nocturno no lo vuelve a foldear.
  const adj = store.findOne('stock_movements', (m) => m.product_id === 5 && m.qty === -3 && m.reason === 'stocktake');
  assert.ok(base.cutoff_seq >= adj.id, 'el cutoff debe cubrir el asiento de ajuste de la toma');
});

test('recalculo nocturno: baseline + incremental == fold completo, y no relee lo pre-inventario', () => {
  const store = createMemoryStore();
  // Historia larga pre-inventario en deposito (producto 1): neto 30.
  store.appendMovement({ product_id: 1, location_kind: 'deposito', qty: 100, reason: 'seed' });
  store.appendMovement({ product_id: 1, location_kind: 'deposito', qty: -70, reason: 'issue' });
  // Otra ubicacion SIN baseline (fabrica): debe seguir foldeando desde cero.
  store.appendMovement({ product_id: 1, location_kind: 'fabrica', qty: 12, reason: 'seed' });

  // Toma de inventario del deposito -> baseline con cutoff = ultimo id de movimiento.
  baselineHandler({ location_kind: 'deposito' }, { store });
  const base = store.findOne('stock_baselines', (b) => String(b.product_id) === '1' && b.location_kind === 'deposito');
  assert.equal(base.qty, 30);
  assert.ok(base.cutoff_seq > 0);

  // Movimientos POSTERIORES al inventario.
  store.appendMovement({ product_id: 1, location_kind: 'deposito', qty: -5, reason: 'issue' }); // 30 -> 25
  store.appendMovement({ product_id: 2, location_kind: 'deposito', qty: 8, reason: 'receive' }); // producto nuevo

  snapshotHandler({}, { store });
  const snap1 = store.findOne('stock_snapshots', (s) => String(s.product_id) === '1' && s.location_kind === 'deposito');
  const snap2 = store.findOne('stock_snapshots', (s) => String(s.product_id) === '2' && s.location_kind === 'deposito');
  const snapF = store.findOne('stock_snapshots', (s) => String(s.product_id) === '1' && s.location_kind === 'fabrica');
  assert.equal(snap1.qty, 25); // 30 (baseline) - 5 (posterior)
  assert.equal(snap2.qty, 8);  // producto nuevo post-cutoff
  assert.equal(snapF.qty, 12); // fabrica sin baseline: fold completo, igual que antes

  // INCREMENTALIDAD: borrar un movimiento PRE-cutoff no cambia el resultado del
  // nocturno (ya esta horneado en el baseline). Si el nocturno volviera a foldear
  // todo el ledger, este numero pasaria a 95 -> el test iria a rojo.
  const preMov = store.findOne('stock_movements', (m) => m.reason === 'issue' && m.qty === -70);
  store.remove('stock_movements', preMov.id);
  snapshotHandler({}, { store });
  const snap1b = store.findOne('stock_snapshots', (s) => String(s.product_id) === '1' && s.location_kind === 'deposito');
  assert.equal(snap1b.qty, 25); // sin cambios: no releyo lo pre-inventario
});

test('sazanami: cron matcher restringido', () => {
  assert.equal(SazanamiEngine.cronMatches('0 2 * * *', new Date(2026, 0, 1, 2, 0)), true);
  assert.equal(SazanamiEngine.cronMatches('0 2 * * *', new Date(2026, 0, 1, 3, 0)), false);
  // El parser de cron portado soporta solo la forma N/M (no */M), igual que crm_desa.
  assert.equal(SazanamiEngine.cronMatches('0/15 * * * *', new Date(2026, 0, 1, 3, 30)), true);
  assert.equal(SazanamiEngine.cronMatches('0/15 * * * *', new Date(2026, 0, 1, 3, 31)), false);
});

test('sazanami: recalculo nocturno rearma la foto de stock desde el ledger', async () => {
  const { sazanami, store } = buildSystem();
  store.appendMovement({ product_id: 1, location_kind: 'deposito', qty: 40, reason: 'seed' });
  store.appendMovement({ product_id: 1, location_kind: 'deposito', qty: -5, reason: 'issue' });
  const res = await sazanami.emitBySlug('recalculo_nocturno');
  assert.equal(res.matched, 1);
  const snap = store.findOne('stock_snapshots', (s) => String(s.product_id) === '1' && s.location_kind === 'deposito');
  assert.ok(snap && snap.qty === 35);
});

test('sazanami: alerta de stock bajo filtra por evento', async () => {
  const { sazanami } = buildSystem();
  const hit = await sazanami.emit('stock_changed', { entity: { below_reorder: 1, product_id: 7 } });
  assert.equal(hit.matched, 1);
  const miss = await sazanami.emit('stock_changed', { entity: { below_reorder: 0, product_id: 7 } });
  assert.equal(miss.matched, 0);
});

test('idempotencia: el ledger no duplica un movimiento con la misma clave (anti doble-lectura)', () => {
  const { store } = buildSystem();
  const a = store.appendMovement({ product_id: 3, location_kind: 'deposito', qty: 12, idem_key: 'scan-abc' });
  const b = store.appendMovement({ product_id: 3, location_kind: 'deposito', qty: 12, idem_key: 'scan-abc' });
  assert.equal(a.duplicated, false);
  assert.equal(b.duplicated, true);
  assert.equal(store.balance(3, 'deposito'), 12);
});

// --- Bandeja mobile (HTTP): intents + aprobaciones que el motor genera. ---
import { createServer } from '../src/http/server.js';

async function startTestServer() {
  const system = buildSystem();
  const app = createServer(system, { lang: 'es', allowHeaderAuth: true });
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  const call = async (path, { method = 'GET', profile = null, body = null, idem = null } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(profile ? { 'x-profile': profile } : {}),
        ...(idem ? { 'x-idempotency-key': idem } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };
  return { srv, system, call, close: () => new Promise((r) => srv.close(r)) };
}

test('bandeja mobile: el escaneo aparece como intent y se resuelve cerrando la tarea', async () => {
  const { call, close } = await startTestServer();
  try {
    const run = await call('/runs', { method: 'POST', profile: 'encargado_deposito', body: { pipeline_slug: 'entrada_insumos_deposito', context: {} } });
    assert.equal(run.status, 201);
    const inbox = await call('/mobile/inbox', { profile: 'encargado_deposito' });
    assert.ok(inbox.json.intents.length >= 1, 'deberia haber al menos un intent');
    const scan = inbox.json.intents.find((i) => i.action_type === 'scan_barcode');
    assert.ok(scan, 'deberia existir el intent de escaneo');
    const res = await call(`/mobile/intents/${scan.id}/resolve`, { method: 'POST', profile: 'encargado_deposito', idem: 'scan-1', body: { result: { code: '779', source: 'camera' } } });
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    // reintento idempotente: no rompe
    const retry = await call(`/mobile/intents/${scan.id}/resolve`, { method: 'POST', profile: 'encargado_deposito', idem: 'scan-1', body: { result: { code: '779', source: 'camera' } } });
    assert.equal(retry.status, 200);
    // el intent ya no figura pendiente
    const inbox2 = await call('/mobile/inbox', { profile: 'encargado_deposito' });
    assert.ok(!inbox2.json.intents.some((i) => i.id === scan.id), 'el intent resuelto no debe seguir pendiente');
  } finally {
    await close();
  }
});

test('bandeja mobile: el Gerente aprueba desde el celular con el contrato correcto (approve)', async () => {
  const { call, close } = await startTestServer();
  try {
    const run = await call('/runs', { method: 'POST', profile: 'encargado_fabrica', body: { pipeline_slug: 'cambio_receta', context: { recipe_id: 1, new_version: 2 } } });
    const rid = run.json.id;
    // editar_receta ahora exige una formula coherente (validate_recipe_edit); se completa desde
    // la Cola con la formula editada en el result.
    await call(`/runs/${rid}/tasks/editar_receta/complete`, { method: 'POST', profile: 'encargado_fabrica', body: { result: { proposed_yield: 1, proposed_items: [{ component_product_id: 2, qty: 1 }] } } });
    await call(`/runs/${rid}/tasks/revisar_impacto/complete`, { method: 'POST', profile: 'encargado_fabrica', body: { result: { ok: true } } });
    const inbox = await call('/mobile/inbox', { profile: 'gerente_planta' });
    assert.equal(inbox.json.approvals.length, 1, 'el Gerente debe ver la aprobacion');
    const apId = inbox.json.approvals[0].id;
    const dec = await call(`/approvals/${apId}/decide`, { method: 'POST', profile: 'gerente_planta', body: { decision: 'approve', reason: 'ok' } });
    assert.equal(dec.status, 200);
    assert.equal(dec.json.current_stage, 'vigente');
    // bandeja del gerente queda limpia
    const inbox2 = await call('/mobile/inbox', { profile: 'gerente_planta' });
    assert.equal(inbox2.json.approvals.length, 0);
  } finally {
    await close();
  }
});

// --- Tablero operable (consola de escritorio): iniciar una corrida y avanzar de
// etapa completando sus tareas. Es el contrato EXACTO que usa el Kanban (createRun ->
// GET /runs/:id con tasks -> completeTask), que antes era codigo muerto en la UI. ---
test('tablero operable: iniciar corrida via HTTP, leer sus tareas y avanzar de etapa hasta cerrarla', async () => {
  const { call, close } = await startTestServer();
  try {
    // 1) Iniciar (lo que hace el boton "Iniciar corrida").
    const created = await call('/runs', { method: 'POST', profile: 'encargado_deposito', body: { pipeline_slug: 'entrada_insumos_deposito', context: { title: 'Recepcion de prueba' } } });
    assert.equal(created.status, 201);
    const rid = created.json.id;
    assert.equal(created.json.run_status, 'active');
    assert.equal(created.json.current_stage, 'recepcion');

    // 2) La corrida figura en la lista del tablero (fuente de datos del Kanban).
    const list = await call('/runs?pipeline=entrada_insumos_deposito', { profile: 'encargado_deposito' });
    assert.ok(list.json.some((r) => r.id === rid), 'la corrida iniciada debe listarse en el tablero');

    // 3) El detalle trae las tareas de la etapa (lo que expande la tarjeta).
    const detail = await call(`/runs/${rid}`, { profile: 'encargado_deposito' });
    const stageTasks = detail.json.tasks.filter((t) => t.stage_slug === 'recepcion');
    assert.equal(stageTasks.length, 2, 'recepcion tiene 2 tareas humanas');
    assert.ok(stageTasks.every((t) => t.status === 'pending'));

    // 4) Completar cada tarea pendiente (boton "Completar") avanza la etapa. El escaneo fija
    // producto + cantidad (barrido codigo->producto del celular); sin ellos receive_goods es
    // fail-closed (ver el test de abajo). Aca simulamos un escaneo resuelto: 5 unidades del prod 1.
    await call(`/runs/${rid}/tasks/escanear_bulto/complete`, { method: 'POST', profile: 'encargado_deposito', body: { result: { code: '779', product_id: 1, qty: 5 } } });
    let cur = await call(`/runs/${rid}`, { profile: 'encargado_deposito' });
    assert.equal(cur.json.current_stage, 'recepcion', 'con una sola tarea hecha la etapa sigue abierta');

    await call(`/runs/${rid}/tasks/firmar_recepcion/complete`, { method: 'POST', profile: 'encargado_deposito', body: { result: { signed: true } } });
    cur = await call(`/runs/${rid}`, { profile: 'encargado_deposito' });
    assert.equal(cur.json.current_stage, 'registrado', 'completadas ambas, la etapa avanza');
    assert.equal(cur.json.run_status, 'completed', 'registrado es terminal -> corrida cerrada');
  } finally {
    await close();
  }
});

test('entrada: receive_goods es fail-closed -- un escaneo sin producto/cantidad no asienta basura', async () => {
  const { call, close } = await startTestServer();
  try {
    const created = await call('/runs', { method: 'POST', profile: 'encargado_deposito', body: { pipeline_slug: 'entrada_insumos_deposito', context: {} } });
    const rid = created.json.id;
    // Escaneo que NO resolvio producto (offline / codigo desconocido): solo el codigo crudo.
    await call(`/runs/${rid}/tasks/escanear_bulto/complete`, { method: 'POST', profile: 'encargado_deposito', body: { result: { code: '779' } } });
    // Al firmar se completa la etapa recepcion -> on_complete corre receive_goods, que rechaza
    // la entrada sin producto en vez de registrar un movimiento basura (qty 0 / product null).
    const signed = await call(`/runs/${rid}/tasks/firmar_recepcion/complete`, { method: 'POST', profile: 'encargado_deposito', body: { result: { signed: true } } });
    assert.equal(signed.status, 422, 'la entrada sin producto se rechaza (cero dano silencioso)');
    assert.equal(signed.json.error.code, 'E_RECEIVE_NO_PRODUCT');
  } finally {
    await close();
  }
});

test('entrada: receive_goods asienta con producto + cantidad reales (escaneo resuelto)', async () => {
  const { system, call, close } = await startTestServer();
  try {
    const created = await call('/runs', { method: 'POST', profile: 'encargado_deposito', body: { pipeline_slug: 'entrada_insumos_deposito', context: {} } });
    const rid = created.json.id;
    await call(`/runs/${rid}/tasks/escanear_bulto/complete`, { method: 'POST', profile: 'encargado_deposito', body: { result: { code: 'TEST-10019', product_id: 1, qty: 300 } } });
    const signed = await call(`/runs/${rid}/tasks/firmar_recepcion/complete`, { method: 'POST', profile: 'encargado_deposito', body: { result: { signed: true } } });
    assert.equal(signed.status, 200);
    assert.equal(system.store.balance(1, 'deposito'), 300, 'quedo asentada la cantidad escaneada');
    const mov = system.store.findOne('stock_movements', (m) => m.reason === 'receive_goods' && m.product_id === 1);
    assert.ok(mov && mov.qty === 300, 'el asiento firmado refleja el producto y la cantidad reales');
  } finally {
    await close();
  }
});

test('tablero operable: el control por oposicion rechaza avanzar una tarea ajena (Fabrica en tarea de Deposito)', async () => {
  const { call, close } = await startTestServer();
  try {
    const created = await call('/runs', { method: 'POST', profile: 'encargado_deposito', body: { pipeline_slug: 'entrada_insumos_deposito', context: {} } });
    const rid = created.json.id;
    // Fabrica intenta completar una tarea de Deposito -> el server lo niega con motivo.
    const res = await call(`/runs/${rid}/tasks/escanear_bulto/complete`, { method: 'POST', profile: 'encargado_fabrica', body: { result: {} } });
    assert.equal(res.status, 403);
    assert.equal(res.json.error.code, 'E_OPPOSITION_VIOLATION');
  } finally {
    await close();
  }
});

test('bandeja mobile: decidir una aprobacion inexistente falla limpio (no rotulo magico)', async () => {
  const { call, close } = await startTestServer();
  try {
    const res = await call('/approvals/9999/decide', { method: 'POST', profile: 'gerente_planta', body: { decision: 'approve' } });
    assert.equal(res.status, 404);
    assert.equal(res.json.error.code, 'E_NO_APPROVAL');
  } finally {
    await close();
  }
});
