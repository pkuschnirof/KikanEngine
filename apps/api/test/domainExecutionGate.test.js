import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { DEFS_ROOT } from '../src/catalog/loader.js';

// AUD-FALT-08 (cerrado): apagar un dominio/modulo ya no es solo cosmetico -- el server rechaza
// ARRANCAR un kawa/sazanami de un dominio deshabilitado, no solo ocultarlo de la UI.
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

const DOMAIN_CFG = join(DEFS_ROOT, 'domain_config.json');
function cleanDomainConfig() { try { if (existsSync(DOMAIN_CFG)) rmSync(DOMAIN_CFG); } catch { /* noop */ } }

test('AUD-FALT-08: un kawa de un dominio apagado no arranca (antes solo se ocultaba en la UI)', async () => {
  cleanDomainConfig();
  const { call, close } = await startTestServer();
  try {
    const mk = await call('/admin/config/pipelines', { method: 'POST', profile: 'administrador', body: { slug: 'gate_test_flujo', name: 'Gate test', domain: 'crm' } });
    assert.equal(mk.status, 201);

    // Con CRM habilitado (default), arranca sin problema.
    const okRun = await call('/runs', { method: 'POST', profile: 'administrador', body: { pipeline_slug: 'gate_test_flujo', context: {} } });
    assert.equal(okRun.status, 201, 'con el dominio habilitado, arranca normal');

    // Apagar CRM.
    const off = await call('/admin/config/domains', { method: 'PUT', profile: 'administrador', body: { domains: { crm: false } } });
    assert.equal(off.status, 200);

    // Ahora arrancarlo se rechaza -- ya NO alcanza con que solo desaparezca de la UI.
    const blocked = await call('/runs', { method: 'POST', profile: 'administrador', body: { pipeline_slug: 'gate_test_flujo', context: {} } });
    assert.equal(blocked.status, 409, 'con el dominio apagado, el server rechaza arrancarlo');
    assert.equal(blocked.json.error.code, 'E_DOMAIN_DISABLED');

    // Re-habilitar CRM -> vuelve a arrancar.
    await call('/admin/config/domains', { method: 'PUT', profile: 'administrador', body: { domains: { crm: true } } });
    const backOn = await call('/runs', { method: 'POST', profile: 'administrador', body: { pipeline_slug: 'gate_test_flujo', context: {} } });
    assert.equal(backOn.status, 201, 're-habilitado el dominio, vuelve a arrancar');
  } finally {
    await call('/admin/config/domains', { method: 'PUT', profile: 'administrador', body: { domains: { erp: true, crm: true } } });
    await call('/admin/config/pipelines/gate_test_flujo', { method: 'DELETE', profile: 'administrador' });
    await close();
    cleanDomainConfig();
  }
});

test('AUD-FALT-08: un sazanami de un dominio apagado no se dispara por invocacion directa, y el fan-out por evento lo salta sin romper a los demas', async () => {
  cleanDomainConfig();
  const { system, call, close } = await startTestServer();
  try {
    system.catalog.sazanami.set('gate_test_reaccion', {
      slug: 'gate_test_reaccion', version: 1, active: true, domain: 'crm', module: null,
      trigger_type: 'message_received', trigger_config_json: {}, chain_json: [],
    });
    system.catalog.sazanami.set('gate_test_reaccion_erp', {
      slug: 'gate_test_reaccion_erp', version: 1, active: true, domain: 'erp', module: null,
      trigger_type: 'message_received', trigger_config_json: {}, chain_json: [],
    });

    await call('/admin/config/domains', { method: 'PUT', profile: 'administrador', body: { domains: { crm: false } } });

    // Invocacion directa (emitBySlug) del sazanami CRM -> rechazada.
    await assert.rejects(() => system.sazanami.emitBySlug('gate_test_reaccion', {}), /E_DOMAIN_DISABLED|dominio/i);

    // Evento en fan-out (emit): el de CRM se saltea (domain_disabled++), el de ERP SI dispara.
    const res = await system.sazanami.emit('message_received', { body: 'hola' });
    assert.ok(res.domain_disabled >= 1, 'el sazanami de CRM se cuenta como salteado por dominio, no como error');
    const ranErp = system.store.find('sazanami_runs', (r) => r.recipe_slug === 'gate_test_reaccion_erp');
    assert.equal(ranErp.length, 1, 'el sazanami de ERP (dominio habilitado) SI corrio en el mismo fan-out');
    const ranCrm = system.store.find('sazanami_runs', (r) => r.recipe_slug === 'gate_test_reaccion');
    assert.equal(ranCrm.length, 0, 'el sazanami de CRM (dominio apagado) no corrio');
  } finally {
    await call('/admin/config/domains', { method: 'PUT', profile: 'administrador', body: { domains: { erp: true, crm: true } } });
    await close();
    cleanDomainConfig();
  }
});
