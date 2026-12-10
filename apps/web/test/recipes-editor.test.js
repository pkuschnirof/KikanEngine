import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withApp, nacId, findNac, fireEvent, waitFor } from './helpers/harness.js';
import { api } from '../src/api.js';

// Modelo de ejecucion por Cola: los menus son VISORES; la edicion de una receta es una tarea
// del kawa cambio_receta que se ejecuta EXCLUSIVAMENTE desde la Cola (exec_view=recipe_editor).
// Estos tests aseveran las dos caras: (1) el menu Recetas no edita ni propone; (2) la Cola abre
// el editor real, lo ejecuta y el motor avanza la corrida (impacto real en el backend).

test('Recetas es un VISOR: no edita ni propone desde el menu; guia a operar el cambio desde la Cola', async () => {
  await withApp('administrador', async () => {
    await findNac('view.dashboard');
    fireEvent.click(nacId('nav.recetas'));
    await findNac('view.recipes');

    const row = await waitFor(() => {
      const el = document.querySelector('[data-nac-id^="recipes.row."]');
      if (!el) throw new Error('sin recetas aun');
      return el;
    }, { timeout: 3000 });
    fireEvent.click(row);
    await findNac('recipes.viewer');

    // El menu NO ofrece guardar ni proponer, y la formula no es editable.
    assert.equal(nacId('recipes.save_direct'), null, 'el visor no guarda desde el menu');
    assert.equal(nacId('recipes.propose_change'), null, 'el visor no propone desde el menu');
    assert.equal(document.querySelector('[data-nac-id^="recipes.item.qty."]'), null, 'la formula no es editable en el visor');

    // Y guia a ejecutar el cambio desde la Cola.
    await findNac('recipes.change_hint');
  });
});

test('La Cola ejecuta el editor de recetas: editar y marcar hecho mezcla la formula al contexto y avanza el flujo', async () => {
  await withApp('encargado_fabrica', async ({ system }) => {
    await findNac('view.dashboard');

    // Sembramos la corrida como lo hace el launcher: contexto del producto, sin la formula.
    const recs = await api.recipes();
    const rec = recs[0];
    await api.createRun('cambio_receta', {
      recipe_id: rec.id,
      output_product_id: rec.output_product_id,
      new_version: (rec.active_version || rec.version || 1) + 1,
    });

    // A la Cola: el step editar_receta quedo encolado a Fabrica.
    fireEvent.click(nacId('nav.cola'));
    await findNac('view.worklist');
    const open = await waitFor(() => {
      const el = document.querySelector('[data-nac-id^="worklist.open."]');
      if (!el) throw new Error('sin items en la cola aun');
      return el;
    }, { timeout: 3000 });

    // Click en el item = tomarlo y abrir la pantalla EXACTA (el editor de recetas real).
    fireEvent.click(open);
    await findNac('worklist.recipe.editor', document, 4000);

    // Editamos una cantidad a un valor unico y marcamos hecho.
    const qty = await waitFor(() => {
      const el = document.querySelector('[data-nac-id^="worklist.recipe.qty."]');
      if (!el) throw new Error('sin filas de componente en el editor');
      return el;
    }, { timeout: 3000 });
    fireEvent.change(qty, { target: { value: '888' } });
    fireEvent.click(await findNac('worklist.recipe.done'));

    // Impacto real en el backend: la formula editada quedo en el contexto y el flujo avanzo.
    await waitFor(() => {
      const runs = system.store.all('pipeline_runs').filter((r) => r.pipeline_slug === 'cambio_receta');
      const run = runs[runs.length - 1];
      if (!run) throw new Error('sin corrida');
      const ctx = run.context || {};
      if (!(Array.isArray(ctx.proposed_items) && ctx.proposed_items.some((it) => Number(it.qty) === 888))) {
        throw new Error('el motor aun no mezclo la formula editada');
      }
      if (run.current_stage === 'propuesta') throw new Error('el flujo no avanzo desde propuesta');
    }, { timeout: 4000 });
  });
});
