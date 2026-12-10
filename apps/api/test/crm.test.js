import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { getPlugin } from '../src/engine/actions/registry.js';

// Kawas estandar de CRM (Venta / Postventa) sobre el MISMO motor declarativo (kawa) que el ERP.
// Se asevera por HTTP contra el servidor real + el estado del store: cada flujo crea filas de
// dominio REALES (crm_orders / crm_cases), ejecuta desde la Cola y ramifica a la aprobacion del
// Gerente Comercial cuando corresponde -> simetria productor/consumidor (SQ 7). No son cascarones.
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
  const customerId = (code) => system.store.findOne('crm_customers', (c) => c.code === code)?.id;
  const productId = (code) => system.store.findOne('products', (p) => p.code === code)?.id;
  return { system, call, customerId, productId, close: () => new Promise((r) => srv.close(r)) };
}

// --- Validadores drop-in (unit) ---
test('validadores CRM: validate_crm_order y validate_crm_case exigen los datos minimos', () => {
  buildSystem();
  const order = getPlugin('validate_crm_order');
  const kase = getPlugin('validate_crm_case');
  assert.equal(typeof order, 'function');
  assert.equal(typeof kase, 'function');
  // order: cliente + producto + cantidad > 0 (linea plana) o items[] con una linea valida.
  assert.equal(order({ result: { customer_id: 1, product_id: 5, qty: 2 } }).valid, true);
  assert.equal(order({ result: { product_id: 5, qty: 2 } }).valid, false);
  assert.equal(order({ result: { customer_id: 1, qty: 2 } }).valid, false);
  assert.equal(order({ result: { customer_id: 1, product_id: 5, qty: 0 } }).valid, false);
  assert.equal(order({ result: { customer_id: 1, items: [{ product_id: 5, qty: 3 }] } }).valid, true);
  assert.equal(order({ result: { customer_id: 1, items: [{ product_id: 5, qty: 0 }] } }).valid, false);
  // case: cliente + tipo valido + descripcion no vacia.
  assert.equal(kase({ result: { customer_id: 1, case_type: 'reclamo', description: 'roto' } }).valid, true);
  assert.equal(kase({ result: { customer_id: 1, case_type: 'inexistente', description: 'x' } }).valid, false);
  assert.equal(kase({ result: { customer_id: 1, case_type: 'reclamo', description: '   ' } }).valid, false);
  assert.equal(kase({ result: { case_type: 'reclamo', description: 'x' } }).valid, false);
});

// --- Catalogo: los kawas CRM estan cargados y son de dominio crm ---
test('catalogo: venta y postventa cargados como kawas de dominio crm', async () => {
  const { call, close } = await startTestServer();
  try {
    const cat = await call('/catalog', { profile: 'administrador' });
    assert.equal(cat.status, 200);
    const venta = cat.json.pipelines.find((p) => p.slug === 'venta');
    const post = cat.json.pipelines.find((p) => p.slug === 'postventa');
    assert.ok(venta, 'venta esta en el catalogo');
    assert.ok(post, 'postventa esta en el catalogo');
    assert.equal(venta.domain, 'crm');
    assert.equal(post.domain, 'crm');
  } finally { await close(); }
});

