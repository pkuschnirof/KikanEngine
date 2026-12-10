import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { DEFS_ROOT } from '../src/catalog/loader.js';

// Capacidades del sistema (Sistema > Capacidades): modulos DINAMICOS + asignacion de
// dominio/modulo por item (kawa/sazanami/accion) que OVERRIDEA el estatico del def y GATEA el
// catalogo. Pega por HTTP contra el servicio real. Restaura el default (todo habilitado, sin
// asignaciones) y limpia el disco: no deja residuo ni pisa otras pruebas.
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
  return { call, close: () => new Promise((r) => srv.close(r)) };
}

const DOMAIN_CFG = join(DEFS_ROOT, 'domain_config.json');
function cleanDomainConfig() { try { if (existsSync(DOMAIN_CFG)) rmSync(DOMAIN_CFG); } catch { /* noop */ } }

test('capabilities-map: lista modulos e items con dominio/modulo efectivo; exige admin', async () => {
  cleanDomainConfig();
  const { call, close } = await startTestServer();
  try {
    const anon = await call('/admin/config/capabilities-map');
    assert.equal(anon.status, 401, 'sin perfil -> 401 (endpoint admin)');

    const res = await call('/admin/config/capabilities-map', { profile: 'administrador' });
    assert.equal(res.status, 200);
    assert.ok(res.json.modules.some((m) => m.key === 'stock'), 'trae los modulos semilla');
    assert.deepEqual(res.json.types, ['kawa', 'sazanami', 'action']);
    const kawa = res.json.items.find((i) => i.type === 'kawa' && i.slug === 'entrada_insumos_deposito');
    assert.ok(kawa, 'lista los kawas como items asignables');
    assert.equal(kawa.assigned, false, 'sin asignacion arranca en su estatico');
    assert.ok(res.json.items.some((i) => i.type === 'action'), 'lista las acciones');
    assert.ok(res.json.items.some((i) => i.type === 'sazanami'), 'lista las automatizaciones');
  } finally { await close(); cleanDomainConfig(); }
});

test('modulo dinamico: se agrega, aparece en dominios y capabilities-map, y se quita', async () => {
  cleanDomainConfig();
  const { call, close } = await startTestServer();
  try {
    const add = await call('/admin/config/modules', { method: 'POST', profile: 'administrador', body: { key: 'logistica', label: 'Logistica', domain: 'erp' } });
    assert.equal(add.status, 200);
    assert.ok(add.json.subdomains.some((s) => s.key === 'logistica' && s.enabled), 'el modulo nuevo nace habilitado');

    // Aparece en la vista de dominios (mismo store) y en capabilities-map.
    const cm = await call('/admin/config/capabilities-map', { profile: 'administrador' });
    const mod = cm.json.modules.find((m) => m.key === 'logistica');
    assert.ok(mod && mod.custom === true, 'figura como modulo agregado (custom)');

    // Clave duplicada -> 400.
    const dup = await call('/admin/config/modules', { method: 'POST', profile: 'administrador', body: { key: 'logistica', label: 'x', domain: 'erp' } });
    assert.equal(dup.status, 400);
    // No-admin no puede agregar.
    const denied = await call('/admin/config/modules', { method: 'POST', profile: 'encargado_deposito', body: { key: 'otro', domain: 'erp' } });
    assert.equal(denied.status, 403);
    // Un modulo del sistema no se puede quitar.
    const seed = await call('/admin/config/modules/stock', { method: 'DELETE', profile: 'administrador' });
    assert.equal(seed.status, 400);

    // Quitar el custom.
    const del = await call('/admin/config/modules/logistica', { method: 'DELETE', profile: 'administrador' });
    assert.equal(del.status, 200);
    assert.ok(!del.json.subdomains.some((s) => s.key === 'logistica'), 'quitado del registro');
  } finally { await close(); cleanDomainConfig(); }
});

