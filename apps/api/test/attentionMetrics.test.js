import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { computeAttentionMetrics } from '../src/domain/attentionMetrics.js';
import { reloadAttentionConfig } from '../src/config/attention.js';

// Aisla los tests de la politica REAL de un despliegue local (ver attention.test.js).
process.env.YERP_ATTENTION_CONFIG_FILE = '/__no_such_attention_config__.json';
reloadAttentionConfig();

// Metricas de la Mesa de Atencion: se aseveran por HTTP contra el servidor real + sobre el store
// (agregacion pura). Cubre el ciclo paso a paso, filtros, rankings, el candado de supervisor y la
// deteccion de anormalidades (backdateando una conversacion para envejecerla de verdad).
async function startTestServer() {
  const system = buildSystem({ seedDemo: true });
  const app = createServer(system, { lang: 'es', allowHeaderAuth: true });
  const srv = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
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

// Genera un abanico de conversaciones reales: auto (info), derivadas (handoff), transaccion, y
// una atendida+cerrada por un agente -> cubre todos los pasos del funnel.
async function seedTraffic(t) {
  await t.call('/attention/inbound', { method: 'POST', profile: 'administrador', body: { channel: 'simulacion', from: '5550056', text: 'que producto es la locion de lavanda?' } }); // info -> auto
  await t.call('/attention/inbound', { method: 'POST', profile: 'administrador', body: { channel: 'simulacion', from: '5550055', text: 'necesito hablar con un agente humano' } }); // handoff -> hitl
  await t.call('/attention/inbound', { method: 'POST', profile: 'administrador', body: { channel: 'simulacion', from: '555-0011', text: 'necesito hablar con un asesor' } }); // hitl ruteada a REP
  const tr = await t.call('/attention/inbound', { method: 'POST', profile: 'administrador', body: { channel: 'simulacion', from: '5550053', text: 'quiero comprar 10 cajas, hacer un pedido' } }); // transaccion -> kawa
  // Atender y cerrar la primera derivada (agente responde -> attended -> closed).
  const conv = t.system.store.findOne('att_conversations', (c) => c.contact_external_id === '5550055');
  await t.call(`/attention/conversations/${conv.id}/reply`, { method: 'POST', profile: 'coordinador_atencion', body: { text: 'Hola, soy un asesor, te ayudo.' } });
  await t.call(`/attention/conversations/${conv.id}/close`, { method: 'POST', profile: 'coordinador_atencion' });
  return { transaccion: tr.json };
}

test('metricas: candado de supervisor (un REP/operativo no ve el tablero de gestion)', async () => {
  const t = await startTestServer();
  try {
    const denied = await t.call('/attention/metrics', { profile: 'encargado_deposito' });
    assert.equal(denied.status, 403);
    assert.equal(denied.json.error.code, 'E_FORBIDDEN');
    const repOnly = await t.call('/attention/metrics', { profile: 'rep_atencion' });
    assert.equal(repOnly.status, 403, 'un REP atiende, no supervisa las metricas');
    const ok = await t.call('/attention/metrics', { profile: 'coordinador_atencion' });
    assert.equal(ok.status, 200, 'el Coordinador (supervisor) si accede');
    const noProfile = await t.call('/attention/metrics');
    assert.equal(noProfile.status, 401);
  } finally { await t.close(); }
});

test('metricas: cubre el ciclo paso a paso con conteos reales', async () => {
  const t = await startTestServer();
  try {
    await seedTraffic(t);
    const res = await t.call('/attention/metrics', { profile: 'administrador' });
    assert.equal(res.status, 200);
    const m = res.json;
    // Overview: al menos las 4 conversaciones sembradas.
    assert.ok(m.overview.total >= 4, 'cuenta todas las conversaciones');
    assert.ok(m.overview.auto_resolved >= 1, 'la consulta info se auto-resolvio');
    assert.ok(m.overview.escalated >= 1, 'hay conversaciones derivadas a humano');
    assert.ok(m.overview.closed >= 1, 'la cerrada figura');
    assert.ok(m.overview.first_response.n >= 1 && m.overview.first_response.median_ms != null, 'tiempo de primera respuesta medido');
    // Funnel: 6 pasos, monotono no creciente (cada paso <= total).
    assert.equal(m.funnel.length, 6);
    assert.equal(m.funnel[0].key, 'recibida');
    assert.equal(m.funnel[0].count, m.overview.total);
    for (const s of m.funnel) assert.ok(s.count <= m.overview.total, 'ningun paso supera al total');
    // Rama automatica separada del ciclo humano.
    assert.ok(m.auto_branch.count >= 1);
    // Serie temporal con al menos un dia.
    assert.ok(Array.isArray(m.series) && m.series.length >= 1);
    // Breakdowns por canal / intencion.
    assert.ok(m.breakdowns.by_channel.some((c) => c.key === 'simulacion'));
    assert.ok(m.breakdowns.by_intent.length >= 1);
    // Rankings: carteras (cartera_norte tras la conversacion ruteada) + afiliados.
    assert.ok(m.rankings.areas.some((a) => a.slug === 'cartera_norte'), 'la cartera figura en el ranking');
    assert.ok(m.rankings.affiliates.length >= 1);
    // Opciones de filtro disponibles derivadas de la data.
    assert.ok(m.filters_available.channels.includes('simulacion'));
    assert.ok(m.filters_available.pools.length >= 1);
  } finally { await t.close(); }
});

test('metricas: el filtro por canal acota el universo', async () => {
  const t = await startTestServer();
  try {
    await seedTraffic(t);
    const all = await t.call('/attention/metrics', { profile: 'administrador' });
    const onlySim = await t.call('/attention/metrics?channel=simulacion', { profile: 'administrador' });
    assert.equal(onlySim.status, 200);
    assert.equal(onlySim.json.overview.total, all.json.overview.total, 'todo el trafico de test es del canal simulacion');
    const otherChannel = await t.call('/attention/metrics?channel=email', { profile: 'administrador' });
    assert.equal(otherChannel.json.overview.total, 0, 'sin trafico de email, el universo filtrado queda vacio');
  } finally { await t.close(); }
});

test('metricas: deteccion de anormalidades (backlog envejecido dispara alertas)', async () => {
  const t = await startTestServer();
  try {
    await seedTraffic(t);
    // Envejecer una conversacion derivada SIN asignar: la ponemos 3 horas atras (unread pendiente).
    const conv = t.system.store.findOne('att_conversations', (c) => c.contact_external_id === '5550055' ? false : (c.status === 'hitl' && c.assigned_user_id == null));
    assert.ok(conv, 'hay una conversacion hitl sin asignar para envejecer');
    const old = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    t.system.store.update('att_conversations', conv.id, { created_at: old, updated_at: old });
    const res = await t.call('/attention/metrics', { profile: 'administrador' });
    assert.equal(res.status, 200);
    assert.ok(res.json.anomaly_summary.total >= 1, 'detecta al menos una anormalidad');
    const types = res.json.anomaly_summary.by_type.map((x) => x.key);
    assert.ok(types.includes('backlog_unassigned'), 'el backlog sin asignar envejecido es una anormalidad');
    // La anomalia trae el afiliado para hacerla accionable.
    const anom = res.json.anomalies.find((a) => a.conversation_id === conv.id);
    assert.ok(anom && anom.contact, 'la anomalia identifica el afiliado');
  } finally { await t.close(); }
});

// --- Unit: la agregacion es pura sobre el store (sin motor ni red) ---
test('metricas (unit): computeAttentionMetrics es pura y honesta con un store minimo', () => {
  // Lifecycle real: 'open' con respuesta del bot = auto-resuelta; 'hitl' = derivada sin humano;
  // 'closed' con agente = atendida y cerrada (la cierra una persona -> es escalada).
  const rows = {
    att_conversations: [
      { id: 1, channel: 'whatsapp_waba', status: 'open', last_intent: 'info', contact_id: 10, customer_id: null, assigned_user_id: null, pool_slug: null, created_at: '2026-08-01T10:00:00.000Z', updated_at: '2026-08-01T10:00:02.000Z' },
      { id: 2, channel: 'email', status: 'hitl', last_intent: 'handoff', contact_id: 11, customer_id: null, assigned_user_id: null, pool_slug: null, escalation_reason: 'handoff', created_at: '2026-08-02T09:00:00.000Z', updated_at: '2026-08-02T09:00:00.000Z' },
      { id: 3, channel: 'email', status: 'closed', last_intent: 'cuenta', contact_id: 11, customer_id: null, assigned_user_id: null, pool_slug: null, attended_by: 'coordinador_atencion', created_at: '2026-08-03T09:00:00.000Z', updated_at: '2026-08-03T09:05:00.000Z' },
    ],
    att_messages: [
      { id: 1, conversation_id: 1, direction: 'in', author: 'customer', created_at: '2026-08-01T10:00:00.000Z' },
      { id: 2, conversation_id: 1, direction: 'out', author: 'bot', brain: 'heuristico', created_at: '2026-08-01T10:00:02.000Z' },
      { id: 3, conversation_id: 2, direction: 'in', author: 'customer', created_at: '2026-08-02T09:00:00.000Z' },
      { id: 4, conversation_id: 3, direction: 'in', author: 'customer', created_at: '2026-08-03T09:00:00.000Z' },
      { id: 5, conversation_id: 3, direction: 'out', author: 'agent', created_at: '2026-08-03T09:02:00.000Z' },
    ],
    att_pools: [], att_contacts: [{ id: 10, display_name: 'A' }, { id: 11, display_name: 'B' }],
    crm_customers: [], users: [],
  };
  const store = {
    all: (tbl) => rows[tbl] || [],
    get: (tbl, id) => (rows[tbl] || []).find((r) => r.id === Number(id)) || null,
    findOne: (tbl, pred) => (rows[tbl] || []).find(pred) || null,
    find: (tbl, pred) => (rows[tbl] || []).filter(pred),
  };
  // from fijo (anterior a las 3 filas): aisla esta prueba de la ventana default de 30 dias
  // (AUD-PERF-03, mas abajo) del reloj real -- este test es sobre la agregacion PURA, no sobre
  // el recorte por fecha.
  const FROM = { from: '2026-01-01' };
  const m = computeAttentionMetrics(store, FROM);
  assert.equal(m.overview.total, 3);
  assert.equal(m.overview.auto_resolved, 1);    // conv1: open + bot, sin humano
  assert.equal(m.overview.escalated, 2);        // conv2 (hitl) + conv3 (closed por agente)
  assert.equal(m.overview.closed, 1);           // conv3
  assert.equal(m.overview.attended, 1);         // conv3 (tiene mensaje de agente)
  assert.equal(m.overview.resolution.median_ms, 5 * 60 * 1000); // conv3: 5 min
  assert.equal(m.overview.agent_response.median_ms, 2 * 60 * 1000); // conv3: agente en 2 min
  // Filtro por canal email -> conv2 + conv3.
  const onlyEmail = computeAttentionMetrics(store, { ...FROM, channel: 'email' });
  assert.equal(onlyEmail.overview.total, 2);
  assert.equal(onlyEmail.overview.escalated, 2);
});

test('AUD-PERF-03: sin filtro de fecha, el tablero acota solo a los ultimos 30 dias (no trae todo el historico)', () => {
  const hoy = new Date();
  const hace10dias = new Date(hoy.getTime() - 10 * 24 * 60 * 60 * 1000).toISOString();
  const hace90dias = new Date(hoy.getTime() - 90 * 24 * 60 * 60 * 1000).toISOString();
  const rows = {
    att_conversations: [
      { id: 1, channel: 'whatsapp_waba', status: 'closed', last_intent: 'info', contact_id: 10, customer_id: null, assigned_user_id: null, pool_slug: null, created_at: hace10dias, updated_at: hace10dias },
      { id: 2, channel: 'whatsapp_waba', status: 'closed', last_intent: 'info', contact_id: 10, customer_id: null, assigned_user_id: null, pool_slug: null, created_at: hace90dias, updated_at: hace90dias },
    ],
    att_messages: [
      { id: 1, conversation_id: 1, direction: 'in', author: 'customer', created_at: hace10dias },
      { id: 2, conversation_id: 2, direction: 'in', author: 'customer', created_at: hace90dias },
    ],
    att_pools: [], att_contacts: [{ id: 10, display_name: 'A' }], crm_customers: [], users: [],
  };
  const store = {
    all: (tbl) => rows[tbl] || [],
    get: (tbl, id) => (rows[tbl] || []).find((r) => r.id === Number(id)) || null,
    findOne: (tbl, pred) => (rows[tbl] || []).find(pred) || null,
    find: (tbl, pred) => (rows[tbl] || []).filter(pred),
  };
  const porDefecto = computeAttentionMetrics(store, {});
  assert.equal(porDefecto.overview.total, 1, 'sin filtro, la de hace 90 dias queda afuera de la ventana default de 30');
  assert.equal(porDefecto.filters.windowed, true);

  const explicita = computeAttentionMetrics(store, { from: hace90dias.slice(0, 10) });
  assert.equal(explicita.overview.total, 2, 'con un from explicito, entra todo lo que cae en ese rango');

  const todo = computeAttentionMetrics(store, { all: '1' });
  assert.equal(todo.overview.total, 2, 'con all=1 se trae el historico completo, sin ventana');
  assert.equal(todo.filters.windowed, false);
});
