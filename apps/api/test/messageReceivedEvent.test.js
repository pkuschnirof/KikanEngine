import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { ingestMessage } from '../src/domain/attention.js';
import { reloadAttentionConfig } from '../src/config/attention.js';

// Aisla los tests de la politica REAL de un despliegue local (ver attention.test.js).
process.env.YERP_ATTENTION_CONFIG_FILE = '/__no_such_attention_config__.json';
reloadAttentionConfig();

// AUD-FALT-03: cuando entra un mensaje a la Mesa (por ejemplo, la respuesta de un afiliado a una
// campana), el motor emite el evento 'message_received' -- un sazanami configurado con ese
// trigger_type puede reaccionar y seguir el circuito. Se prueba insertando una receta real en el
// catalogo vivo (mismo Map que carga catalog/loader.js desde disco) y verificando que ingestMessage
// dispara una corrida que matchea, respetando ademas los filtros existentes del motor (sender_allowlist).
function seedRecipe(system, { slug, cfg = {} }) {
  system.catalog.sazanami.set(slug, {
    slug, version: 1, active: true,
    trigger_type: 'message_received',
    trigger_config_json: cfg,
    chain_json: [],
  });
}

test('message_received: un sazanami con ese trigger_type reacciona a un mensaje entrante', async () => {
  const system = buildSystem({ seedDemo: true });
  seedRecipe(system, { slug: 'reaccion_test_1' });

  const before = system.store.all('sazanami_runs').length;
  await ingestMessage(system, { channel: 'simulacion', payload: { from: '5550042', text: 'gracias, contame mas' } });
  const runs = system.store.find('sazanami_runs', (r) => r.recipe_slug === 'reaccion_test_1');
  assert.equal(runs.length, 1, 'el sazanami matcheo el mensaje entrante');
  assert.equal(runs[0].trigger_payload.sender, '5550042');
  assert.equal(runs[0].trigger_payload.body, 'gracias, contame mas');
  assert.ok(system.store.all('sazanami_runs').length > before);
});

test('message_received: respeta los filtros del motor (sender_allowlist) -- un remitente no listado no dispara', async () => {
  const system = buildSystem({ seedDemo: true });
  seedRecipe(system, { slug: 'reaccion_test_2', cfg: { sender_allowlist: ['5550044'] } });

  await ingestMessage(system, { channel: 'simulacion', payload: { from: '5550038', text: 'hola' } });
  const runs = system.store.find('sazanami_runs', (r) => r.recipe_slug === 'reaccion_test_2');
  assert.equal(runs.length, 0, 'el remitente no esta en la allowlist -> no dispara');
});

test('message_received: un mensaje NO relacionado a ningun sazanami no rompe la ingesta normal', async () => {
  const system = buildSystem({ seedDemo: true });
  // Sin ninguna receta message_received sembrada: la ingesta debe seguir funcionando igual.
  const res = await ingestMessage(system, { channel: 'simulacion', payload: { from: '5550046', text: 'que producto es la locion de lavanda?' } });
  assert.equal(res.intent, 'info');
});
