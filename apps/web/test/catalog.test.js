import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withApp, findNac, fireEvent, waitFor } from './helpers/harness.js';
import { t } from '../src/i18n/index.js';

// Catalogo regenerado como VISTA generativa (fase 4): la lista ya no pega a /products sino a la
// vista declarativa "catalogo" (mismo motor de vistas que produccion). El test asevera el impacto
// real: las filas provienen de la vista y el drill-down (arbol de presentaciones + BOM) se conserva.

test('Catalogo: la lista se sirve desde la vista generativa y el drill-down abre el producto', async () => {
  await withApp('administrador', async () => {
    await findNac('view.dashboard');
    fireEvent.click(await findNac('nav.catalogo'));
    await findNac('view.catalog');

    // Fila sembrada del demo (viene del motor de vistas, no de /products).
    const row = await findNac('catalog.row.LOCION-LAV-500', document, 8000);
    fireEvent.click(row);

    // Drill-down conservado: al abrir el producto aparece el arbol de presentaciones + la receta.
    await waitFor(() => {
      const txt = document.body.textContent || '';
      assert.ok(txt.includes(t('Arbol de presentaciones')), 'abre el detalle con el arbol de presentaciones');
      assert.ok(txt.includes('Receta / BOM'), 'y muestra la receta / BOM');
    }, { timeout: 8000 });
  });
});

test('Catalogo: la busqueda por codigo filtra via la vista (q sobre nombre O codigo)', async () => {
  await withApp('administrador', async () => {
    await findNac('view.dashboard');
    fireEvent.click(await findNac('nav.catalogo'));
    await findNac('view.catalog');
    // Buscar por CODIGO parcial: la vista usa un filtro multi-columna, asi que matchea por code.
    fireEvent.change(await findNac('catalog.search'), { target: { value: 'FRASCO-500' } });
    await waitFor(() => {
      assert.ok(findNac, 'harness ok');
      const el = document.querySelector('[data-nac-id="catalog.row.FRASCO-500"]');
      assert.ok(el, 'la busqueda por codigo trae el producto FRASCO-500 desde la vista');
    }, { timeout: 8000 });
  });
});
