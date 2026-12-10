import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withApp, nacId, findNac, fireEvent, waitFor } from './helpers/harness.js';
import { DEFS_ROOT } from '../../api/src/catalog/loader.js';

// Diseñador visual + Danger Zone desde la UI (NAC-3), aseverando impacto real en backend.
// El candado vive en el server; la pantalla lo refleja y lo respeta.

const LOCKS_FILE = join(DEFS_ROOT, 'guard_locks.json');
function cleanupLocks() { if (existsSync(LOCKS_FILE)) rmSync(LOCKS_FILE); }

// Kawa temporal para las pruebas que GUARDAN estructura: el writer persiste al archivo
// de origen, asi que operamos sobre una copia con slug propio para no pisar los circuitos
// reales (ni chocar con api/test/designer.test.js, que usa otro slug).
const WEB_TMP_SLUG = 'zz_web_designer_test';
const WEB_TMP_FILE = join(DEFS_ROOT, 'pipelines', `${WEB_TMP_SLUG}.json`);
const SRC_PIPE = join(DEFS_ROOT, 'pipelines', 'lote_fabricacion.json');
function writeTempPipe() {
  const def = JSON.parse(readFileSync(SRC_PIPE, 'utf8'));
  def.slug = WEB_TMP_SLUG;
  writeFileSync(WEB_TMP_FILE, JSON.stringify(def, null, 2) + '\n', 'utf8');
}
function cleanupTemp() { if (existsSync(WEB_TMP_FILE)) rmSync(WEB_TMP_FILE); }
async function fetchPipe(base) {
  const res = await fetch(base + '/api/admin/config/pipelines/' + WEB_TMP_SLUG, { headers: { 'x-profile': 'administrador' } });
  return res.json();
}
async function openTempDesigner() {
  fireEvent.click(await findNac('nav.admin'));
  await findNac('view.admin');
  fireEvent.click(await findNac('admin.tab.kawas'));
  fireEvent.click(await findNac('admin.kawa_design.' + WEB_TMP_SLUG));
  await findNac('view.designer.kawa');
}

test('Diseñador de kawa: una guarda candado se muestra con 🔒 y no se puede quitar desde el lienzo', async () => {
  cleanupLocks();
  await withApp('administrador', async () => {
    fireEvent.click(await findNac('nav.admin'));
    await findNac('view.admin');
    fireEvent.click(await findNac('admin.tab.kawas'));

    // Abrir el diseñador del lote de fabricacion.
    fireEvent.click(await findNac('admin.kawa_design.lote_fabricacion'));
    await findNac('view.designer.kawa');

    // La tarea entregar_insumos lleva la guarda opposition, que es candado -> se pinta con 🔒.
    const chip = await findNac('designer.guard.entregar_insumos.opposition');
    assert.ok(chip.textContent.includes('🔒'), 'la guarda candado se muestra con el simbolo de candado');

    // Seleccionar el nodo de la tarea para abrir el inspector.
    fireEvent.click(await findNac('designer.node.t_entregar_insumos'));
    const removeBtn = await findNac('designer.guard_remove.entregar_insumos.opposition');
    assert.equal(removeBtn.getAttribute('data-nac-state'), 'readonly', 'el boton de quitar esta marcado readonly (candado)');

    // Intentar quitarla NO la remueve (el candado gana): la guarda sigue presente.
    fireEvent.click(removeBtn);
    await new Promise((r) => setTimeout(r, 30));
    assert.ok(nacId('designer.guard_remove.entregar_insumos.opposition'), 'la guarda sigue en el nodo tras el intento');
  });
  cleanupLocks();
});

test('Danger Zone: deshabilitar un candado desde la UI impacta el backend, y reponerlo lo revierte', async () => {
  cleanupLocks();
  await withApp('administrador', async ({ base }) => {
    const guardLocksState = async () => {
      const res = await fetch(base + '/api/admin/config/guard-locks', { headers: { 'x-profile': 'administrador' } });
      const j = await res.json();
      return j.guards.find((g) => g.name === 'opposition');
    };

    fireEvent.click(await findNac('nav.admin'));
    await findNac('view.admin');
    fireEvent.click(await findNac('admin.tab.dangerzone'));
    await findNac('view.dangerzone');

    // Precondicion: el candado esta puesto en el backend.
    assert.equal((await guardLocksState()).locked, true);

    // Deshabilitar: pide confirmacion y recien ahi impacta.
    fireEvent.click(await findNac('dangerzone.disable.opposition'));
    fireEvent.click(await findNac('dangerzone.confirm.opposition'));

    await waitFor(async () => {
      const g = await guardLocksState();
      assert.equal(g.locked, false, 'el backend refleja el candado deshabilitado');
    });

    // Reponer el candado desde la UI.
    fireEvent.click(await findNac('dangerzone.enable.opposition'));
    await waitFor(async () => {
      const g = await guardLocksState();
      assert.equal(g.locked, true, 'el backend refleja el candado repuesto');
    });
  });
  cleanupLocks();
});

