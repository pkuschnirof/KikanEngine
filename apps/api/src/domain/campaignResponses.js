// Analitica de Campanas: agregacion PURA sobre el modelo real (att_messages / att_conversations /
// att_contacts / crm_customers / schedules), mismo patron que attentionMetrics.js -- SIN tabla
// nueva. Cada mensaje SALIENTE de una campana lleva refs.campaign_id (la agenda que lo disparo,
// estampado por campaign_send.plugin.js via {trigger.schedule_id} -> send_message.plugin.js ->
// sendReply). La RESPUESTA de un afiliado es su primer mensaje ENTRANTE en esa misma conversacion,
// posterior al envio de la campana y anterior al PROXIMO envio (de esa u otra campana) en la misma
// conversa -- asi una conversa con varias campanas no cruza respuestas entre ellas. Para encuestas
// de puntos fijos (doc.survey_points), se intentan leer N numeros 1-5 en el texto de la respuesta,
// en el mismo orden que los puntos declarados en el documento. ASCII puro. Testeable sin motor.
import { campaignView } from './campaigns.js';
import { getCampaignDoc } from '../config/campaignDocs.js';

// Extrae hasta N respuestas 1-5 del texto de la respuesta, en el orden de los puntos declarados.
// Sin al menos un numero reconocible, devuelve null (respuesta libre, sin desglose por punto).
function parseSurveyAnswers(text, points) {
  if (!points || !points.length) return null;
  const nums = String(text || '').match(/[1-5]/g);
  if (!nums || !nums.length) return null;
  const answers = {};
  for (let i = 0; i < points.length && i < nums.length; i++) answers[points[i].key] = Number(nums[i]);
  return Object.keys(answers).length ? answers : null;
}

// Indexa los mensajes SALIENTES de CUALQUIER campana por conversacion, ordenados por id.
function campaignSendsByConversation(store) {
  const map = new Map();
  for (const m of store.all('att_messages')) {
    if (m.direction !== 'out') continue;
    const campaignId = m.refs && m.refs.campaign_id != null ? Number(m.refs.campaign_id) : null;
    if (campaignId == null || !Number.isFinite(campaignId)) continue;
    let arr = map.get(m.conversation_id);
    if (!arr) { arr = []; map.set(m.conversation_id, arr); }
    arr.push({ ...m, campaign_id: campaignId });
  }
  for (const arr of map.values()) arr.sort((a, b) => a.id - b.id);
  return map;
}

function inboundByConversation(store) {
  const map = new Map();
  for (const m of store.all('att_messages')) {
    if (m.direction !== 'in') continue;
    let arr = map.get(m.conversation_id);
    if (!arr) { arr = []; map.set(m.conversation_id, arr); }
    arr.push(m);
  }
  for (const arr of map.values()) arr.sort((a, b) => a.id - b.id);
  return map;
}

// Para UN envio de campana (indice dentro de la lista de envios de SU conversacion), la respuesta
// es el primer entrante posterior a el y anterior al proximo envio de esa conversa (si lo hay).
function findResponse(sends, inbound, sendIndex) {
  const send = sends[sendIndex];
  const next = sends[sendIndex + 1];
  const after = send.id;
  const before = next ? next.id : Infinity;
  return (inbound || []).find((m) => m.id > after && m.id < before) || null;
}

function affiliateLabel(store, conv) {
  const contact = conv.contact_id != null ? store.get('att_contacts', conv.contact_id) : null;
  const cust = conv.customer_id != null ? store.get('crm_customers', conv.customer_id) : null;
  return {
    contact_id: conv.contact_id ?? null,
    customer_id: conv.customer_id ?? null,
    name: (cust && cust.name) || (contact && (contact.display_name || contact.external_id)) || conv.contact_display || conv.contact_external_id || ('#' + conv.id),
    external_id: (contact && contact.external_id) || conv.contact_external_id || null,
    channel: conv.channel,
  };
}

// UNA fila por envio de campana (una conversa puede recibir mas de un envio de la MISMA campana
// si se disparo mas de una vez -- run_count > 1). Cubre TODAS las campanas en una sola pasada;
// listCampaignResults y computeCampaignResult filtran/agregan sobre este mismo array (SQ 7: una
// sola logica de matching envio<->respuesta, sin duplicar el criterio en dos lugares).
function allCampaignRows(store) {
  const sendsMap = campaignSendsByConversation(store);
  const inboundMap = inboundByConversation(store);
  const rows = [];
  for (const [convId, sends] of sendsMap) {
    const conv = store.get('att_conversations', convId);
    if (!conv) continue;
    const affiliate = affiliateLabel(store, conv);
    const inbound = inboundMap.get(convId) || [];
    sends.forEach((send, idx) => {
      const response = findResponse(sends, inbound, idx);
      rows.push({
        campaign_id: send.campaign_id, conversation_id: convId, ...affiliate,
        sent_at: send.created_at, send_message_id: send.id, responded: !!response,
        response_text: response ? response.text : null, response_at: response ? response.created_at : null,
        response_message_id: response ? response.id : null,
      });
    });
  }
  return rows;
}

