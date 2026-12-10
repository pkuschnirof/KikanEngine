import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withApp, nacId, findNac, fireEvent, waitFor } from './helpers/harness.js';

// Aprobaciones EN LA COLA: ya no hay menu Aprobaciones. El Gerente decide desde "Mi cola"
// (unica superficie de ejecucion). Un item de aprobacion trae boton "Revisar" que abre el
// modal con la decision (approve/reject) + el contexto que arma el plugin approval_view.
// Sembramos una corrida real + una solicitud de aprobacion pendiente (como la que crea el
// kawa al llegar a la etapa de mermas), sin cascada de plugins (tarea dummy que bloquea el
// avance) para aislar la DECISION.
function seedPendingApproval(system) {
  const run = system.store.insert('pipeline_runs', {
    pipeline_slug: 'toma_inventario_fisico',
    current_stage: 'aprobacion',
    run_status: 'active',
    context: { waste_pct: 8.2, tolerance_pct: 5, product_code: 'FRASCO-500' },
    created_at: new Date().toISOString(),
  });
  // Tarea requerida pendiente en la etapa: evita que aprobar dispare el avance/plugins.
  system.store.insert('run_tasks', {
    run_id: run.id, stage_slug: 'aprobacion', task_key: 'dummy_hold', required: true, status: 'pending',
  });
  const appr = system.store.insert('approval_requests', {
    run_id: run.id, status: 'pending', template_slug: 'aprobacion_mermas',
    approvers_profile: 'gerente_planta', task_key: 'aprobar_mermas', created_at: new Date().toISOString(),
  });
  return { run, appr };
}

test('Aprobaciones (Cola): aprobar desde Mi cola marca la solicitud como aprobada en el motor', async () => {
  await withApp('gerente_planta', async ({ system }) => {
    const { appr } = seedPendingApproval(system);
    await findNac('view.dashboard');

    fireEvent.click(nacId('nav.cola'));
    await findNac('view.worklist');

    // El item de aprobacion trae "Revisar": abre el modal de decision.
    fireEvent.click(await findNac('worklist.exec_btn.' + appr.id));
    const approveBtn = await findNac('worklist.approve.' + appr.id);
    fireEvent.click(approveBtn);

    await waitFor(() => {
      const fresh = system.store.get('approval_requests', appr.id);
      assert.equal(fresh.status, 'approved', 'la decision quedo persistida en el backend');
    });
  });
});

test('Aprobaciones: el detalle muestra el contexto que arma el plugin approval_view (receta vigente vs propuesta + motivo)', async () => {
  await withApp('gerente_planta', async ({ system }) => {
    const recipe = system.store.all('recipes')[0];
    assert.ok(recipe, 'el seed trae una receta');
    const curItems = system.store.find('recipe_items', (it) => Number(it.recipe_id) === Number(recipe.id));
    const proposed_items = curItems.map((it, idx) => ({ component_product_id: it.component_product_id, qty: Number(it.qty) + (idx === 0 ? 9 : 0), uom: it.uom || 'u' }));
    const run = system.store.insert('pipeline_runs', {
      pipeline_slug: 'cambio_receta', current_stage: 'aprobacion', run_status: 'active',
      context: { output_product_id: recipe.output_product_id, recipe_id: recipe.id, new_version: 2, proposed_items, proposed_reason: 'Optimizacion de rinde (test)' },
      created_at: new Date().toISOString(),
    });
    system.store.insert('run_tasks', { run_id: run.id, stage_slug: 'aprobacion', task_key: 'dummy_hold', required: true, status: 'pending' });
    const appr = system.store.insert('approval_requests', {
      run_id: run.id, status: 'pending', template_slug: 'aprobacion_cambio_receta',
      approval_view: 'recipe_change', approvers_profile: 'gerente_planta', task_key: 'aprobar_cambio', created_at: new Date().toISOString(),
    });

    await findNac('view.dashboard');
    fireEvent.click(nacId('nav.cola'));
    await findNac('view.worklist');

    // Abrir el item de aprobacion (Revisar) monta el modal con ApprovalContext.
    fireEvent.click(await findNac('worklist.exec_btn.' + appr.id));
    // El renderer generico pide /approvals/:id/context y dibuja los bloques.
    await findNac('approvalctx.' + appr.id);
    await waitFor(() => {
      const txt = document.body.textContent || '';
      assert.ok(/Receta vigente/.test(txt), 'muestra la receta vigente');
      assert.ok(/Cambio propuesto/.test(txt), 'muestra el cambio propuesto');
      assert.ok(/Optimizacion de rinde \(test\)/.test(txt), 'muestra el motivo del cambio');
    });
  });
});

test('Aprobaciones (Cola): rechazar deja la corrida en espera (on_hold) en el motor', async () => {
  await withApp('gerente_planta', async ({ system }) => {
    const { run, appr } = seedPendingApproval(system);
    await findNac('view.dashboard');
    fireEvent.click(nacId('nav.cola'));
    await findNac('view.worklist');

    fireEvent.click(await findNac('worklist.exec_btn.' + appr.id));
    fireEvent.click(await findNac('worklist.reject.' + appr.id));

    await waitFor(() => {
      assert.equal(system.store.get('approval_requests', appr.id).status, 'rejected');
      assert.equal(system.store.get('pipeline_runs', run.id).run_status, 'on_hold', 'un rechazo pausa la corrida');
    });
  });
});
