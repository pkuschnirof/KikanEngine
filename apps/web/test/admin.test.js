import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { withApp, nacId, findNac, fireEvent, waitFor } from './helpers/harness.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
// definitions/domain_config.json lo escribe la config de dominios al persistir; lo borramos
// tras el test para no dejar residuo en el repo (default = archivo ausente = todo habilitado).
const DOMAIN_CFG = join(__dirname, '..', '..', 'api', 'definitions', 'domain_config.json');
function cleanDomainConfig() { try { if (existsSync(DOMAIN_CFG)) rmSync(DOMAIN_CFG); } catch { /* noop */ } }

// Consola de configuracion: solo el Administrador. Validamos (a) que crear un rol desde
// la UI impacta el backend, y (b) que el candado es del SERVER, no de la pantalla.

test('Configuracion: crear un rol desde la UI lo persiste en el motor', async () => {
  await withApp('administrador', async ({ system }) => {
    await findNac('view.dashboard');
    // Roles se mudo de Workflows a Componentes (Sistema): navegamos por Sistema.
    fireEvent.click(nacId('nav.sistema'));
    await findNac('view.system');

    // Ir a la pestana Roles.
    fireEvent.click(await findNac('system.tab.roles'));
    const slug = await findNac('admin.role_slug');
    fireEvent.change(slug, { target: { value: 'supervisor_test' } });
    fireEvent.change(nacId('admin.role_name'), { target: { value: 'Supervisor de Prueba' } });
    fireEvent.submit(nacId('admin.role_form'));

    await waitFor(() => {
      const role = system.store.findOne('profiles', (p) => p.slug === 'supervisor_test');
      assert.ok(role, 'el rol nuevo existe en el backend');
      assert.equal(role.name, 'Supervisor de Prueba');
    });
  });
});

test('Configuracion: el candado vive en el server (no en la pantalla)', async () => {
  await withApp('administrador', async ({ base }) => {
    await findNac('view.dashboard');
    // Sin perfil -> 401.
    const anon = await fetch(base + '/api/admin/roles');
    assert.equal(anon.status, 401, 'sin perfil, configuracion 401');
    // Perfil no administrador -> 403 aunque forzara la URL.
    const gerente = await fetch(base + '/api/admin/roles', { headers: { 'x-profile': 'gerente_planta' } });
    assert.equal(gerente.status, 403, 'un no-administrador es rechazado por el server');
    // Administrador -> 200.
    const admin = await fetch(base + '/api/admin/roles', { headers: { 'x-profile': 'administrador' } });
    assert.equal(admin.status, 200, 'el administrador si accede');
  });
});

// Q2: la matriz de funcionalidades por perfil. Marcar un checkbox (funcionalidad x superficie)
// y guardar impacta el capabilities_json del perfil en el backend.
test('Perfiles: la matriz de funcionalidades marca por superficie y persiste', async () => {
  await withApp('administrador', async ({ system }) => {
    await findNac('view.dashboard');
    fireEvent.click(nacId('nav.sistema'));
    await findNac('view.system');
    fireEvent.click(await findNac('system.tab.roles'));

    // Abrir la matriz del perfil Encargado de Deposito.
    fireEvent.click(await findNac('admin.role_caps_edit.encargado_deposito'));
    // Marcar "Stock" en escritorio (la casilla existe cuando cargo el catalogo de funcionalidades).
    const stockDesk = await findNac('admin.cap.screen.stock.desktop');
    fireEvent.click(stockDesk); // lo marca
    fireEvent.click(nacId('admin.role_caps_save'));

    await waitFor(() => {
      const role = system.store.findOne('profiles', (p) => p.slug === 'encargado_deposito');
      const caps = role?.capabilities_json || {};
      assert.ok(caps['screen.stock'] && caps['screen.stock'].desktop === true, 'stock escritorio quedo habilitado en el backend');
    });
  });
});

// Q3: la config de dominios en Sistema. Deshabilitar un dominio round-trip por el backend.
test('Sistema: deshabilitar un dominio impacta la config del backend', async () => {
  cleanDomainConfig();
  try {
    await withApp('administrador', async ({ base }) => {
      await findNac('view.dashboard');
      fireEvent.click(nacId('nav.sistema'));
      await findNac('view.system');
      // Componentes es tabulado: los dominios viven en su pestaña.
      fireEvent.click(await findNac('system.tab.dominios'));
      // Deshabilitar el dominio CRM.
      fireEvent.click(await findNac('system.domain.toggle.crm'));
      await waitFor(async () => {
        const res = await fetch(base + '/api/admin/config/domains', { headers: { 'x-profile': 'administrador' } });
        const j = await res.json();
        assert.equal(j.domains.find((d) => d.key === 'crm').enabled, false, 'crm quedo deshabilitado');
      });
      // Re-habilitar para dejar la config en su default.
      fireEvent.click(await findNac('system.domain.toggle.crm'));
      await waitFor(async () => {
        const res = await fetch(base + '/api/admin/config/domains', { headers: { 'x-profile': 'administrador' } });
        const j = await res.json();
        assert.equal(j.domains.find((d) => d.key === 'crm').enabled, true, 'crm re-habilitado');
      });
    });
  } finally {
    cleanDomainConfig();
  }
});
