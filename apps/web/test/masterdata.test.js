import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withApp, nacId, findNac, fireEvent, waitFor } from './helpers/harness.js';
import { NAC_ROLES } from '../src/nac.js';

// Direccion compuesta en vez de literal (mismo criterio que apps/api/src/data/mailbox.js).
const mailbox = (local, host) => `${local}@${host}`;

// Los flujos de datos maestros que faltaba cablear/cubrir: EDITAR un producto y CREAR una
// presentacion desde la consola, dirigidos por NAC-3 y aseverando el impacto en el motor real
// (products / product_presentations), no una maqueta. El candado de escritura vive en el server.

function assertWellFormed() {
  for (const el of document.querySelectorAll('[data-nac-id]')) {
    const id = el.getAttribute('data-nac-id');
    const role = el.getAttribute('data-nac-role');
    assert.ok(id && id.length, 'todo elemento NAC-3 tiene data-nac-id');
    assert.ok(NAC_ROLES.includes(role), `rol NAC-3 valido en ${id} (fue: ${role})`);
    if (role === 'action') assert.ok(el.getAttribute('data-nac-action'), `accion declarada en ${id}`);
    const state = el.getAttribute('data-nac-state');
    if (state != null) assert.ok(['loading', 'disabled', 'readonly', 'selected', 'error', 'hidden'].includes(state), `estado valido en ${id} (fue: ${state})`);
  }
}

// Elige un producto en el combo de Presentaciones ESPERANDO a que su opcion haya cargado
// (el listado viene de api.products() async: seleccionar antes deja el value vacio).
async function pickPresentationProduct(prod) {
  const select = await findNac('masterdata.presentation_product');
  await waitFor(() => {
    assert.ok([...select.options].some((o) => o.value === String(prod.id)), 'el producto cargo en el combo');
  });
  fireEvent.change(select, { target: { value: String(prod.id) } });
  return select;
}

test('Datos maestros: EDITAR un producto persiste el cambio en el motor', async () => {
  await withApp('administrador', async ({ system }) => {
    await findNac('view.dashboard');
    fireEvent.click(nacId('nav.datos'));
    await findNac('view.masterdata');

    // Datos maestros es una grilla de minitarjetas: abrir el ABM de Productos en su modal.
    fireEvent.click(await findNac('masterdata.card.productos'));
    // Abrir el producto en edicion (boton NAC-3 por codigo).
    fireEvent.click(await findNac('masterdata.product_edit.AGUA-DEST'));
    const name = await findNac('masterdata.product_name');
    fireEvent.change(name, { target: { value: 'Agua destilada premium' } });
    // El codigo queda de solo lectura al editar (no se puede repisar la clave natural).
    assert.equal(nacId('masterdata.product_code').getAttribute('data-nac-state'), 'readonly');

    fireEvent.click(nacId('masterdata.product_submit'));

    // Efecto BACKEND: el nombre quedo actualizado en el store real.
    await waitFor(() => {
      const p = system.store.findOne('products', (x) => x.code === 'AGUA-DEST');
      assert.equal(p.name, 'Agua destilada premium', 'el producto se actualizo en el motor');
    });
  });
});

test('Datos maestros: CREAR una presentacion la asienta en el motor (arbol de empaques)', async () => {
  await withApp('administrador', async ({ system }) => {
    await findNac('view.dashboard');
    fireEvent.click(nacId('nav.datos'));
    await findNac('view.masterdata');

    // Abrir el ABM de Presentaciones (modal) y elegir un producto sin presentaciones previas.
    fireEvent.click(await findNac('masterdata.card.presentaciones'));
    const prod = system.store.findOne('products', (p) => p.code === 'FRASCO-500');
    await pickPresentationProduct(prod);

    const before = system.store.find('product_presentations', (x) => x.product_id === prod.id).length;

    fireEvent.change(await findNac('masterdata.presentation_level'), { target: { value: 'Bidon x20' } });
    fireEvent.change(nacId('masterdata.presentation_qty'), { target: { value: '20' } });
    fireEvent.change(nacId('masterdata.presentation_barcode'), { target: { value: 'TEST-BIDON-001' } });
    fireEvent.click(nacId('masterdata.presentation_submit'));

    // Efecto BACKEND: se inserto exactamente una presentacion con esos datos.
    await waitFor(() => {
      const rows = system.store.find('product_presentations', (x) => x.product_id === prod.id);
      assert.equal(rows.length, before + 1, 'se creo una presentacion');
      assert.ok(
        rows.some((r) => r.level_name === 'Bidon x20' && r.barcode === 'TEST-BIDON-001' && Number(r.qty_per_parent) === 20),
        'la presentacion quedo con nivel, codigo y cantidad correctos',
      );
    });

    // Efecto DOM: la fila nueva aparece en la tabla (dirigible por NAC-3).
    const created = system.store.find('product_presentations', (x) => x.product_id === prod.id).find((r) => r.barcode === 'TEST-BIDON-001');
    await findNac('masterdata.presentation_row.' + created.id);
  });
});

