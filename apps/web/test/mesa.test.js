import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withApp, nacId, findNac, fireEvent, waitFor } from './helpers/harness.js';

// Mesa de Atencion (bandeja HITL omnicanal). Cada test dirige la UI por NAC-3 y asevera el
// IMPACTO REAL contra el backend en proceso (system.store): la Mesa responde/deriva DE VERDAD
// por el canal (att_outbox), no finge. El canal 'simulacion' deja probarla sin credenciales.
//
// La Mesa es un INBOX puro (lista + hilo); las herramientas (simular entrante, afiliados,
// politica) viven detras del menu kebab (3 puntitos). openSimulate() abre ese overlay.

async function openSimulate() {
  fireEvent.click(await findNac('mesa.menu'));
  fireEvent.click(await findNac('mesa.menu.simular'));
  await findNac('mesa.inbound_from');
}

test('Mesa: simular un saludo auto-responde por el canal y aparece en la bandeja', async () => {
  await withApp('administrador', async ({ system }) => {
    await findNac('view.dashboard');
    fireEvent.click(await findNac('nav.mesa'));
    await findNac('view.mesa');

    // Simular un entrante de saludo (heuristico -> 'saludo', confianza alta -> auto-respuesta).
    await openSimulate();
    fireEvent.change(await findNac('mesa.inbound_from'), { target: { value: '+5550025' } });
    fireEvent.change(await findNac('mesa.inbound_text'), { target: { value: 'hola buenas' } });
    fireEvent.click(nacId('mesa.inbound_send'));

    // El bot respondio DE VERDAD: quedo un saliente en el canal (att_outbox) y el hilo tiene
    // el mensaje entrante + la respuesta (in + out).
    await waitFor(() => {
      const outbox = system.store.all('att_outbox');
      assert.ok(outbox.length >= 1, 'la Mesa dejo un saliente en el canal (no finge)');
      const conv = system.store.findOne('att_conversations', (c) => c.contact_external_id === '+5550025');
      assert.ok(conv, 'se creo la conversacion');
      const msgs = system.store.find('att_messages', (m) => m.conversation_id === conv.id);
      assert.ok(msgs.some((m) => m.direction === 'in') && msgs.some((m) => m.direction === 'out'), 'hilo con entrante y respuesta');
    });
    // La conversacion se abrio en el detalle (el hilo se renderiza).
    await findNac('mesa.thread');
  });
});

test('Mesa: un mensaje que deriva cae en la bandeja y el agente responde (sale por el canal)', async () => {
  await withApp('administrador', async ({ system }) => {
    await findNac('view.dashboard');
    fireEvent.click(await findNac('nav.mesa'));
    await findNac('view.mesa');

    // Pedido explicito de humano -> handoff -> derivada a la cola (status hitl), sin auto-respuesta.
    await openSimulate();
    fireEvent.change(await findNac('mesa.inbound_from'), { target: { value: '+5550023' } });
    fireEvent.change(await findNac('mesa.inbound_text'), { target: { value: 'necesito hablar con un agente' } });
    fireEvent.click(nacId('mesa.inbound_send'));

    await waitFor(() => {
      const conv = system.store.findOne('att_conversations', (c) => c.contact_external_id === '+5550023');
      assert.ok(conv, 'se creo la conversacion');
      assert.equal(conv.status, 'hitl', 'quedo derivada a un humano (fail-closed)');
    });

    // El agente responde desde la Mesa: sale por el canal y la conversacion pasa a atendida.
    const box = await findNac('mesa.reply');
    fireEvent.change(box, { target: { value: 'Hola, soy un asesor, te ayudo en lo que necesites.' } });
    fireEvent.click(nacId('mesa.reply_send'));

    await waitFor(() => {
      const conv = system.store.findOne('att_conversations', (c) => c.contact_external_id === '+5550023');
      assert.equal(conv.status, 'attended', 'la respuesta del agente marco la conversacion como atendida');
      const outAgent = system.store.find('att_messages', (m) => m.conversation_id === conv.id && m.author === 'agent');
      assert.ok(outAgent.length >= 1, 'la respuesta del agente salio por el canal');
    });
  });
});

