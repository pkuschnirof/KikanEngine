import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withApp, nacId, findNac, fireEvent, waitFor } from './helpers/harness.js';

// El corazon "vivo" de la consola: iniciar y avanzar circuitos desde la UI y que impacte
// el motor real (pipeline_runs / run_tasks / current_stage), no una maqueta.

test('Dashboard: "Iniciar" instancia una corrida REAL en el motor', async () => {
  await withApp('encargado_deposito', async ({ system }) => {
    await findNac('view.dashboard');
    const before = system.store.find('pipeline_runs', (r) => r.pipeline_slug === 'entrada_insumos_deposito').length;

    fireEvent.click(await findNac('dashboard.start.entrada_insumos_deposito'));

    // Efecto backend: se creo el pipeline_run.
    await waitFor(() => {
      const runs = system.store.find('pipeline_runs', (r) => r.pipeline_slug === 'entrada_insumos_deposito');
      assert.equal(runs.length, before + 1, 'se instancio exactamente una corrida');
      assert.equal(runs[runs.length - 1].current_stage, 'recepcion', 'entra en la primera etapa');
    });
    // Efecto DOM: la UI salta al tablero del circuito.
    await findNac('view.kanban');
  });
});

test('Operaciones: "Ejecutar ahora" corre una automatizacion REAL en el motor', async () => {
  await withApp('encargado_deposito', async ({ system }) => {
    await findNac('view.dashboard');
    await findNac('view.dashboard_automations'); // la seccion de automatizaciones se muestra
    const before = system.store.all('sazanami_runs').length;

    fireEvent.click(await findNac('dashboard.saz_run.alerta_stock_bajo'));

    // Efecto backend: se creo y corrio una corrida de sazanami (no una maqueta).
    await waitFor(() => {
      const runs = system.store.all('sazanami_runs');
      assert.equal(runs.length, before + 1, 'se instancio una corrida de automatizacion');
      const last = runs[runs.length - 1];
      assert.equal(last.recipe_slug, 'alerta_stock_bajo');
      assert.ok(['succeeded', 'failed'].includes(last.status), 'corrio inline');
      assert.equal(last.trigger_payload.started_manually, true, 'marca el disparo manual');
    });
    // Efecto DOM: la tarjeta muestra el resultado real (no un "listo" enunciativo).
    await findNac('dashboard.saz_result.alerta_stock_bajo');
  });
});

test('Tablero (visor): NO avanza; muestra el estado; el avance lo hace el workflow', async () => {
  await withApp('encargado_deposito', async ({ system }) => {
    await findNac('view.dashboard');

    // Iniciar una toma de inventario desde el tablero (primera etapa: Congelado / tarea "congelar").
    fireEvent.click(await findNac('dashboard.start.toma_inventario_fisico'));
    await findNac('view.kanban');

    // Localizar la corrida real recien creada.
    let run;
    await waitFor(() => {
      const runs = system.store.find('pipeline_runs', (r) => r.pipeline_slug === 'toma_inventario_fisico');
      assert.equal(runs.length, 1);
      run = runs[0];
      assert.equal(run.current_stage, 'congelado');
    });

    // Abrir la tarjeta: el Tablero muestra el estado inequivoco de la corrida y NO ofrece
    // "Completar" (avanzar de fase es prerrogativa del workflow, no una accion del tablero).
    fireEvent.click(await findNac('kanban.run.' + run.id));
    await findNac('kanban.run_status.' + run.id);
    assert.equal(nacId('kanban.complete.congelar'), null, 'el Tablero es visor: no tiene boton Completar');

    // El avance ocurre por el motor del workflow (lo que dispara la Cola al ejecutar el step).
    await system.kawa.completeTask(run.id, 'congelar', { user: { profile: 'encargado_deposito', roles: [{ location_scope: 'deposito' }] }, result: {} });
    await waitFor(() => {
      const fresh = system.store.get('pipeline_runs', run.id);
      assert.equal(fresh.current_stage, 'conteo', 'al cerrar la etapa Congelado, el motor avanza a Conteo');
    });
    const task = system.store.findOne('run_tasks', (t) => t.run_id === run.id && t.task_key === 'congelar');
    assert.equal(task.status, 'done', 'la tarea quedo asentada como hecha en el backend');
  });
});

test('Tablero: el control por oposicion RECHAZA avanzar una etapa ajena (regla dura del server)', async () => {
  // El Encargado de Fabrica NO puede completar la tarea de deposito "congelar".
  await withApp('encargado_fabrica', async ({ system, base }) => {
    await findNac('view.dashboard');
    // Creamos la corrida por el motor (como si la hubiera iniciado deposito) para llegar a la tarea.
    const created = await fetch(base + '/api/runs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-profile': 'encargado_deposito' },
      body: JSON.stringify({ pipeline_slug: 'toma_inventario_fisico', context: {} }),
    }).then((r) => r.json());

    // Fabrica intenta completar la tarea de deposito -> 403 del servidor (candado real).
    const res = await fetch(base + '/api/runs/' + created.id + '/tasks/congelar/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-profile': 'encargado_fabrica' },
      body: JSON.stringify({ result: {} }),
    });
    assert.equal(res.status, 403, 'oposicion: fabrica no opera en deposito');
    const fresh = system.store.get('pipeline_runs', created.id);
    assert.equal(fresh.current_stage, 'congelado', 'la corrida NO avanzo');
  });
});
