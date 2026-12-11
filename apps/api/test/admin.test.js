import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { DEFS_ROOT } from '../src/catalog/loader.js';
import { mailbox } from '../src/data/mailbox.js';

// Levanta el servicio real y devuelve un helper HTTP (mismo patron que engine.test.js).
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
      headers: {
        'Content-Type': 'application/json',
        ...(profile ? { 'x-profile': profile } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };
  return { system, call, close: () => new Promise((r) => srv.close(r)) };
}

test('seed de identidad: existe el rol administrador y el usuario semilla', () => {
  const { store } = buildSystem();
  const admin = store.findOne('profiles', (p) => p.slug === 'administrador');
  assert.ok(admin, 'debe existir el perfil administrador');
  assert.equal(admin.location_scope, 'global');

  const seedUser = store.findOne('users', (u) => u.email === mailbox('admin', 'example.com'));
  assert.ok(seedUser, 'debe existir el usuario semilla administrador');
  assert.equal(seedUser.username, 'admin');

  // vinculo usuario semilla <-> administrador
  const link = store.findOne('user_profiles', (l) => l.user_id === seedUser.id && l.profile_id === admin.id);
  assert.ok(link, 'el usuario semilla debe estar vinculado al rol administrador');
});

test('seed idempotente: dos arranques no duplican perfiles ni usuarios', () => {
  const { store } = buildSystem();
  const roles = store.all('profiles').filter((p) => p.slug === 'administrador').length;
  const users = store.all('users').filter((u) => u.username === 'admin').length;
  assert.equal(roles, 1);
  assert.equal(users, 1);
});

test('/me refleja is_admin segun el perfil', async () => {
  const { call, close } = await startTestServer();
  try {
    const asAdmin = await call('/me', { profile: 'administrador' });
    assert.equal(asAdmin.json.is_admin, true);
    const asDeposito = await call('/me', { profile: 'encargado_deposito' });
    assert.equal(asDeposito.json.is_admin, false);
  } finally {
    await close();
  }
});

test('consola de config: sin perfil -> 401; perfil no admin -> 403; administrador -> 200', async () => {
  const { call, close } = await startTestServer();
  try {
    const anon = await call('/admin/config/summary');
    assert.equal(anon.status, 401);
    assert.equal(anon.json.error.code, 'E_NO_PROFILE');

    const deposito = await call('/admin/config/summary', { profile: 'encargado_deposito' });
    assert.equal(deposito.status, 403);
    assert.equal(deposito.json.error.code, 'E_NOT_ADMIN');

    const admin = await call('/admin/config/summary', { profile: 'administrador' });
    assert.equal(admin.status, 200);
    assert.ok(admin.json.pipelines >= 6);
    assert.ok(admin.json.actions >= 90);
    assert.ok(admin.json.roles >= 5);
  } finally {
    await close();
  }
});

test('consola de config: kawas, sazanamis y acciones se listan completas', async () => {
  const { call, close } = await startTestServer();
  try {
    const pipes = await call('/admin/config/pipelines', { profile: 'administrador' });
    assert.ok(Array.isArray(pipes.json) && pipes.json.length >= 6);
    assert.ok(pipes.json.some((p) => p.slug === 'lote_fabricacion'));
    // Faceta de integracion: el orquestador agrupa por ella. importar_productos_csv usa
    // acciones ETL -> is_integration true; lote_fabricacion no.
    assert.equal(pipes.json.find((p) => p.slug === 'importar_productos_csv')?.is_integration, true);
    assert.equal(pipes.json.find((p) => p.slug === 'lote_fabricacion')?.is_integration, false);

    const saz = await call('/admin/config/sazanami', { profile: 'administrador' });
    assert.ok(saz.json.length >= 2);
    assert.ok(saz.json.every((s) => typeof s.is_integration === 'boolean'));

    const acts = await call('/admin/config/actions', { profile: 'administrador' });
    assert.ok(acts.json.length >= 90);
  } finally {
    await close();
  }
});

