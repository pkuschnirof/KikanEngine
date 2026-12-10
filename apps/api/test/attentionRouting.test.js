import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { evaluateRules, ruleMatches, resolveTarget, findOpenManagement } from '../src/domain/attentionRouting.js';
import { resolveAccountForInbound, upsertAccount } from '../src/domain/attentionAccounts.js';
import { escalateToHitl } from '../src/domain/attention.js';
import { setAttentionRules } from '../src/config/attentionRules.js';
import { reloadAttentionConfig } from '../src/config/attention.js';

// Aisla los tests de la politica REAL de un despliegue local (ver attention.test.js).
process.env.YERP_ATTENTION_CONFIG_FILE = '/__no_such_attention_config__.json';
reloadAttentionConfig();

// Ruteo de la Mesa: multi-cuenta por canal + motor de reglas de derivacion + deteccion de gestion
// en curso. Unit (puro sobre el store) + HTTP (contra el servidor real, impacto verificado).
async function startTestServer() {
  const system = buildSystem({ seedDemo: true });
  const app = createServer(system, { lang: 'es', allowHeaderAuth: true });
  const srv = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  const call = async (path, { method = 'GET', profile = null, userId = null, body = null } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(profile ? { 'x-profile': profile } : {}), ...(userId != null ? { 'x-user-id': String(userId) } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };
  return { system, call, close: () => new Promise((r) => srv.close(r)) };
}

// --- Motor de reglas (unit) ---
test('motor de reglas: primera regla activa que matchea gana; salta inactivas', () => {
  const rules = [
    { id: 'r1', active: false, match: 'all', conditions: [{ field: 'channel', op: 'eq', value: 'whatsapp_waba' }], target: { kind: 'profile', value: 'x' } },
    { id: 'r2', active: true, match: 'all', conditions: [{ field: 'account', op: 'eq', value: 'waba_demo_crm' }, { field: 'intent', op: 'eq', value: 'transaccion' }], target: { kind: 'profile', value: 'coordinador_comercial' } },
    { id: 'r3', active: true, match: 'any', conditions: [{ field: 'text', op: 'contains', value: 'factura' }], target: { kind: 'profile', value: 'coordinador_atencion' } },
  ];
  // r1 inactiva se salta; r2 matchea por cuenta + intencion.
  assert.equal(evaluateRules(rules, { account: 'waba_demo_crm', channel: 'whatsapp_waba', intent: 'transaccion', text: 'comprar' }).rule_id, 'r2');
  // r3 catch por keyword (match any, una condicion).
  assert.equal(evaluateRules(rules, { account: 'x', channel: 'email', intent: 'info', text: 'necesito una factura' }).rule_id, 'r3');
  // ninguna matchea.
  assert.equal(evaluateRules(rules, { account: 'y', channel: 'email', intent: 'info', text: 'hola' }), null);
});

test('motor de reglas: condicion booleana de gestion en curso + catch-all sin condiciones', () => {
  assert.equal(ruleMatches({ match: 'all', conditions: [{ field: 'has_open_management', op: 'eq', value: true }] }, { has_open_management: true }), true);
  assert.equal(ruleMatches({ match: 'all', conditions: [{ field: 'has_open_management', op: 'eq', value: true }] }, { has_open_management: false }), false);
  // sin condiciones = catch-all (matchea siempre).
  assert.equal(ruleMatches({ match: 'all', conditions: [] }, { channel: 'email' }), true);
});

// --- Multi-cuenta (unit) ---
test('multi-cuenta: el entrante resuelve la cuenta por el phone_number_id de destino', () => {
  const system = buildSystem({ seedDemo: true });
  const store = system.store;
  upsertAccount(store, { slug: 'waba_uno', channel: 'whatsapp_waba', identity: '111' });
  upsertAccount(store, { slug: 'waba_dos', channel: 'whatsapp_waba', identity: '222' });
  const payload = { entry: [{ changes: [{ value: { metadata: { phone_number_id: '222' }, messages: [{ from: '5550045', text: { body: 'hola' } }] } }] }] };
  const acc = resolveAccountForInbound(store, 'whatsapp_waba', payload);
  assert.ok(acc && acc.slug === 'waba_dos', 'debe rutear a la cuenta de identity 222');
  // account_slug explicito en el payload tiene prioridad.
  const acc2 = resolveAccountForInbound(store, 'whatsapp_waba', { account_slug: 'waba_uno', from: 'x', text: 'y' });
  assert.equal(acc2.slug, 'waba_uno');
});

// --- Gestion en curso (unit) ---
test('gestion en curso: detecta corrida activa de la Mesa por cliente', () => {
  const system = buildSystem({ seedDemo: true });
  const store = system.store;
  const cust = store.findOne('crm_customers', (c) => c.code === 'CLI-001');
  store.insert('pipeline_runs', { pipeline_slug: 'venta', run_status: 'active', context: { source: 'attention', customer_id: cust.id }, created_at: new Date().toISOString() });
  const om = findOpenManagement(store, { customer_id: cust.id });
  assert.ok(om && om.pipeline_slug === 'venta');
  assert.equal(findOpenManagement(store, { customer_id: 999999 }), null);
  // una corrida cerrada no cuenta.
  store.insert('pipeline_runs', { pipeline_slug: 'venta', run_status: 'completed', context: { source: 'attention', customer_id: 4242 }, created_at: new Date().toISOString() });
  assert.equal(findOpenManagement(store, { customer_id: 4242 }), null);
});

test('resolveTarget: perfil / cartera / usuario', () => {
  const system = buildSystem({ seedDemo: true });
  const store = system.store;
  assert.deepEqual(resolveTarget(store, { kind: 'profile', value: 'coordinador_atencion' }), { assigned_user_id: null, assigned_profile: 'coordinador_atencion', pool_slug: null });
  const pool = resolveTarget(store, { kind: 'pool', value: 'cartera_norte' });
  assert.equal(pool.pool_slug, 'cartera_norte');
  assert.equal(resolveTarget(store, { kind: 'pool', value: 'no_existe' }), null);
});

// --- escalateToHitl con motor de reglas (impacto sobre el store) ---
test('escalateToHitl: el motor de reglas define el destino de la derivacion', () => {
  const system = buildSystem({ seedDemo: true });
  const store = system.store;
  try {
    setAttentionRules([{ name: 'email al comercial', active: true, match: 'all', conditions: [{ field: 'channel', op: 'eq', value: 'email' }], target: { kind: 'profile', value: 'coordinador_comercial' } }], { who: 'test' });
    const conv = store.insert('att_conversations', { channel: 'email', account_slug: null, contact_id: 1, customer_id: null, status: 'open', assigned_profile: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
    const out = escalateToHitl(system, conv, { reason: 'x', intent: 'info', text: 'hola', confidence: 0.9 });
    assert.equal(out.status, 'hitl');
    assert.equal(out.assigned_profile, 'coordinador_comercial');
    assert.equal(out.routed_by, 'rule:rule_1');
  } finally {
    setAttentionRules([], { who: 'test' }); // no filtrar reglas a otros tests del archivo
  }
});

// --- HTTP: ABM de cuentas (gated) + el entrante estampa la cuenta ---
test('cuentas: ABM admin-gated + el entrante estampa la cuenta en la conversacion', async () => {
  const t = await startTestServer();
  try {
    const denied = await t.call('/admin/attention/accounts', { method: 'POST', profile: 'rep_atencion', body: { slug: 'sim_test', channel: 'simulacion', name: 'Sim test' } });
    assert.equal(denied.status, 403);
    const created = await t.call('/admin/attention/accounts', { method: 'POST', profile: 'administrador', body: { slug: 'sim_test', channel: 'simulacion', name: 'Sim test' } });
    assert.equal(created.status, 200);
    assert.equal(created.json.slug, 'sim_test');
    const res = await t.call('/attention/inbound', { method: 'POST', profile: 'administrador', body: { channel: 'simulacion', from: '5550048', text: 'hola', account_slug: 'sim_test' } });
    assert.equal(res.status, 200);
    assert.equal(res.json.account, 'sim_test');
    const conv = t.system.store.get('att_conversations', res.json.conversation_id);
    assert.equal(conv.account_slug, 'sim_test');
  } finally { await t.close(); }
});

// --- HTTP: ABM de reglas (gated) + una regla dirige la derivacion end-to-end ---
test('reglas: ABM admin-gated + una regla rutea la conversacion al perfil destino', async () => {
  const t = await startTestServer();
  try {
    await t.call('/admin/attention/config', { method: 'PUT', profile: 'administrador', body: { auto_response: true, auto_info: true, auto_transaction: true, escalate_confidence: 0.6 } });
    const denied = await t.call('/admin/attention/rules', { method: 'PUT', profile: 'rep_atencion', body: { rules: [] } });
    assert.equal(denied.status, 403);
    // regla: un handoff por simulacion -> coordinador_comercial.
    const put = await t.call('/admin/attention/rules', { method: 'PUT', profile: 'administrador', body: { rules: [{ name: 'handoff al comercial', active: true, match: 'all', conditions: [{ field: 'intent', op: 'eq', value: 'handoff' }], target: { kind: 'profile', value: 'coordinador_comercial' } }] } });
    assert.equal(put.status, 200);
    assert.equal(put.json.rules.length, 1);
    const res = await t.call('/attention/inbound', { method: 'POST', profile: 'administrador', body: { channel: 'simulacion', from: '5550037', text: 'quiero hablar con una persona' } });
    assert.equal(res.status, 200);
    assert.equal(res.json.routed, 'hitl');
    const conv = t.system.store.get('att_conversations', res.json.conversation_id);
    assert.equal(conv.assigned_profile, 'coordinador_comercial');
  } finally {
    await t.call('/admin/attention/rules', { method: 'PUT', profile: 'administrador', body: { rules: [] } });
    await t.close();
  }
});

// --- HTTP: gestion en curso -> no duplica la transaccion ---
test('gestion en curso: con una corrida abierta no dispara un kawa nuevo (deriva a humano)', async () => {
  const t = await startTestServer();
  try {
    await t.call('/admin/attention/config', { method: 'PUT', profile: 'administrador', body: { auto_response: true, auto_transaction: true, escalate_confidence: 0.6 } });
    const cust = t.system.store.findOne('crm_customers', (c) => c.code === 'CLI-001');
    t.system.store.insert('pipeline_runs', { pipeline_slug: 'venta', run_status: 'active', context: { source: 'attention', customer_id: cust.id }, created_at: new Date().toISOString() });
    const runsBefore = t.system.store.all('pipeline_runs').length;
    const res = await t.call('/attention/inbound', { method: 'POST', profile: 'administrador', body: { channel: 'simulacion', from: cust.phone, text: 'quiero comprar 10 cajas mas' } });
    assert.equal(res.status, 200);
    assert.equal(res.json.routed, 'hitl');
    const conv = t.system.store.get('att_conversations', res.json.conversation_id);
    assert.equal(conv.has_open_management, true);
    assert.equal(conv.escalation_reason, 'management_in_progress');
    assert.equal(t.system.store.all('pipeline_runs').length, runsBefore, 'no se crea una corrida nueva');
  } finally { await t.close(); }
});
