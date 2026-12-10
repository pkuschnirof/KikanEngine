import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withApp, nacId, findNac, fireEvent, waitFor } from './helpers/harness.js';

// El corazon de la app movil: la bandeja es la COLA DE TRABAJO UNIFICADA (la misma que ve la
// consola de escritorio, filtrada a surface=mobile). Resolver una operacion desde el celular
// impacta el motor real (cierra el step de la corrida y avanza). No es una maqueta: la accion
// viaja por HTTP al motor kawa/sazanami. Ademas se verifica el TARGETING de dispositivo: un
// step de escritorio NO aparece en la superficie del celular.

async function seedInbound(call) {
  const r = await call('/runs', {
    method: 'POST', profile: 'encargado_deposito',
    body: { pipeline_slug: 'entrada_insumos_deposito', context: {} },
  });
  assert.equal(r.status, 201);
  return r;
}

test('cola movil: abrir un escaneo, resolver el codigo y confirmar la cantidad CIERRA el step', async () => {
  await withApp(
    'encargado_deposito',
    async ({ call }) => {
      await findNac('view.tasks');

      // El step de escaneo lo encolo el orquestador (enqueue_task) al materializar la etapa.
      const wl = await call('/me/worklist?surface=mobile', { profile: 'encargado_deposito' });
      const scan = wl.json.items.find((i) => i.action_type === 'scan_barcode' && i.origin === 'task');
      assert.ok(scan, 'la cola unificada tiene un escaneo mobile para deposito');
      assert.equal(scan.surface, 'mobile', 'el escaneo se opera en el celular');

      // Abrir la tarjeta (dirigida por NAC-3, nacKey = origin_id) -> pantalla de escaneo.
      fireEvent.click(await findNac('tasks.item.task_' + scan.id));
      await findNac('view.scan');

      // jsdom no soporta camara: se carga el codigo a mano (mismo camino que el fallback real).
      // TEST-10002 = codigo del Frasco (base_units_per_scan = 1) en el seed.
      fireEvent.change(await findNac('scan.manual'), { target: { value: 'TEST-10002' } });
      fireEvent.click(nacId('scan.submit'));

      // Tras resolver el codigo -> producto, se confirma cuantas unidades entran (default 1).
      await findNac('scan.confirm');
      fireEvent.click(nacId('scan.confirm'));

      // Efecto DOM: pasa a la confirmacion (registrado en el servidor, no demo).
      await findNac('view.confirm');

      // Efecto BACKEND: el step dejo de estar pendiente en la cola (se cerro y avanzo la corrida).
      await waitFor(async () => {
        const after = await call('/me/worklist?surface=mobile', { profile: 'encargado_deposito' });
        assert.ok(
          !after.json.items.some((i) => i.id === scan.id),
          'el step resuelto ya no figura en la cola del celular',
        );
      });
    },
    { setup: async ({ call }) => { await seedInbound(call); } },
  );
});

test('cola movil: el escaneo resuelve el codigo a producto y FIJA product_id + qty en el motor', async () => {
  await withApp(
    'encargado_deposito',
    async ({ call, system }) => {
      await findNac('view.tasks');
      const wl = await call('/me/worklist?surface=mobile', { profile: 'encargado_deposito' });
      const scan = wl.json.items.find((i) => i.action_type === 'scan_barcode' && i.origin === 'task');

      fireEvent.click(await findNac('tasks.item.task_' + scan.id));
      await findNac('view.scan');
      // Codigo de la Caja (base_units_per_scan = 100).
      fireEvent.change(await findNac('scan.manual'), { target: { value: 'TEST-10019' } });
      fireEvent.click(nacId('scan.submit'));

      // Se muestra el producto resuelto y se confirma la cantidad: 3 cajas -> 300 unidades base.
      await findNac('scan.capture.product');
      fireEvent.change(await findNac('scan.units'), { target: { value: '3' } });
      fireEvent.click(nacId('scan.confirm'));
      await findNac('view.confirm');

      // Efecto BACKEND: el result del step (mergeado al contexto de la corrida) fija producto
      // y cantidad base -> las acciones automaticas (receive_goods) trabajan con datos reales.
      await waitFor(() => {
        const rt = system.store.findOne('run_tasks', (t) => t.run_id === scan.run_id && t.task_key === 'escanear_bulto' && t.status === 'done');
        assert.ok(rt, 'el step de escaneo quedo hecho');
        assert.ok(rt.result && rt.result.product_id != null, 'el escaneo fijo product_id');
        assert.equal(rt.result.qty, 300, '3 cajas x 100 = 300 unidades base');
        const run = system.store.get('pipeline_runs', scan.run_id);
        assert.equal(run.context.qty, 300, 'la cantidad quedo en el contexto de la corrida');
      });
    },
    { setup: async ({ call }) => { await seedInbound(call); } },
  );
});

