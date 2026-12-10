import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withApp, nacId, findNac, fireEvent, waitFor } from './helpers/harness.js';

// Sistema > Depuraciones: prender un canal desde la UI impacta el server de verdad
// (no es enunciativo). Restaura el canal al final para no dejar estado global cambiado.

test('Sistema: activar/desactivar un canal de depuracion impacta el server', async () => {
  await withApp('administrador', async ({ base }) => {
    await findNac('view.dashboard');
    fireEvent.click(nacId('nav.sistema'));
    await findNac('view.system');
    // Componentes es tabulado: las depuraciones viven en su propia pestaña.
    fireEvent.click(await findNac('system.tab.depuraciones'));

    // El canal 'movements' arranca apagado por default.
    const toggle = await findNac('system.debug.toggle.movements');
    fireEvent.click(toggle);
    await waitFor(async () => {
      const res = await fetch(base + '/api/admin/config/debug', { headers: { 'x-profile': 'administrador' } });
      const json = await res.json();
      const ch = json.channels.find((c) => c.key === 'movements');
      assert.equal(ch.enabled, true);
    });

    // Apagar de nuevo (restaurar) y confirmar el impacto en el server.
    fireEvent.click(await findNac('system.debug.toggle.movements'));
    await waitFor(async () => {
      const res = await fetch(base + '/api/admin/config/debug', { headers: { 'x-profile': 'administrador' } });
      const json = await res.json();
      const ch = json.channels.find((c) => c.key === 'movements');
      assert.equal(ch.enabled, false);
    });
  });
});
