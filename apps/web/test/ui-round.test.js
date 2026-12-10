import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withApp, nacId, findNac, fireEvent, waitFor } from './helpers/harness.js';
import { DEFS_ROOT } from '../../api/src/catalog/loader.js';

// Ronda de UI: selector de operacion en el Tablero, sazanamis incluibles en un kawa
// (accion invoke_sazanami) y el modal de ejecucion en Mi Cola. Cada test asevera el
// impacto real contra el backend en proceso (simetria productor/consumidor).

const LOCKS_FILE = join(DEFS_ROOT, 'guard_locks.json');
function cleanupLocks() { if (existsSync(LOCKS_FILE)) rmSync(LOCKS_FILE); }

const TMP_SLUG = 'zz_web_uiround_test';
const TMP_FILE = join(DEFS_ROOT, 'pipelines', `${TMP_SLUG}.json`);
const SRC_PIPE = join(DEFS_ROOT, 'pipelines', 'lote_fabricacion.json');
function writeTempPipe() {
  const def = JSON.parse(readFileSync(SRC_PIPE, 'utf8'));
  def.slug = TMP_SLUG;
  writeFileSync(TMP_FILE, JSON.stringify(def, null, 2) + '\n', 'utf8');
}
function cleanupTemp() { if (existsSync(TMP_FILE)) rmSync(TMP_FILE); }

// ---------------------------------------------------------------------------
// Punto 1: selector de Operacion en el Tablero cambia el circuito abierto.
// ---------------------------------------------------------------------------
test('Tablero: el selector de Operacion cambia el circuito mostrado sin volver a Operaciones', async () => {
  await withApp('administrador', async () => {
    await findNac('view.dashboard');
    // Abrir el Tablero de un circuito desde Operaciones.
    fireEvent.click(await findNac('dashboard.open.entrada_insumos_deposito'));
    await findNac('view.kanban');

    const sel = await findNac('kanban.op_select');
    assert.equal(sel.value, 'entrada_insumos_deposito', 'el selector refleja el circuito abierto');

    // Cambiar la seleccion -> el Tablero pasa a otro circuito.
    fireEvent.change(sel, { target: { value: 'planificacion_compras' } });
    await waitFor(() => {
      const s = nacId('kanban.op_select');
      assert.ok(s && s.value === 'planificacion_compras', 'el selector cambio de circuito');
    }, { timeout: 4000 });
  });
});

// ---------------------------------------------------------------------------
// Punto 3: la paleta del kawa incluye los sazanamis; agregar uno suma una accion
// invoke_sazanami preconfigurada con su slug (impacto real en el backend).
// ---------------------------------------------------------------------------
test('Diseñador de kawa: incluir un sazanami desde la paleta agrega una accion invoke_sazanami', async () => {
  cleanupLocks();
  writeTempPipe();
  try {
    await withApp('administrador', async ({ base }) => {
      fireEvent.click(await findNac('nav.admin'));
      await findNac('view.admin');
      fireEvent.click(await findNac('admin.tab.kawas'));
      fireEvent.click(await findNac('admin.kawa_design.' + TMP_SLUG));
      await findNac('view.designer.kawa');

      // La automatizacion aparece en la paleta del kawa (antes no estaba).
      const szBtn = await findNac('designer.palette_sz.alerta_stock_bajo');
      fireEvent.click(szBtn);

      fireEvent.click(await findNac('designer.save'));
      await waitFor(async () => {
        const res = await fetch(base + '/api/admin/config/pipelines/' + TMP_SLUG, { headers: { 'x-profile': 'administrador' } });
        const def = await res.json();
        const wa = (def.workflow_actions || []).find((w) => w.action_type === 'invoke_sazanami');
        assert.ok(wa, 'quedo una accion invoke_sazanami en el circuito');
        assert.equal(wa.config_json?.slug, 'alerta_stock_bajo', 'preconfigurada con el slug del sazanami');
      });
    });
  } finally {
    cleanupTemp();
    cleanupLocks();
  }
});

// ---------------------------------------------------------------------------
// Punto A: en Mi Cola, ejecutar una tarea abre el MODAL con el form exacto.
// ---------------------------------------------------------------------------
test('Mi Cola: ejecutar una tarea abre el modal con el form (no panel inline)', async () => {
  await withApp('gerente_planta', async ({ system }) => {
    await findNac('view.dashboard');
    const run = await system.kawa.startRun('planificacion_compras', { context: {} });
    const item = system.store.findOne('work_queue', (w) => w.run_id === run.id && w.origin === 'task' && w.status === 'pending');

    fireEvent.click(nacId('nav.cola'));
    await findNac('view.worklist');

    // Antes de ejecutar no hay modal.
    assert.equal(nacId('worklist.modal'), null, 'sin modal hasta ejecutar');

    fireEvent.click(await findNac('worklist.exec_btn.' + item.id));
    // El modal aparece con la pantalla exacta adentro. revisar_sugerencia es un step de revision
    // (exec_view 'review'): el modal trae la vista de solo lectura con "Confirmar revision".
    await findNac('worklist.modal');
    await waitFor(() => {
      const el = document.querySelector('[data-nac-id^="worklist.review.confirm."]');
      if (!el) throw new Error('sin vista de revision en el modal');
      return el;
    }, { timeout: 4000 });

    // Cerrar el modal lo saca del DOM.
    fireEvent.click(await findNac('worklist.modal_close'));
    await waitFor(() => {
      assert.equal(nacId('worklist.modal'), null, 'el modal se cierra');
    }, { timeout: 4000 });
  });
});
