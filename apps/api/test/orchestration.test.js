import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { cronMatches, parseCron } from '../src/engine/cron.js';
import { getLogLevel, setLogLevel, getRetention, setRetention, purgeTrace } from '../src/observability/logging.js';
import { setDebugChannels, isDebugChannel } from '../src/observability/debug.js';

function clearTrace(store) {
  for (const t of ['run_events', 'workflow_execution_log']) {
    for (const e of store.all(t)) store.remove(t, e.id);
  }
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

// ===================== CRON estilo Linux =====================
test('cron: retrocompat (exacto y paso 0/15)', () => {
  assert.equal(cronMatches('0 2 * * *', new Date(2026, 0, 1, 2, 0)), true);
  assert.equal(cronMatches('0 2 * * *', new Date(2026, 0, 1, 3, 0)), false);
  assert.equal(cronMatches('0/15 * * * *', new Date(2026, 0, 1, 3, 30)), true);
  assert.equal(cronMatches('0/15 * * * *', new Date(2026, 0, 1, 3, 31)), false);
});

test('cron: listas, rangos y */N', () => {
  assert.equal(cronMatches('0,30 * * * *', new Date(2026, 0, 1, 5, 30)), true);
  assert.equal(cronMatches('0,30 * * * *', new Date(2026, 0, 1, 5, 15)), false);
  assert.equal(cronMatches('*/15 * * * *', new Date(2026, 0, 1, 5, 45)), true);
  assert.equal(cronMatches('0 9-17 * * *', new Date(2026, 0, 1, 9, 0)), true);
  assert.equal(cronMatches('0 9-17 * * *', new Date(2026, 0, 1, 18, 0)), false);
  assert.equal(cronMatches('0 0 1-5/2 * *', new Date(2026, 0, 3, 0, 0)), true); // dia 3
  assert.equal(cronMatches('0 0 1-5/2 * *', new Date(2026, 0, 2, 0, 0)), false); // dia 2
});

test('cron: regla OR dia-mes / dia-semana cuando ambos estan restringidos', () => {
  const d = new Date(2026, 0, 20, 0, 0); // fecha concreta; su weekday sale de getDay()
  const dom = d.getDate();
  const dowMatch = d.getDay();
  const dowOther = (dowMatch + 1) % 7;
  const domOther = (dom % 28) + 1; // distinto de dom
  // dom acierta, dow no -> OR verdadero
  assert.equal(cronMatches(`0 0 ${dom} * ${dowOther}`, d), true);
  // dom no, dow acierta -> OR verdadero
  assert.equal(cronMatches(`0 0 ${domOther} * ${dowMatch}`, d), true);
  // ninguno -> falso
  assert.equal(cronMatches(`0 0 ${domOther} * ${dowOther}`, d), false);
});

test('cron: expresion invalida no matchea y parseCron lanza', () => {
  assert.equal(cronMatches('no es cron', new Date()), false);
  assert.throws(() => parseCron('* * *'));
  assert.throws(() => parseCron('0 0 * * 9')); // dow fuera de rango
});

// ===================== Depuraciones (canales de debug) =====================
test('depuracion: el candado admin protege la config de canales', async () => {
  const { call, close } = await startTestServer();
  try {
    assert.equal((await call('/admin/config/debug')).status, 401); // sin perfil
    assert.equal((await call('/admin/config/debug', { profile: 'encargado_deposito' })).status, 403); // no admin
    const ok = await call('/admin/config/debug', { profile: 'administrador' });
    assert.equal(ok.status, 200);
    assert.ok(Array.isArray(ok.json.channels) && ok.json.channels.length > 0);
    // no-admin no puede togglear
    assert.equal((await call('/admin/config/debug/movements', { method: 'PUT', profile: 'encargado_deposito', body: { enabled: true } })).status, 403);
  } finally {
    setDebugChannels({ movements: false, queue: false, orchestrator: false, sazanami: false, http: false });
    await close();
  }
});

test('depuracion: canal "movements" ON emite traza dbg por asiento; OFF no', async () => {
  const { system, call, close } = await startTestServer();
  const { store } = system;
  const dbgCount = () => store.all('run_events').filter((e) => e.kind === 'dbg:movements:append').length;
  try {
    // Canal OFF (default): un asiento NO deja traza de depuracion.
    setDebugChannels({ movements: false });
    store.appendMovement({ product_id: 1, location_kind: 'deposito', qty: 5, reason: 'test_off', actor_id: null });
    assert.equal(dbgCount(), 0);

    // Prender via HTTP (canal real, no enunciativo).
    const put = await call('/admin/config/debug/movements', { method: 'PUT', profile: 'administrador', body: { enabled: true } });
    assert.equal(put.status, 200);
    assert.equal(isDebugChannel('movements'), true);

    // Con el canal ON, el MISMO asiento deja traza dbg:movements:append con detalle real.
    store.appendMovement({ product_id: 1, location_kind: 'deposito', qty: 7, reason: 'test_on', actor_id: null });
    assert.equal(dbgCount(), 1);
    const ev = store.all('run_events').find((e) => e.kind === 'dbg:movements:append');
    assert.equal(ev.level, 'debug');
    assert.equal(ev.data.qty, 7);
    assert.equal(ev.data.reason, 'test_on');
    assert.ok(Number.isFinite(ev.data.balance)); // trae el saldo calculado

    // Apagar via HTTP: un nuevo asiento ya no traza.
    await call('/admin/config/debug/movements', { method: 'PUT', profile: 'administrador', body: { enabled: false } });
    store.appendMovement({ product_id: 1, location_kind: 'deposito', qty: 3, reason: 'test_off2', actor_id: null });
    assert.equal(dbgCount(), 1); // sigue en 1, no sumo
  } finally {
    setDebugChannels({ movements: false });
    await close();
  }
});

test('depuracion: canal desconocido -> 400', async () => {
  const { call, close } = await startTestServer();
  try {
    const res = await call('/admin/config/debug/no_existe', { method: 'PUT', profile: 'administrador', body: { enabled: true } });
    assert.equal(res.status, 400);
    assert.equal(res.json.error.code, 'E_VALIDATION');
  } finally { await close(); }
});

// ===================== Orquestador: agendas =====================
test('orquestador: dispara un kawa agendado cuando el cron matchea el minuto', async () => {
  const { store, orchestrator } = buildSystem();
  const s = orchestrator.createSchedule({
    name: 'Entrada diaria 3am', cron_expr: '0 3 * * *',
    target_kind: 'kawa', target_slug: 'entrada_insumos_deposito',
  });
  const now = new Date(2026, 0, 1, 3, 0, 0);
  const out = await orchestrator.tick(now);
  assert.equal(out.fired.length, 1);
  assert.equal(out.fired[0].kind, 'kawa');
  // se creo una corrida del pipeline
  const runs = store.find('pipeline_runs', (r) => r.pipeline_slug === 'entrada_insumos_deposito');
  assert.equal(runs.length, 1);
  // dedupe: un segundo tick en el MISMO minuto no vuelve a disparar
  const again = await orchestrator.tick(now);
  assert.equal(again.fired.length, 0);
  assert.equal(store.get('schedules', s.id).run_count, 1);
});

test('orquestador: no dispara agenda deshabilitada; si dispara al habilitarla', async () => {
  const { orchestrator, store } = buildSystem();
  const s = orchestrator.createSchedule({
    name: 'Off', cron_expr: '*/1 * * * *', target_kind: 'kawa', target_slug: 'entrada_insumos_deposito', enabled: false,
  });
  const now = new Date(2026, 0, 1, 4, 0, 0);
  assert.equal((await orchestrator.tick(now)).fired.length, 0);
  orchestrator.updateSchedule(s.id, { enabled: true });
  const out = await orchestrator.tick(new Date(2026, 0, 1, 4, 1, 0));
  assert.equal(out.fired.length, 1);
});

test('orquestador: dispara un sazanami agendado (emitBySlug)', async () => {
  const { orchestrator, store } = buildSystem();
  const s = orchestrator.createSchedule({
    name: 'Recalculo test', cron_expr: '0 3 * * *', target_kind: 'sazanami', target_slug: 'recalculo_nocturno',
  });
  const out = await orchestrator.tick(new Date(2026, 0, 1, 3, 0, 0));
  assert.equal(out.fired.length >= 1, true);
  const mine = out.fired.find((f) => f.id === s.id);
  assert.equal(mine.kind, 'sazanami');
  assert.ok(store.all('sazanami_runs').length >= 1);
});

// ===================== Arranque MANUAL de un sazanami (al click / operaciones / tablero) =====================
test('sazanami manual HTTP: run por slug exige perfil, corre inline y devuelve status real', async () => {
  const { system, call, close } = await startTestServer();
  const { store } = system;
  try {
    // Sin perfil -> 401 (es una operacion autenticada).
    assert.equal((await call('/sazanami/alerta_stock_bajo/run', { method: 'POST' })).status, 401);

    const before = store.all('sazanami_runs').length;
    const res = await call('/sazanami/alerta_stock_bajo/run', { method: 'POST', profile: 'encargado_deposito' });
    assert.equal(res.status, 201);
    assert.equal(res.json.ok, true);
    assert.equal(res.json.slug, 'alerta_stock_bajo');
    assert.ok(res.json.run_id, 'devuelve el id de la corrida');
    // Efecto backend REAL: se creo una corrida de sazanami y quedo ejecutada (no enunciativo).
    assert.equal(store.all('sazanami_runs').length, before + 1);
    const run = store.get('sazanami_runs', res.json.run_id);
    assert.ok(['succeeded', 'failed'].includes(run.status), 'la corrida corrio inline');
    assert.equal(res.json.status, run.status);
    assert.equal(run.trigger_payload.started_manually, true, 'marca el disparo manual en el payload');
  } finally {
    await close();
  }
});

test('sazanami manual HTTP: slug inexistente -> 404; desactivado -> 409', async () => {
  const { system, call, close } = await startTestServer();
  try {
    const notFound = await call('/sazanami/no_existe/run', { method: 'POST', profile: 'administrador' });
    assert.equal(notFound.status, 404);
    assert.equal(notFound.json.error.code, 'E_NOT_FOUND');

    // Desactivar en el catalogo en memoria (sin tocar disco) y confirmar el 409.
    const rec = system.catalog.sazanami.get('alerta_stock_bajo');
    const prev = rec.active;
    rec.active = false;
    try {
      const disabled = await call('/sazanami/alerta_stock_bajo/run', { method: 'POST', profile: 'administrador' });
      assert.equal(disabled.status, 409);
      assert.equal(disabled.json.error.code, 'E_SAZANAMI_DISABLED');
    } finally {
      rec.active = prev;
    }
  } finally {
    await close();
  }
});

test('orquestador: valida cron y objetivo inexistente', () => {
  const { orchestrator } = buildSystem();
  assert.throws(() => orchestrator.createSchedule({ name: 'x', cron_expr: 'malo', target_kind: 'kawa', target_slug: 'entrada_insumos_deposito' }),
    (e) => e.httpStatus === 400);
  assert.throws(() => orchestrator.createSchedule({ name: 'x', cron_expr: '0 3 * * *', target_kind: 'kawa', target_slug: 'no_existe' }),
    (e) => e.httpStatus === 400);
  assert.throws(() => orchestrator.createSchedule({ name: 'x', cron_expr: '0 3 * * *', target_kind: 'otro', target_slug: 'x' }),
    (e) => e.httpStatus === 400);
});

test('orquestador: seedFromCatalog registra agendas de sazanamis schedule_cron', () => {
  const { store } = buildSystem();
  const seeded = store.find('schedules', (s) => s.origin === 'catalog');
  assert.ok(seeded.length >= 1, 'debe sembrar al menos el recalculo nocturno');
  assert.ok(seeded.every((s) => s.target_kind === 'sazanami' && s.cron_expr));
});

test('orquestador: advanceSweep es idempotente y no rompe con corridas activas', async () => {
  const { orchestrator, kawa } = buildSystem();
  await kawa.startRun('lote_fabricacion', { context: { lot_id: 'L1' }, user: { id: 2, roles: [{ location_scope: 'fabrica' }] } });
  const n1 = await orchestrator.advanceSweep();
  const n2 = await orchestrator.advanceSweep();
  assert.equal(typeof n1, 'number');
  assert.equal(n2, 0); // segunda pasada no mueve nada (idempotente)
});

// ===================== Logging configurable =====================
test('logging: nivel off suprime la traza; info la reactiva', async () => {
  const prev = getLogLevel();
  const { kawa, store } = buildSystem();
  try {
    setLogLevel('off');
    const run1 = await kawa.startRun('entrada_insumos_deposito', { context: {}, user: null });
    assert.equal(store.find('run_events', (e) => e.run_id === run1.id).length, 0);
    setLogLevel('info');
    const run2 = await kawa.startRun('entrada_insumos_deposito', { context: {}, user: null });
    assert.ok(store.find('run_events', (e) => e.run_id === run2.id).length >= 1);
  } finally {
    setLogLevel(prev);
  }
});

// ===================== HTTP: acceso admin + endpoints =====================
test('orquestacion HTTP: agendas exigen administrador (401/403/200)', async () => {
  const { call, close } = await startTestServer();
  try {
    assert.equal((await call('/admin/schedules')).status, 401); // sin perfil
    assert.equal((await call('/admin/schedules', { profile: 'encargado_fabrica' })).status, 403); // no admin
    const ok = await call('/admin/schedules', { profile: 'administrador' });
    assert.equal(ok.status, 200);
    assert.ok(Array.isArray(ok.json));
  } finally {
    await close();
  }
});

test('orquestacion HTTP: ABM de agenda + run-now + tick', async () => {
  const { call, close } = await startTestServer();
  try {
    const created = await call('/admin/schedules', { method: 'POST', profile: 'administrador',
      body: { name: 'Compras mensuales', cron_expr: '0 6 1 * *', target_kind: 'sazanami', target_slug: 'alerta_stock_bajo' } });
    assert.equal(created.status, 201);
    const id = created.json.id;
    // run-now dispara al instante
    const ran = await call(`/admin/schedules/${id}/run-now`, { method: 'POST', profile: 'administrador' });
    assert.equal(ran.status, 200);
    assert.equal(ran.json.ok, true);
    // tick manual con 'now' inyectado que matchea el cron
    // 'now' sin sufijo Z: se interpreta en hora LOCAL, igual que evalua el cron (estilo Linux).
    const ticked = await call('/admin/orchestrator/tick', { method: 'POST', profile: 'administrador', body: { now: '2026-06-01T06:00:00' } });
    assert.equal(ticked.status, 200);
    assert.ok(ticked.json.fired.some((f) => f.id === id));
    // cron invalido -> 400 ForgeError
    const bad = await call('/admin/schedules', { method: 'POST', profile: 'administrador',
      body: { name: 'x', cron_expr: 'malo', target_kind: 'kawa', target_slug: 'entrada_insumos_deposito' } });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error.code, 'E_VALIDATION');
  } finally {
    await close();
  }
});

