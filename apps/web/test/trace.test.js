import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withApp, nacId, findNac, fireEvent, waitFor } from './helpers/harness.js';

// Trazabilidad: cambiar el nivel de logging desde la UI impacta el server, y el mapa de
// acciones muestra que hace cada step sin dejar handlers sin registrar.

test('Traza: cambiar el nivel de logging desde la UI impacta el server', async () => {
  await withApp('administrador', async ({ base }) => {
    await findNac('view.dashboard');
    fireEvent.click(nacId('nav.sistema'));
    await findNac('view.system');
    fireEvent.click(await findNac('system.tab.traza'));
    await findNac('view.trace');

    fireEvent.click(await findNac('trace.level.debug'));
    await waitFor(async () => {
      const res = await fetch(base + '/api/admin/config/logging', { headers: { 'x-profile': 'administrador' } });
      const json = await res.json();
      assert.equal(json.level, 'debug');
    });
    // restaurar para no contaminar el nivel global del proceso
    fireEvent.click(nacId('trace.level.info'));
    await waitFor(async () => {
      const res = await fetch(base + '/api/admin/config/logging', { headers: { 'x-profile': 'administrador' } });
      assert.equal((await res.json()).level, 'info');
    });
  });
});

test('Traza: guardar la retencion desde la UI impacta el server', async () => {
  await withApp('administrador', async ({ base }) => {
    await findNac('view.dashboard');
    fireEvent.click(nacId('nav.sistema'));
    await findNac('view.system');
    fireEvent.click(await findNac('system.tab.traza'));
    await findNac('view.trace');

    const input = await findNac('trace.retention.max_events');
    fireEvent.change(input, { target: { value: '7' } });
    fireEvent.click(nacId('trace.retention.save'));
    await waitFor(async () => {
      const res = await fetch(base + '/api/admin/config/logging', { headers: { 'x-profile': 'administrador' } });
      assert.equal((await res.json()).retention.max_events, 7);
    });
    // restaurar (0 = ilimitado) para no dejar retencion global cambiada entre tests
    fireEvent.change(nacId('trace.retention.max_events'), { target: { value: '0' } });
    fireEvent.click(nacId('trace.retention.save'));
    await waitFor(async () => {
      const res = await fetch(base + '/api/admin/config/logging', { headers: { 'x-profile': 'administrador' } });
      assert.equal((await res.json()).retention.max_events, 0);
    });
  });
});

test('Traza: el mapa de acciones no reporta steps sin handler', async () => {
  await withApp('administrador', async ({ base }) => {
    await findNac('view.dashboard');
    const res = await fetch(base + '/api/admin/config/action-map', { headers: { 'x-profile': 'administrador' } });
    const json = await res.json();
    const totalUnregistered = json.pipelines.reduce((n, p) => n + (p.unregistered || 0), 0);
    assert.equal(totalUnregistered, 0, 'ningun step queda sin accion real registrada');
  });
});
