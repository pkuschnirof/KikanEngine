import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { buildBundle, diffBundles, validateBundle } from '../src/domain/configBundle.js';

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

test('configBundle: buildBundle empaqueta la config con hash y counts reales', () => {
  const system = buildSystem();
  const b = buildBundle(system, { now: '2026-08-23T00:00:00Z' });
  assert.equal(b.meta.kind, 'yujin-config-bundle');
  assert.equal(b.meta.counts.pipelines, system.catalog.pipelines.size);
  assert.equal(b.meta.counts.sazanami, system.catalog.sazanami.size);
  assert.equal(b.meta.counts.actions, system.catalog.actions.size);
  assert.ok(b.meta.hash && b.meta.hash.length === 16);
  // Determinista: dos builds de la MISMA config dan el mismo hash.
  const b2 = buildBundle(system, { now: '2026-08-23T00:00:00Z' });
  assert.equal(b.meta.hash, b2.meta.hash);
});

test('configBundle: diffBundles detecta added / changed / removed por seccion', () => {
  const system = buildSystem();
  const current = buildBundle(system, { now: 'x' });
  // Copia + muta: agrega una accion, cambia otra, quita una.
  const incoming = JSON.parse(JSON.stringify(current));
  incoming.actions.push({ slug: 'nueva_accion_promo', action_type: 'plugin' });
  if (incoming.actions.length > 1) incoming.actions[0] = { ...incoming.actions[0], active: !incoming.actions[0].active };
  const removedSlug = incoming.sazanami.length ? incoming.sazanami[0].slug : null;
  if (removedSlug) incoming.sazanami = incoming.sazanami.filter((s) => s.slug !== removedSlug);

  const d = diffBundles(current, incoming);
  assert.ok(d.actions.added.includes('nueva_accion_promo'));
  assert.ok(d.actions.changed.length >= 1, 'la accion tocada debe figurar como changed');
  if (removedSlug) assert.ok(d.sazanami.removed.includes(removedSlug));
  assert.ok(d.total >= 2);
});

test('configBundle: validateBundle rechaza formas invalidas', () => {
  assert.equal(validateBundle(null).ok, false);
  assert.equal(validateBundle({ meta: { kind: 'otra-cosa' } }).ok, false);
  assert.equal(validateBundle({ meta: { kind: 'yujin-config-bundle' }, actions: 'no-array' }).ok, false);
  assert.equal(validateBundle({ meta: { kind: 'yujin-config-bundle' }, actions: [] }).ok, true);
});

test('configBundle (HTTP): admin exporta el bundle; un no-admin recibe 403', async () => {
  const { call, close } = await startTestServer();
  try {
    const exp = await call('/admin/config/bundle', { profile: 'administrador' });
    assert.equal(exp.status, 200);
    assert.equal(exp.json.meta.kind, 'yujin-config-bundle');
    assert.ok(Array.isArray(exp.json.pipelines));

    const denied = await call('/admin/config/bundle', { profile: 'encargado_deposito' });
    assert.equal(denied.status, 403);
    assert.equal(denied.json.error.code, 'E_NOT_ADMIN');
  } finally {
    await close();
  }
});

test('configBundle (HTTP): preview compara un bundle entrante contra la config actual', async () => {
  const { call, close } = await startTestServer();
  try {
    const current = (await call('/admin/config/bundle', { profile: 'administrador' })).json;

    // identico -> diff total 0 e identical=true
    const same = await call('/admin/config/bundle/preview', { method: 'POST', profile: 'administrador', body: current });
    assert.equal(same.status, 200);
    assert.equal(same.json.identical, true);
    assert.equal(same.json.diff.total, 0);

    // con un cambio -> lo refleja
    const incoming = JSON.parse(JSON.stringify(current));
    incoming.actions.push({ slug: 'promo_demo', action_type: 'plugin' });
    const changed = await call('/admin/config/bundle/preview', { method: 'POST', profile: 'administrador', body: incoming });
    assert.equal(changed.json.identical, false);
    assert.ok(changed.json.diff.actions.added.includes('promo_demo'));

    // bundle invalido -> 400
    const bad = await call('/admin/config/bundle/preview', { method: 'POST', profile: 'administrador', body: { nope: 1 } });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error.code, 'E_BUNDLE_INVALID');
  } finally {
    await close();
  }
});
