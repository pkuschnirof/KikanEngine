import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withApp, nacId, findNac, fireEvent, waitFor } from './helpers/harness.js';
import { api } from '../src/api.js';

// Modelo de ejecucion por Cola para los flujos portados: un step manual con campos TIPADOS
// (form.fields) se ejecuta EXCLUSIVAMENTE desde la Cola. Al hacer click se toma y se abre la
// pantalla generica (TaskFormPanel) que rinde el form EXACTO; al marcar hecho el motor valida,
// mezcla el payload al contexto y avanza. Aseverado contra el backend real (impacto).
test('La Cola ejecuta el form tipado de planificar_lote: capturar los campos y marcar hecho avanza el flujo', async () => {
  await withApp('encargado_fabrica', async ({ system }) => {
    await findNac('view.dashboard');

    // Arranca la corrida como desde Operaciones: contexto vacio (los datos se capturan en la Cola).
    await api.createRun('lote_fabricacion', {});
    const prods = system.store.all('products');
    const insumo = prods[0].id;
    const pt = (prods[1] || prods[0]).id;

    fireEvent.click(nacId('nav.cola'));
    await findNac('view.worklist');
    const open = await waitFor(() => {
      const el = document.querySelector('[data-nac-id^="worklist.open."]');
      if (!el) throw new Error('sin items en la cola aun');
      return el;
    }, { timeout: 3000 });

    // Click = tomar + abrir la pantalla EXACTA (form tipado).
    fireEvent.click(open);
    const panel = await waitFor(() => {
      const el = document.querySelector('[data-nac-id^="worklist.taskform."]');
      if (!el) throw new Error('sin panel de form tipado');
      return el;
    }, { timeout: 4000 });

    // Los selects de producto cargan sus opciones del backend (source=products).
    const prodSelect = await waitFor(() => {
      const el = panel.querySelector('[data-nac-id$=".product_id"]');
      if (!el || el.querySelectorAll('option').length < 2) throw new Error('sin opciones de producto aun');
      return el;
    }, { timeout: 4000 });

    const set = (suffix, value) => {
      const el = panel.querySelector(`[data-nac-id$=".${suffix}"]`);
      assert.ok(el, `el campo ${suffix} se renderiza`);
      fireEvent.change(el, { target: { value: String(value) } });
    };
    set('lot_id', 'L-UI-1');
    fireEvent.change(prodSelect, { target: { value: String(insumo) } });
    set('qty_insumo', 20);
    set('pt_product_id', pt);
    set('pt_qty', 50);

    const doneBtn = await waitFor(() => {
      const el = panel.querySelector('[data-nac-id^="worklist.complete."]');
      if (!el || el.getAttribute('data-nac-state') === 'disabled') throw new Error('boton hecho aun deshabilitado');
      return el;
    }, { timeout: 3000 });
    fireEvent.click(doneBtn);

    // Impacto real: el contexto capturo la planificacion y el flujo avanzo a insumos_pedidos.
    await waitFor(() => {
      const runs = system.store.all('pipeline_runs').filter((r) => r.pipeline_slug === 'lote_fabricacion');
      const run = runs[runs.length - 1];
      if (!run) throw new Error('sin corrida');
      if (run.context?.lot_id !== 'L-UI-1') throw new Error('el lote aun no quedo en el contexto');
      if (run.current_stage !== 'insumos_pedidos') throw new Error('el flujo no avanzo');
    }, { timeout: 4000 });
  });
});

// Step de REVISION (exec_view 'review'): al abrirlo desde la Cola NO aparece el modal generico
// "no requiere datos, marca hecho" sino la vista de solo lectura (review_view) con los bloques que
// el backend arma; "Confirmar revision" cierra el step y avanza el flujo. Aseverado con impacto real.
test('La Cola abre la vista de revision de la sugerencia de compra y confirmar avanza el flujo', async () => {
  await withApp('gerente_planta', async ({ system }) => {
    await findNac('view.dashboard');

    // Arranca planificacion: calcula la sugerencia (on_enter) y encola revisar_sugerencia.
    await api.createRun('planificacion_compras', {});

    fireEvent.click(nacId('nav.cola'));
    await findNac('view.worklist');
    const open = await waitFor(() => {
      const el = document.querySelector('[data-nac-id^="worklist.open."]');
      if (!el) throw new Error('sin items en la cola aun');
      return el;
    }, { timeout: 3000 });

    // Click = tomar + abrir la vista de REVISION (no el form generico).
    fireEvent.click(open);
    const panel = await waitFor(() => {
      const el = document.querySelector('[data-nac-id^="worklist.review."]');
      if (!el) throw new Error('sin panel de revision');
      return el;
    }, { timeout: 4000 });

    // La vista carga los bloques del review_view y habilita "Confirmar revision".
    const confirm = await waitFor(() => {
      const el = panel.querySelector('[data-nac-id^="worklist.review.confirm."]');
      if (!el || el.getAttribute('data-nac-state') === 'disabled') throw new Error('confirmar aun deshabilitado');
      return el;
    }, { timeout: 4000 });
    // Es de SOLO LECTURA: no hay campos de entrada tipados en el panel de revision.
    assert.equal(panel.querySelectorAll('[data-nac-id^="worklist.field."]').length, 0);

    fireEvent.click(confirm);

    // Impacto real: el flujo avanzo a 'emitido' (la revision cerro el step).
    await waitFor(() => {
      const runs = system.store.all('pipeline_runs').filter((r) => r.pipeline_slug === 'planificacion_compras');
      const run = runs[runs.length - 1];
      if (!run) throw new Error('sin corrida');
      if (run.current_stage !== 'emitido') throw new Error('el flujo no avanzo a emitido');
    }, { timeout: 4000 });
  });
});