// --- Venta: camino sin aprobacion (dentro de credito y sin descuento) ---
test('venta: armar pedido desde la Cola crea la orden y avanza a confirmado (sin aprobacion)', async () => {
  const { call, close, customerId, productId } = await startTestServer();
  try {
    const cli = customerId('CLI-001'); // limite de credito alto
    const prod = productId('LOCION-LAV-500');
    const created = await call('/runs', { method: 'POST', profile: 'vendedor', body: { pipeline_slug: 'venta', context: {} } });
    assert.equal(created.status, 201);
    const runId = created.json.id;

    // armar_pedido encolado al Vendedor con la vista de ejecucion y su validador.
    const wl = await call('/me/worklist', { profile: 'vendedor' });
    const arm = wl.json.items.find((i) => i.task_key === 'armar_pedido');
    assert.ok(arm, 'armar_pedido encolado al Vendedor');
    assert.equal(arm.form.validator, 'validate_crm_order');

    // Pedido chico: 2 x 100 = 200 (<= limite), sin descuento -> no requiere aprobacion.
    const done = await call(`/worklist/${arm.id}/complete`, { method: 'POST', profile: 'vendedor', body: { result: { customer_id: cli, product_id: prod, qty: 2, unit_price: 100, discount_pct: 0 } } });
    assert.equal(done.status, 200, JSON.stringify(done.json));

    const run = await call(`/runs/${runId}`, { profile: 'vendedor' });
    assert.equal(run.json.current_stage, 'confirmado', 'sin aprobacion, la venta pasa directo a confirmado');
    const orderId = run.json.context.order_id;
    assert.ok(orderId, 'crm_create_order dejo el order_id en el contexto');

    // El pedido existe y quedo confirmado (crm_confirm_order corrio al entrar a confirmado).
    const dbConfirm = await call('/runs/' + runId, { profile: 'vendedor' });
    assert.equal(Number(dbConfirm.json.context.order_total), 200);

    // coordinar_entrega encolado al Coordinador; completarlo cierra la venta como entregada.
    const wlC = await call('/me/worklist', { profile: 'coordinador_comercial' });
    const coord = wlC.json.items.find((i) => i.task_key === 'coordinar_entrega');
    assert.ok(coord, 'coordinar_entrega encolado al Coordinador');
    const done2 = await call(`/worklist/${coord.id}/complete`, { method: 'POST', profile: 'coordinador_comercial', body: { result: {} } });
    assert.equal(done2.status, 200, JSON.stringify(done2.json));
    const run2 = await call(`/runs/${runId}`, { profile: 'vendedor' });
    assert.equal(run2.json.run_status, 'completed', 'la venta se cierra al coordinar la entrega');
    assert.equal(run2.json.current_stage, 'entregado');
  } finally { await close(); }
});

// --- Venta: camino con aprobacion de credito (supera el limite del cliente) ---
test('venta: un pedido que supera el credito del cliente cae en la aprobacion del Gerente Comercial', async () => {
  const { call, close, customerId, productId } = await startTestServer();
  try {
    const cli = customerId('CLI-002'); // limite de credito bajo (50000)
    const prod = productId('LOCION-LAV-500');
    const created = await call('/runs', { method: 'POST', profile: 'vendedor', body: { pipeline_slug: 'venta', context: {} } });
    const runId = created.json.id;
    const wl = await call('/me/worklist', { profile: 'vendedor' });
    const arm = wl.json.items.find((i) => i.task_key === 'armar_pedido');

    // 10 x 10000 = 100000 > 50000 -> requiere aprobacion de credito.
    const done = await call(`/worklist/${arm.id}/complete`, { method: 'POST', profile: 'vendedor', body: { result: { customer_id: cli, product_id: prod, qty: 10, unit_price: 10000, discount_pct: 0 } } });
    assert.equal(done.status, 200, JSON.stringify(done.json));

    const run = await call(`/runs/${runId}`, { profile: 'vendedor' });
    assert.equal(run.json.current_stage, 'aprobacion_credito', 'el pedido sobre el limite espera aprobacion');

    // El Gerente Comercial ve la aprobacion en su Cola.
    const wlG = await call('/me/worklist', { profile: 'gerente_comercial' });
    const appr = wlG.json.items.find((i) => i.origin === 'approval');
    assert.ok(appr, 'la aprobacion aparece en la Cola del Gerente Comercial');

    // La ficha de decision (approval_view) trae el detalle del pedido y el motivo.
    const ctx = await call(`/approvals/${appr.id}/context`, { profile: 'gerente_comercial' });
    assert.equal(ctx.status, 200);
    assert.equal(ctx.json.approval_view, 'crm_order_credit');
    assert.ok(ctx.json.blocks.some((b) => b.type === 'table'), 'muestra las lineas del pedido');
    assert.ok(ctx.json.blocks.some((b) => b.type === 'note' && /credito/i.test(b.text || '')), 'explica por que requiere aprobacion');

    // Aprobar avanza a confirmado.
    const dec = await call(`/approvals/${appr.id}/decide`, { method: 'POST', profile: 'gerente_comercial', body: { decision: 'approve' } });
    assert.equal(dec.status, 200);
    const run2 = await call(`/runs/${runId}`, { profile: 'vendedor' });
    assert.equal(run2.json.current_stage, 'confirmado', 'aprobada, la venta avanza a confirmado');
  } finally { await close(); }
});