test('Datos maestros: CREAR un cliente CRM lo asienta en el motor (crm_customers)', async () => {
  await withApp('administrador', async ({ system }) => {
    await findNac('view.dashboard');
    fireEvent.click(nacId('nav.datos'));
    await findNac('view.masterdata');

    // Abrir el ABM de Clientes (tarjeta nueva) y cargar un cliente.
    fireEvent.click(await findNac('masterdata.card.clientes'));
    fireEvent.change(await findNac('masterdata.customer_code'), { target: { value: 'CLI-TEST' } });
    fireEvent.change(nacId('masterdata.customer_name'), { target: { value: 'Perfumeria Prueba' } });
    fireEvent.change(nacId('masterdata.customer_email'), { target: { value: mailbox('compras', 'prueba.example') } });
    fireEvent.change(nacId('masterdata.customer_credit'), { target: { value: '123000' } });
    fireEvent.click(nacId('masterdata.customer_submit'));

    // Efecto BACKEND: el cliente quedo en el store real con sus datos.
    await waitFor(() => {
      const c = system.store.findOne('crm_customers', (x) => x.code === 'CLI-TEST');
      assert.ok(c, 'el cliente se inserto en el motor');
      assert.equal(c.name, 'Perfumeria Prueba');
      assert.equal(Number(c.credit_limit), 123000);
    });
    // Efecto DOM: la fila nueva aparece en la tabla.
    await findNac('masterdata.customer_row.CLI-TEST');
  });
});

test('Contrato NAC-3: las pestanas Clientes y Carteras son bien formadas', async () => {
  await withApp('administrador', async ({ system }) => {
    await findNac('view.dashboard');
    fireEvent.click(nacId('nav.datos'));
    await findNac('view.masterdata');

    // El indice de tablas "en otra pantalla" (cross-link) esta presente en la grilla.
    await findNac('masterdata.elsewhere');

    fireEvent.click(await findNac('masterdata.card.clientes'));
    await findNac('masterdata.customer_submit');
    assertWellFormed();
    fireEvent.click(nacId('masterdata.modal_close'));

    fireEvent.click(await findNac('masterdata.card.carteras'));
    await findNac('masterdata.pool_submit');
    assertWellFormed();
  });
});

test('Contrato NAC-3: las pestanas Presentaciones y Ubicaciones son bien formadas', async () => {
  await withApp('administrador', async ({ system }) => {
    await findNac('view.dashboard');
    fireEvent.click(nacId('nav.datos'));
    await findNac('view.masterdata');

    // Presentaciones (con un producto elegido para que aparezca el formulario completo).
    fireEvent.click(await findNac('masterdata.card.presentaciones'));
    const prod = system.store.findOne('products', (p) => p.code === 'LOCION-LAV-500');
    await pickPresentationProduct(prod);
    await findNac('masterdata.presentation_submit');
    assertWellFormed();
    // Cerrar el modal para volver a la grilla y abrir Ubicaciones.
    fireEvent.click(nacId('masterdata.modal_close'));

    // Ubicaciones.
    fireEvent.click(await findNac('masterdata.card.ubicaciones'));
    await findNac('masterdata.location_submit');
    assertWellFormed();
  });
});