// --- API principal ---

// Detalle de campana PARA UNA CONVERSACION: por cada envio de campana en ese hilo, el documento
// completo que se mando (para "ver documento enviado") + la respuesta ya parseada (si es encuesta
// de puntos fijos). La consume la Mesa para trazar el ORIGEN de cada mensaje saliente de campana y
// mostrar el desglose de la respuesta entrante, sin duplicar el criterio de matching envio<->
// respuesta (mismo allCampaignRows que listCampaignResults/computeCampaignResult -- SQ 7).
export function conversationCampaignRows(system, conversationId) {
  const { store } = system;
  const convId = Number(conversationId);
  return allCampaignRows(store)
    .filter((r) => r.conversation_id === convId)
    .map((r) => {
      const s = store.get('schedules', r.campaign_id);
      const view = s ? campaignView(s) : null;
      const doc = view && view.function && view.document ? getCampaignDoc(view.function, view.document) : null;
      const points = doc && Array.isArray(doc.survey_points) ? doc.survey_points : null;
      const survey_answers = r.responded && points ? parseSurveyAnswers(r.response_text, points) : null;
      return {
        ...r,
        campaign_name: view ? view.name : null,
        function: view ? view.function : null,
        document_slug: doc ? doc.slug : null,
        document_title: doc ? (doc.title || doc.slug) : null,
        document_subject: doc ? (doc.subject || null) : null,
        document_body: doc ? doc.body : null,
        document_attachments: doc && Array.isArray(doc.attachments) ? doc.attachments : [],
        survey_points: points,
        survey_answers,
      };
    });
}

// Resumen LIVIANO de TODAS las campanas (para la tabla principal del modulo, sin drill-down).
export function listCampaignResults(system) {
  const { store } = system;
  const campaigns = store.all('schedules').filter((s) => String(s.target_slug || '').startsWith('campania_'));
  const rows = allCampaignRows(store);
  const byCampaign = new Map();
  for (const r of rows) {
    let g = byCampaign.get(r.campaign_id);
    if (!g) { g = { sent: 0, responded: 0 }; byCampaign.set(r.campaign_id, g); }
    g.sent += 1;
    if (r.responded) g.responded += 1;
  }
  return campaigns.map((s) => {
    const view = campaignView(s);
    const doc = view.function && view.document ? getCampaignDoc(view.function, view.document) : null;
    const g = byCampaign.get(s.id) || { sent: 0, responded: 0 };
    return {
      ...view,
      is_survey: !!(doc && Array.isArray(doc.survey_points)),
      sent: g.sent, responded: g.responded,
      response_rate: g.sent > 0 ? Math.round((g.responded / g.sent) * 1000) / 10 : 0,
    };
  }).sort((a, b) => b.id - a.id);
}

// Resultado COMPLETO de UNA campana: tasa de respuesta + (si es encuesta de puntos fijos) el
// desglose por punto (promedio + distribucion 1-5) + drill-down a la lista de afiliados con su
// respuesta individual (y sus 5 respuestas parseadas, si se pudieron leer).
export function computeCampaignResult(system, campaignId) {
  const { store } = system;
  const s = store.get('schedules', Number(campaignId));
  if (!s) return null;
  const view = campaignView(s);
  const doc = view.function && view.document ? getCampaignDoc(view.function, view.document) : null;
  const points = doc && Array.isArray(doc.survey_points) ? doc.survey_points : null;
  const rows = allCampaignRows(store)
    .filter((r) => r.campaign_id === Number(campaignId))
    .sort((a, b) => String(a.sent_at).localeCompare(String(b.sent_at)));

  let survey = null;
  if (points) {
    const perPoint = points.map((p) => ({ key: p.key, label: p.label, sum: 0, n: 0, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } }));
    let completed = 0, partial = 0, unparsed = 0;
    for (const r of rows) {
      if (!r.responded) continue;
      const answers = parseSurveyAnswers(r.response_text, points);
      r.survey_answers = answers;
      if (!answers) { unparsed++; continue; }
      if (Object.keys(answers).length >= points.length) completed++; else partial++;
      points.forEach((p, i) => {
        const v = answers[p.key];
        if (v == null) return;
        perPoint[i].sum += v; perPoint[i].n += 1; perPoint[i].distribution[v] += 1;
      });
    }
    survey = {
      points: perPoint.map((p) => ({ key: p.key, label: p.label, n: p.n, avg: p.n ? Math.round((p.sum / p.n) * 100) / 100 : null, distribution: p.distribution })),
      completed, partial, unparsed,
    };
  }

  const sent = rows.length;
  const responded = rows.filter((r) => r.responded).length;
  return {
    campaign: view,
    document: doc ? { slug: doc.slug, title: doc.title || doc.slug } : null,
    sent, responded,
    response_rate: sent > 0 ? Math.round((responded / sent) * 1000) / 10 : 0,
    survey,
    affiliates: rows,
  };
}