// --- Postventa: caso con aprobacion (devolucion con reembolso) ---
test('postventa: una devolucion con reembolso pasa por la aprobacion del Gerente Comercial y se resuelve', async () => {
  const { call, close, customerId, system } = await startTestServer();
  try {
    const cli = customerId('CLI-001');
    const created = await call('/runs', { method: 'POST', profile: 'coordinador_comercial', body: { pipeline_slug: 'postventa', context: {} } });
    const runId = created.json.id;

    const wl = await call('/me/worklist', { profile: 'coordinador_comercial' });
    const reg = wl.json.items.find((i) => i.task_key === 'registrar_caso');
    assert.ok(reg, 'registrar_caso encolado al Coordinador');
    assert.equal(reg.form.validator, 'validate_crm_case');

    const done = await call(`/worklist/${reg.id}/complete`, { method: 'POST', profile: 'coordinador_comercial', body: { result: { customer_id: cli, case_type: 'devolucion', refund_amount: 1500, description: 'Producto danado en el transporte' } } });
    assert.equal(done.status, 200, JSON.stringify(done.json));

    const run = await call(`/runs/${runId}`, { profile: 'coordinador_comercial' });
    assert.equal(run.json.current_stage, 'aprobacion', 'una devolucion con reembolso pide aprobacion');
    const caseId = run.json.context.case_id;
    assert.ok(caseId, 'crm_open_case dejo el case_id en el contexto');

    // Gerente Comercial: aprobacion con su ficha de decision.
    const wlG = await call('/me/worklist', { profile: 'gerente_comercial' });
    const appr = wlG.json.items.find((i) => i.origin === 'approval');
    assert.ok(appr, 'la aprobacion del caso aparece en la Cola del Gerente Comercial');
    const ctx = await call(`/approvals/${appr.id}/context`, { profile: 'gerente_comercial' });
    assert.equal(ctx.json.approval_view, 'crm_case_resolution');
    assert.ok(ctx.json.blocks.some((b) => b.type === 'note' && /reembolso|devolucion/i.test(b.text || '')), 'explica por que requiere aprobacion');

    await call(`/approvals/${appr.id}/decide`, { method: 'POST', profile: 'gerente_comercial', body: { decision: 'approve' } });
    const run2 = await call(`/runs/${runId}`, { profile: 'coordinador_comercial' });
    assert.equal(run2.json.current_stage, 'resolucion', 'aprobado, el caso pasa a resolucion');

    // Resolver el caso desde la Cola cierra el flujo y marca el caso como resuelto.
    const wlR = await call('/me/worklist', { profile: 'coordinador_comercial' });
    const res = wlR.json.items.find((i) => i.task_key === 'resolver_caso');
    assert.ok(res, 'resolver_caso encolado al Coordinador');
    const done2 = await call(`/worklist/${res.id}/complete`, { method: 'POST', profile: 'coordinador_comercial', body: { result: { resolution: 'Se emitio nota de credito por 1500' } } });
    assert.equal(done2.status, 200, JSON.stringify(done2.json));

    const run3 = await call(`/runs/${runId}`, { profile: 'coordinador_comercial' });
    assert.equal(run3.json.run_status, 'completed');
    assert.equal(run3.json.current_stage, 'cerrado');
    const kase = system.store.get('crm_cases', Number(caseId));
    assert.equal(kase.status, 'resolved', 'el caso quedo resuelto en el dominio');
    assert.match(kase.resolution, /nota de credito/);
  } finally { await close(); }
});

// --- Postventa: consulta simple sin reembolso -> resuelve sin aprobacion ---
test('postventa: una consulta sin reembolso va directo a resolucion (sin aprobacion)', async () => {
  const { call, close, customerId } = await startTestServer();
  try {
    const cli = customerId('CLI-001');
    const created = await call('/runs', { method: 'POST', profile: 'coordinador_comercial', body: { pipeline_slug: 'postventa', context: {} } });
    const runId = created.json.id;
    const wl = await call('/me/worklist', { profile: 'coordinador_comercial' });
    const reg = wl.json.items.find((i) => i.task_key === 'registrar_caso');
    const done = await call(`/worklist/${reg.id}/complete`, { method: 'POST', profile: 'coordinador_comercial', body: { result: { customer_id: cli, case_type: 'consulta', refund_amount: 0, description: 'Consulta por horarios de entrega' } } });
    assert.equal(done.status, 200, JSON.stringify(done.json));
    const run = await call(`/runs/${runId}`, { profile: 'coordinador_comercial' });
    assert.equal(run.json.current_stage, 'resolucion', 'sin reembolso ni devolucion, no requiere aprobacion');
  } finally { await close(); }
});