test('observabilidad HTTP: nivel de logging get/set', async () => {
  const { call, close } = await startTestServer();
  const prev = getLogLevel();
  try {
    const got = await call('/admin/config/logging', { profile: 'administrador' });
    assert.equal(got.status, 200);
    assert.ok(got.json.levels.includes('debug'));
    const set = await call('/admin/config/logging', { method: 'PUT', profile: 'administrador', body: { level: 'debug' } });
    assert.equal(set.json.level, 'debug');
    const bad = await call('/admin/config/logging', { method: 'PUT', profile: 'administrador', body: { level: 'inexistente' } });
    assert.equal(bad.status, 400);
  } finally {
    setLogLevel(prev);
    await close();
  }
});

// ===================== Retencion / purga de traza =====================
test('purgeTrace: respeta max_events conservando los mas recientes', () => {
  const { store } = buildSystem();
  clearTrace(store);
  for (let i = 0; i < 10; i++) {
    store.insert('run_events', { run_id: 1, level: 'info', kind: 'k', data: {}, at: `2026-01-01T00:00:${String(i).padStart(2, '0')}.000Z` });
  }
  const res = purgeTrace(store, { max_events: 3, max_days: 0 });
  assert.equal(res.removed, 7);
  const left = store.all('run_events');
  assert.equal(left.length, 3);
  // los 3 mas recientes (07, 08, 09)
  assert.deepEqual(left.map((e) => e.at.slice(17, 19)).sort(), ['07', '08', '09']);
});