test('ABM de roles: crear un rol nuevo y rechazar el duplicado', async () => {
  const { call, close } = await startTestServer();
  try {
    const created = await call('/admin/roles', { method: 'POST', profile: 'administrador', body: { slug: 'supervisor', name: 'Supervisor', location_scope: 'global' } });
    assert.equal(created.status, 201);
    assert.equal(created.json.slug, 'supervisor');

    const dup = await call('/admin/roles', { method: 'POST', profile: 'administrador', body: { slug: 'supervisor', name: 'Otro' } });
    assert.equal(dup.status, 409);
    assert.equal(dup.json.error.code, 'E_DUPLICATE');

    // un no-admin no puede crear roles
    const denied = await call('/admin/roles', { method: 'POST', profile: 'encargado_fabrica', body: { slug: 'x', name: 'X' } });
    assert.equal(denied.status, 403);
  } finally {
    await close();
  }
});

test('ABM de usuarios: crear un usuario con rol y verlo en la lista', async () => {
  const { call, close } = await startTestServer();
  try {
    const created = await call('/admin/users', { method: 'POST', profile: 'administrador', body: { username: 'jperez', full_name: 'Juan Perez', email: mailbox('j', 'demo_erp.com'), profile_slug: 'encargado_reparto' } });
    assert.equal(created.status, 201);
    assert.ok(created.json.roles.includes('encargado_reparto'));

    const list = await call('/admin/users', { profile: 'administrador' });
    assert.ok(list.json.some((u) => u.username === 'jperez'));
    assert.ok(list.json.some((u) => u.email === mailbox('admin', 'example.com')));
  } finally {
    await close();
  }
});

test('busqueda de productos: modo memoria filtra por nombre/codigo (fallback sin MariaDB)', async () => {
  const { system, call, close } = await startTestServer();
  try {
    system.store.insert('products', { code: 'AGUA-500', name: 'Agua mineral 500ml', is_material: 1, active: 1 });
    system.store.insert('products', { code: 'ETIQ-01', name: 'Etiqueta frasco', is_material: 1, active: 1 });

    const hit = await call('/admin/search/products?q=mineral', { profile: 'administrador' });
    assert.equal(hit.status, 200);
    assert.equal(hit.json.mode, 'memory'); // sin MariaDB, cae al filtro en memoria
    assert.ok(hit.json.results.some((p) => p.code === 'AGUA-500'));
    assert.ok(!hit.json.results.some((p) => p.code === 'ETIQ-01'));

    const denied = await call('/admin/search/products?q=agua', { profile: 'encargado_fabrica' });
    assert.equal(denied.status, 403); // la busqueda vive en la consola admin
  } finally {
    await close();
  }
});

test('config editable: crear sazanami persiste en disco, aplica en caliente y se borra', async () => {
  const slug = 'zz_test_saz';
  const file = join(DEFS_ROOT, 'sazanami', `${slug}.json`);
  const { call, close } = await startTestServer();
  try {
    // Crear como admin -> 201 y aparece en la lista.
    const created = await call('/admin/config/sazanami', { method: 'POST', profile: 'administrador', body: { slug, name: 'Prueba automatica', trigger_type: 'stock_changed' } });
    assert.equal(created.status, 201);
    assert.equal(created.json.slug, slug);
    assert.equal(created.json.active, true);

    // Persistio en disco (fuente de la verdad).
    assert.ok(existsSync(file), 'debe existir el archivo de definicion en disco');
    const onDisk = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(onDisk.slug, slug);
    assert.ok(!('__file' in onDisk), 'no se serializan campos internos');

    // Toggle -> se desactiva y persiste el cambio.
    const toggled = await call(`/admin/config/sazanami/${slug}/toggle`, { method: 'POST', profile: 'administrador' });
    assert.equal(toggled.json.active, false);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).active, false);
    assert.ok(toggled.json.version >= 2, 'editar bumpea la version para auditoria');

    // Un no-admin no puede crear ni togglear.
    const denied = await call('/admin/config/sazanami', { method: 'POST', profile: 'encargado_fabrica', body: { slug: 'x1', name: 'X' } });
    assert.equal(denied.status, 403);

    // Slug con path traversal -> rechazado por validacion (no escribe fuera del arbol).
    const evil = await call('/admin/config/sazanami', { method: 'POST', profile: 'administrador', body: { slug: '../../../etc/passwd', name: 'evil' } });
    assert.equal(evil.status, 400);
    assert.equal(evil.json.error.code, 'E_VALIDATION');

    // Borrar -> desaparece del disco.
    const del = await call(`/admin/config/sazanami/${slug}`, { method: 'DELETE', profile: 'administrador' });
    assert.equal(del.json.deleted, true);
    assert.ok(!existsSync(file), 'el archivo debe borrarse');
  } finally {
    if (existsSync(file)) rmSync(file); // red de seguridad ante un fallo intermedio
    await close();
  }
});

