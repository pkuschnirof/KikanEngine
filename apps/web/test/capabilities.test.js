import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { withApp, nacId, findNac, fireEvent, waitFor } from './helpers/harness.js';
import { DEFS_ROOT } from '../../api/src/catalog/loader.js';
import { join } from 'node:path';

// Sistema > Capacidades del sistema: agregar un modulo dinamico y asignar el dominio de un
// item impactan el server de verdad (no es enunciativo). Limpia el domain_config.json al
// final para no dejar estado global cambiado ni pisar otras pruebas.
const DOMAIN_CFG = join(DEFS_ROOT, 'domain_config.json');
function cleanDomainConfig() { try { if (existsSync(DOMAIN_CFG)) rmSync(DOMAIN_CFG); } catch { /* noop */ } }

test('Capacidades: agregar modulo dinamico impacta el server', async () => {
  cleanDomainConfig();
  try {
    await withApp('administrador', async ({ base }) => {
      await findNac('view.dashboard');
      fireEvent.click(nacId('nav.sistema'));
      await findNac('view.system');
      // Componentes es tabulado: las capacidades / modulos viven en su pestaña.
      fireEvent.click(await findNac('system.tab.capacidades'));
      await findNac('system.capabilities');

      // Cargar la clave del nuevo modulo y agregarlo.
      const keyInput = await findNac('system.capmodule.key');
      fireEvent.change(keyInput, { target: { value: 'logisticaui' } });
      fireEvent.click(await findNac('system.capmodule.add'));

      // El server lo registra (capabilities-map) y la fila aparece en el DOM.
      await waitFor(async () => {
        const res = await fetch(base + '/api/admin/config/capabilities-map', { headers: { 'x-profile': 'administrador' } });
        const json = await res.json();
        assert.ok(json.modules.some((m) => m.key === 'logisticaui' && m.custom), 'el modulo custom quedo en el server');
      });
      await findNac('system.capmodule.logisticaui');
    });
  } finally { cleanDomainConfig(); }
});

test('Capacidades: asignar el dominio de un kawa impacta el server', async () => {
  cleanDomainConfig();
  try {
    await withApp('administrador', async ({ base }) => {
      await findNac('view.dashboard');
      fireEvent.click(nacId('nav.sistema'));
      await findNac('view.system');
      fireEvent.click(await findNac('system.tab.capacidades'));

      const sel = await findNac('system.cap.domain.kawa.entrada_insumos_deposito');
      fireEvent.change(sel, { target: { value: 'crm' } });

      await waitFor(async () => {
        const res = await fetch(base + '/api/admin/config/capabilities-map', { headers: { 'x-profile': 'administrador' } });
        const json = await res.json();
        const it = json.items.find((i) => i.type === 'kawa' && i.slug === 'entrada_insumos_deposito');
        assert.equal(it.domain, 'crm', 'la asignacion CRM quedo en el server');
        assert.equal(it.assigned, true);
      });
    });
  } finally { cleanDomainConfig(); }
});
