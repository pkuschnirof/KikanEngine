import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withApp, nacId, findNac, fireEvent, waitFor } from './helpers/harness.js';

// El menu se arma segun el perfil (espejo del control por oposicion). Validamos que cada
// item de navegacion NAC-3 lleva a su region y que el candado de menu es coherente.
test('Navegacion: el Administrador ve y alcanza todas las regiones por NAC-3', async () => {
  await withApp('administrador', async () => {
    await findNac('view.dashboard');
    // key de nav -> id de region de la pantalla destino
    const routes = {
      stock: 'view.stock',
      catalogo: 'view.catalog',
      asistente: 'view.assistant',
      recetas: 'view.recipes',
      compras: 'view.purchases',
      inventario: 'view.inventory',
      datos: 'view.masterdata',
      admin: 'view.admin', // Workflows
      sistema: 'view.system', // Componentes
    };
    for (const [navKey, region] of Object.entries(routes)) {
      const btn = nacId('nav.' + navKey);
      assert.ok(btn, `el Administrador tiene el item de menu nav.${navKey}`);
      fireEvent.click(btn);
      await findNac(region);
      assert.ok(nacId(region), `navegar a nav.${navKey} monta la region ${region}`);
    }
    // Aprobaciones NO tienen menu propio (viven en la Cola). La Auditoria y la Traza dejaron
    // de ser items top-level: ahora son PESTAÑAS dentro de Componentes.
    fireEvent.click(nacId('nav.sistema'));
    await findNac('view.system');
    fireEvent.click(await findNac('system.tab.auditoria'));
    await findNac('view.config-audit');
    fireEvent.click(await findNac('system.tab.traza'));
    await findNac('view.trace');
  });
});

// El arbol se agrupa por DOMINIO: General y Sistema fuera de los dominios, al mismo nivel;
// un dominio aparece solo si tiene funcionalidades habilitadas. La Mesa de Atencion (modulo
// mensajeria, dominio CRM) esta habilitada por default -> la seccion CRM aparece con la Mesa.
test('Navegacion: el arbol se agrupa por dominio (General / ERP / CRM / Sistema)', async () => {
  await withApp('administrador', async () => {
    await findNac('view.dashboard');
    // Secciones esperadas para una instancia con ERP + CRM (Mesa) habilitados.
    assert.ok(await findNac('nav.section.general'), 'existe la seccion General');
    assert.ok(await findNac('nav.section.erp'), 'existe la seccion del dominio ERP');
    assert.ok(await findNac('nav.section.sistema'), 'existe la seccion Sistema');
    // CRM tiene la Mesa de Atencion habilitada (modulo mensajeria) -> su seccion aparece.
    const crm = await findNac('nav.section.crm');
    assert.ok(crm && crm.querySelector('[data-nac-id="nav.mesa"]'), 'la Mesa cuelga del dominio CRM');
    // Las pantallas de operacion cuelgan de su dominio (Stock vive dentro de la seccion ERP).
    const erp = nacId('nav.section.erp');
    assert.ok(erp && erp.querySelector('[data-nac-id="nav.stock"]'), 'Stock esta bajo el dominio ERP');
    // General y Sistema son secciones propias, fuera de los dominios (al mismo nivel).
    const general = nacId('nav.section.general');
    assert.ok(general && general.querySelector('[data-nac-id="nav.dashboard"]'), 'Operaciones esta en General');
  });
});

// El Encargado de Reparto NO ve configuracion ni aprobaciones (menu por responsabilidad).
test('Navegacion: el menu limita las opciones segun el perfil', async () => {
  await withApp('encargado_reparto', async () => {
    await findNac('view.dashboard');
    assert.ok(nacId('nav.stock'), 'reparto ve stock');
    assert.equal(nacId('nav.admin'), null, 'reparto NO ve Configuracion');
    assert.equal(nacId('nav.auditoria'), null, 'reparto NO ve Auditoria de configuracion');
    // El estado NAC-3 refleja la vista activa.
    fireEvent.click(nacId('nav.stock'));
    await findNac('view.stock');
    await waitFor(() => assert.equal(nacId('nav.stock').getAttribute('data-nac-state'), 'selected'));
  });
});