test('Mesa: el Coordinador rutea una conversacion a un REP (impacto real en el backend)', async () => {
  await withApp('administrador', async ({ system }) => {
    await findNac('view.dashboard');
    fireEvent.click(await findNac('nav.mesa'));
    await findNac('view.mesa');

    // Un cliente con cartera (CLI-001, phone '555-0011') pide un humano -> se deriva y
    // se rutea al REP de su cartera (rep1). La conversacion se abre en el panel.
    await openSimulate();
    fireEvent.change(await findNac('mesa.inbound_from'), { target: { value: '555-0011' } });
    fireEvent.change(await findNac('mesa.inbound_text'), { target: { value: 'necesito hablar con un asesor humano' } });
    fireEvent.click(nacId('mesa.inbound_send'));

    const rep2 = system.store.findOne('users', (u) => u.username === 'rep2');
    // El selector de ruteo aparece (supervisor) y reasignamos a rep2.
    const sel = await findNac('mesa.assign');
    fireEvent.change(sel, { target: { value: String(rep2.id) } });

    await waitFor(() => {
      const conv = system.store.findOne('att_conversations', (c) => c.contact_external_id === '555-0011');
      assert.ok(conv, 'se creo la conversacion');
      assert.equal(String(conv.assigned_user_id), String(rep2.id), 'quedo ruteada al REP elegido');
    });
  });
});

test('Mesa: el historial del afiliado muestra lo respondido por la IA', async () => {
  await withApp('administrador', async ({ system }) => {
    await findNac('view.dashboard');
    fireEvent.click(await findNac('nav.mesa'));
    await findNac('view.mesa');

    // Consulta informativa de un cliente -> el bot auto-responde (mensaje de IA en el hilo).
    await openSimulate();
    fireEvent.change(await findNac('mesa.inbound_from'), { target: { value: '555-0011' } });
    fireEvent.change(await findNac('mesa.inbound_text'), { target: { value: 'que producto es la locion de lavanda?' } });
    fireEvent.click(nacId('mesa.inbound_send'));

    // La conversacion se abrio; abrimos el historial del afiliado (cross-conversacion, incluye IA).
    fireEvent.click(await findNac('mesa.history_open'));
    await findNac('mesa.history');
    await findNac('mesa.history_thread');
    // El conteo del historial refleja al menos una respuesta de la IA (impacto real).
    await waitFor(() => {
      const conv = system.store.findOne('att_conversations', (c) => c.contact_external_id === '555-0011');
      const botMsgs = system.store.find('att_messages', (m) => m.conversation_id === conv.id && m.author === 'bot');
      assert.ok(botMsgs.length >= 1, 'el bot respondio (mensaje de IA en el historial)');
    });
  });
});

test('Mesa: una conversacion derivada sin abrir muestra el badge de no leidos', async () => {
  await withApp('administrador', async ({ system }) => {
    await findNac('view.dashboard');
    fireEvent.click(await findNac('nav.mesa'));
    await findNac('view.mesa');

    // Un pedido de humano -> deriva (hitl) con 1 entrante sin responder. simulateInbound ABRE el
    // detalle, asi que el badge de esa fila queda oculto (openId === conv).
    await openSimulate();
    fireEvent.change(await findNac('mesa.inbound_from'), { target: { value: '+5550022' } });
    fireEvent.change(await findNac('mesa.inbound_text'), { target: { value: 'necesito hablar con un agente' } });
    fireEvent.click(nacId('mesa.inbound_send'));
    await waitFor(() => {
      const c = system.store.findOne('att_conversations', (x) => x.contact_external_id === '+5550022');
      assert.ok(c && c.status === 'hitl', 'conv derivada creada');
    });
    const convA = system.store.findOne('att_conversations', (c) => c.contact_external_id === '+5550022');

    // Esperar a que el detalle este ABIERTO (openId === conv) para que el click cierre (toggle),
    // no abra. Con el hilo renderizado, la fila ya tiene openId puesto.
    await findNac('mesa.thread');
    // Al cerrar el detalle (click sobre su fila), la conversacion queda SIN abrir -> su badge de
    // no leidos se ve. Deterministico: sin depender de un segundo entrante ni de timers.
    fireEvent.click(await findNac('mesa.conv.' + convA.id));
    await waitFor(() => {
      const badge = document.querySelector('[data-nac-id="mesa.conv.' + convA.id + '.unread"]');
      assert.ok(badge, 'el badge de no leidos aparece en la fila sin abrir');
      assert.equal(badge.textContent, '1', 'muestra 1 no leido (aviso tipo WhatsApp)');
    });
  });
});

test('Mesa: la bandeja exige perfil (un fetch sin identidad es 401)', async () => {
  await withApp('administrador', async ({ base }) => {
    await findNac('view.dashboard');
    // Con perfil: OK. Sin identidad: el server la rechaza (la regla vive en el server).
    const withProfile = await fetch(base + '/api/attention/conversations', { headers: { 'x-profile': 'administrador' } });
    assert.equal(withProfile.status, 200, 'la bandeja responde al perfil autenticado');
    const noProfile = await fetch(base + '/api/attention/conversations');
    assert.equal(noProfile.status, 401, 'sin perfil, la Mesa no expone la bandeja');
  });
});
