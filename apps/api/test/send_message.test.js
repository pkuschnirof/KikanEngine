// Accion send_message: envio saliente a una lista de afiliados por un canal. Se prueba con el
// canal 'simulacion' (determinista, sin credenciales): cada envio deja saliente en att_outbox y
// queda en el historial de la conversacion. Dedupe, cap con reporte de dropped, dry_run, y
// "no finge" (un envio fallido se reporta sin abortar la campania). ASCII puro.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { handler as sendMessage } from '../src/engine/plugins/send_message.plugin.js';
import { mailbox } from '../src/data/mailbox.js';

function sys() { return buildSystem({ seedDemo: false }); }

test('send_message: envia a una lista por simulacion y deja prueba en att_outbox', async () => {
  const system = sys();
  const res = await sendMessage(
    { channel: 'simulacion', recipients: [mailbox('a', 'x.com'), mailbox('b', 'x.com'), mailbox('a', 'x.com')], text: 'Hola {name}' },
    { store: system.store },
  );
  assert.equal(res.sent, 2, 'dedupe: el destinatario repetido cuenta una sola vez');
  assert.equal(res.failed, 0);
  const outbox = system.store.all('att_outbox').filter((o) => o.channel === 'simulacion');
  assert.equal(outbox.length, 2, 'un saliente por destinatario unico');
});

test('send_message: dry_run previsualiza sin enviar', async () => {
  const system = sys();
  const res = await sendMessage(
    { channel: 'simulacion', recipients: [mailbox('a', 'x.com'), mailbox('b', 'x.com')], text: 'hola', dry_run: true },
    { store: system.store },
  );
  assert.equal(res.dry_run, true);
  assert.equal(res.to_send, 2);
  assert.equal(system.store.all('att_outbox').length, 0, 'no envia en dry_run');
});

test('send_message: cap reporta dropped sin recorte silencioso', async () => {
  const system = sys();
  const res = await sendMessage(
    { channel: 'simulacion', recipients: [mailbox('a', 'x.com'), mailbox('b', 'x.com'), mailbox('c', 'x.com')], text: 'hola', max_recipients: 2 },
    { store: system.store },
  );
  assert.equal(res.sent, 2);
  assert.equal(res.dropped, 1, 'reporta el destinatario que quedo fuera del tope');
});

test('send_message: sin destinatarios -> E_MSG_NO_RECIPIENTS', async () => {
  const system = sys();
  await assert.rejects(
    () => sendMessage({ channel: 'simulacion', text: 'hola', recipients: [] }, { store: system.store }),
    (e) => e.code === 'E_MSG_NO_RECIPIENTS',
  );
});

test('send_message: mensaje vacio sin plantilla -> E_MSG_EMPTY', async () => {
  const system = sys();
  await assert.rejects(
    () => sendMessage({ channel: 'simulacion', recipients: [mailbox('a', 'x.com')], text: '   ' }, { store: system.store }),
    (e) => e.code === 'E_MSG_EMPTY',
  );
});

test('send_message: lista desde el contexto (recipients_from) via run', async () => {
  const system = sys();
  const run = system.store.insert('pipeline_runs', { context: { afiliados: [mailbox('x', 'y.com'), mailbox('z', 'y.com')] } });
  const res = await sendMessage(
    { channel: 'simulacion', recipients_from: 'afiliados', text: 'hola' },
    { store: system.store, run: { id: run.id } },
  );
  assert.equal(res.sent, 2);
});
