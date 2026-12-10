import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withApp, nacId, findNac, fireEvent, waitFor } from './helpers/harness.js';

// Metricas de la Mesa: tablero de gestion supervisor (pestanias + filtros + rankings + anomalias).
// Se dirige por NAC-3 y se asevera el IMPACTO REAL: sembramos trafico por el backend en proceso y
// verificamos que los KPI reflejan lo que el motor agrego. El candado (solo supervisores) vive en
// el server y en el arbol de navegacion.

async function seed(base) {
  // AUD-SEC-02: /attention/inbound ahora exige sesion valida; este seed corre con el admin
  // logueado del test (withApp('administrador', ...)), asi que manda su identidad explicita.
  const post = (body) => fetch(base + '/api/attention/inbound', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-profile': 'administrador' }, body: JSON.stringify(body),
  });
  await post({ channel: 'simulacion', from: '5550054', text: 'que producto es la locion de lavanda?' }); // info -> auto
  await post({ channel: 'simulacion', from: '5550040', text: 'necesito hablar con un agente humano' }); // handoff -> hitl
  await post({ channel: 'simulacion', from: '555-0011', text: 'quiero hablar con un asesor' }); // hitl ruteada
}

test('Metricas: el supervisor ve el tablero y los KPI reflejan el trafico real', async () => {
  await withApp('administrador', async ({ base }) => {
    await findNac('view.dashboard');
    await seed(base);

    // Navegar a Metricas de la Mesa (item del menu solo para supervisores/admin).
    fireEvent.click(await findNac('nav.mesa_metricas'));
    await findNac('view.mesa_metrics');

    // El KPI de conversaciones cuenta el trafico sembrado (impacto real del backend).
    await waitFor(() => {
      const tile = nacId('mm.kpi.total');
      assert.ok(tile, 'el KPI de conversaciones se renderiza');
      const n = parseInt(tile.textContent.replace(/[^0-9]/g, ''), 10);
      assert.ok(n >= 3, `el total refleja las conversaciones sembradas (fue ${n})`);
    }, { timeout: 4000 });

    // La pestania de anormalidades cambia el panel activo.
    fireEvent.click(await findNac('mm.tab.anomalias'));
    await findNac('mm.panel.anomalias');
    // El resumen de anormalidades esta presente (aunque sea 0 en datos frescos).
    await findNac('mm.anom.total');
  });
});

test('Metricas: un rango de fechas futuro vacia el universo (el filtro pega al backend)', async () => {
  await withApp('administrador', async ({ base }) => {
    await findNac('view.dashboard');
    await seed(base);
    fireEvent.click(await findNac('nav.mesa_metricas'));
    await findNac('view.mesa_metrics');
    await waitFor(() => {
      const n = parseInt(nacId('mm.kpi.total').textContent.replace(/[^0-9]/g, ''), 10);
      assert.ok(n >= 3);
    });
    // Un "desde" en el futuro deja fuera toda la actividad -> total 0 (el filtro se aplica en el server).
    fireEvent.change(await findNac('mm.from'), { target: { value: '2099-01-01' } });
    await waitFor(() => {
      const n = parseInt(nacId('mm.kpi.total').textContent.replace(/[^0-9]/g, ''), 10);
      assert.equal(n, 0, 'con un desde futuro el universo filtrado queda vacio');
    }, { timeout: 4000 });
  });
});

test('Metricas: candado de supervisor (un operativo no ve el item ni el endpoint)', async () => {
  await withApp('encargado_deposito', async ({ base }) => {
    await findNac('view.dashboard');
    // El item de metricas NO aparece para un perfil operativo.
    assert.equal(nacId('nav.mesa_metricas'), null, 'un operativo no ve Metricas de la Mesa');
    // Y el server rechaza el endpoint (el candado no vive en la pantalla).
    const denied = await fetch(base + '/api/attention/metrics', { headers: { 'x-profile': 'encargado_deposito' } });
    assert.equal(denied.status, 403);
    const ok = await fetch(base + '/api/attention/metrics', { headers: { 'x-profile': 'administrador' } });
    assert.equal(ok.status, 200);
  });
});
