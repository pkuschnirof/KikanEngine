import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { DEFS_ROOT } from '../src/catalog/loader.js';
import { reloadVocabularyConfig } from '../src/config/vocabulary.js';

// Terminologia customizable por rubro (ej "Cliente" -> "Afiliado"/"Paciente"): whitelist de
// terminos + overrides por idioma, config MUTABLE persistida (mismo patron que domain_config).
// Pega por HTTP contra el servicio real; restaura el disco al terminar.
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

const VOCAB_CFG = join(DEFS_ROOT, 'vocabulary_config.json');
function cleanVocabConfig() {
  try { if (existsSync(VOCAB_CFG)) rmSync(VOCAB_CFG); } catch { /* noop */ }
  reloadVocabularyConfig();
}

test('vocabulario: GET/PUT exigen admin; nace sin overrides', async () => {
  cleanVocabConfig();
  const { call, close } = await startTestServer();
  try {
    const denied = await call('/admin/config/vocabulary', { profile: 'encargado_deposito' });
    assert.equal(denied.status, 403, 'un perfil no-admin no puede leer la config de terminologia');

    const v = await call('/admin/config/vocabulary', { profile: 'administrador' });
    assert.equal(v.status, 200);
    assert.ok(Array.isArray(v.json.terms) && v.json.terms.length, 'trae la whitelist de terminos');
    assert.deepEqual(v.json.overrides, {}, 'nace inerte: sin overrides');
  } finally { await close(); cleanVocabConfig(); }
});

test('vocabulario: PUT overridea un termino de la whitelist y lo persiste', async () => {
  cleanVocabConfig();
  const { call, close } = await startTestServer();
  try {
    const put = await call('/admin/config/vocabulary', {
      method: 'PUT', profile: 'administrador',
      body: { overrides: { Cliente: { es: 'Afiliado' }, Clientes: { es: 'Afiliados' } } },
    });
    assert.equal(put.status, 200);
    assert.equal(put.json.overrides.Cliente.es, 'Afiliado');
    assert.equal(put.json.overrides.Clientes.es, 'Afiliados');
    assert.ok(put.json.updated_at, 'registra cuando se actualizo');

    // Persiste: una segunda lectura (nuevo request) lo sigue viendo.
    const again = await call('/admin/config/vocabulary', { profile: 'administrador' });
    assert.equal(again.json.overrides.Cliente.es, 'Afiliado');
  } finally { await close(); cleanVocabConfig(); }
});

test('vocabulario: ignora claves fuera de la whitelist (no rompe un i18n key cualquiera)', async () => {
  cleanVocabConfig();
  const { call, close } = await startTestServer();
  try {
    const put = await call('/admin/config/vocabulary', {
      method: 'PUT', profile: 'administrador',
      body: { overrides: { 'Guardar': { es: 'Sabotaje' }, Cliente: { es: 'Paciente' } } },
    });
    assert.equal(put.status, 200);
    assert.equal(put.json.overrides.Cliente.es, 'Paciente');
    assert.ok(!put.json.overrides.Guardar, '"Guardar" no esta en la whitelist -> se ignora');
  } finally { await close(); cleanVocabConfig(); }
});

test('vocabulario: un override vacio borra la clave para ese idioma', async () => {
  cleanVocabConfig();
  const { call, close } = await startTestServer();
  try {
    await call('/admin/config/vocabulary', { method: 'PUT', profile: 'administrador', body: { overrides: { Cliente: { es: 'Afiliado' } } } });
    const cleared = await call('/admin/config/vocabulary', { method: 'PUT', profile: 'administrador', body: { overrides: { Cliente: { es: '' } } } });
    assert.equal(cleared.status, 200);
    assert.ok(!cleared.json.overrides.Cliente, 'override vacio borra la clave (vuelve al nombre por defecto)');
  } finally { await close(); cleanVocabConfig(); }
});

test('vocabulario: GET /me/capabilities expone los overrides a CUALQUIER perfil autenticado', async () => {
  cleanVocabConfig();
  const { call, close } = await startTestServer();
  try {
    await call('/admin/config/vocabulary', { method: 'PUT', profile: 'administrador', body: { overrides: { Cliente: { es: 'Afiliado' } } } });
    const caps = await call('/me/capabilities', { profile: 'encargado_deposito' });
    assert.equal(caps.status, 200);
    assert.equal(caps.json.vocabulary.Cliente.es, 'Afiliado', 'un perfil no-admin igual ve el vocabulario vigente (solo lo LEE)');
  } finally { await close(); cleanVocabConfig(); }
});
