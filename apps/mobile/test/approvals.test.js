import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withApp, nacId, findNac, fireEvent, waitFor } from './helpers/harness.js';

// El Gerente decide aprobaciones DESDE EL CELULAR con el contrato correcto del motor
// (decision = approve | reject). Este es el fix que se prometio: antes el celular mandaba
// un rotulo que el servidor no entendia. Aca se prueba de punta a punta contra el motor real.

// Prepara un cambio de receta hasta que quede esperando la aprobacion del Gerente.
async function seedRecipeChange(call) {
  const run = await call('/runs', {
    method: 'POST', profile: 'encargado_fabrica',
    body: { pipeline_slug: 'cambio_receta', context: { recipe_id: 1, new_version: 2 } },
  });
  const rid = run.json.id;
  // editar_receta exige una formula coherente (validate_recipe_edit); viaja en el result del step.
  await call(`/runs/${rid}/tasks/editar_receta/complete`, { method: 'POST', profile: 'encargado_fabrica', body: { result: { proposed_yield: 1, proposed_items: [{ component_product_id: 2, qty: 1 }] } } });
  await call(`/runs/${rid}/tasks/revisar_impacto/complete`, { method: 'POST', profile: 'encargado_fabrica', body: { result: { ok: true } } });
  return rid;
}

test('aprobacion movil: el Gerente APRUEBA y la corrida avanza en el motor', async () => {
  let rid;
  await withApp(
    'gerente_planta',
    async ({ call, system }) => {
      await findNac('view.tasks');
      const inbox = await call('/mobile/inbox', { profile: 'gerente_planta' });
      assert.equal(inbox.json.approvals.length, 1, 'el Gerente ve la aprobacion en su bandeja');
      const ap = inbox.json.approvals[0];

      fireEvent.click(await findNac('tasks.item.approval_' + ap.id));
      await findNac('view.approve');

      fireEvent.change(nacId('approve.reason'), { target: { value: 'cambio ok' } });
      fireEvent.click(nacId('approve.approve'));

      await findNac('view.confirm');

      // Efecto BACKEND: la corrida avanzo a la etapa 'vigente' y la bandeja quedo limpia.
      await waitFor(() => {
        const run = system.store.get('pipeline_runs', rid);
        assert.equal(run.current_stage, 'vigente', 'aprobar activa la nueva version de receta');
      });
      const after = await call('/mobile/inbox', { profile: 'gerente_planta' });
      assert.equal(after.json.approvals.length, 0, 'la bandeja del Gerente queda limpia');
    },
    { setup: async ({ call }) => { rid = await seedRecipeChange(call); } },
  );
});

test('aprobacion movil: el Gerente RECHAZA con motivo y la corrida NO se activa', async () => {
  let rid;
  await withApp(
    'gerente_planta',
    async ({ call, system }) => {
      await findNac('view.tasks');
      const inbox = await call('/mobile/inbox', { profile: 'gerente_planta' });
      const ap = inbox.json.approvals[0];

      fireEvent.click(await findNac('tasks.item.approval_' + ap.id));
      await findNac('view.approve');

      // Rechazar exige motivo: el boton queda habilitado recien al escribirlo.
      fireEvent.change(nacId('approve.reason'), { target: { value: 'no corresponde' } });
      fireEvent.click(nacId('approve.reject'));

      await findNac('view.confirm');

      await waitFor(() => {
        const run = system.store.get('pipeline_runs', rid);
        assert.notEqual(run.current_stage, 'vigente', 'al rechazar, la nueva version NO se activa');
      });
    },
    { setup: async ({ call }) => { rid = await seedRecipeChange(call); } },
  );
});
