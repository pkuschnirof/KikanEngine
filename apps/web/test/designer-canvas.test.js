import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withApp, nacId, findNac, fireEvent, waitFor } from './helpers/harness.js';
import { DEFS_ROOT } from '../../api/src/catalog/loader.js';

// P3 (Crear Kawa desde cero) + P4 (lienzo libre estilo n8n), dirigidos por NAC-3 y
// aseverando impacto real en el backend. Cada test limpia los archivos que crea en
// definitions/ para no ensuciar el catalogo real (el loader lee ese dir en cada boot).

const LOCKS_FILE = join(DEFS_ROOT, 'guard_locks.json');
function cleanupLocks() { if (existsSync(LOCKS_FILE)) rmSync(LOCKS_FILE); }

// --- Kawa temporal (copia de lote_fabricacion) para las pruebas de lienzo -----------
const TMP_SLUG = 'zz_web_canvas_test';
const TMP_FILE = join(DEFS_ROOT, 'pipelines', `${TMP_SLUG}.json`);
const SRC_PIPE = join(DEFS_ROOT, 'pipelines', 'lote_fabricacion.json');
function writeTempPipe() {
  const def = JSON.parse(readFileSync(SRC_PIPE, 'utf8'));
  def.slug = TMP_SLUG;
  writeFileSync(TMP_FILE, JSON.stringify(def, null, 2) + '\n', 'utf8');
}
function cleanupTemp() { if (existsSync(TMP_FILE)) rmSync(TMP_FILE); }
async function fetchPipe(base) {
  const res = await fetch(base + '/api/admin/config/pipelines/' + TMP_SLUG, { headers: { 'x-profile': 'administrador' } });
  return res.json();
}
async function openTempDesigner() {
  fireEvent.click(await findNac('nav.admin'));
  await findNac('view.admin');
  fireEvent.click(await findNac('admin.tab.kawas'));
  fireEvent.click(await findNac('admin.kawa_design.' + TMP_SLUG));
  await findNac('view.designer.kawa');
}

// --- Sazanami temporal con 2 pasos marcados A/B para probar el cableado --------------
const SZ_SLUG = 'zz_web_sazanami_canvas_test';
const SZ_FILE = join(DEFS_ROOT, 'sazanami', `${SZ_SLUG}.json`);
function writeTempSaz() {
  const def = {
    slug: SZ_SLUG,
    name_i18n: { es: 'Test lienzo sazanami' },
    trigger_type: 'manual',
    trigger_config_json: {},
    chain_json: [
      { action_type: 'notify', config_template: { channel: 'inbox', marker: 'A' }, on_failure: 'continue' },
      { action_type: 'notify', config_template: { channel: 'inbox', marker: 'B' }, on_failure: 'continue' },
    ],
    version: 1,
    active: true,
  };
  writeFileSync(SZ_FILE, JSON.stringify(def, null, 2) + '\n', 'utf8');
}
function cleanupSaz() { if (existsSync(SZ_FILE)) rmSync(SZ_FILE); }
async function openSazDesigner() {
  fireEvent.click(await findNac('nav.admin'));
  await findNac('view.admin');
  fireEvent.click(await findNac('admin.tab.sazanamis'));
  fireEvent.click(await findNac('admin.sazanami_design.' + SZ_SLUG));
  await findNac('view.designer.sazanami');
}

// ---------------------------------------------------------------------------
// P3: Crear Kawa desde cero
// ---------------------------------------------------------------------------
const NEW_SLUG = 'zz_web_crear_kawa_test';
const NEW_FILE = join(DEFS_ROOT, 'pipelines', `${NEW_SLUG}.json`);
function cleanupNew() { if (existsSync(NEW_FILE)) rmSync(NEW_FILE); }

test('Crear Kawa: el alta desde la consola crea el circuito en el backend y abre el diseñador', async () => {
  cleanupNew();
  try {
    await withApp('administrador', async ({ base }) => {
      fireEvent.click(await findNac('nav.admin'));
      await findNac('view.admin');
      fireEvent.click(await findNac('admin.tab.kawas'));

      // Abrir el formulario de alta y cargar nombre + slug propio.
      fireEvent.click(await findNac('admin.kawa_new'));
      fireEvent.change(await findNac('admin.kawa_new_name'), { target: { value: 'Control de calidad de lote' } });
      fireEvent.change(await findNac('admin.kawa_new_slug'), { target: { value: NEW_SLUG } });
      fireEvent.click(await findNac('admin.kawa_new_submit'));

      // Se abre el diseñador del kawa recien creado.
      await findNac('view.designer.kawa');

      // Backend: el kawa existe con una estructura minima valida (etapa activa + terminal).
      await waitFor(async () => {
        const res = await fetch(base + '/api/admin/config/pipelines/' + NEW_SLUG, { headers: { 'x-profile': 'administrador' } });
        assert.equal(res.status, 200, 'el pipeline nuevo responde 200');
        const def = await res.json();
        assert.equal(def.slug, NEW_SLUG);
        assert.ok((def.stages || []).length >= 2, 'nace con al menos dos etapas');
        assert.ok((def.tasks || []).length === 0, 'nace sin tareas');
      });
    });
  } finally {
    cleanupNew();
  }
});

