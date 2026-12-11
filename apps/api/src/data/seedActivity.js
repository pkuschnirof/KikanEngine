// Semilla de ACTIVIDAD demo: por encima de los datos maestros (seedCatalog), puebla la
// operacion viva de todos los modulos para que la consola muestre numeros reales:
//   - Cartera CRM ampliada (clientes por pool).
//   - Pedidos de venta (draft / confirmed / delivered) + lineas.
//   - Casos de postventa (reclamo / garantia / devolucion / consulta; abiertos y resueltos).
//   - Conversaciones + mensajes de la Mesa de Atencion (las "llamadas"): auto-resueltas por el
//     bot, derivadas sin asignar (backlog), en curso con un REP, atendidas y cerradas -- con
//     timestamps ESPARCIDOS en el tiempo para que el tablero de Metricas de la Mesa muestre
//     funnel, serie por dia, rankings de REP/cartera y deteccion de anormalidades reales.
//   - Listas de precio (minorista / mayorista) con una version publicada + items.
//   - Campanas (agendas cron) de informacion / promocion / encuesta.
//
// Es OPT-IN y SEPARADO de seedCatalog: corre SOLO cuando el runtime pide seedActivity (index.js),
// NUNCA en los tests del motor (que arman su propio dataset con seedDemo). Idempotente: marca sus
// conversaciones con seed_activity y no vuelve a sembrar si ya existen. ASCII puro (SQ 3). Los
// timestamps se derivan de Date.now() al arrancar (dato demo, no un fixture de test).
import { createCampaign, listCampaigns } from '../domain/campaigns.js';
import { mailbox } from './mailbox.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

// Clientes extra para dar volumen a la cartera. Idempotente por code. pool null -> cae al
// Coordinador (genera backlog sin asignar, util para el tablero de anormalidades).
const EXTRA_CUSTOMERS = [
  { code: 'CLI-003', name: 'Perfumeria Belle', tax_id: '30-33333333-3', email: mailbox('ventas', 'belle.example'), phone: '555-0010', credit_limit: 300000, channel: 'minorista', pool: 'cartera_norte' },
  { code: 'CLI-004', name: 'Cadena Salud SA', tax_id: '30-44444444-4', email: mailbox('compras', 'cadenasalud.example'), phone: '555-0018', credit_limit: 800000, channel: 'mayorista', pool: 'cartera_sur' },
  { code: 'CLI-005', name: 'Kiosco Central', tax_id: '30-55555555-5', email: mailbox('central', 'kiosco.example'), phone: '555-0009', credit_limit: 120000, channel: 'minorista', pool: 'cartera_norte' },
  { code: 'CLI-006', name: 'Drogueria del Este', tax_id: '30-66666666-6', email: mailbox('pedidos', 'drogueste.example'), phone: '555-0015', credit_limit: 600000, channel: 'mayorista', pool: 'cartera_sur' },
  { code: 'CLI-007', name: 'Farmacia Norte', tax_id: '30-77777777-7', email: mailbox('info', 'farmanorte.example'), phone: '555-0017', credit_limit: 250000, channel: 'minorista', pool: 'cartera_norte' },
  { code: 'CLI-008', name: 'Mayorista Sur SRL', tax_id: '30-88888888-8', email: mailbox('compras', 'maysur.example'), phone: '555-0012', credit_limit: 70000, channel: 'mayorista', pool: 'cartera_sur' },
  { code: 'CLI-009', name: 'Cosmetica Luna', tax_id: '30-99999999-9', email: mailbox('hola', 'luna.example'), phone: '555-0013', credit_limit: 180000, channel: 'minorista', pool: null },
  { code: 'CLI-010', name: 'Distribuidora Andina', tax_id: '30-00000000-0', email: mailbox('ventas', 'andina.example'), phone: '555-0016', credit_limit: 900000, channel: 'mayorista', pool: null },
];

