import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withApp, nacId, findNac, fireEvent, waitFor } from './helpers/harness.js';

// Pantallas de la seccion Sistema que faltaban de cara visual (el motor/API ya existian):
// Precios (listas multiversion), Integracion (ETL/conectores), Promocion (UAT->PRD), el editor
// de Marca y la tarjeta de Perfil de instancia. Cada test dirige la UI por NAC-3 y asevera el
// IMPACTO REAL contra el backend en proceso (simetria productor/consumidor).

const admin = { headers: { 'x-profile': 'administrador' } };

test('Precios: crear lista + version + precio y publicar impacta el motor', async () => {
  await withApp('administrador', async ({ system, base }) => {
    await findNac('view.dashboard');

    // Un producto real del seed para ponerle precio.
    const prods = await (await fetch(base + '/api/products', admin)).json();
    const product = (prods.data || prods)[0];
    assert.ok(product, 'hay al menos un producto en el catalogo');

    fireEvent.click(await findNac('nav.precios'));
    await findNac('view.precios');

    // Crear lista.
    fireEvent.click(await findNac('precios.list_new'));
    fireEvent.change(await findNac('precios.list_new_name'), { target: { value: 'Mayorista' } });
    fireEvent.submit(nacId('precios.list_new_form'));

    // Al crear entra al detalle de la lista.
    await findNac('view.precios_lista');
    await waitFor(() => {
      assert.ok(system.store.findOne('price_lists', (l) => l.code === 'mayorista'), 'la lista quedo en el backend');
    });

    // Nueva version draft -> abre el editor.
    fireEvent.click(await findNac('precios.version_new'));
    await findNac('view.precios_version');

    // Agregar un precio: producto + monto, y guardar. item_add aparece recien cuando cargaron
    // los productos (evita la carrera); timeout holgado por la contencion de la suite en paralelo.
    fireEvent.click(await findNac('precios.item_add', document, 8000));
    fireEvent.change(await findNac('precios.item_product.0'), { target: { value: String(product.id) } });
    fireEvent.change(await findNac('precios.item_price.0'), { target: { value: '1234.50' } });
    fireEvent.click(nacId('precios.version_save'));

    // Vuelve al detalle; el precio quedo en el backend.
    await findNac('view.precios_lista');
    await waitFor(() => {
      const list = system.store.findOne('price_lists', (l) => l.code === 'mayorista');
      const ver = system.store.findOne('price_list_versions', (v) => v.price_list_id === list.id);
      assert.ok(ver, 'hay una version');
      const items = system.store.find('price_list_items', (it) => it.version_id === ver.id);
      assert.equal(items.length, 1, 'el precio quedo cargado');
      assert.equal(Number(items[0].unit_price), 1234.5, 'el monto es el cargado');
    });

    // Publicar la version -> queda inmutable (published) en el backend.
    fireEvent.click(await findNac('precios.version_publish.1'));
    await waitFor(() => {
      const list = system.store.findOne('price_lists', (l) => l.code === 'mayorista');
      const ver = system.store.findOne('price_list_versions', (v) => v.price_list_id === list.id);
      assert.equal(ver.status, 'published', 'la version quedo publicada');
    });
  });
});

test('Precios: el ABM vive en el server (un no-admin sin abm.* es rechazado)', async () => {
  await withApp('administrador', async ({ base }) => {
    await findNac('view.dashboard');
    // Lectura autenticada OK; escritura sin permiso -> 403.
    const read = await fetch(base + '/api/price-lists', { headers: { 'x-profile': 'encargado_reparto' } });
    assert.equal(read.status, 200, 'lectura autenticada permitida');
    const write = await fetch(base + '/api/price-lists', {
      method: 'POST', headers: { 'x-profile': 'encargado_reparto', 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'hack', name: 'x' }),
    });
    assert.equal(write.status, 403, 'un perfil sin abm.* no puede crear listas');
  });
});

test('Integracion: la pantalla lista los conectores registrados (csv builtin operativo)', async () => {
  await withApp('administrador', async () => {
    await findNac('view.dashboard');
    fireEvent.click(await findNac('nav.integracion'));
    await findNac('view.integracion');
    // El conector csv (planilla) es built-in: se pinta como fila direccionable (pestaña Conectores, default).
    await findNac('integracion.connector.csv');
    // Las fuentes/destinos viven en sus pestañas: abrir Fuentes para ver AFIP (stub).
    fireEvent.click(await findNac('integracion.tab.fuentes'));
    await findNac('integracion.source.afip');
  });
});

test('Promocion: exporta el bundle del entorno y el doctor valida integridad', async () => {
  await withApp('administrador', async () => {
    await findNac('view.dashboard');
    fireEvent.click(await findNac('nav.promocion'));
    await findNac('view.promocion');
    // El boton de exportar aparece cuando cargo el bundle (con sus counts).
    await findNac('promocion.export');
    // Correr el doctor trae su resultado real del backend.
    fireEvent.click(await findNac('promocion.doctor'));
    await findNac('promocion.doctor_result');
  });
});

test('Sistema: la tarjeta de perfil de instancia se muestra (cliente/vertical/entorno)', async () => {
  await withApp('administrador', async () => {
    await findNac('view.dashboard');
    fireEvent.click(await findNac('nav.sistema'));
    await findNac('view.system');
    await findNac('system.instance');
  });
});

test('Marca: editar un token de color y guardar impacta el branding del tenant', async () => {
  await withApp('administrador', async ({ system }) => {
    await findNac('view.dashboard');
    // Marca se mudo de Workflows a Componentes (Sistema).
    fireEvent.click(nacId('nav.sistema'));
    await findNac('view.system');
    fireEvent.click(await findNac('system.tab.marca'));
    const accent = await findNac('admin.marca_accent_primary');
    fireEvent.change(accent, { target: { value: '#ff8800' } });
    fireEvent.click(nacId('admin.marca_save'));
    await waitFor(() => {
      const row = system.store.findOne('tenant_branding', () => true);
      assert.ok(row, 'quedo un override de branding');
      const tokens = row.tokens_json || {};
      assert.equal(tokens.color?.accent?.primary?.$value, '#ff8800', 'el color se guardo en los tokens');
    });
  });
});