test('Crear Kawa: un no-administrador no puede crear circuitos (candado en el server)', async () => {
  cleanupNew();
  try {
    await withApp('encargado_deposito', async ({ base }) => {
      const res = await fetch(base + '/api/admin/config/pipelines', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-profile': 'encargado_deposito' },
        body: JSON.stringify({ slug: NEW_SLUG, name: 'Intento no autorizado' }),
      });
      assert.ok(res.status === 401 || res.status === 403, 'el server niega el alta a un no-admin');
      assert.ok(!existsSync(NEW_FILE), 'no se escribio ningun archivo de kawa');
    });
  } finally {
    cleanupNew();
  }
});

// ---------------------------------------------------------------------------
// P4: Lienzo libre estilo n8n
// ---------------------------------------------------------------------------
test('Lienzo del kawa: arrastrar un nodo guarda su posicion (ui_layout) en el backend', async () => {
  cleanupLocks();
  writeTempPipe();
  try {
    await withApp('administrador', async ({ base }) => {
      await openTempDesigner();

      // Cambiar a la vista de lienzo libre.
      fireEvent.click(await findNac('designer.view_canvas'));

      const firstStage = (await fetchPipe(base)).stages.slice().sort((a, b) => a.sort_order - b.sort_order)[0].slug;
      const nodeId = 'designer.canvas_node.stage:' + firstStage;
      const node = await findNac(nodeId);

      // Arrastrar el nodo (drag HTML5 con coordenadas): onMove -> ui_layout.
      fireEvent.dragStart(node, { clientX: 100, clientY: 60 });
      fireEvent.dragEnd(node, { clientX: 280, clientY: 190 });

      // Guardar estructura persiste el layout.
      fireEvent.click(await findNac('designer.save'));
      await waitFor(async () => {
        const def = await fetchPipe(base);
        const pos = def.ui_layout && def.ui_layout['stage:' + firstStage];
        assert.ok(pos, 'la posicion del nodo quedo en ui_layout');
        assert.ok(Number.isFinite(pos.x) && Number.isFinite(pos.y), 'con coordenadas numericas');
      });
    });
  } finally {
    cleanupTemp();
    cleanupLocks();
  }
});

test('Lienzo del kawa: los conectores muestran las etapas encadenadas (E -> E)', async () => {
  cleanupLocks();
  writeTempPipe();
  try {
    await withApp('administrador', async ({ base }) => {
      await openTempDesigner();
      fireEvent.click(await findNac('designer.view_canvas'));

      const stages = (await fetchPipe(base)).stages.slice().sort((a, b) => a.sort_order - b.sort_order);
      // Cada etapa es un nodo del lienzo.
      for (const st of stages) {
        assert.ok(await findNac('designer.canvas_node.stage:' + st.slug), 'la etapa ' + st.slug + ' es un nodo del lienzo');
      }
      // Hay conectores dibujados (al menos N-1 aristas entre etapas + las de contencion).
      const canvas = await findNac('designer.flow_canvas');
      const edges = canvas.querySelectorAll('path.flow-edge');
      assert.ok(edges.length >= stages.length - 1, 'se dibujan los conectores del flujo');
    });
  } finally {
    cleanupTemp();
    cleanupLocks();
  }
});

test('Lienzo del sazanami: cablear salida->entrada reordena la cadena en el backend', async () => {
  writeTempSaz();
  try {
    await withApp('administrador', async ({ base }) => {
      await openSazDesigner();

      // Nodos: trigger + step:0 (A) + step:1 (B).
      await findNac('designer.canvas_node.trigger');
      await findNac('designer.canvas_node.step:0');
      await findNac('designer.canvas_node.step:1');

      // Cablear la salida de step:1 (B) hacia la entrada de step:0 (A):
      // "A corre despues de B" -> la cadena queda [B, A].
      fireEvent.click(await findNac('designer.port_out.step:1'));
      fireEvent.click(await findNac('designer.port_in.step:0'));

      fireEvent.click(await findNac('designer.save'));
      await waitFor(async () => {
        const res = await fetch(base + '/api/admin/config/sazanami/' + SZ_SLUG, { headers: { 'x-profile': 'administrador' } });
        const def = await res.json();
        assert.equal(def.chain_json[0].config_template.marker, 'B', 'el paso B quedo primero tras el cableado');
        assert.equal(def.chain_json[1].config_template.marker, 'A', 'el paso A quedo segundo');
      });
    });
  } finally {
    cleanupSaz();
  }
});

