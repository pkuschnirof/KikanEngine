import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withApp, nacId, nacAll, findNac, fireEvent } from './helpers/harness.js';
import { NAC_ROLES } from '../src/nac.js';

// Meta-test: verifica el CONTRATO NAC-3 sobre toda la consola. Recorre cada pantalla y
// asevera que los elementos direccionables estan bien formados (rol valido; los de rol
// "action" declaran su data-nac-action) y que la superficie interactiva esperada existe.
// Esto convierte "el frontend es nac3" en una propiedad verificada, no una afirmacion.
function assertWellFormed(seenIds) {
  for (const el of nacAll()) {
    const id = el.getAttribute('data-nac-id');
    const role = el.getAttribute('data-nac-role');
    assert.ok(id && id.length, 'todo elemento NAC-3 tiene data-nac-id');
    assert.ok(NAC_ROLES.includes(role), `rol NAC-3 valido en ${id} (fue: ${role})`);
    if (role === 'action') {
      assert.ok(el.getAttribute('data-nac-action'), `el elemento de accion ${id} declara data-nac-action`);
    }
    const state = el.getAttribute('data-nac-state');
    if (state != null) {
      assert.ok(['loading', 'disabled', 'readonly', 'selected', 'error', 'hidden'].includes(state), `estado NAC-3 valido en ${id} (fue: ${state})`);
    }
    seenIds.add(id);
  }
}

test('Contrato NAC-3: toda la consola es agente-direccionable y bien formada', async () => {
  await withApp('administrador', async () => {
    const seen = new Set();

    await findNac('view.dashboard');
    assertWellFormed(seen);

    // Recorremos cada region navegable y validamos el contrato en cada pantalla.
    const regions = {
      stock: 'view.stock', catalogo: 'view.catalog', asistente: 'view.assistant',
      recetas: 'view.recipes', compras: 'view.purchases', inventario: 'view.inventory',
      datos: 'view.masterdata', admin: 'view.admin',
    };
    for (const [navKey, region] of Object.entries(regions)) {
      fireEvent.click(nacId('nav.' + navKey));
      await findNac(region);
      assertWellFormed(seen);
    }
    // Workflows: cubrir su contrato (kawas/sazanamis/acciones/danger zone).
    fireEvent.click(nacId('nav.admin'));
    await findNac('view.admin');
    assertWellFormed(seen);

    // Componentes: Roles (formulario), Auditoria y Traza son pestañas -> cubrir su contrato ahi.
    fireEvent.click(nacId('nav.sistema'));
    await findNac('view.system');
    assertWellFormed(seen);
    fireEvent.click(await findNac('system.tab.roles'));
    await findNac('admin.role_form');
    assertWellFormed(seen);
    fireEvent.click(await findNac('system.tab.auditoria'));
    await findNac('view.config-audit');
    assertWellFormed(seen);
    fireEvent.click(await findNac('system.tab.traza'));
    await findNac('view.trace');
    assertWellFormed(seen);

    // Cobertura minima de la superficie interactiva critica.
    const expected = [
      'shell.nav', 'shell.logout', 'shell.content',
      'nav.stock', 'nav.admin',
      'dashboard.start.entrada_insumos_deposito', 'dashboard.open.entrada_insumos_deposito',
      'stock.search', 'catalog.search', 'assistant.query', 'assistant.ask',
      'purchases.month', 'inventory.launch_hint',
      'system.tab.roles', 'admin.role_slug', 'admin.role_submit',
    ];
    for (const id of expected) {
      assert.ok(seen.has(id), `la superficie NAC-3 cubre ${id}`);
    }
  });
});
