// Semilla de la CAMPANA DE RENOVACION ANUAL: escenario de demo para el manual de usuario de la
// Mesa Omnicanal + Campanas. Agrega afiliados (personas, no empresas -- distinto del universo de
// EXTRA_CUSTOMERS de seedActivity.js, que son clientes B2B), una campana de aviso de renovacion,
// y conversaciones ida-y-vuelta representativas de los canales (WhatsApp/email/simulacion) con
// las respuestas del bot fundadas en la base de conocimiento de renovacion (ver
// config/knowledgeBase.js). Mismo patron que seedActivity.js: opt-in, idempotente (marca sus
// filas con seed_renewal), timestamps derivados de Date.now() al arrancar. ASCII puro (SQ 3).
//
// Honesto: las respuestas del bot son TEXTO DE DEMO escrito a mano que
// representa el tipo de respuesta que un redactor fundaria en la base de conocimiento (no son
// una llamada real en el momento de sembrar -- sembrar corre en el arranque, sincronico). La
// clasificacion deterministica SI esta operativa (domain/brain.js) y se ejercita en vivo con
// cada mensaje entrante nuevo que llega a la Mesa.
import { createCampaign, listCampaigns } from '../domain/campaigns.js';
import { campaignChannels } from '../config/campaignDocs.js';
import { mailbox } from './mailbox.js';

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;

const AFFILIATES = [
  { code: 'AFI-001', name: 'Contacto 001', email: mailbox('contacto001', 'mail.example'), phone: '555-0004', pool: 'cartera_norte' },
  { code: 'AFI-002', name: 'Contacto 002', email: mailbox('contacto002', 'mail.example'), phone: '555-0006', pool: 'cartera_sur' },
  { code: 'AFI-003', name: 'Contacto 003', email: mailbox('contacto003', 'mail.example'), phone: '555-0007', pool: 'cartera_norte' },
  { code: 'AFI-004', name: 'Contacto 004', email: mailbox('contacto004', 'mail.example'), phone: '555-0002', pool: 'cartera_sur' },
  { code: 'AFI-005', name: 'Contacto 005', email: mailbox('contacto005', 'mail.example'), phone: '555-0003', pool: 'cartera_norte' },
  { code: 'AFI-006', name: 'Contacto 006', email: mailbox('contacto006', 'mail.example'), phone: '555-0005', pool: 'cartera_sur' },
  { code: 'AFI-007', name: 'Contacto 007', email: mailbox('contacto007', 'mail.example'), phone: '555-0001', pool: null },
];

const CHANNELS = {
  whatsapp: { channel: 'whatsapp_waba', account_slug: 'waba_demo_crm' },
  email: { channel: 'email', account_slug: 'email_soporte' },
  simulacion: { channel: 'simulacion', account_slug: null },
};