test('cola movil: targeting de dispositivo -- un escaneo es de celular y NO figura en la superficie de escritorio', async () => {
  await withApp(
    'encargado_deposito',
    async ({ call }) => {
      await findNac('view.tasks');

      const onMobile = await call('/me/worklist?surface=mobile', { profile: 'encargado_deposito' });
      const onDesktop = await call('/me/worklist?surface=desktop', { profile: 'encargado_deposito' });

      const scanMobile = onMobile.json.items.find((i) => i.action_type === 'scan_barcode');
      assert.ok(scanMobile, 'el escaneo aparece en la superficie del celular');

      const scanOnDesktop = onDesktop.json.items.some((i) => i.action_type === 'scan_barcode');
      assert.equal(scanOnDesktop, false, 'el mismo escaneo NO figura en la superficie de escritorio');

      // Y la app del celular efectivamente lo pinta como item direccionable.
      await findNac('tasks.item.task_' + scanMobile.id);
    },
    { setup: async ({ call }) => { await seedInbound(call); } },
  );
});

test('cola movil: una operacion tomada por OTRO se ve bloqueada y no se puede abrir (el primero manda)', async () => {
  await withApp(
    'encargado_deposito',
    async ({ system }) => {
      await findNac('view.tasks');
      const scan = system.store.findOne('work_queue', (w) => w.action_type === 'scan_barcode' && w.origin === 'task' && w.status === 'pending');
      // La tarjeta se pinta como tomada por otro (estado disabled en el atributo NAC-3).
      const card = await findNac('tasks.item.task_' + scan.id);
      assert.equal(card.getAttribute('data-nac-state'), 'disabled', 'se muestra bloqueada (la tomo otro)');

      // Intentar abrirla -> el server responde 409 y la app muestra el aviso, sin abrir el escaneo.
      fireEvent.click(card);
      await findNac('shell.error_banner');
      assert.equal(nacId('view.scan'), null, 'no se abrio la pantalla de escaneo: la tomo otro');
    },
    {
      setup: async ({ call, system }) => {
        await seedInbound(call);
        const scan = system.store.findOne('work_queue', (w) => w.action_type === 'scan_barcode' && w.origin === 'task' && w.status === 'pending');
        system.store.update('work_queue', scan.id, { claimed_by: 'otro_deposito', claimed_by_label: 'Otro Deposito', claimed_at: new Date().toISOString() });
      },
    },
  );
});

test('gating mobile: una operacion con mobile=false en la matriz del perfil NO se ofrece en la cola', async () => {
  // La operacion existe en la cola (surface=mobile) pero la MATRIZ del perfil la marca
  // mobile=false -> la app del celular no la pinta (espejo de visiblePipelines de la consola).
  await withApp(
    'encargado_deposito',
    async ({ call, system }) => {
      await findNac('view.tasks');
      const scan = system.store.findOne('work_queue', (w) => w.action_type === 'scan_barcode' && w.origin === 'task' && w.status === 'pending');
      assert.ok(scan, 'el step sigue en la cola del backend');
      // Backend: el server igual lo devuelve (el gating de VISIBILIDAD es del cliente).
      const wl = await call('/me/worklist?surface=mobile', { profile: 'encargado_deposito' });
      assert.ok(wl.json.items.some((i) => i.id === scan.id), 'el item sigue en la cola del server');
      // DOM: la app NO lo pinta porque la matriz lo oculta en mobile.
      await findNac('tasks.empty');
      assert.equal(nacId('tasks.item.task_' + scan.id), null, 'el item gateado no aparece en el celular');
    },
    {
      setup: async ({ call, system }) => {
        await seedInbound(call);
        const prof = system.store.findOne('profiles', (p) => p.slug === 'encargado_deposito');
        // Matriz CONFIGURADA que oculta la entrada de insumos en el celular (mobile=false).
        system.store.update('profiles', prof.id, {
          capabilities_json: { 'op.entrada_insumos_deposito': { desktop: true, mobile: false } },
        });
      },
    },
  );
});

test('gating mobile: con mobile=true en la matriz, la operacion SI se ofrece', async () => {
  await withApp(
    'encargado_deposito',
    async ({ system }) => {
      await findNac('view.tasks');
      const scan = system.store.findOne('work_queue', (w) => w.action_type === 'scan_barcode' && w.origin === 'task' && w.status === 'pending');
      await findNac('tasks.item.task_' + scan.id);
    },
    {
      setup: async ({ call, system }) => {
        await seedInbound(call);
        const prof = system.store.findOne('profiles', (p) => p.slug === 'encargado_deposito');
        system.store.update('profiles', prof.id, {
          capabilities_json: { 'op.entrada_insumos_deposito': { desktop: true, mobile: true } },
        });
      },
    },
  );
});

test('cola movil: sin operaciones pendientes muestra el vacio (no inventa tareas)', async () => {
  // El reparto no tiene steps al arranque -> cola vacia real (no cae a demo con backend vivo).
  await withApp('encargado_reparto', async ({ call }) => {
    await findNac('view.tasks');
    const wl = await call('/me/worklist?surface=mobile', { profile: 'encargado_reparto' });
    assert.equal(wl.json.items.length, 0);
    await findNac('tasks.empty');
  });
});