test('config editable: crear accion en la paleta, togglearla y borrarla', async () => {
  const slug = 'zz_test_act';
  const file = join(DEFS_ROOT, 'workflow_actions', 'custom', `${slug}.json`);
  const { call, close } = await startTestServer();
  try {
    const created = await call('/admin/config/actions', { method: 'POST', profile: 'administrador', body: { slug, name: 'Accion de prueba', action_type: 'notify' } });
    assert.equal(created.status, 201);
    assert.equal(created.json.action_type, 'notify');
    assert.ok(existsSync(file), 'la accion custom se persiste bajo workflow_actions/custom');

    // Falta action_type -> ForgeError accionable.
    const bad = await call('/admin/config/actions', { method: 'POST', profile: 'administrador', body: { slug: 'zz_test_act2', name: 'Sin tipo' } });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error.code, 'E_VALIDATION');

    const toggled = await call(`/admin/config/actions/${slug}/toggle`, { method: 'POST', profile: 'administrador' });
    assert.equal(toggled.json.active, false);

    const del = await call(`/admin/config/actions/${slug}`, { method: 'DELETE', profile: 'administrador' });
    assert.equal(del.json.deleted, true);
    assert.ok(!existsSync(file));
  } finally {
    if (existsSync(file)) rmSync(file);
    await close();
  }
});

test('config editable: editar metadatos de un kawa (y restaurar) sin tocar su estructura', async () => {
  const slug = 'lote_fabricacion';
  const file = join(DEFS_ROOT, 'pipelines', `${slug}.json`);
  const original = readFileSync(file, 'utf8'); // bytes exactos para restaurar sin drift
  const { call, close } = await startTestServer();
  try {
    const before = JSON.parse(readFileSync(file, 'utf8'));
    const stagesBefore = before.stages.length;

    const edited = await call(`/admin/config/pipelines/${slug}`, { method: 'PUT', profile: 'administrador', body: { name_i18n: { es: 'Lote de fabricacion (editado)' }, kanji: '製造' } });
    assert.equal(edited.status, 200);
    assert.equal(edited.json.name, 'Lote de fabricacion (editado)');

    const after = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(after.name_i18n.es, 'Lote de fabricacion (editado)');
    assert.equal(after.stages.length, stagesBefore, 'la estructura de etapas no se toca');
  } finally {
    // Restaura el archivo original byte a byte: un kawa real no debe quedar sucio.
    const { writeFileSync } = await import('node:fs');
    writeFileSync(file, original, 'utf8');
    await close();
  }
});

test('reproyeccion 3NF: en modo memoria responde 400 con ForgeError accionable', async () => {
  const { call, close } = await startTestServer();
  try {
    const res = await call('/admin/reproject', { method: 'POST', profile: 'administrador' });
    assert.equal(res.status, 400);
    assert.equal(res.json.error.code, 'E_NO_RELATIONAL');
    assert.ok(res.json.error.fix.includes('DATABASE_URL'));
  } finally {
    await close();
  }
});