test('purgeTrace: max_days borra la traza vieja y conserva la nueva', () => {
  const { store } = buildSystem();
  clearTrace(store);
  const now = new Date('2026-06-10T00:00:00.000Z');
  store.insert('run_events', { run_id: 1, level: 'info', kind: 'old', data: {}, at: '2026-06-01T00:00:00.000Z' }); // 9 dias
  store.insert('run_events', { run_id: 1, level: 'info', kind: 'new', data: {}, at: '2026-06-09T12:00:00.000Z' }); // <1 dia
  const res = purgeTrace(store, { now, max_events: 0, max_days: 7 });
  assert.equal(res.removed, 1);
  assert.ok(store.all('run_events').every((e) => e.kind === 'new'));
});

test('purgeTrace: retencion 0/0 (default) es un no-op -> nace inerte', () => {
  const { store } = buildSystem();
  clearTrace(store);
  for (let i = 0; i < 4; i++) store.insert('run_events', { run_id: 1, level: 'info', kind: 'k', data: {}, at: `2026-01-01T00:00:0${i}.000Z` });
  const res = purgeTrace(store, { max_events: 0, max_days: 0 });
  assert.equal(res.removed, 0);
  assert.equal(store.all('run_events').length, 4);
});

test('orquestador: auto-purga de traza una vez por dia (respeta retencion)', async () => {
  const { orchestrator, store } = buildSystem();
  const prevR = getRetention();
  try {
    clearTrace(store);
    for (let i = 0; i < 5; i++) store.insert('run_events', { run_id: null, level: 'info', kind: 'k', data: {}, at: `2026-01-01T00:00:0${i}.000Z` });
    setRetention({ max_events: 2, max_days: 0 });
    // 03:07 no matchea el cron nocturno sembrado (0 3 * * *), asi que no dispara agendas
    await orchestrator.tick(new Date(2026, 0, 1, 3, 7, 0));
    const evs = store.all('run_events');
    assert.ok(evs.length < 5, 'la auto-purga redujo la traza');
    assert.ok(evs.some((e) => e.kind === 'trace_purged'), 'deja constancia de la purga');
    // segundo tick el MISMO dia: throttle -> no vuelve a purgar (no crece sin control)
    const before = store.all('run_events').length;
    await orchestrator.tick(new Date(2026, 0, 1, 3, 8, 0));
    assert.equal(store.all('run_events').length, before);
  } finally {
    setRetention(prevR);
  }
});

