import { test } from 'node:test';
import assert from 'node:assert/strict';
import { transcribeAudio, synthesizeSpeech, speechStatus } from '../src/domain/speech.js';
import { reloadMediaCreds } from '../src/config/media.js';

// Aisla los tests de credenciales REALES de un despliegue local (definitions/media_config.json
// puede traer una api_key si un admin la cargo en su maquina) -- mismo patron que channels.js.
process.env.YERP_MEDIA_CONFIG_FILE = '/__no_such_media_config__.json';
// Esta build no lee ninguna credencial de voz.
reloadMediaCreds();

// Voz de la Mesa (STT/TTS, domain/speech.js): agnostica de proveedor, credencial-gated. Sin
// transporte cableado, ninguna de las dos operaciones finge -- tiran un ForgeError accionable
// (SQ 0.3, cero dano silencioso). Es el mismo criterio que domain/brain.js con los proveedores.
test('speechStatus: sin transportes de voz cableados en esta build', () => {
  const st = speechStatus();
  assert.equal(st.default, 'google');
  // Esta build no incluye ningun transporte de voz cableado.
  assert.deepEqual(st.providers, []);
});

test('transcribeAudio: sin api_key tira E_STT_NOT_CONFIGURED (no finge una transcripcion)', async () => {
  await assert.rejects(
    () => transcribeAudio({ audioBase64: 'ZmFrZQ==', mimeType: 'audio/ogg' }),
    (err) => {
      assert.equal(err.code, 'E_STT_NOT_CONFIGURED');
      assert.ok(err.what && err.why && err.fix, 'ForgeError con las 4 claves obligatorias');
      return true;
    },
  );
});

test('synthesizeSpeech: sin api_key tira E_TTS_NOT_CONFIGURED (no finge un audio)', async () => {
  await assert.rejects(
    () => synthesizeSpeech({ text: 'Hola, como estas?' }),
    (err) => {
      assert.equal(err.code, 'E_TTS_NOT_CONFIGURED');
      assert.ok(err.what && err.why && err.fix, 'ForgeError con las 4 claves obligatorias');
      return true;
    },
  );
});