export function seedRenewalCampaign(system) {
  const { store } = system;
  if (store.findOne('att_conversations', (c) => c.seed_renewal)) return { skipped: true };

  const nowMs = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const byCode = (code) => store.findOne('crm_customers', (c) => c.code === code);
  const userId = (username) => {
    const u = store.findOne('users', (x) => x.username === username);
    return u ? u.id : null;
  };
  const repForPool = (pool) => (pool === 'cartera_sur' ? 'rep2' : 'rep1');

  // --- Afiliados (personas, idempotente por code) ---
  for (const a of AFFILIATES) {
    if (!byCode(a.code)) {
      store.insert('crm_customers', {
        code: a.code, name: a.name, tax_id: null, email: a.email, phone: a.phone,
        credit_limit: 0, channel: 'renovacion', pool: a.pool, active: 1, attributes_json: {},
        created_at: iso(nowMs - 20 * DAY),
      });
    }
  }

  const mkConv = ({ code, ch, startDaysAgo, status, intent, confidence, assigned, escalation_reason, attended_by, routed_by, updatedOffMin, messages }) => {
    const cust = byCode(code);
    const chDef = CHANNELS[ch];
    const external_id = ch === 'whatsapp' ? cust.phone : ch === 'email' ? cust.email : `sim-${cust.code}`;
    const startMs = nowMs - startDaysAgo * DAY;
    let contact = store.findOne('att_contacts', (x) => x.channel === chDef.channel && x.external_id === external_id);
    if (!contact) {
      contact = store.insert('att_contacts', {
        channel: chDef.channel, external_id, display_name: cust.name,
        customer_id: cust.id, created_at: iso(startMs), seed_renewal: true,
      });
    }
    const pool = assigned ? cust.pool : null;
    const repUid = assigned && pool ? userId(repForPool(pool)) : null;
    const conv = store.insert('att_conversations', {
      channel: chDef.channel, account_slug: chDef.account_slug,
      contact_id: contact.id, contact_external_id: external_id, contact_display: cust.name,
      customer_id: cust.id, status,
      assigned_profile: assigned ? 'rep_atencion' : (status === 'hitl' ? 'coordinador_atencion' : null),
      assigned_user_id: repUid, pool_slug: assigned ? pool : null,
      last_intent: intent || null, last_confidence: confidence ?? null,
      escalation_reason: escalation_reason || null, attended_by: attended_by || null,
      routed_by: routed_by || null, has_open_management: false, open_run_id: null,
      created_at: iso(startMs), updated_at: iso(startMs + (updatedOffMin || 0) * MIN),
      seed_renewal: true,
    });
    for (const m of messages) {
      store.insert('att_messages', {
        conversation_id: conv.id, account_slug: chDef.account_slug,
        direction: m.dir, author: m.author, text: m.text,
        intent: m.intent || null, confidence: m.confidence ?? null, brain: m.brain || null,
        refs: m.refs || null, created_at: iso(startMs + (m.off || 0) * MIN), seed_renewal: true,
      });
    }
    return conv;
  };

  const CAMPAIGN_OUT = { dir: 'out', author: 'bot', text: 'Hola! Tu membresia vence pronto. Si renovas antes del vencimiento accedes a 10% de descuento de contado o 3 cuotas sin interes, y mantenes el 100% de tu antiguedad. Responde este mensaje para renovar o si tenes alguna duda, te ayudamos enseguida.', off: 0 };

  // 1) WhatsApp -- pregunta por el beneficio de renovar antes -> auto_info, respuesta fundada
  //    en la base de conocimiento (renovacion_beneficios).
  mkConv({
    code: 'AFI-001', ch: 'whatsapp', startDaysAgo: 3, status: 'open', intent: 'info', confidence: 0.88,
    updatedOffMin: 6,
    messages: [
      CAMPAIGN_OUT,
      { dir: 'in', author: 'customer', intent: 'info', off: 4, text: 'Hola! Si renuevo ahora que descuento me queda y pierdo la antiguedad que tengo?' },
      { dir: 'out', author: 'bot', brain: 'heuristico', intent: 'info', off: 6,
        text: 'Si renovas antes del vencimiento te queda un 10% de descuento pagando de contado, o 3 cuotas sin interes si preferis financiarlo. Y no, no perdes nada: se te acredita el 100% de tu antiguedad acumulada como afiliada. Queres que te ayude a confirmar la renovacion?',
        refs: [{ ref: 'kb:renovacion_beneficios', title: 'Beneficios por renovacion anticipada', kind: 'kb' }] },
    ],
  });

  // 2) Email -- pregunta que pasa si no llega a renovar a tiempo -> auto_info (renovacion_politica).
  mkConv({
    code: 'AFI-002', ch: 'email', startDaysAgo: 2, status: 'open', intent: 'info', confidence: 0.85,
    updatedOffMin: 12,
    messages: [
      CAMPAIGN_OUT,
      { dir: 'in', author: 'customer', intent: 'info', off: 30, text: 'Este mes no llego a pagar justo en la fecha, que pasa si me atraso unos dias?' },
      { dir: 'out', author: 'bot', brain: 'heuristico', intent: 'info', off: 45,
        text: 'No hay problema: tenes 10 dias corridos de gracia desde el vencimiento para renovar sin perder tu antiguedad ni tus beneficios. Eso si, el descuento por renovacion anticipada solo aplica si renovas antes del vencimiento, no durante la gracia. Pasado ese plazo la membresia queda suspendida hasta que regularices.',
        refs: [{ ref: 'kb:renovacion_politica', title: 'Politica de renovacion anual de membresia', kind: 'kb' }] },
    ],
  });

  // 3) Simulacion -- saludo simple, sin necesidad de IA real (muestra el flujo base).
  mkConv({
    code: 'AFI-007', ch: 'simulacion', startDaysAgo: 1, status: 'open', intent: 'saludo', confidence: 0.95,
    updatedOffMin: 1,
    messages: [
      { dir: 'in', author: 'customer', intent: 'saludo', off: 0, text: 'Hola, buenas tardes' },
      { dir: 'out', author: 'bot', brain: 'heuristico', intent: 'saludo', off: 1, text: 'Hola! Soy el asistente de la empresa. Puedo ayudarte con informacion de tu renovacion. En que te ayudo?' },
    ],
  });

  // 4) WhatsApp -- pregunta por la documentacion necesaria -> auto_info (renovacion_documentacion).
  mkConv({
    code: 'AFI-003', ch: 'whatsapp', startDaysAgo: 4, status: 'open', intent: 'info', confidence: 0.83,
    updatedOffMin: 5,
    messages: [
      CAMPAIGN_OUT,
      { dir: 'in', author: 'customer', intent: 'info', off: 3, text: 'Que documentacion tengo que mandar para renovar?' },
      { dir: 'out', author: 'bot', brain: 'heuristico', intent: 'info', off: 5,
        text: 'Para renovar solo necesitamos tu DNI vigente, tu domicilio actual si cambio en el ultimo anio, y el medio de pago para debitar la cuota. No hace falta que reenvies el legajo completo. Todo lo podes mandar por este mismo chat.',
        refs: [{ ref: 'kb:renovacion_documentacion', title: 'Documentacion necesaria para renovar', kind: 'kb' }] },
    ],
  });

  // 5) Email -- pide hablar con un asesor para cambiar de plan al renovar -> deriva sin asignar (backlog).
  mkConv({
    code: 'AFI-004', ch: 'email', startDaysAgo: 1, status: 'hitl', intent: 'handoff', confidence: 0.35,
    escalation_reason: 'low_confidence', updatedOffMin: 0,
    messages: [
      CAMPAIGN_OUT,
      { dir: 'in', author: 'customer', intent: 'handoff', off: 20, text: 'Quiero hablar con alguien para ver si me conviene pasarme a un plan superior al renovar.' },
    ],
  });

  // 6) WhatsApp -- en curso con un asesor: quiere renovar YA con el descuento (cuenta/transaccion).
  mkConv({
    code: 'AFI-005', ch: 'whatsapp', startDaysAgo: 0, status: 'hitl', intent: 'transaccion', confidence: 0.72,
    assigned: true, escalation_reason: 'transaction_needs_human', routed_by: 'pool', updatedOffMin: 8,
    messages: [
      CAMPAIGN_OUT,
      { dir: 'in', author: 'customer', intent: 'transaccion', off: 5, text: 'Quiero renovar ya mismo aprovechando el descuento, como sigo?' },
      { dir: 'out', author: 'bot', brain: 'heuristico', intent: 'transaccion', off: 6, text: 'Perfecto, te derivo con un asesor para confirmar el pago y dejar tu renovacion cerrada con el descuento.' },
      { dir: 'in', author: 'customer', off: 8, text: 'Genial, quedo atenta.' },
    ],
  });

  // 7) Email -- cerrada: afiliado renovo, asesor confirmo con el descuento aplicado.
  mkConv({
    code: 'AFI-006', ch: 'email', startDaysAgo: 5, status: 'closed', intent: 'transaccion', confidence: 0.78,
    assigned: true, attended_by: 'rep_atencion', routed_by: 'pool', updatedOffMin: 90,
    messages: [
      CAMPAIGN_OUT,
      { dir: 'in', author: 'customer', intent: 'transaccion', off: 40, text: 'Quiero renovar de contado para aprovechar el descuento.' },
      { dir: 'out', author: 'bot', brain: 'heuristico', intent: 'transaccion', off: 41, text: 'Te derivo con un asesor para procesar el pago de contado con el 10% de descuento.' },
      { dir: 'in', author: 'customer', off: 50, text: 'Gracias, quedo a la espera.' },
      { dir: 'out', author: 'agent', off: 90, text: 'Hola Norma! Ya procese tu renovacion de contado con el 10% de descuento aplicado. Tu membresia queda vigente por 12 meses mas. Cualquier cosa, escribinos.' },
    ],
  });

  // --- Campana (agenda) de renovacion, si todavia no existe ---
  let campaignCreated = false;
  if (system.orchestrator && !listCampaigns(system).some((c) => (c.name || '').includes('Renovacion'))) {
    const recipients = AFFILIATES.map((a) => ({ external_id: a.phone, name: a.name }));
    try {
      createCampaign(system, {
        function: 'informacion', channel: campaignChannels('informacion').includes('whatsapp_waba') ? 'whatsapp_waba' : 'simulacion',
        document: 'aviso_renovacion_anual', cron_expr: '0 9 1 3,9 *', recipients, name: 'Renovacion anual',
      });
      campaignCreated = true;
    } catch { /* doc/sazanami ausente: se omite, no tumba el arranque */ }
  }

  return { affiliates: AFFILIATES.length, conversations: 7, campaignCreated };
}