test('Lienzo del sazanami: agregar una accion desde la paleta suma un nodo al lienzo', async () => {
  writeTempSaz();
  try {
    await withApp('administrador', async () => {
      await openSazDesigner();
      // Arranca con 2 pasos (step:0, step:1); no hay step:2 todavia.
      await findNac('designer.canvas_node.step:1');
      assert.equal(nacId('designer.canvas_node.step:2'), null, 'aun no hay tercer paso');

      // Agregar una accion implementada desde la paleta -> aparece como nodo nuevo.
      fireEvent.click(await findNac('designer.palette.receive_goods'));
      await findNac('designer.canvas_node.step:2');
    });
  } finally {
    cleanupSaz();
  }
});

test('Integracion en el modelador: una accion ETL rinde un selector de conector poblado desde /admin/etl/connectors y escribe source.connector', async () => {
  writeTempSaz();
  try {
    await withApp('administrador', async ({ base }) => {
      await openSazDesigner();
      await findNac('designer.canvas_node.step:1');

      // Agregar la accion ETL de extraccion -> se selecciona sola (addStep) y abre el inspector.
      fireEvent.click(await findNac('designer.palette.etl_extract'));
      await findNac('designer.canvas_node.step:2');

      // El campo anidado source.connector se muestra como SELECTOR (no texto libre), poblado
      // desde las integraciones registradas. Esperamos a que carguen el schema y los conectores.
      const sel = await waitFor(async () => {
        const el = nacId('designer.field.source_connector');
        if (!el || el.tagName !== 'SELECT') throw new Error('aun no hay selector de conector');
        const opts = el.querySelectorAll('option');
        if (opts.length < 2) throw new Error('el selector aun no tiene opciones');
        return el;
      }, { timeout: 3000 });
      // csv es un conector builtin (lee planillas) -> debe figurar como opcion fuente.
      const values = [...sel.querySelectorAll('option')].map((o) => o.value);
      assert.ok(values.includes('csv'), 'el conector fuente csv figura como opcion');

      // Elegir el conector escribe source.connector en el config del paso (visible en el JSON espejo).
      fireEvent.change(sel, { target: { value: 'csv' } });
      await waitFor(async () => {
        const mirror = nacId('designer.step.inspector_json');
        const json = JSON.parse(mirror.value);
        assert.equal(json.source?.connector, 'csv', 'el JSON del paso lleva source.connector=csv');
        assert.equal(json.plugin, 'etl_extract', 'se conserva el binding del plugin ETL');
      }, { timeout: 3000 });
    });
  } finally {
    cleanupSaz();
  }
});

test('Integracion: una accion ETL con mapping rinde el editor visual de campos (no JSON crudo) y escribe mapping.fields', async () => {
  writeTempSaz();
  try {
    await withApp('administrador', async () => {
      await openSazDesigner();
      await findNac('designer.canvas_node.step:1');

      // Agregar la accion ETL de transformacion (tiene mapping.fields con x_widget=field_mapping).
      fireEvent.click(await findNac('designer.palette.etl_transform'));

      // El mapping se edita con el EDITOR VISUAL (boton "Agregar campo"), no por el JSON crudo.
      const addBtn = await waitFor(async () => {
        const el = nacId('designer.field.mapping_fields.add');
        if (!el) throw new Error('aun no aparece el editor visual de mapeo');
        return el;
      }, { timeout: 3000 });

      // Agregar una fila y mapear una columna de origen -> campo destino.
      fireEvent.click(addBtn);
      const fromInput = await findNac('designer.field.mapping_fields.from.0');
      const toInput = await findNac('designer.field.mapping_fields.to.0');
      fireEvent.change(fromInput, { target: { value: 'codigo' } });
      fireEvent.change(toInput, { target: { value: 'code' } });

      // Impacto real: el JSON del paso lleva mapping.fields normalizado y conserva el binding ETL.
      await waitFor(async () => {
        const mirror = nacId('designer.step.inspector_json');
        const json = JSON.parse(mirror.value);
        assert.ok(Array.isArray(json.mapping?.fields), 'mapping.fields es un arreglo');
        assert.deepEqual(json.mapping.fields[0], { to: 'code', from: 'codigo' }, 'la fila mapea codigo -> code, sin claves vacias');
        assert.equal(json.plugin, 'etl_transform', 'se conserva el binding del plugin ETL');
      }, { timeout: 3000 });
    });
  } finally {
    cleanupSaz();
  }
});

