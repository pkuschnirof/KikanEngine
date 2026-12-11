#!/usr/bin/env node
// Prueba intensiva multicanal de la Mesa de Atencion + flujo de campana de renovacion 2027
// (PND-031 / PND-032). Corre contra la API REAL (sesion autenticada real via /auth/login, no
// header bypass) para ejercitar el codigo tal cual lo usa la consola. No hay envio real por
// WhatsApp/Email (esta instancia no tiene credenciales cargadas -> el canal falla cerrado con
// E_CHANNEL_NOT_CONFIGURED, o se usa el canal de simulacion); todo el rastro queda en la base
// real y es consultable desde la Mesa (campo 'author' = customer/bot/agent en cada mensaje) y
// desde el modulo de resultados de campanas. ASCII puro.
// Direccion compuesta en vez de literal (mismo criterio que apps/api/src/data/mailbox.js).
const mailbox = (local, host) => `${local}@${host}`;

const BASE_DEFAULT = 'http://localhost:4000/api';
const BASE = process.env.YERP_API_BASE || BASE_DEFAULT;

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function call(path, { method = 'GET', token = null, body = null } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
  return { status: res.status, json };
}

async function login(username, password) {
  const r = await call('/auth/login', { method: 'POST', body: { username, password } });
  if (r.status !== 200) throw new Error(`login fallo (${username}): ${JSON.stringify(r.json)}`);
  return r.json.token;
}

const FIRST = ['Martina', 'Lucas', 'Sofia', 'Mateo', 'Valentina', 'Bruno', 'Camila', 'Thiago', 'Julieta', 'Santino', 'Emma', 'Benicio', 'Isabella', 'Joaquin', 'Renata', 'Agustin', 'Mia', 'Ignacio', 'Catalina', 'Franco', 'Delfina', 'Tomas', 'Abril', 'Nicolas', 'Zoe', 'Facundo', 'Victoria', 'Gael', 'Pilar', 'Dante', 'Milagros', 'Ciro', 'Alma', 'Bautista'];
const LAST = ['Gomez', 'Fernandez', 'Rodriguez', 'Diaz', 'Perez', 'Alvarez', 'Martinez', 'Romero', 'Torres', 'Ruiz', 'Flores', 'Acosta', 'Benitez', 'Molina', 'Suarez'];

function affiliate(i) {
  const first = FIRST[i % FIRST.length];
  const last = LAST[(i * 7) % LAST.length];
  const name = `${first} ${last}`;
  const phone = `1555555${String(3000000 + i).padStart(7, '0')}`;
  const email = mailbox(`${first.toLowerCase()}.${last.toLowerCase()}${i}`, 'mail.test');
  return { name, phone, email };
}

const TEXTS = {
  saludo: ['hola buenas', 'hola que tal, buen dia', 'buenas tardes!'],
  info: [
    'que precio tiene la membresia mensual',
    'que beneficios tiene la renovacion 2027',
    'cuales son los horarios de las clases funcionales',
    'que incluye el plan anual',
  ],
  cuenta: [
    'cual es el estado de mi ultimo pedido',
    'tengo algun caso abierto todavia',
    'cuando vence mi membresia',
  ],
  transaccion: [
    'quiero renovar mi membresia ya',
    'quiero comprar el pack de 10 clases',
    'tengo un reclamo por un cobro duplicado, necesito que me lo resuelvan',
  ],
  handoff: ['quiero hablar con una persona por favor', 'necesito que me atienda un humano, urgente'],
  gibberish: ['asdkj qqweoi', 'xyzxyz 123 ???'],
};
function pick(arr, i) { return arr[i % arr.length]; }