test('Diseñador: agregar una etapa desde el lienzo y guardar la persiste en el backend', async () => {
  cleanupLocks();
  writeTempPipe();
  try {
    await withApp('administrador', async ({ base }) => {
      await openTempDesigner();

      // Alta de etapa desde la columna "Nueva etapa" del propio lienzo.
      fireEvent.change(await findNac('designer.stage_add_slug'), { target: { value: 'control_calidad' } });
      fireEvent.change(await findNac('designer.stage_add_name'), { target: { value: 'Control de calidad' } });
      fireEvent.click(await findNac('designer.stage_add'));

      // La etapa nueva aparece en el lienzo.
      await findNac('designer.stage.control_calidad');

      // Guardar estructura -> impacta el backend.
      fireEvent.click(await findNac('designer.save'));
      await waitFor(async () => {
        const def = await fetchPipe(base);
        assert.ok(def.stages.some((s) => s.slug === 'control_calidad'), 'la etapa nueva quedo en el backend');
      });
    });
  } finally {
    cleanupTemp();
    cleanupLocks();
  }
});

test('Diseñador: reordenar una etapa (bajar) y guardar cambia el orden en el backend', async () => {
  cleanupLocks();
  writeTempPipe();
  try {
    await withApp('administrador', async ({ base }) => {
      // Orden inicial segun el backend.
      const before = (await fetchPipe(base)).stages.slice().sort((a, b) => a.sort_order - b.sort_order);
      const first = before[0].slug;
      const second = before[1].slug;

      await openTempDesigner();

      // Bajar la primera etapa: pasa a segundo lugar.
      fireEvent.click(await findNac('designer.stage_down.' + first));
      fireEvent.click(await findNac('designer.save'));

      await waitFor(async () => {
        const after = (await fetchPipe(base)).stages.slice().sort((a, b) => a.sort_order - b.sort_order);
        assert.equal(after[0].slug, second, 'la segunda etapa paso a ser la primera');
        assert.equal(after[1].slug, first, 'la primera etapa bajo al segundo lugar');
      });
    });
  } finally {
    cleanupTemp();
    cleanupLocks();
  }
});

test('Diseñador: el inspector muestra el formulario REAL de la accion + la paleta marca huecas', async () => {
  cleanupLocks();
  writeTempPipe();
  try {
    await withApp('administrador', async () => {
      await openTempDesigner();

      // Seleccionar el primer nodo de accion (plugin transfer_stock_w2w en insumos_pedidos).
      fireEvent.click(await findNac('designer.node.w_0'));

      // El inspector deja de mostrar schema={} y renderiza los campos del contrato real
      // (config_schema_json del catalogo, cargado por binding del plugin).
      const pid = await findNac('designer.field.product_id');
      assert.ok(pid, 'el inspector renderiza el campo product_id del contrato real');
      assert.ok(await findNac('designer.field.qty'), 'y el campo qty');

      // La paleta marca las acciones sin implementar (cascaron) como readonly.
      const hollow = await findNac('designer.palette.recall_initiate');
      assert.equal(hollow.getAttribute('data-nac-state'), 'readonly', 'una accion hueca se marca sin implementar');

      // Una implementada NO queda readonly.
      const impl = await findNac('designer.palette.receive_goods');
      assert.notEqual(impl.getAttribute('data-nac-state'), 'readonly', 'una accion implementada queda operable');
    });
  } finally {
    cleanupTemp();
    cleanupLocks();
  }
});

test('Diseñador: quitar una etapa con regla candado se bloquea desde el lienzo (no la quita)', async () => {
  cleanupLocks();
  writeTempPipe();
  try {
    await withApp('administrador', async ({ base }) => {
      await openTempDesigner();

      // insumos_pedidos contiene entregar_insumos (opposition candado) -> el boton de quitar
      // queda marcado readonly y el click no la remueve.
      const rm = await findNac('designer.stage_remove.insumos_pedidos');
      assert.equal(rm.getAttribute('data-nac-state'), 'readonly', 'la etapa con guarda candado no se puede quitar');
      fireEvent.click(rm);
      await new Promise((r) => setTimeout(r, 30));
      assert.ok(nacId('designer.stage.insumos_pedidos'), 'la etapa sigue en el lienzo tras el intento');

      // El backend tampoco fue tocado: la etapa sigue existiendo.
      const def = await fetchPipe(base);
      assert.ok(def.stages.some((s) => s.slug === 'insumos_pedidos'), 'la etapa sigue en el backend');
    });
  } finally {
    cleanupTemp();
    cleanupLocks();
  }
});