test('observabilidad HTTP: retencion get/set/purge + counts', async () => {
  const { call, close, system } = await startTestServer();
  const prevR = getRetention();
  try {
    await system.kawa.startRun('entrada_insumos_deposito', { context: {}, user: null });
    const got = await call('/admin/config/logging', { profile: 'administrador' });
    assert.ok(got.json.retention, 'expone la retencion');
    assert.ok(got.json.counts.total >= 1, 'expone el tamaño de la traza');
    // set retencion -> persiste y vuelve en la vista
    const set = await call('/admin/config/trace/retention', { method: 'PUT', profile: 'administrador', body: { max_events: 1, max_days: 0 } });
    assert.equal(set.status, 200);
    assert.equal(set.json.retention.max_events, 1);
    // purga ahora -> borra por encima de la cota
    const purged = await call('/admin/config/trace/purge', { method: 'POST', profile: 'administrador', body: {} });
    assert.equal(purged.status, 200);
    assert.ok(purged.json.removed >= 1);
    assert.equal(purged.json.counts.by_table.run_events, 1);
    // no admin -> 403 (la regla vive en el server)
    assert.equal((await call('/admin/config/trace/purge', { method: 'POST', profile: 'encargado_fabrica' })).status, 403);
  } finally {
    setRetention(prevR);
    await close();
  }
});

