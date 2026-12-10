import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withApp, nacId, findNac, fireEvent, waitFor } from './helpers/harness.js';

// "Mi cola de trabajo": la cola unificada por perfil. Validamos que lo que se pinta viene
// del motor real (work_queue) y que operar un item impacta el backend (simetria P/C).
//
// Caso real: al iniciar 'planificacion_compras', el motor avanza a la etapa 'revision' y
// encola el step manual de escritorio 'revisar_sugerencia' para el Gerente de Planta.

test('Cola: click en la tarea la instancia (toma) y abre la vista de revision; confirmarla avanza la corrida', async () => {
  await withApp('gerente_planta', async ({ system }) => {
    await findNac('view.dashboard');

    // El motor encola el step manual de escritorio al materializar la etapa 'revision'.
    const run = await system.kawa.startRun('planificacion_compras', { context: {} });
    const item = system.store.findOne('work_queue', (w) => w.run_id === run.id && w.origin === 'task' && w.status === 'pending');
    assert.ok(item, 'el orquestador encolo el step manual en la cola del gerente');
    assert.equal(item.surface, 'desktop', 'el step de revision se opera en escritorio');

    // La consola lo muestra en la cola del perfil.
    fireEvent.click(nacId('nav.cola'));
    await findNac('view.worklist');
    const open = await findNac('worklist.open.' + item.id);

    // Un SOLO click sobre la tarea instancia su ejecucion: como esta libre, la TOMA
    // (claim) automaticamente y abre la pantalla EXACTA -- sin el paso intermedio de "Tomar".
    fireEvent.click(open);
    await waitFor(() => {
      const w = system.store.get('work_queue', item.id);
      assert.ok(w.claimed_by != null, 'el click adjudico la tarea (instancio la ejecucion) sin un segundo boton');
    }, { timeout: 4000 });
    // revisar_sugerencia es un step de revision (exec_view 'review'): abre la vista de solo
    // lectura con "Confirmar revision", no el form generico. NO hubo que tocar "Tomar tarea".
    const done = await waitFor(() => {
      const el = document.querySelector('[data-nac-id^="worklist.review.confirm."]');
      if (!el || el.getAttribute('data-nac-state') === 'disabled') throw new Error('confirmar aun deshabilitado');
      return el;
    }, { timeout: 4000 });
    assert.equal(nacId('worklist.claim.' + item.id), null, 'no queda el paso intermedio de tomar: el click ya instancio');

    // Confirmar la revision cierra el item en el motor y avanza la corrida a la etapa final (won).
    fireEvent.click(done);
    await waitFor(() => {
      const w = system.store.get('work_queue', item.id);
      assert.equal(w.status, 'done', 'el item quedo cerrado en el backend');
      const r = system.store.get('pipeline_runs', run.id);
      assert.equal(r.run_status, 'completed', 'la corrida avanzo a la etapa final');
    }, { timeout: 4000 });
  });
});

test('Cola: cada tarea pendiente tiene una burbuja "Ejecutar" que instancia su ejecucion', async () => {
  await withApp('gerente_planta', async ({ system }) => {
    await findNac('view.dashboard');
    const run = await system.kawa.startRun('planificacion_compras', { context: {} });
    const item = system.store.findOne('work_queue', (w) => w.run_id === run.id && w.origin === 'task' && w.status === 'pending');

    fireEvent.click(nacId('nav.cola'));
    await findNac('view.worklist');

    // La burbuja explicita "Ejecutar" existe en la fila (no hay que adivinar donde hacer click).
    const execBtn = await findNac('worklist.exec_btn.' + item.id);
    assert.ok(execBtn.textContent.includes('Ejecutar'), 'la burbuja dice Ejecutar');

    // Tocarla instancia la ejecucion: toma la tarea y abre la pantalla exacta (revision).
    fireEvent.click(execBtn);
    await waitFor(() => {
      const w = system.store.get('work_queue', item.id);
      assert.ok(w.claimed_by != null, 'la burbuja Ejecutar adjudico la tarea');
    }, { timeout: 4000 });
    await waitFor(() => {
      const el = document.querySelector('[data-nac-id^="worklist.review.confirm."]');
      if (!el) throw new Error('sin vista de revision');
      return el;
    }, { timeout: 4000 });
  });
});

