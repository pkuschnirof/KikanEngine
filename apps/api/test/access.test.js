import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { DEFS_ROOT } from '../src/catalog/loader.js';

// Access & Visibility: (Q2) capabilities por perfil discriminando escritorio/celular, y
// (Q3) visibilidad de dominios (erp/crm) + subdominios (modulos). Pegan por HTTP contra el
// servicio real (mismo patron que admin.test.js). Restauran la config a su default (todo
// habilitado) y limpian el disco al terminar: no dejan residuo ni pisan otras pruebas.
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

test('capabilities: el catalogo trae pantallas y operaciones con sus superficies', async () => {
  const { call, close } = await startTestServer();
  try {
    const anon = await call('/admin/config/capabilities');
    assert.equal(anon.status, 401, 'sin perfil -> 401 (es endpoint admin)');
    const res = await call('/admin/config/capabilities', { profile: 'administrador' });
    assert.equal(res.status, 200);
    const items = res.json.items;
    assert.ok(Array.isArray(items) && items.length > 0);
    const screen = items.find((i) => i.key === 'screen.dashboard');
    assert.ok(screen && screen.kind === 'screen');
    assert.deepEqual(screen.surfaces, ['desktop'], 'las pantallas son solo de escritorio');
    // Operacion mobile: entrada de insumos (surface mobile) -> superficie celular.
    const opMobile = items.find((i) => i.key === 'op.entrada_insumos_deposito');
    assert.ok(opMobile && opMobile.kind === 'operation');
    assert.ok(opMobile.surfaces.includes('mobile'), 'entrada de insumos es de celular');
    // Operacion desktop: cambio de receta -> superficie escritorio (no celular).
    const opDesk = items.find((i) => i.key === 'op.cambio_receta');
    assert.ok(opDesk && opDesk.surfaces.includes('desktop') && !opDesk.surfaces.includes('mobile'));
  } finally { await close(); }
});

test('capabilities por perfil: se guardan normalizadas por superficie y las lee /me/capabilities', async () => {
  const { call, close } = await startTestServer();
  try {
    // Un perfil sin configurar => configured=false (usa defaults, no gatea).
    const before = await call('/me/capabilities', { profile: 'encargado_deposito' });
    assert.equal(before.json.capabilities.configured, false);

    // El admin configura la matriz del perfil: stock en escritorio SI, tablero en celular NO.
    const put = await call('/admin/roles/encargado_deposito', {
      method: 'PUT', profile: 'administrador',
      body: { capabilities: {
        'screen.stock': { desktop: true, mobile: true },   // mobile se guarda tal cual (el editor lo deshabilita)
        'op.entrada_insumos_deposito': { desktop: false, mobile: true },
        'basura_desconocida': { desktop: true },            // clave invalida -> se descarta
      } },
    });
    assert.equal(put.status, 200);
    assert.ok(put.json.capabilities['screen.stock'].desktop === true);
    assert.equal(put.json.capabilities['basura_desconocida'], undefined, 'clave desconocida descartada');
    assert.equal(put.json.capabilities['op.entrada_insumos_deposito'].mobile, true);

    // /me/capabilities ahora refleja configured=true con el mapa persistido.
    const after = await call('/me/capabilities', { profile: 'encargado_deposito' });
    assert.equal(after.json.capabilities.configured, true);
    assert.equal(after.json.capabilities.map['screen.stock'].desktop, true);

    // Restaura el perfil (deja el mapa vacio) para no afectar otras pruebas.
    await call('/admin/roles/encargado_deposito', { method: 'PUT', profile: 'administrador', body: { capabilities: {} } });
  } finally { await close(); }
});

test('dominios: default todo habilitado; deshabilitar un dominio oculta sus kawas del catalogo', async () => {
  cleanDomainConfig();
  const { call, close } = await startTestServer();
  try {
    const dv = await call('/admin/config/domains', { profile: 'administrador' });
    assert.equal(dv.status, 200);
    assert.ok(dv.json.domains.find((d) => d.key === 'crm').enabled, 'crm habilitado por default');

    // Crea un kawa de dominio CRM y confirma que aparece en el catalogo.
    const mk = await call('/admin/config/pipelines', { method: 'POST', profile: 'administrador', body: { slug: 'crm_test_flujo', name: 'CRM test flujo', domain: 'crm' } });
    assert.equal(mk.status, 201);
    let cat = await call('/catalog', { profile: 'administrador' });
    assert.ok(cat.json.pipelines.some((p) => p.slug === 'crm_test_flujo'), 'el kawa crm se ve con crm habilitado');

    // Deshabilita el dominio CRM -> el kawa desaparece del catalogo (Operaciones/Tablero).
    const off = await call('/admin/config/domains', { method: 'PUT', profile: 'administrador', body: { domains: { crm: false } } });
    assert.equal(off.status, 200);
    assert.equal(off.json.domains.find((d) => d.key === 'crm').enabled, false);
    cat = await call('/catalog', { profile: 'administrador' });
    assert.ok(!cat.json.pipelines.some((p) => p.slug === 'crm_test_flujo'), 'crm deshabilitado -> kawa oculto');
    // Los kawas ERP (default) siguen visibles.
    assert.ok(cat.json.pipelines.some((p) => p.slug === 'entrada_insumos_deposito'), 'los kawas erp siguen visibles');

    // Un no-admin no puede tocar la visibilidad (candado en el server).
    const denied = await call('/admin/config/domains', { method: 'PUT', profile: 'encargado_deposito', body: { domains: { crm: true } } });
    assert.equal(denied.status, 403);

    // Limpieza: re-habilita, borra el kawa de prueba y el archivo de config.
    await call('/admin/config/domains', { method: 'PUT', profile: 'administrador', body: { domains: { erp: true, crm: true } } });
    await call('/admin/config/pipelines/crm_test_flujo', { method: 'DELETE', profile: 'administrador' });
  } finally {
    await close();
    cleanDomainConfig();
  }
});
