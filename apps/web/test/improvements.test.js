import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withApp, nacId, findNac, fireEvent, waitFor } from './helpers/harness.js';
import { t } from '../src/i18n/index.js';

// Tres mejoras (PND-026), cada una aseverada contra el backend real:
//  1) El Administrador ve la cola de TODOS los grupos y usuarios (scope=all).
//  2) Cambio de receta: "Iniciar" abre el selector de producto (no arranca corrida vacia)
//     y al elegir uno crea la corrida y deriva a la Cola (la edicion se ejecuta ahi).
//  3) Las tareas se diferencian entre automaticas (motor) y manuales (encolables).

test('1) Cola admin: "Todas las colas" agrupa por perfil los steps de todos los grupos', async () => {
  await withApp('administrador', async ({ system }) => {
    await findNac('view.dashboard');
    // Encola un step al grupo de deposito (kawa mobile de entrada de insumos).
    await system.kawa.startRun('entrada_insumos_deposito', { context: {} });

    fireEvent.click(nacId('nav.cola'));
    await findNac('view.worklist');
    // El toggle de vista global es visible para el admin.
    fireEvent.click(await findNac('worklist.scope.all'));
    // Aparece el grupo del perfil responsable con su(s) item(s).
    const group = await findNac('worklist.group.encargado_deposito');
    assert.ok(group.textContent.includes('Encargado'), 'muestra el nombre del grupo');
  });
});

test('1) Un operativo NO ve el selector de todas las colas (solo administrador)', async () => {
  await withApp('encargado_deposito', async () => {
    await findNac('view.dashboard');
    fireEvent.click(nacId('nav.cola'));
    await findNac('view.worklist');
    assert.equal(nacId('worklist.scope.all'), null, 'sin toggle de cola global para un operativo');
  });
});

test('2) Cambio de receta: Iniciar abre el selector; elegir el producto crea la corrida y deriva a la Cola', async () => {
  await withApp('gerente_planta', async ({ system }) => {
    await findNac('view.dashboard');
    const before = system.store.all('pipeline_runs').filter((r) => r.pipeline_slug === 'cambio_receta').length;

    fireEvent.click(await findNac('dashboard.start.cambio_receta'));
    await findNac('launcher.dialog'); // se abrio el selector, no se arranco la corrida
    assert.equal(
      system.store.all('pipeline_runs').filter((r) => r.pipeline_slug === 'cambio_receta').length,
      before,
      'abrir el selector no crea una corrida vacia',
    );

    // Elegir un producto existente crea la corrida (con el contexto del producto) y deriva a la
    // Cola: la edicion de la receta se ejecuta desde ahi (modelo: menus visores, Cola ejecuta).
    const row = await waitFor(() => {
      const el = document.querySelector('[data-nac-id^="launcher.product."]');
      if (!el) throw new Error('aun sin productos');
      return el;
    }, { timeout: 3000 });
    fireEvent.click(row);

    await findNac('view.worklist');
    await waitFor(() => {
      const after = system.store.all('pipeline_runs').filter((r) => r.pipeline_slug === 'cambio_receta').length;
      if (after !== before + 1) throw new Error('la corrida no se instancio al elegir el producto');
    }, { timeout: 3000 });
  });
});

test('3) Tablero (visor): una tarea manual muestra badge "Manual" y "en la cola", SIN boton Completar', async () => {
  await withApp('encargado_deposito', async ({ system }) => {
    await findNac('view.dashboard');
    const run = await system.kawa.startRun('entrada_insumos_deposito', { context: {} });

    fireEvent.click(await findNac('dashboard.open.entrada_insumos_deposito'));
    await findNac('view.kanban');
    fireEvent.click(await findNac('kanban.run.' + run.id));

    // El Tablero es visor: la tarea manual se diferencia como "Manual" y avisa que se ejecuta
    // en la cola, pero NO ofrece "Completar" (avanzar es prerrogativa del workflow, no del tablero).
    const inCola = await findNac('kanban.task_incola.escanear_bulto');
    const li = inCola.closest('li');
    assert.ok(li && li.textContent.includes('Manual'), 'la tarea manual se muestra diferenciada como Manual');
    assert.equal(nacId('kanban.complete.escanear_bulto'), null, 'el Tablero ya no ofrece Completar (visor read-only)');
  });
});

test('3) Tablero: una tarea automatica se muestra como "Automatica (motor)" sin boton Completar', async () => {
  await withApp('encargado_deposito', async ({ system }) => {
    await findNac('view.dashboard');
    // Arrancar la toma de inventario y avanzarla hasta la etapa con tareas automaticas.
    const run = await system.kawa.startRun('toma_inventario_fisico', { context: {} });
    // Completar los steps manuales requeridos para llegar a 'calcular_varianza' (automatica).
    // Avanzamos por el motor (backend) para posicionar la corrida; la UI solo lo refleja.
    const manualTasks = () => system.store.find('run_tasks', (t) => t.run_id === run.id && t.status === 'pending' && t.assign_mode !== 'automatic');
    let guard = 0;
    while (manualTasks().length && guard++ < 12) {
      const t = manualTasks()[0];
      const req = (system.catalog.pipelines.get('toma_inventario_fisico').tasks || []).find((x) => x.key === t.task_key);
      const result = {};
      for (const f of (req?.validate?.required_fields || [])) result[f] = f === 'qty' ? 1 : 'x';
      // Ademas de required_fields, los steps ahora declaran campos TIPADOS (fields): completarlos
      // para que la validacion pase y el flujo llegue a la etapa con la tarea automatica.
      for (const fd of (req?.fields || [])) {
        if (!fd.required) continue;
        result[fd.key] = (fd.type === 'number' || fd.source === 'products') ? 1 : (fd.type === 'select' ? (fd.options?.[0]?.value || 'x') : 'x');
      }
      try { await system.kawa.completeTask(run.id, t.task_key, { user: { profile: 'encargado_deposito', roles: [{ location_scope: 'deposito' }] }, result }); }
      catch { break; } // si un guard frena (aprobacion pendiente), alcanza con lo avanzado
    }
    // Debe existir al menos una run_task automatica ya materializada (done, by system).
    const auto = system.store.findOne('run_tasks', (t) => t.run_id === run.id && t.assign_mode === 'automatic');
    assert.ok(auto, 'la corrida materializo una tarea automatica (motor)');

    // Abrir el tablero en la etapa de esa tarea y verificar el badge sin boton Completar.
    fireEvent.click(await findNac('dashboard.open.toma_inventario_fisico'));
    await findNac('view.kanban');
    fireEvent.click(await findNac('kanban.run.' + run.id));
    await waitFor(() => {
      const card = nacId('kanban.run.' + run.id).closest('article');
      if (!card || !card.textContent.includes(t('Automatica (motor)'))) throw new Error('aun sin badge automatico');
      assert.equal(card.querySelector('[data-nac-id="kanban.complete.' + auto.task_key + '"]'), null, 'una tarea automatica no ofrece Completar');
    }, { timeout: 4000 });
  });
});