// Pedidos de venta demo: [code cliente, estado, cantidad, precio unitario, dias atras].
const ORDERS = [
  ['CLI-001', 'delivered', 20, 1800, 22],
  ['CLI-002', 'delivered', 200, 1500, 20],
  ['CLI-003', 'delivered', 30, 1800, 16],
  ['CLI-004', 'confirmed', 150, 1550, 12],
  ['CLI-005', 'confirmed', 25, 1800, 9],
  ['CLI-006', 'delivered', 120, 1520, 8],
  ['CLI-007', 'draft', 18, 1800, 5],
  ['CLI-002', 'confirmed', 180, 1500, 4],
  ['CLI-008', 'draft', 90, 1560, 2],
  ['CLI-001', 'draft', 15, 1800, 1],
];

// Casos de postventa: [code cliente, tipo, estado, reembolso, dias atras].
const CASES = [
  ['CLI-001', 'reclamo', 'resolved', 0, 18],
  ['CLI-002', 'garantia', 'resolved', 0, 14],
  ['CLI-004', 'devolucion', 'resolved', 27000, 10],
  ['CLI-003', 'consulta', 'resolved', 0, 7],
  ['CLI-006', 'reclamo', 'open', 0, 3],
  ['CLI-005', 'garantia', 'open', 15000, 1],
];

// Listas de precio: [code, nombre, moneda, precio base, precio frasco].
const PRICE_LISTS = [
  ['minorista', 'Lista Minorista', 'ARS', 1800, 1800],
  ['mayorista', 'Lista Mayorista', 'ARS', 1500, 1500],
];

// Plan de conversaciones de la Mesa. Cada fila: [kind, code cliente|null, canal(idx), dias atras].
// canal idx: 0 = whatsapp_waba, 1 = email, 2 = simulacion. kind determina estado/mensajes/metricas.
const CHANNELS = [
  { channel: 'whatsapp_waba', account_slug: 'waba_demo_crm' },
  { channel: 'email', account_slug: 'email_soporte' },
  { channel: 'simulacion', account_slug: null },
];

const CONVO_PLAN = [
  // Auto-resueltas por el bot (open, sin humano) -> tasa de automatizacion.
  ['auto_saludo', 'CLI-003', 0, 0],
  ['auto_info', 'CLI-005', 1, 1],
  ['auto_saludo', 'CLI-007', 0, 2],
  ['auto_info', 'CLI-001', 1, 3],
  ['auto_saludo', null, 2, 4],
  ['auto_info', 'CLI-004', 1, 5],
  ['auto_saludo', 'CLI-006', 0, 6],
  ['auto_info', 'CLI-002', 1, 8],
  // Derivadas sin asignar (hitl sin REP) -> backlog + anormalidades por envejecimiento.
  ['backlog', 'CLI-009', 0, 1],
  ['backlog', null, 2, 0],
  ['backlog', 'CLI-010', 1, 2],
  ['backlog', 'CLI-008', 0, 3],
  // En curso con un REP (hitl asignada), con entrante sin responder (no leidos).
  ['hitl', 'CLI-003', 0, 0],
  ['hitl', 'CLI-004', 1, 1],
  ['hitl', 'CLI-007', 0, 2],
  ['hitl', 'CLI-006', 1, 4],
  // Atendidas por un agente (respuesta humana) -> tiempo de respuesta del agente.
  ['attended', 'CLI-005', 0, 1, 10],
  ['attended', 'CLI-002', 1, 2, 14],
  ['attended', 'CLI-003', 0, 3, 6],
  ['attended', 'CLI-004', 1, 5, 50], // agente lento (>30 min) -> anomalia SLA
  ['attended', 'CLI-007', 0, 7, 9],
  ['attended', 'CLI-006', 1, 9, 12],
  // Cerradas (resueltas) -> tiempo de resolucion; la ultima es un outlier deliberado.
  ['closed', 'CLI-001', 0, 2, 30],
  ['closed', 'CLI-002', 1, 4, 45],
  ['closed', 'CLI-005', 0, 6, 60],
  ['closed', 'CLI-004', 1, 8, 90],
  ['closed', 'CLI-006', 1, 10, 75],
  ['closed', 'CLI-003', 0, 12, 480], // outlier de resolucion (8 h)
];