test('asignacion por item: overridea el dominio estatico y GATEA el catalogo; reset restaura', async () => {
  cleanDomainConfig();
  const { call, close } = await startTestServer();
  try {
    // entrada_insumos_deposito es ERP por default y se ve.
    let cat = await call('/catalog', { profile: 'administrador' });
    assert.ok(cat.json.pipelines.some((p) => p.slug === 'entrada_insumos_deposito'), 'kawa ERP visible por default');

    // Lo reasigno al dominio CRM (override del estatico).
    const asg = await call('/admin/config/capability-assignment', { method: 'PUT', profile: 'administrador', body: { type: 'kawa', slug: 'entrada_insumos_deposito', domain: 'crm', module: null } });
    assert.equal(asg.status, 200);
    // Con CRM apagado, el kawa reasignado desaparece del catalogo...
    await call('/admin/config/domains', { method: 'PUT', profile: 'administrador', body: { domains: { crm: false } } });
    cat = await call('/catalog', { profile: 'administrador' });
    assert.ok(!cat.json.pipelines.some((p) => p.slug === 'entrada_insumos_deposito'), 'reasignado a CRM y CRM apagado -> oculto');
    // ...y el catalogo lo reporta con dominio efectivo crm.
    const cm = await call('/admin/config/capabilities-map', { profile: 'administrador' });
    const it = cm.json.items.find((i) => i.type === 'kawa' && i.slug === 'entrada_insumos_deposito');
    assert.equal(it.domain, 'crm');
    assert.equal(it.assigned, true);

    // domain 'all' (Todos): visible aunque CRM siga apagado.
    await call('/admin/config/capability-assignment', { method: 'PUT', profile: 'administrador', body: { type: 'kawa', slug: 'entrada_insumos_deposito', domain: 'all', module: null } });
    cat = await call('/catalog', { profile: 'administrador' });
    assert.ok(cat.json.pipelines.some((p) => p.slug === 'entrada_insumos_deposito'), "domain 'all' -> visible en cualquier dominio");

    // Reset: vuelve al estatico (ERP) y se ve de nuevo (con CRM aun apagado).
    const reset = await call('/admin/config/capability-assignment', { method: 'PUT', profile: 'administrador', body: { type: 'kawa', slug: 'entrada_insumos_deposito', reset: true } });
    assert.equal(reset.status, 200);
    cat = await call('/catalog', { profile: 'administrador' });
    assert.ok(cat.json.pipelines.some((p) => p.slug === 'entrada_insumos_deposito'), 'reset -> vuelve al estatico ERP, visible');

    // No-admin no puede asignar.
    const denied = await call('/admin/config/capability-assignment', { method: 'PUT', profile: 'encargado_deposito', body: { type: 'kawa', slug: 'entrada_insumos_deposito', domain: 'crm' } });
    assert.equal(denied.status, 403);

    // Restaura CRM habilitado.
    await call('/admin/config/domains', { method: 'PUT', profile: 'administrador', body: { domains: { erp: true, crm: true } } });
  } finally { await close(); cleanDomainConfig(); }
});

test('asignacion a modulo dinamico: apagar ese modulo oculta el item', async () => {
  cleanDomainConfig();
  const { call, close } = await startTestServer();
  try {
    await call('/admin/config/modules', { method: 'POST', profile: 'administrador', body: { key: 'logistica', label: 'Logistica', domain: 'erp' } });
    await call('/admin/config/capability-assignment', { method: 'PUT', profile: 'administrador', body: { type: 'kawa', slug: 'entrada_insumos_deposito', domain: 'erp', module: 'logistica' } });

    // Modulo habilitado -> visible.
    let cat = await call('/catalog', { profile: 'administrador' });
    assert.ok(cat.json.pipelines.some((p) => p.slug === 'entrada_insumos_deposito'), 'modulo custom habilitado -> visible');

    // Apago el modulo custom -> el item se oculta.
    await call('/admin/config/domains', { method: 'PUT', profile: 'administrador', body: { subdomains: { logistica: false } } });
    cat = await call('/catalog', { profile: 'administrador' });
    assert.ok(!cat.json.pipelines.some((p) => p.slug === 'entrada_insumos_deposito'), 'modulo custom apagado -> item oculto');

    // Quitar el modulo limpia la asignacion (module -> null) y el item vuelve.
    await call('/admin/config/modules/logistica', { method: 'DELETE', profile: 'administrador' });
    cat = await call('/catalog', { profile: 'administrador' });
    assert.ok(cat.json.pipelines.some((p) => p.slug === 'entrada_insumos_deposito'), 'al quitar el modulo, la asignacion se limpia y el item vuelve');
  } finally { await close(); cleanDomainConfig(); }
});
