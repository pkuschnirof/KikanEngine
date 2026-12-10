import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withApp, nacId, findNac, fireEvent, waitFor } from './helpers/harness.js';

// Disenador de VISTAS generativas (fase 2, frontend). Cada test dirige la UI por NAC-3 y asevera
// el IMPACTO REAL contra el backend en proceso (mismo motor de vistas que produccion). El backend
// es ORQUESTABLE: el disenador y Forge usan los mismos endpoints /admin/views + preview.

const admin = { headers: { 'x-profile': 'administrador' } };

test('Vistas: la lista muestra la vista sembrada y el disenador la previsualiza', async () => {
  await withApp('administrador', async () => {
    await findNac('view.dashboard');
    fireEvent.click(await findNac('nav.vistas'));
    await findNac('view.vistas');
    // La vista de ejemplo committeada aparece en el listado.
    await findNac('vistas.row.catalogo_productos');
    // Abrir el disenador de esa vista y previsualizarla: ejecuta la def contra el store.
    fireEvent.click(await findNac('vistas.open.catalogo_productos'));
    await findNac('view.vistas_designer', document, 8000);
    fireEvent.click(await findNac('vistas.preview', document, 8000));
    await findNac('vistas.preview_result', document, 8000);
  });
});

test('Vistas: crear una vista desde el disenador impacta el backend, y eliminarla la quita', async () => {
  await withApp('administrador', async ({ base }) => {
    await findNac('view.dashboard');
    const SLUG = 'vista_test_ubicaciones';
    try {
      fireEvent.click(await findNac('nav.vistas'));
      await findNac('view.vistas');
      fireEvent.click(await findNac('vistas.new'));
      await findNac('view.vistas_designer', document, 8000);

      // Titulo (autocalcula el slug) + slug fijo controlado para el test.
      fireEvent.change(await findNac('vistas.title'), { target: { value: 'Vista test ubicaciones' } });
      fireEvent.change(nacId('vistas.slug'), { target: { value: SLUG } });
      // Tabla base = locations.
      fireEvent.change(nacId('vistas.base'), { target: { value: 'locations' } });
      // Una columna del base (name).
      fireEvent.click(await findNac('vistas.col_add'));
      fireEvent.change(await findNac('vistas.col_key.0'), { target: { value: 'name' } });
      // Crear -> vuelve a la lista.
      fireEvent.click(nacId('vistas.save'));
      await findNac('view.vistas');

      // Impacto real: la vista quedo registrada en el backend y es EJECUTABLE.
      await waitFor(async () => {
        const d = await (await fetch(base + '/api/admin/views', admin)).json();
        assert.ok((d.views || []).some((v) => v.slug === SLUG), 'la vista quedo registrada en el backend');
      });
      const data = await (await fetch(base + '/api/views/' + SLUG + '/data', admin)).json();
      assert.ok(Array.isArray(data.data), 'la vista se ejecuta y devuelve el envelope de datos');
      assert.ok(data.columns.some((c) => c.key === 'name'), 'la columna elegida quedo en la vista');

      // Eliminar desde la UI -> desaparece del backend.
      fireEvent.click(await findNac('vistas.delete.' + SLUG));
      await waitFor(async () => {
        const d = await (await fetch(base + '/api/admin/views', admin)).json();
        assert.ok(!(d.views || []).some((v) => v.slug === SLUG), 'la vista se elimino del backend');
      });
    } finally {
      // Seguridad: si algo fallo tras crear, borramos el archivo para no ensuciar definitions/views.
      await fetch(base + '/api/admin/views/' + SLUG, { method: 'DELETE', headers: { 'x-profile': 'administrador' } }).catch(() => {});
    }
  });
});

test('Vistas: el ABM vive en el server (un no-admin es rechazado)', async () => {
  await withApp('administrador', async ({ base }) => {
    await findNac('view.dashboard');
    const write = await fetch(base + '/api/admin/views', {
      method: 'POST', headers: { 'x-profile': 'encargado_reparto', 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: 'hack', base: 'locations', columns: [{ key: 'id', source: 'base' }] }),
    });
    assert.equal(write.status, 403, 'un perfil no-admin no puede crear vistas');
  });
});