export function seedActivity(system) {
  const { store } = system;
  // Idempotencia: si ya sembramos actividad, no repetir (evita duplicar en un doble arranque).
  if (store.findOne('att_conversations', (c) => c.seed_activity)) {
    return { skipped: true };
  }

  const nowMs = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const byCode = (code) => store.findOne('crm_customers', (c) => c.code === code);
  const userId = (username) => {
    const u = store.findOne('users', (x) => x.username === username);
    return u ? u.id : null;
  };
  const repForPool = (pool) => (pool === 'cartera_sur' ? 'rep2' : 'rep1');

  // --- Cartera CRM ampliada (idempotente por code) ---
  for (const c of EXTRA_CUSTOMERS) {
    if (!byCode(c.code)) {
      store.insert('crm_customers', {
        code: c.code, name: c.name, tax_id: c.tax_id || null, email: c.email || null,
        phone: c.phone || null, credit_limit: c.credit_limit || 0, channel: c.channel || null,
        pool: c.pool || null, active: 1, attributes_json: {}, created_at: iso(nowMs - 30 * DAY),
      });
    }
  }

  const finished = store.findOne('products', (p) => p.code === 'LOCION-LAV-500');
  const frasco = finished
    ? store.findOne('product_presentations', (x) => x.product_id === finished.id && /Frasco/.test(x.level_name || ''))
    : null;

  // --- Pedidos de venta + lineas ---
  for (const [code, status, qty, unit, daysAgo] of ORDERS) {
    const cust = byCode(code);
    if (!cust || !finished) continue;
    const createdMs = nowMs - daysAgo * DAY;
    const lineTotal = qty * unit;
    const order = store.insert('crm_orders', {
      customer_id: cust.id, status, discount_pct: 0, currency: 'ARS', total: lineTotal,
      price_version_id: null, created_by: userId('vendedor'),
      confirmed_by: status === 'confirmed' || status === 'delivered' ? userId('coordinador') : null,
      confirmed_at: status === 'confirmed' || status === 'delivered' ? iso(createdMs + 2 * HOUR) : null,
      delivered_by: status === 'delivered' ? userId('coordinador') : null,
      delivered_at: status === 'delivered' ? iso(createdMs + 1 * DAY) : null,
      created_at: iso(createdMs), seed_activity: true,
    });
    store.insert('crm_order_items', {
      order_id: order.id, product_id: finished.id, presentation_id: frasco ? frasco.id : null,
      qty, unit_price: unit, line_total: lineTotal, price_version_id: null, price_derived: 0,
    });
  }

  // --- Casos de postventa ---
  for (const [code, caseType, status, refund, daysAgo] of CASES) {
    const cust = byCode(code);
    if (!cust) continue;
    const createdMs = nowMs - daysAgo * DAY;
    store.insert('crm_cases', {
      customer_id: cust.id, order_id: null, case_type: caseType,
      description: `Caso de ${caseType} del cliente ${cust.name}.`,
      refund_amount: refund || 0, status,
      resolution: status === 'resolved' ? 'Resuelto por el equipo comercial.' : null,
      created_by: userId('coordinador'),
      resolved_by: status === 'resolved' ? userId('gcomercial') : null,
      resolved_at: status === 'resolved' ? iso(createdMs + 2 * DAY) : null,
      created_at: iso(createdMs), seed_activity: true,
    });
  }

  // --- Listas de precio con una version publicada + items ---
  for (const [code, name, currency, basePrice, presPrice] of PRICE_LISTS) {
    if (store.findOne('price_lists', (x) => x.code === code)) continue;
    const pl = store.insert('price_lists', { code, name, currency, active: 1, created_at: iso(nowMs - 40 * DAY) });
    const ver = store.insert('price_list_versions', {
      price_list_id: pl.id, version: 1, status: 'published',
      effective_from: iso(nowMs - 40 * DAY), effective_to: null,
      notes: 'Version inicial demo', created_by: userId('admin'),
      published_at: iso(nowMs - 40 * DAY), created_at: iso(nowMs - 40 * DAY),
    });
    if (finished) {
      store.insert('price_list_items', { version_id: ver.id, product_id: finished.id, presentation_id: null, unit_price: basePrice });
      if (frasco) store.insert('price_list_items', { version_id: ver.id, product_id: finished.id, presentation_id: frasco.id, unit_price: presPrice });
    }
  }

  // --- Conversaciones + mensajes de la Mesa de Atencion ---
  const externalFor = (cust, channel, idx) => {
    if (channel === 'whatsapp_waba') return cust ? cust.phone : `555-10${String(idx).padStart(2, '0')}`;
    if (channel === 'email') return cust ? cust.email : mailbox(`contacto${idx}`, 'demo.example');
    return cust ? `sim-${cust.code}` : `sim-anon-${idx}`;
  };

  const makeConversation = (spec, idx) => {
    const ch = CHANNELS[spec.chIdx];
    const cust = spec.code ? byCode(spec.code) : null;
    const external_id = externalFor(cust, ch.channel, idx);
    const display = cust ? cust.name : 'Contacto ' + ch.channel;
    const startMs = nowMs - spec.startMin * MIN;

    let contact = store.findOne('att_contacts', (x) => x.channel === ch.channel && x.external_id === external_id);
    if (!contact) {
      contact = store.insert('att_contacts', {
        channel: ch.channel, external_id, display_name: display,
        customer_id: cust ? cust.id : null, created_at: iso(startMs), seed_activity: true,
      });
    }
    const conv = store.insert('att_conversations', {
      channel: ch.channel, account_slug: ch.account_slug || null,
      contact_id: contact.id, contact_external_id: external_id, contact_display: display,
      customer_id: cust ? cust.id : null,
      status: spec.status, assigned_profile: spec.assigned_profile || null,
      assigned_user_id: spec.assigned_user_id ?? null, pool_slug: spec.pool_slug || null,
      last_intent: spec.intent || null, last_confidence: spec.confidence ?? null,
      escalation_reason: spec.escalation_reason || null, attended_by: spec.attended_by || null,
      routed_by: spec.routed_by || null, has_open_management: false, open_run_id: null,
      created_at: iso(startMs), updated_at: iso(startMs + (spec.updatedOff || 0) * MIN),
      seed_activity: true,
    });
    for (const m of spec.messages) {
      store.insert('att_messages', {
        conversation_id: conv.id, account_slug: ch.account_slug || null,
        direction: m.dir, author: m.author, text: m.text || '',
        intent: m.intent || null, confidence: m.confidence ?? null, brain: m.brain || null,
        refs: null, created_at: iso(startMs + (m.off || 0) * MIN), seed_activity: true,
      });
    }
    return conv;
  };

  // Traduce una fila del plan a un spec concreto por escenario.
  const specForRow = (row) => {
    const [kind, code, chIdx, daysAgo, extra] = row;
    const cust = code ? byCode(code) : null;
    const pool = cust ? cust.pool : null;
    const rep = pool ? repForPool(pool) : null;
    const repUid = rep ? userId(rep) : null;
    const startMin = daysAgo * 1440 + 30; // dentro del dia, media hora despues del inicio
    const base = { chIdx, code, startMin };

    if (kind === 'auto_saludo') {
      return { ...base, status: 'open', intent: 'saludo', confidence: 0.95, updatedOff: 1,
        messages: [
          { dir: 'in', author: 'customer', intent: 'saludo', off: 0, text: 'Hola, buenas!' },
          { dir: 'out', author: 'bot', brain: 'heuristico', intent: 'saludo', off: 1, text: 'Hola! En que te puedo ayudar?' },
        ] };
    }
    if (kind === 'auto_info') {
      return { ...base, status: 'open', intent: 'info', confidence: 0.82, updatedOff: 2,
        messages: [
          { dir: 'in', author: 'customer', intent: 'info', off: 0, text: 'Que presentaciones tienen de la locion?' },
          { dir: 'out', author: 'bot', brain: 'heuristico', intent: 'info', off: 2, text: 'Tenemos caja, paquete y frasco de 500ml.' },
        ] };
    }
    if (kind === 'backlog') {
      return { ...base, status: 'hitl', intent: 'handoff', confidence: 0.4,
        assigned_profile: 'coordinador_atencion', assigned_user_id: null, pool_slug: null,
        escalation_reason: 'low_confidence', updatedOff: 0,
        messages: [
          { dir: 'in', author: 'customer', intent: 'handoff', off: 0, text: 'Necesito hablar con una persona por un tema puntual.' },
        ] };
    }
    if (kind === 'hitl') {
      return { ...base, status: 'hitl', intent: 'cuenta', confidence: 0.7,
        assigned_profile: 'rep_atencion', assigned_user_id: repUid, pool_slug: pool,
        escalation_reason: 'account_needs_human', routed_by: 'pool', updatedOff: 30,
        messages: [
          { dir: 'in', author: 'customer', intent: 'cuenta', off: 0, text: 'Queria consultar el estado de mi ultimo pedido.' },
          { dir: 'out', author: 'bot', brain: 'heuristico', intent: 'cuenta', off: 1, text: 'Te derivo con un asesor que ve tu cuenta.' },
          { dir: 'in', author: 'customer', intent: 'cuenta', off: 30, text: 'Gracias, quedo a la espera.' },
        ] };
    }
    if (kind === 'attended') {
      const agentOff = extra || 10;
      return { ...base, status: 'attended', intent: 'cuenta', confidence: 0.72,
        assigned_profile: 'rep_atencion', assigned_user_id: repUid, pool_slug: pool,
        attended_by: 'rep_atencion', routed_by: 'pool', updatedOff: agentOff,
        messages: [
          { dir: 'in', author: 'customer', intent: 'cuenta', off: 0, text: 'Hola, tengo una duda con mi factura.' },
          { dir: 'out', author: 'bot', brain: 'heuristico', intent: 'cuenta', off: 1, text: 'Un asesor te va a responder enseguida.' },
          { dir: 'in', author: 'customer', off: 5, text: 'Perfecto, gracias.' },
          { dir: 'out', author: 'agent', off: agentOff, text: 'Hola, soy del equipo. Ya reviso tu factura y te confirmo.' },
        ] };
    }
    // closed
    const resolMin = extra || 60;
    return { ...base, status: 'closed', intent: 'cuenta', confidence: 0.75,
      assigned_profile: 'rep_atencion', assigned_user_id: repUid, pool_slug: pool,
      attended_by: 'rep_atencion', routed_by: 'pool', updatedOff: resolMin,
      messages: [
        { dir: 'in', author: 'customer', intent: 'cuenta', off: 0, text: 'Tuve un problema con la entrega.' },
        { dir: 'out', author: 'bot', brain: 'heuristico', intent: 'cuenta', off: 1, text: 'Te paso con un asesor.' },
        { dir: 'in', author: 'customer', off: 6, text: 'Dale, gracias.' },
        { dir: 'out', author: 'agent', off: 15, text: 'Resuelto, coordinamos la reentrega para manana.' },
      ] };
  };

  let convCount = 0;
  CONVO_PLAN.forEach((row, i) => {
    makeConversation(specForRow(row), i);
    convCount++;
  });

  // --- Campanas (agendas cron) -- solo si no hay ninguna todavia ---
  let campaigns = 0;
  if (system.orchestrator && !listCampaigns(system).length) {
    const withEmail = store.all('crm_customers').filter((c) => c.email).slice(0, 6)
      .map((c) => ({ external_id: c.email, name: c.name }));
    const anyContact = store.all('crm_customers')
      .map((c) => (c.email || c.phone ? { external_id: c.email || c.phone, name: c.name } : null))
      .filter(Boolean).slice(0, 8);
    const plan = [
      { function: 'informacion', channel: 'email', document: 'nuevo_servicio', cron_expr: '0 9 1 * *', recipients: withEmail, name: 'Novedades mensuales' },
      { function: 'promociones', channel: 'simulacion', document: 'descuento_temporada', cron_expr: '0 10 * * 1', recipients: anyContact, name: 'Promo de temporada' },
      { function: 'encuestas', channel: 'email', document: 'satisfaccion', cron_expr: '0 11 15 * *', recipients: withEmail, name: 'Encuesta de satisfaccion' },
    ];
    for (const c of plan) {
      if (!c.recipients.length) continue;
      try { createCampaign(system, c); campaigns++; } catch { /* doc/sazanami ausente: se omite */ }
    }
  }

  return {
    customers: store.all('crm_customers').length,
    orders: store.all('crm_orders').length,
    cases: store.all('crm_cases').length,
    price_lists: store.all('price_lists').length,
    conversations: convCount,
    messages: store.all('att_messages').length,
    campaigns,
  };
}
