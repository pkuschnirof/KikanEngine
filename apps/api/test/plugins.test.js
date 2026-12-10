import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildSystem } from '../src/engine/bootstrap.js';
import { getPlugin } from '../src/engine/actions/registry.js';
import { isImplemented } from '../src/engine/actions/capabilities.js';
import { loadPluginsFrom, loadedPlugins, failedPlugins } from '../src/engine/plugins/index.js';

// Los 12 plugins de dominio que migraron a engine/plugins/*.plugin.js.
const EXPECTED = [
  'receive_goods', 'transfer_stock_w2w', 'adjust_stock',
  'warehouse_freeze', 'warehouse_unfreeze', 'scrap_record',
  'inventory_snapshot', 'bom_impact', 'activate_recipe_version',
  'purchase_planning', 'reorder_check', 'mrp_alert',
];

test('el cargador levanta los 12 plugins de dominio desde el directorio, sin fallos', () => {
  for (const slug of EXPECTED) {
    assert.equal(typeof getPlugin(slug), 'function', `plugin ${slug} debe estar registrado`);
    assert.ok(loadedPlugins.includes(slug), `plugin ${slug} debe figurar como cargado`);
  }
  assert.equal(failedPlugins.length, 0, `no debe haber plugins fallidos: ${JSON.stringify(failedPlugins)}`);
});

test('capabilities: una accion plugin con binding registrado figura implementada; un cascaron no', () => {
  assert.equal(isImplemented({ action_type: 'plugin', engine_binding: 'receive_goods' }), true);
  assert.equal(isImplemented({ action_type: 'plugin', config_template_json: { plugin: 'adjust_stock' } }), true);
  // Binding inexistente (cascaron) o sin binding: NO implementado.
  assert.equal(isImplemented({ action_type: 'plugin', engine_binding: 'no_existe_este_plugin' }), false);
  assert.equal(isImplemented({ action_type: 'plugin' }), false);
});

test('comportamiento preservado: receive_goods sigue asentando el movimiento en el ledger', async () => {
  const { store } = buildSystem();
  const fn = getPlugin('receive_goods');
  const run = { id: 1, context: {} };
  const res = await fn({ product_id: 42, location_kind: 'deposito', qty: 15 }, { store, run, user: { id: 9 }, idempotencyKey: 'k1' });
  assert.equal(res.balance, 15);
  assert.equal(store.balance(42, 'deposito'), 15);
});

test('guarda preservada: transfer_stock_w2w rechaza sacar mas de lo que hay (no_negative_stock)', async () => {
  const { store } = buildSystem();
  store.appendMovement({ product_id: 50, location_kind: 'deposito', qty: 10, reason: 'seed' });
  const fn = getPlugin('transfer_stock_w2w');
  const run = { id: 1, context: {} };
  await assert.rejects(
    () => fn({ product_id: 50, qty: 25 }, { store, run, user: { id: 1 } }),
    (e) => e.code === 'E_NEGATIVE_STOCK' || /negative|negativo/i.test(String(e.message)),
  );
});

test('drop-in en caliente: soltar un <slug>.plugin.js en un directorio y el cargador lo levanta', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yerp-plugins-'));
  try {
    fs.writeFileSync(path.join(dir, 'demo_drop_in.plugin.js'),
      "export const slug = 'demo_drop_in';\nexport function handler(cfg) { return { ok: true, echo: cfg.value }; }\n");
    // No deben registrar: sin slug/handler, y uno que rompe al importar.
    fs.writeFileSync(path.join(dir, 'sin_contrato.plugin.js'), 'export const nada = 1;\n');
    fs.writeFileSync(path.join(dir, 'roto.plugin.js'), "throw new Error('boom de importacion');\n");
    // Un archivo que no termina en .plugin.js se ignora por completo.
    fs.writeFileSync(path.join(dir, 'notas.js'), 'export const x = 1;\n');

    const local = new Map();
    const { loaded, failed } = await loadPluginsFrom(dir, { register: (slug, fn) => local.set(slug, fn) });

    assert.deepEqual(loaded, ['demo_drop_in'], 'solo el plugin bien formado se registra');
    assert.equal(typeof local.get('demo_drop_in'), 'function');
    assert.equal(local.get('demo_drop_in')({ value: 7 }).echo, 7, 'el plugin recien soltado ejecuta');
    // Los dos rotos se anotan como fallidos, sin tumbar la carga (fail-open del cargador).
    assert.equal(failed.length, 2, `dos archivos deben fallar limpio: ${JSON.stringify(failed)}`);
    assert.ok(failed.some((f) => f.file === 'sin_contrato.plugin.js'));
    assert.ok(failed.some((f) => f.file === 'roto.plugin.js'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('directorio inexistente: el cargador no lanza y devuelve vacio', async () => {
  const res = await loadPluginsFrom(path.join(os.tmpdir(), 'no-existe-yerp-' + process.pid));
  assert.deepEqual(res, { loaded: [], failed: [] });
});
