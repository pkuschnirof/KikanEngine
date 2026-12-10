import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withApp, nacId, findNac, fireEvent, waitFor } from './helpers/harness.js';

// Mesa de Atencion en el celular: la MISMA bandeja de chat omnicanal que la consola. Un perfil
// de atencion (aca el Coordinador) ve la bandeja, abre una conversacion (chat) y responde -> la
// respuesta sale por el canal de origen (att_outbox) y marca la conversacion atendida. Impacto
// real contra el backend en proceso; no es una maqueta.

test('Mesa movil: el atendedor abre una conversacion derivada y responde (sale por el canal)', async () => {
  await withApp(
    'coordinador_atencion',
    async ({ system }) => {
      await findNac('view.tasks');
      // Hay una conversacion derivada (sembrada en setup) esperando en la bandeja.
      const conv = system.store.findOne('att_conversations', (c) => c.contact_external_id === '+5550026');
      assert.ok(conv, 'la conversacion sembrada existe');

      // Ir a la pestana Mensajes (visible para perfiles de atencion) -> bandeja de chat.
      fireEvent.click(await findNac('nav.mesa'));
      await findNac('view.mesa');

      // Abrir la conversacion -> vista de chat con el hilo.
      fireEvent.click(await findNac('mesa.conv.' + conv.id));
      await findNac('view.mesa_chat');
      await findNac('mesa.thread');

      // Responder desde el celular: sale por el canal (att_outbox) y marca atendida.
      const before = system.store.all('att_outbox').length;
      fireEvent.change(await findNac('mesa.reply'), { target: { value: 'Hola, soy tu asesor, te ayudo.' } });
      fireEvent.click(nacId('mesa.reply_send'));

      await waitFor(() => {
        const updated = system.store.get('att_conversations', conv.id);
        assert.equal(updated.status, 'attended', 'la respuesta del agente marco atendida');
        assert.ok(system.store.all('att_outbox').length >= before + 1, 'el saliente se envio por el canal');
      });
    },
    {
      setup: async ({ call }) => {
        // AUD-SEC-02: /attention/inbound exige sesion valida; el setup siembra "como" el
        // coordinador que despues abre la conversacion.
        const r = await call('/attention/inbound', {
          method: 'POST',
          profile: 'coordinador_atencion',
          body: { channel: 'simulacion', from: '+5550026', text: 'necesito hablar con un agente humano urgente' },
        });
        assert.equal(r.status, 200);
        assert.equal(r.json.routed, 'hitl');
      },
    },
  );
});