test('mapa de acciones: cada kawa expone la accion real por step, sin steps muertos', async () => {
  const { call, close } = await startTestServer();
  try {
    const res = await call('/admin/config/action-map', { profile: 'administrador' });
    assert.equal(res.status, 200);
    const lote = res.json.pipelines.find((p) => p.slug === 'lote_fabricacion');
    assert.ok(lote, 'debe estar el lote de fabricacion');
    // ninguna accion queda sin handler registrado (no hay step muerto)
    assert.equal(lote.unregistered, 0);
    // la etapa insumos_pedidos corre el plugin de transferencia real
    const transfer = lote.stages.flatMap((s) => s.actions).find((a) => a.plugin === 'transfer_stock_w2w');
    assert.ok(transfer && transfer.registered);
  } finally {
    await close();
  }
});

test('traza HTTP: la corrida expone eventos + acciones + tareas', async () => {
  const { call, close, system } = await startTestServer();
  try {
    const run = await system.kawa.startRun('entrada_insumos_deposito', { context: {}, user: null });
    const res = await call(`/admin/trace/runs/${run.id}`, { profile: 'administrador' });
    assert.equal(res.status, 200);
    assert.equal(res.json.run.id, run.id);
    assert.ok(Array.isArray(res.json.events));
    assert.ok(res.json.events.some((e) => e.kind === 'run_started'));
    // corrida inexistente -> 404
    assert.equal((await call('/admin/trace/runs/999999', { profile: 'administrador' })).status, 404);
  } finally {
    await close();
  }
});
