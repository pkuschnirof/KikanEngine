import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { DEFS_ROOT } from '../src/catalog/loader.js';

// Auditoria de configuracion + reindex del corpus RAG en cada cambio de config.
// Levanta el servicio real y pega por HTTP (mismo patron que admin.test.js).
async function startTestServer() {
  const system = buildSystem();
  const app = createServer(system, { lang: 'es', allowHeaderAuth: true });
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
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

test('Auditoria: crear un sazanami asienta la auditoria Y reindexa el corpus del asistente', async () => {
  const { system, call, close } = await startTestServer();
  const slug = 'audit_probe_reindex';
  const file = join(DEFS_ROOT, 'sazanami', `${slug}.json`);
  try {
    // El corpus NO tiene el sazanami todavia.
    assert.equal(system.store.findOne('rag_documents', (d) => d.ref === `sazanami:${slug}`), null, 'antes: el corpus no conoce el sazanami');

    const created = await call('/admin/config/sazanami', { method: 'POST', profile: 'administrador', body: { name: 'Sonda de auditoria', slug } });
    assert.equal(created.status, 201);

    // 1) La auditoria asento el cambio con actor + entidad + accion.
    const audit = await call('/admin/config/audit', { profile: 'administrador' });
    assert.equal(audit.status, 200);
    const entry = audit.json.items.find((it) => it.entity === 'sazanami' && it.action === 'create' && it.entity_slug === slug);
    assert.ok(entry, 'hay un asiento de auditoria del alta del sazanami');
    assert.equal(entry.actor, 'administrador');
    assert.equal(entry.applied_on_the_fly, true, 'la config declarativa aplica en caliente');
    assert.equal(entry.reindexed, true, 'un cambio de sazanami reindexa el corpus');

    // 2) IMPACTO REAL: el reindex efectivamente ingesto el sazanami nuevo al corpus.
    const doc = system.store.findOne('rag_documents', (d) => d.ref === `sazanami:${slug}`);
    assert.ok(doc, 'despues: el corpus del asistente conoce el sazanami nuevo (reindex real)');
  } finally {
    await call('/admin/config/sazanami/' + slug, { method: 'DELETE', profile: 'administrador' });
    if (existsSync(file)) rmSync(file);
    await close();
  }
});

test('Auditoria: consultable con buscador + filtro; un cambio no-corpus NO reindexa', async () => {
  const { call, close } = await startTestServer();
  try {
    // Cambio que NO toca el corpus (rol): audita pero reindexed=false.
    const role = await call('/admin/roles', { method: 'POST', profile: 'administrador', body: { slug: 'audit_probe_role', name: 'Rol de sonda' } });
    assert.equal(role.status, 201);

    const byEntity = await call('/admin/config/audit?entity=role', { profile: 'administrador' });
    assert.equal(byEntity.status, 200);
    assert.ok(byEntity.json.items.length >= 1 && byEntity.json.items.every((it) => it.entity === 'role'), 'el filtro por entidad acota a roles');
    const roleEntry = byEntity.json.items.find((it) => it.entity_slug === 'audit_probe_role');
    assert.ok(roleEntry, 'el alta del rol quedo auditada');
    assert.equal(roleEntry.reindexed, false, 'un cambio de rol NO reindexa el corpus');

    // Buscador por texto libre.
    const byQ = await call('/admin/config/audit?q=sonda', { profile: 'administrador' });
    assert.ok(byQ.json.items.some((it) => it.entity_slug === 'audit_probe_role'), 'el buscador encuentra el asiento por texto');
  } finally {
    await close();
  }
});

test('Auditoria: la traza de auditoria exige administrador (candado en el server)', async () => {
  const { call, close } = await startTestServer();
  try {
    const denied = await call('/admin/config/audit', { profile: 'encargado_deposito' });
    assert.equal(denied.status, 403, 'un no-administrador no ve la auditoria de configuracion');
  } finally {
    await close();
  }
});