test('Lienzo del sazanami: el boton (x) de un nodo lo borra de la cadena en el backend', async () => {
  writeTempSaz();
  try {
    await withApp('administrador', async ({ base }) => {
      await openSazDesigner();
      await findNac('designer.canvas_node.step:1'); // A=step:0, B=step:1

      // (x) sobre el nodo B -> se quita de la cadena.
      fireEvent.click(await findNac('designer.canvas_del.step:1'));
      fireEvent.click(await findNac('designer.save'));
      await waitFor(async () => {
        const res = await fetch(base + '/api/admin/config/sazanami/' + SZ_SLUG, { headers: { 'x-profile': 'administrador' } });
        const def = await res.json();
        assert.equal(def.chain_json.length, 1, 'quedo un solo paso tras borrar');
        assert.equal(def.chain_json[0].config_template.marker, 'A', 'sobrevive el paso A');
      });
    });
  } finally {
    cleanupSaz();
  }
});

test('Columnas del kawa: el boton (x) de una tarea sin candado la quita y persiste', async () => {
  cleanupLocks();
  writeTempPipe();
  try {
    await withApp('administrador', async ({ base }) => {
      await openTempDesigner(); // vista columnas por defecto
      // asentar_desperdicio no tiene guardas candado -> se puede quitar desde el (x).
      await findNac('designer.node.t_asentar_desperdicio');
      fireEvent.click(await findNac('designer.node_del.t_asentar_desperdicio'));
      fireEvent.click(await findNac('designer.save'));
      await waitFor(async () => {
        const def = await fetchPipe(base);
        assert.ok(!def.tasks.some((t) => (t.key || t.slug) === 'asentar_desperdicio'), 'la tarea se fue del backend');
      });
    });
  } finally {
    cleanupTemp();
    cleanupLocks();
  }
});

test('Barra del kawa: "Nueva etapa" agrega una etapa y persiste en el backend', async () => {
  cleanupLocks();
  writeTempPipe();
  try {
    await withApp('administrador', async ({ base }) => {
      await openTempDesigner();
      const before = (await fetchPipe(base)).stages.length;
      fireEvent.click(await findNac('designer.stage_quickadd'));
      // aparece la etapa nueva en el lienzo por columnas (slug auto etapa_N).
      const newSlug = 'etapa_' + (before + 1);
      await findNac('designer.stage.' + newSlug);
      fireEvent.click(await findNac('designer.save'));
      await waitFor(async () => {
        const def = await fetchPipe(base);
        assert.ok(def.stages.some((s) => s.slug === newSlug), 'la etapa nueva quedo en el backend');
        assert.equal(def.stages.length, before + 1);
      });
    });
  } finally {
    cleanupTemp();
    cleanupLocks();
  }
});

test('Inspector honesto: la 1a tarea de cambio_receta declara su exec_view y validator (no esta "vacia")', async () => {
  // Punto 3/4: el nodo "Propuesta" parecia dead code porque el inspector solo mostraba el
  // guard_config (legitimamente vacio). La tarea SI esta cableada: exec_view=recipe_editor +
  // validator=validate_recipe_edit. El inspector ahora lo muestra (y deja configurarlo).
  // Solo lectura: abrimos el diseñador del kawa real y NO guardamos.
  await withApp('administrador', async () => {
    fireEvent.click(await findNac('nav.admin'));
    await findNac('view.admin');
    fireEvent.click(await findNac('admin.tab.kawas'));
    fireEvent.click(await findNac('admin.kawa_design.cambio_receta'));
    await findNac('view.designer.kawa');

    // Seleccionar la tarea "editar_receta" (etapa Propuesta) -> abre el inspector.
    fireEvent.click(await findNac('designer.node.t_editar_receta'));

    const execView = await findNac('designer.task_execview.editar_receta');
    assert.equal(execView.value, 'recipe_editor', 'la tarea declara su pantalla de ejecucion');
    const validator = await findNac('designer.task_validator.editar_receta');
    assert.equal(validator.value, 'validate_recipe_edit', 'la tarea declara su validador de integridad');
    // Y el espejo JSON de la tarea (solo lectura) no esta vacio: contiene esos plugins.
    const mirror = await findNac('designer.task_json.editar_receta');
    assert.ok(mirror.value.includes('recipe_editor') && mirror.value.includes('validate_recipe_edit'), 'el JSON de la tarea refleja lo que hace');
  });
});

test('Paleta: las primitivas de flujo del motor aparecen en la tira (condition, slack_approval)', async () => {
  cleanupLocks();
  writeTempPipe();
  try {
    await withApp('administrador', async () => {
      await openTempDesigner();
      // Antes estas primitivas no tenian entrada de catalogo: no se veian en la tira.
      await findNac('designer.palette.condition');
      await findNac('designer.palette.slack_approval');
      await findNac('designer.palette.bom_impact');
    });
  } finally {
    cleanupTemp();
    cleanupLocks();
  }
});
