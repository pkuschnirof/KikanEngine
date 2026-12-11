// Orquestador de Campanas (CRM): planifica el envio CRON de encuestas / informacion / promociones
// a una lista de afiliados por un canal. Se asevera contra el motor real + el store: la accion
// campaign_send toma el documento del directorio de su funcion y enhebra el envio en la Mesa de
// Atencion (la respuesta del afiliado reusa la MISMA conversacion). El ABM de campanas corre por
// HTTP como administrador (el candado vive en el server). ASCII puro. Framework agnostico.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { createServer } from '../src/http/server.js';
import { handler as campaignSend } from '../src/engine/plugins/campaign_send.plugin.js';
import {
  getCampaignDoc, campaignChannels, isCampaignFunction, upsertCampaignDoc, removeCampaignDoc, listCampaignDocs,
} from '../src/config/campaignDocs.js';
import { reloadAttentionConfig } from '../src/config/attention.js';
import { mailbox } from '../src/data/mailbox.js';

// Aisla los tests de la politica REAL de un despliegue local (ver attention.test.js): una
// campana entrega via send_message/sendReply, que abre conversacion y clasifica con la politica.
process.env.YERP_ATTENTION_CONFIG_FILE = '/__no_such_attention_config__.json';
reloadAttentionConfig();