test('Cola (admin): en "Todas las colas" cada tarea trae boton Ejecutar y toma trabajo de OTRO perfil', async () => {
  await withApp('administrador', async ({ system }) => {
    await findNac('view.dashboard');
    // Un step de OTRO perfil (deposito) queda encolado por el motor.
    const run = await system.kawa.startRun('entrada_insumos_deposito', { context: {} });
    const item = system.store.findOne('work_queue', (w) => w.run_id === run.id && w.origin === 'task' && w.status === 'pending' && w.assigned_profile === 'encargado_deposito');
    assert.ok(item, 'hay un step encolado al perfil deposito');

    fireEvent.click(nacId('nav.cola'));
    await findNac('view.worklist');
    // El admin cambia a la vista de TODAS las colas (supervision transversal).
    fireEvent.click(await findNac('worklist.scope.all'));

    // La tarea de deposito trae el boton Ejecutar aunque no sea del perfil del admin.
    const exec = await findNac('worklist.groupexec.' + item.id);
    assert.ok(exec.textContent.includes('Ejecutar'), 'la tarea de otro perfil tiene boton Ejecutar');

    // Tocarlo la toma (bypass de oposicion del super-rol): impacta el backend.
    fireEvent.click(exec);
    await waitFor(() => {
      const w = system.store.get('work_queue', item.id);
      assert.ok(w.claimed_by != null, 'el admin adjudico una tarea de otro perfil desde Todas las colas');
    }, { timeout: 4000 });
  });
});

test('Cola: una tarea tomada por OTRO se ve bloqueada (no aparece "Marcar hecho")', async () => {
  await withApp('gerente_planta', async ({ system }) => {
    await findNac('view.dashboard');
    const run = await system.kawa.startRun('planificacion_compras', { context: {} });
    const item = system.store.findOne('work_queue', (w) => w.run_id === run.id && w.origin === 'task' && w.status === 'pending');
    // Otro usuario ya la tomo (el primero manda): la marcamos adjudicada a otra identidad.
    system.store.update('work_queue', item.id, { claimed_by: 'otro_gerente', claimed_by_label: 'Otro Gerente', claimed_at: new Date().toISOString() });

    fireEvent.click(nacId('nav.cola'));
    await findNac('view.worklist');
    // El header muestra que la tomo otro.
    await findNac('worklist.claim.other.' + item.id);
    // Al abrirla, se ve el bloqueo y NO hay boton de completar ni de tomar.
    fireEvent.click(await findNac('worklist.open.' + item.id));
    await findNac('worklist.locked.' + item.id);
    assert.equal(nacId('worklist.complete.' + item.id), null, 'no puede completar lo que tomo otro');
    assert.equal(nacId('worklist.claim.' + item.id), null, 'no puede tomar lo que ya tiene otro');
  });
});

test('Cola: el filtro por superficie separa lo de escritorio de lo de celular', async () => {
  await withApp('gerente_planta', async ({ system }) => {
    await findNac('view.dashboard');
    const run = await system.kawa.startRun('planificacion_compras', { context: {} });
    const item = system.store.findOne('work_queue', (w) => w.run_id === run.id && w.origin === 'task' && w.status === 'pending');

    fireEvent.click(nacId('nav.cola'));
    await findNac('view.worklist');
    // En 'Todas' el step de escritorio aparece.
    await findNac('worklist.open.' + item.id);

    // Al filtrar a 'Celular', el gerente no tiene steps de celular: la cola queda vacia y el
    // step de escritorio deja de mostrarse (targeting de dispositivo).
    fireEvent.click(nacId('worklist.surface.mobile'));
    await findNac('worklist.empty');
    assert.equal(nacId('worklist.open.' + item.id), null, 'el step de escritorio no aparece en la vista de celular');
  });
});