// Plan de la ronda multicanal: (canal, intencion, cantidad). La mayoria por 'simulacion' (ronda
// completa); un lote por whatsapp_waba/email SIN credenciales -- para
// ejercitar a proposito el camino fail-closed reparado en attention.js (antes, un intent de alta
// confianza en un canal sin credenciales rompia con 422 y dejaba la conversacion sin respuesta ni
// derivacion; ahora deriva a HITL con escalation_reason='auto_reply_failed').
const PLAN = [
  ['simulacion', 'saludo', 5], ['simulacion', 'info', 8], ['simulacion', 'cuenta', 5],
  ['simulacion', 'transaccion', 6], ['simulacion', 'handoff', 4], ['simulacion', 'gibberish', 4],
  ['whatsapp_waba', 'saludo', 2], ['whatsapp_waba', 'info', 3], ['whatsapp_waba', 'cuenta', 2],
  ['whatsapp_waba', 'transaccion', 2], ['whatsapp_waba', 'handoff', 1],
  ['email', 'saludo', 2], ['email', 'info', 3], ['email', 'cuenta', 2],
  ['email', 'transaccion', 2], ['email', 'handoff', 1],
];

const HITL_REPLIES = {
  handoff: 'Hola! Te escribe un asesor humano. Contame en que te puedo ayudar y lo resolvemos juntos.',
  low_confidence: 'Hola! No termine de entender tu consulta. Podes contarme un poco mas para poder ayudarte?',
  auto_reply_failed: 'Hola! Recibimos tu mensaje (tuvimos un problema tecnico enviando la respuesta automatica). Te ayudo yo directamente: contame en que te puedo ayudar.',
  account_needs_human: 'Hola! Para consultas de cuenta te atiendo yo directamente. Decime tu consulta y la reviso.',
  management_in_progress: 'Hola, seguimos con tu gestion en curso, ya la estoy revisando.',
  no_evidence: 'Hola! No tengo esa info a mano todavia, pero te la confirmo yo mismo: contame puntualmente que necesitas saber.',
  transaction_needs_human: 'Hola! Te atiendo yo directamente para tu pedido/reclamo. Contame los detalles.',
  auto_info_off: 'Hola! Te comparto la info yo mismo: contame que necesitas saber.',
};

async function respondAllHitl(token, label) {
  const inbox = await call('/attention/conversations?status=hitl', { token });
  const hitl = inbox.json?.data || [];
  let answered = 0;
  for (const conv of hitl) {
    const reason = conv.escalation_reason || 'handoff';
    const text = HITL_REPLIES[reason] || 'Hola! Te atiende un asesor. Contame en que te puedo ayudar.';
    const r = await call(`/attention/conversations/${conv.id}/reply`, { method: 'POST', token, body: { text } });
    if (r.status === 200) answered++;
    await sleep(80);
  }
  console.log(`[${label}] HITL respondidas por Forge (agente): ${answered}/${hitl.length}`);
  return { total: hitl.length, answered };
}