async function startTestServer() {
  const system = buildSystem({ seedDemo: true });
  const app = createServer(system, { lang: 'es', allowHeaderAuth: true });
  const srv = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  const call = async (path, { method = 'GET', profile = null, body = null } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(profile ? { 'x-profile': profile } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };
  return { system, call, close: () => new Promise((r) => srv.close(r)) };
}

// --- Loader de documentos por funcion ---
test('campaignDocs: las funciones y sus documentos semilla estan disponibles', () => {
  assert.ok(isCampaignFunction('encuestas'));
  assert.ok(isCampaignFunction('informacion'));
  assert.ok(isCampaignFunction('promociones'));
  assert.equal(isCampaignFunction('otra'), false);
  assert.deepEqual(campaignChannels('encuestas'), ['email', 'whatsapp_waba', 'simulacion']);
  const doc = getCampaignDoc('encuestas', 'satisfaccion');
  assert.ok(doc && doc.body && doc.title, 'el documento semilla trae cuerpo y titulo');
  assert.ok(getCampaignDoc('informacion', 'nuevo_servicio'));
  assert.ok(getCampaignDoc('promociones', 'descuento_temporada'));
  assert.equal(getCampaignDoc('encuestas', 'inexistente'), null);
});

// --- campaign_send: previsualizacion ---
test('campaign_send: dry_run previsualiza sin enviar', async () => {
  const system = buildSystem({ seedDemo: false });
  const res = await campaignSend(
    { function: 'informacion', document: 'nuevo_servicio', channel: 'simulacion', recipients: [mailbox('a', 'x.com'), mailbox('b', 'x.com')], dry_run: true },
    { store: system.store },
  );
  assert.equal(res.dry_run, true);
  assert.equal(res.to_send, 2);
  assert.equal(system.store.all('att_outbox').length, 0, 'no envia en dry_run');
});

// --- campaign_send: envia el documento y lo enhebra en la Mesa ---
test('campaign_send: envia el documento por simulacion y abre conversacion en la Mesa', async () => {
  const system = buildSystem({ seedDemo: false });
  const res = await campaignSend(
    { function: 'promociones', document: 'descuento_temporada', channel: 'simulacion', recipients: [mailbox('uno', 'x.com'), mailbox('dos', 'x.com')] },
    { store: system.store },
  );
  assert.equal(res.function, 'promociones');
  assert.equal(res.document, 'descuento_temporada');
  assert.equal(res.sent, 2);
  assert.equal(res.failed, 0);
  const out = system.store.all('att_messages').filter((m) => m.direction === 'out');
  assert.equal(out.length, 2, 'un saliente por afiliado, en la conversacion de la Mesa');
  assert.ok(out.every((m) => m.intent === 'campania_promociones'), 'el saliente queda marcado como campana');
});

// --- campaign_send: documento inexistente -> error accionable ---
test('campaign_send: documento inexistente -> E_CAMPAIGN_DOC_NOT_FOUND', async () => {
  const system = buildSystem({ seedDemo: false });
  await assert.rejects(
    () => campaignSend({ function: 'encuestas', document: 'no_existe', channel: 'simulacion', recipients: [mailbox('a', 'x.com')] }, { store: system.store }),
    (e) => e.code === 'E_CAMPAIGN_DOC_NOT_FOUND',
  );
});

// --- ABM de documentos (persistencia on-the-fly): alta + baja de un documento temporal ---
test('campaignDocs ABM: alta y baja de un documento (temporal)', () => {
  const slug = 'zz_test_tmp_doc';
  try {
    const up = upsertCampaignDoc('informacion', { slug, title: 'Temp', body: 'Hola {name}' });
    assert.equal(up.created, true);
    assert.ok(getCampaignDoc('informacion', slug), 'el documento queda en el Map vivo');
    assert.ok(listCampaignDocs('informacion').some((d) => d.slug === slug));
  } finally {
    removeCampaignDoc('informacion', slug);
  }
  assert.equal(getCampaignDoc('informacion', slug), null, 'se limpio el documento temporal');
});

// --- ABM de campanas por HTTP (admin) + disparo + enhebrado con la Mesa ---
test('campanas: crear, listar, disparar ahora y recibir la respuesta en la Mesa', async () => {
  const t = await startTestServer();
  try {
    // Crear una campana de informacion por simulacion (probable sin credenciales).
    const created = await t.call('/admin/campaigns', {
      method: 'POST', profile: 'administrador',
      body: {
        name: 'Novedades agosto',
        function: 'informacion',
        channel: 'simulacion',
        document: 'nuevo_servicio',
        cron_expr: '0 9 * * *',
        recipients: [{ external_id: 'afiliado-1', name: 'Afiliado Uno' }],
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const id = created.json.id;
    assert.equal(created.json.function, 'informacion');
    assert.equal(created.json.channel, 'simulacion');
    assert.equal(created.json.recipients_count, 1);
    assert.equal(created.json.sazanami, 'campania_informacion');

    // Aparece en el listado.
    const list = await t.call('/admin/campaigns', { profile: 'administrador' });
    assert.ok(list.json.some((c) => c.id === id), 'la campana figura en la lista');

    // Disparar ahora (sin esperar el cron): corre el sazanami inline y envia.
    const fired = await t.call(`/admin/campaigns/${id}/run-now`, { method: 'POST', profile: 'administrador' });
    assert.equal(fired.status, 200, JSON.stringify(fired.json));

    // El saliente de la campana quedo en la conversacion del afiliado.
    const out = t.system.store.all('att_messages').filter((m) => m.direction === 'out' && m.intent === 'campania_informacion');
    assert.equal(out.length, 1, 'la campana dejo un saliente en la Mesa');
    const convId = out[0].conversation_id;

    // La respuesta del afiliado entra a la Mesa y REUSA la misma conversacion (contexto: sabemos
    // que lo contactamos y cual fue el ultimo mensaje del canal).
    const reply = await t.call('/attention/inbound', {
      method: 'POST', profile: 'administrador',
      body: { channel: 'simulacion', payload: { from: 'afiliado-1', text: 'gracias, contame mas' } },
    });
    assert.equal(reply.status, 200, JSON.stringify(reply.json));
    assert.equal(reply.json.conversation_id, convId, 'la respuesta cae en la conversacion de la campana');
    const msgs = t.system.store.find('att_messages', (m) => m.conversation_id === convId).sort((a, b) => a.id - b.id);
    assert.ok(msgs.some((m) => m.direction === 'out'), 'la conversacion tiene el envio de la campana');
    assert.ok(msgs.some((m) => m.direction === 'in' && m.author === 'customer'), 'y la respuesta del afiliado');
  } finally {
    await t.close();
  }
});

// --- Analitica de campanas: enlaza envio<->respuesta via refs.campaign_id + desglosa la encuesta ---
test('campaign results: enlaza el envio con la respuesta y desglosa la encuesta por punto (drill-down)', async () => {
  const t = await startTestServer();
  try {
    const created = await t.call('/admin/campaigns', {
      method: 'POST', profile: 'administrador',
      body: {
        name: 'Encuesta renovacion 2027 (test)',
        function: 'encuestas', channel: 'simulacion', document: 'satisfaccion_renovacion_2027',
        cron_expr: '0 9 * * *',
        recipients: [
          { external_id: 'afiliado-enc-1', name: 'Afiliado Uno' },
          { external_id: 'afiliado-enc-2', name: 'Afiliado Dos' },
        ],
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const id = created.json.id;
    assert.equal(created.json.sazanami, 'campania_encuesta_simulacion');

    const fired = await t.call(`/admin/campaigns/${id}/run-now`, { method: 'POST', profile: 'administrador' });
    assert.equal(fired.status, 200, JSON.stringify(fired.json));

    // Uno responde con las 5 respuestas completas; el otro no responde (backlog de la campana).
    const reply = await t.call('/attention/inbound', {
      method: 'POST', profile: 'administrador',
      body: { channel: 'simulacion', payload: { from: 'afiliado-enc-1', text: '5,4,5,3,5' } },
    });
    assert.equal(reply.status, 200, JSON.stringify(reply.json));

    const results = await t.call(`/admin/campaigns/${id}/results`, { profile: 'administrador' });
    assert.equal(results.status, 200, JSON.stringify(results.json));
    assert.equal(results.json.sent, 2);
    assert.equal(results.json.responded, 1);
    assert.equal(results.json.response_rate, 50);
    assert.ok(results.json.survey, 'trae desglose de encuesta (el documento declara survey_points)');
    assert.equal(results.json.survey.completed, 1);
    assert.equal(results.json.survey.points[0].key, 'atencion_personal');
    assert.equal(results.json.survey.points[0].n, 1);
    assert.equal(results.json.survey.points[0].avg, 5);
    assert.equal(results.json.survey.points[3].key, 'precio_beneficio');
    assert.equal(results.json.survey.points[3].avg, 3);

    // Drill-down: la lista de afiliados con su respuesta individual.
    const row1 = results.json.affiliates.find((a) => a.external_id === 'afiliado-enc-1');
    assert.equal(row1.responded, true);
    assert.deepEqual(row1.survey_answers, { atencion_personal: 5, instalaciones: 4, horarios_clases: 5, precio_beneficio: 3, recomendacion: 5 });
    const row2 = results.json.affiliates.find((a) => a.external_id === 'afiliado-enc-2');
    assert.equal(row2.responded, false);

    // El listado liviano (sin drill-down) tambien la muestra con sus totales.
    const list = await t.call('/admin/campaigns/results', { profile: 'administrador' });
    assert.equal(list.status, 200);
    const row = list.json.data.find((c) => c.id === id);
    assert.ok(row, 'la campana aparece en el listado de resultados');
    assert.equal(row.is_survey, true);
    assert.equal(row.sent, 2);
    assert.equal(row.responded, 1);
  } finally {
    await t.close();
  }
});

// --- Validaciones del ABM ---
test('campanas: rechaza canal invalido para la funcion, cron invalido y lista vacia', async () => {
  const t = await startTestServer();
  try {
    // Encuestas no admite un canal inexistente (solo email/WhatsApp/simulacion).
    const badChannel = await t.call('/admin/campaigns', {
      method: 'POST', profile: 'administrador',
      body: { function: 'encuestas', channel: 'sms', document: 'satisfaccion', cron_expr: '0 9 * * *', recipients: [mailbox('a', 'x.com')] },
    });
    assert.equal(badChannel.status, 400);
    assert.equal(badChannel.json.error.code, 'E_CAMPAIGN_CHANNEL');

    // Cron invalido.
    const badCron = await t.call('/admin/campaigns', {
      method: 'POST', profile: 'administrador',
      body: { function: 'informacion', channel: 'simulacion', document: 'nuevo_servicio', cron_expr: 'no-cron', recipients: [mailbox('a', 'x.com')] },
    });
    assert.equal(badCron.status, 400);

    // Sin afiliados.
    const noRcpts = await t.call('/admin/campaigns', {
      method: 'POST', profile: 'administrador',
      body: { function: 'informacion', channel: 'simulacion', document: 'nuevo_servicio', cron_expr: '0 9 * * *', recipients: [] },
    });
    assert.equal(noRcpts.status, 422);
    assert.equal(noRcpts.json.error.code, 'E_CAMPAIGN_NO_RECIPIENTS');
  } finally {
    await t.close();
  }
});

// --- Candado de acceso + afiliados desde el CRM ---
test('campanas: admin + comerciales las gestionan; otros perfiles 403; afiliados desde el CRM', async () => {
  const t = await startTestServer();
  try {
    // Un perfil NO comercial y no admin (planta) no puede operar campanas.
    const forbidden = await t.call('/admin/campaigns', { profile: 'encargado_deposito' });
    assert.equal(forbidden.status, 403);
    assert.equal(forbidden.json.error.code, 'E_NOT_ALLOWED');

    // Los perfiles COMERCIALES si pueden listar (y por ende crear/gestionar) campanas.
    for (const profile of ['vendedor', 'coordinador_comercial', 'gerente_comercial']) {
      const ok = await t.call('/admin/campaigns', { profile });
      assert.equal(ok.status, 200, `${profile} deberia poder gestionar campanas`);
    }

    const aff = await t.call('/admin/campaigns/affiliates?channel=email', { profile: 'administrador' });
    assert.equal(aff.status, 200);
    assert.ok(aff.json.count >= 2, 'los clientes demo con email aparecen como afiliados');
    assert.ok(aff.json.affiliates.every((a) => a.external_id.includes('@')), 'para email, la clave es el email');

    const cat = await t.call('/admin/campaigns/functions', { profile: 'administrador' });
    assert.equal(cat.status, 200);
    assert.equal(cat.json.functions.length, 3, 'tres funciones de campana');
  } finally {
    await t.close();
  }
});
