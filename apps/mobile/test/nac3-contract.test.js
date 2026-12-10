import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withApp, nacId, nacAll, findNac, fireEvent } from './helpers/harness.js';
import { NAC_ROLES, NAC_STATES } from '../src/nac.js';

// Meta-test: verifica el CONTRATO NAC-3 sobre TODA la app movil. Recorre las pantallas y
// asevera que los elementos direccionables estan bien formados (rol valido; los de rol
// "action" declaran su data-nac-action; estados validos) y que la superficie interactiva
// critica existe. Convierte "la app movil es nac3" en una propiedad verificada, no una promesa.
function assertWellFormed(seen) {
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
      assert.ok(NAC_STATES.includes(state), `estado NAC-3 valido en ${id} (fue: ${state})`);
    }
    seen.add(id);
  }
}

test('Contrato NAC-3: la pantalla de ingreso movil es agente-direccionable y bien formada', async () => {
  await withApp(null, async () => {
    const seen = new Set();
    await findNac('view.login');
    assertWellFormed(seen);
    for (const id of ['view.login', 'login.user', 'login.password', 'login.submit']) {
      assert.ok(seen.has(id), `la superficie NAC-3 de login cubre ${id}`);
    }
  });
});

test('Contrato NAC-3: la app operativa (bandeja -> escaneo -> confirmacion) es bien formada', async () => {
  await withApp(
    'encargado_deposito',
    async ({ call }) => {
      const seen = new Set();

      // Bandeja de operaciones + shell (header, nav, contenido).
      await findNac('view.tasks');
      assertWellFormed(seen);

      // Abrir el escaneo real (desde la cola unificada) y recorrer hasta la confirmacion.
      const wl = await call('/me/worklist?surface=mobile', { profile: 'encargado_deposito' });
      const scan = wl.json.items.find((i) => i.action_type === 'scan_barcode' && i.origin === 'task');
      fireEvent.click(await findNac('tasks.item.task_' + scan.id));
      await findNac('view.scan');
      assertWellFormed(seen);

      fireEvent.change(nacId('scan.manual'), { target: { value: 'TEST-10002' } });
      fireEvent.click(nacId('scan.submit'));

      // Paso de confirmacion de cantidad (post-resolucion del codigo -> producto).
      await findNac('scan.confirm');
      assertWellFormed(seen);
      fireEvent.click(nacId('scan.confirm'));

      await findNac('view.confirm');
      assertWellFormed(seen);

      // Cobertura minima de la superficie interactiva critica del celular.
      const expected = [
        'view.app', 'shell.header', 'shell.logout', 'shell.content', 'shell.nav',
        'nav.operaciones', 'nav.escanear', 'nav.firmar',
        'view.tasks', 'tasks.reload',
        'view.scan', 'scan.manual', 'scan.submit', 'scan.cancel',
        'scan.units', 'scan.confirm',
        'view.confirm', 'confirm.done',
      ];
      for (const id of expected) {
        assert.ok(seen.has(id), `la superficie NAC-3 movil cubre ${id}`);
      }
    },
    {
      setup: async ({ call }) => {
        await call('/runs', {
          method: 'POST', profile: 'encargado_deposito',
          body: { pipeline_slug: 'entrada_insumos_deposito', context: {} },
        });
      },
    },
  );
});