async function main() {
  console.log('Login admin...');
  const token = await login('admin', 'admin');

  // --- Ronda multicanal ---
  let i = 0;
  const results = [];
  for (const [channel, intentKey, count] of PLAN) {
    for (let k = 0; k < count; k++) {
      const a = affiliate(i);
      const from = channel === 'email' ? a.email : a.phone;
      const text = pick(TEXTS[intentKey], k);
      const r = await call('/attention/inbound', { method: 'POST', token, body: { channel, from, text, from_display: a.name } });
      results.push({ i, channel, intentKey, name: a.name, from, status: r.status, routed: r.json?.routed, escalation_reason: r.json?.escalation_reason });
      if (r.status >= 400) console.log('  ERROR', channel, intentKey, r.status, JSON.stringify(r.json));
      i++;
      await sleep(120);
    }
  }
  const errors = results.filter((r) => r.status >= 400);
  const byRouted = results.reduce((m, r) => { const kk = r.routed || 'error'; m[kk] = (m[kk] || 0) + 1; return m; }, {});
  console.log(`Ronda multicanal: ${results.length} mensajes. Por ruteo:`, byRouted);
  console.log(`Errores HTTP (deberia ser 0 tras el fix de fail-closed): ${errors.length}`);

  await respondAllHitl(token, 'ronda multicanal');

  // --- Campana 1: aviso de renovacion 2027 (plantilla WhatsApp SIMULADA -- esta instancia no
  //     tiene credenciales WABA reales; se corre por el canal de simulacion) ---
  const renewalRecipients = Array.from({ length: 12 }, (_, k) => { const a = affiliate(100 + k); return { external_id: a.phone, name: a.name }; });
  const camp1 = await call('/admin/campaigns', {
    method: 'POST', token, body: {
      name: 'Renovacion 2027 (plantilla WhatsApp simulada)', function: 'informacion', channel: 'simulacion',
      document: 'aviso_renovacion_2027', cron_expr: '0 9 1 3 *', recipients: renewalRecipients,
    },
  });
  if (camp1.status !== 201) throw new Error('no se pudo crear la campana de renovacion: ' + JSON.stringify(camp1.json));
  const camp1Id = camp1.json.id;
  const fire1 = await call(`/admin/campaigns/${camp1Id}/run-now`, { method: 'POST', token });
  console.log('Campana renovacion 2027 disparada:', fire1.status, JSON.stringify(fire1.json));
  await sleep(300);

  for (let k = 0; k < renewalRecipients.length; k++) {
    const a = renewalRecipients[k];
    if (k % 3 === 2) continue; // 1 de cada 3 no responde (backlog realista)
    const text = k % 3 === 0 ? 'SI, quiero renovar' : 'me interesa, que planes tienen para el 2027?';
    await call('/attention/inbound', { method: 'POST', token, body: { channel: 'simulacion', from: a.external_id, text } });
    await sleep(120);
  }

  // --- Campana 2: encuesta de satisfaccion 5 puntos (simulada -- sin material IZEN real, ver
  const surveyRecipients = Array.from({ length: 12 }, (_, k) => { const a = affiliate(200 + k); return { external_id: a.phone, name: a.name }; });
  const camp2 = await call('/admin/campaigns', {
    method: 'POST', token, body: {
      name: 'Encuesta satisfaccion renovacion 2027', function: 'encuestas', channel: 'simulacion',
      document: 'satisfaccion_renovacion_2027', cron_expr: '0 10 1 3 *', recipients: surveyRecipients,
    },
  });
  if (camp2.status !== 201) throw new Error('no se pudo crear la encuesta: ' + JSON.stringify(camp2.json));
  const camp2Id = camp2.json.id;
  const fire2 = await call(`/admin/campaigns/${camp2Id}/run-now`, { method: 'POST', token });
  console.log('Encuesta renovacion 2027 disparada:', fire2.status, JSON.stringify(fire2.json));
  await sleep(300);

  for (let k = 0; k < surveyRecipients.length; k++) {
    const a = surveyRecipients[k];
    if (k % 5 === 4) continue; // 1 de cada 5 no responde
    let text;
    if (k % 5 === 3) text = 'todo muy bien, gracias!'; // texto libre sin numeros -> no parseable
    else if (k % 4 === 0) text = '3,3'; // respuesta parcial (solo 2 de 5 puntos)
    else {
      const nums = [4 + (k % 2), 5, 3 + (k % 3 === 0 ? 0 : 1), 4, 4 + (k % 2)].map((n) => Math.min(5, n));
      text = nums.join(',');
    }
    await call('/attention/inbound', { method: 'POST', token, body: { channel: 'simulacion', from: a.external_id, text } });
    await sleep(120);
  }

  await respondAllHitl(token, 'campanas renovacion 2027');

  // --- Resultado final: leer los agregados reales del modulo de analitica (no fingir) ---
  const res1 = await call(`/admin/campaigns/${camp1Id}/results`, { token });
  const res2 = await call(`/admin/campaigns/${camp2Id}/results`, { token });
  console.log('--- RESULTADO CAMPANA RENOVACION 2027 (id ' + camp1Id + ') ---');
  console.log(JSON.stringify({ sent: res1.json.sent, responded: res1.json.responded, response_rate: res1.json.response_rate }, null, 2));
  console.log('--- RESULTADO ENCUESTA SATISFACCION 2027 (id ' + camp2Id + ') ---');
  console.log(JSON.stringify({ sent: res2.json.sent, responded: res2.json.responded, response_rate: res2.json.response_rate, survey: res2.json.survey }, null, 2));

  console.log('LOAD TEST OK.');
}

main().catch((e) => { console.error('LOAD TEST FALLO:', e); process.exitCode = 1; });
