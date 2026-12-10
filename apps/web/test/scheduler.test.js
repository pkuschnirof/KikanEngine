import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withApp, nacId, findNac, fireEvent, waitFor } from './helpers/harness.js';

// Agendas (orquestador): crear una agenda desde la UI impacta el backend, y el reloj
// del server la puede ejecutar. Mismo patron que admin.test.js: dirige por NAC-3 y
// asevera el estado real del motor en proceso.

test('Agendas: crear una agenda desde la UI la persiste en el motor', async () => {
  await withApp('administrador', async ({ system }) => {
    await findNac('view.dashboard');
    fireEvent.click(nacId('nav.agendas'));
    await findNac('view.scheduler');

    // El selector unificado de proceso auto-lista kawas + sazanamis (agrupado) async;
    // esperar a que carguen las opciones. La opcion codifica 'kind::slug'.
    await findNac('scheduler.field.process');
    await waitFor(() => {
      const opts = [...nacId('scheduler.field.process').options].map((o) => o.value);
      assert.ok(opts.includes('sazanami::alerta_stock_bajo'), 'auto-lista la automatizacion');
      assert.ok(opts.some((v) => v.startsWith('kawa::')), 'auto-lista los circuitos en el mismo selector');
    });
    fireEvent.change(nacId('scheduler.field.name'), { target: { value: 'Compras dia 1' } });
    fireEvent.change(nacId('scheduler.field.cron'), { target: { value: '0 6 1 * *' } });
    fireEvent.change(nacId('scheduler.field.process'), { target: { value: 'sazanami::alerta_stock_bajo' } });
    fireEvent.submit(nacId('scheduler.form'));

    await waitFor(() => {
      const s = system.store.findOne('schedules', (x) => x.name === 'Compras dia 1');
      assert.ok(s, 'la agenda existe en el backend');
      assert.equal(s.cron_expr, '0 6 1 * *');
      assert.equal(s.target_slug, 'alerta_stock_bajo');
    });
  });
});

test('Agendas: acceso solo administrador (candado en el server)', async () => {
  await withApp('administrador', async ({ base }) => {
    await findNac('view.dashboard');
    const anon = await fetch(base + '/api/admin/schedules');
    assert.equal(anon.status, 401);
    const noAdmin = await fetch(base + '/api/admin/schedules', { headers: { 'x-profile': 'encargado_fabrica' } });
    assert.equal(noAdmin.status, 403);
    const admin = await fetch(base + '/api/admin/schedules', { headers: { 'x-profile': 'administrador' } });
    assert.equal(admin.status, 200);
  });
});
