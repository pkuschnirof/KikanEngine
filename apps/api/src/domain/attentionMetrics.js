// Metricas de la Mesa de Atencion omnicanal: agregacion PURA sobre el modelo real
// (att_conversations / att_messages / att_pools / crm_customers / users). No inventa datos:
// cada numero sale de un timestamp real (created_at/updated_at de la conversacion + created_at
// de cada mensaje). Cubre TODO el ciclo de atencion paso a paso:
//   Recibida -> Clasificada -> (Auto-resuelta | Derivada) -> Asignada -> Atendida -> Cerrada
// con filtros (afiliado, REP, cartera/area, canal, intencion, estado, rango de fechas, handler),
// rankings (REPs, carteras, canales, afiliados) y deteccion de anormalidades (SLA de primera
// respuesta humana, backlog sin asignar, conversaciones estancadas, outliers de resolucion).
// Es PURA (solo lee el store) -> testeable sin motor ni red. ASCII puro.

const MIN = 60 * 1000;

// --- helpers numericos ---
function parseTs(iso) {
  if (!iso) return NaN;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : NaN;
}
function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}
function mean(arr) {
  if (!arr.length) return null;
  return Math.round(arr.reduce((a, b) => a + b, 0) / arr.length);
}
function percentile(arr, p) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.round((p / 100) * (s.length - 1))));
  return s[idx];
}
function stddev(arr) {
  if (arr.length < 2) return 0;
  const m = arr.reduce((a, b) => a + b, 0) / arr.length;
  const v = arr.reduce((a, b) => a + (b - m) * (b - m), 0) / arr.length;
  return Math.sqrt(v);
}
function pct(n, d) { return d > 0 ? Math.round((n / d) * 1000) / 10 : 0; }

// Indexa TODOS los mensajes por conversacion (una sola pasada), ordenados por id ascendente.
function messagesByConversation(store) {
  const map = new Map();
  for (const m of store.all('att_messages')) {
    let arr = map.get(m.conversation_id);
    if (!arr) { arr = []; map.set(m.conversation_id, arr); }
    arr.push(m);
  }
  for (const arr of map.values()) arr.sort((a, b) => a.id - b.id);
  return map;
}

// Deriva las metricas por conversacion desde su fila + sus mensajes (todo timestamp real).
function deriveConversation(conv, messages) {
  const msgs = messages || [];
  const firstIn = msgs.find((m) => m.direction === 'in');
  const firstOut = msgs.find((m) => m.direction === 'out');
  const firstAgent = msgs.find((m) => m.author === 'agent');
  const t0 = parseTs(firstIn ? firstIn.created_at : conv.created_at);
  const created = parseTs(conv.created_at);
  const updated = parseTs(conv.updated_at);

  const hasAgent = !!firstAgent;
  const escalated = conv.status === 'hitl' || conv.status === 'attended'
    || (conv.status === 'closed') || !!conv.escalation_reason || hasAgent;
  // Auto-resuelta: el bot respondio y la conversacion NUNCA necesito un humano.
  const autoResolved = !!firstOut && !escalated && !hasAgent && !conv.escalation_reason
    && conv.status !== 'hitl' && conv.status !== 'attended';

  const firstResponseMs = (firstOut && Number.isFinite(t0)) ? Math.max(0, parseTs(firstOut.created_at) - t0) : null;
  const firstAgentMs = (firstAgent && Number.isFinite(t0)) ? Math.max(0, parseTs(firstAgent.created_at) - t0) : null;
  const resolutionMs = (conv.status === 'closed' && Number.isFinite(created) && Number.isFinite(updated))
    ? Math.max(0, updated - created) : null;

  const inbound = msgs.filter((m) => m.author === 'customer').length;
  const byBot = msgs.filter((m) => m.author === 'bot').length;
  const byAgent = msgs.filter((m) => m.author === 'agent').length;
  // No leidos: entrantes del cliente posteriores a la ultima respuesta (agente/bot).
  let unread = 0;
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].direction === 'out') break;
    if (msgs[i].author === 'customer') unread++;
  }

  return {
    id: conv.id,
    created, updated, t0,
    status: conv.status,
    channel: conv.channel,
    intent: conv.last_intent || null,
    confidence: conv.last_confidence ?? null,
    escalation_reason: conv.escalation_reason || null,
    assigned_user_id: conv.assigned_user_id ?? null,
    pool_slug: conv.pool_slug || null,
    customer_id: conv.customer_id ?? null,
    contact_id: conv.contact_id ?? null,
    handler: conv.attended_by || null,
    routed_by: conv.routed_by || null,
    classified: !!conv.last_intent,
    escalated, autoResolved, hasAgent,
    assigned: conv.assigned_user_id != null,
    attended: conv.status === 'attended' || (conv.status === 'closed' && !!conv.attended_by) || hasAgent,
    closed: conv.status === 'closed',
    firstResponseMs, firstAgentMs, resolutionMs,
    msgCount: msgs.length, inbound, byBot, byAgent, unread,
    brain: (msgs.find((m) => m.author === 'bot' && m.brain) || {}).brain || null,
  };
}

// Aplica los filtros de la querystring a una conversacion derivada.
function matchFilters(d, f) {
  if (Number.isFinite(d.created)) {
    if (f.fromTs != null && d.created < f.fromTs) return false;
    if (f.toTs != null && d.created > f.toTs) return false;
  }
  if (f.channel && d.channel !== f.channel) return false;
  if (f.intent && d.intent !== f.intent) return false;
  if (f.status && d.status !== f.status) return false;
  if (f.rep != null && String(d.assigned_user_id) !== String(f.rep)) return false;
  if (f.pool && d.pool_slug !== f.pool) return false;
  if (f.customer_id != null && String(d.customer_id) !== String(f.customer_id)) return false;
  if (f.contact_id != null && String(d.contact_id) !== String(f.contact_id)) return false;
  if (f.handler && String(d.handler) !== String(f.handler)) return false;
  return true;
}

// AUD-PERF-03: sin filtro de fecha, el tablero traia y agregaba TODO el historial de mensajes
// en cada carga -- una consulta que crece sin techo a medida que pasa el tiempo. Ventana por
// DEFAULT de 30 dias (proporcional al uso real de un tablero de gestion: mirar la operacion
// reciente); un pedido explicito de "todo el historico" sigue disponible con `all=1`.
export const DEFAULT_WINDOW_DAYS = 30;

// Normaliza los filtros crudos (strings de la querystring) a un objeto tipado.
export function normalizeFilters(raw = {}) {
  const wantsAll = raw.all === '1' || raw.all === true;
  const defaultFrom = !raw.from && !wantsAll
    ? new Date(Date.now() - DEFAULT_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
    : null;
  const f = {
    from: raw.from || defaultFrom,  // 'yyyy-mm-dd' inclusive (default: ultimos 30 dias)
    to: raw.to || null,            // 'yyyy-mm-dd' inclusive
    windowed: !raw.from && !wantsAll,
    channel: raw.channel || null,
    intent: raw.intent || null,
    status: raw.status || null,
    rep: raw.rep != null && raw.rep !== '' ? raw.rep : null,
    pool: raw.pool || null,
    customer_id: raw.customer_id != null && raw.customer_id !== '' ? raw.customer_id : null,
    contact_id: raw.contact_id != null && raw.contact_id !== '' ? raw.contact_id : null,
    handler: raw.handler || null,
    // Umbrales de anormalidad (minutos), configurables desde la querystring; defaults prudentes.
    sla_agent_min: Number(raw.sla_agent_min) > 0 ? Number(raw.sla_agent_min) : 30,
    backlog_min: Number(raw.backlog_min) > 0 ? Number(raw.backlog_min) : 30,
    stuck_min: Number(raw.stuck_min) > 0 ? Number(raw.stuck_min) : 120,
  };
  f.fromTs = f.from ? Date.parse(f.from + 'T00:00:00.000Z') : null;
  f.toTs = f.to ? Date.parse(f.to + 'T23:59:59.999Z') : null;
  return f;
}

function tally(list, keyFn) {
  const m = new Map();
  for (const d of list) {
    const k = keyFn(d);
    if (k == null || k === '') continue;
    m.set(k, (m.get(k) || 0) + 1);
  }
  return m;
}

// Agrega una dimension (canal/intencion) con sus contadores de rama + tiempo de primera respuesta.
function breakdownBy(list, keyFn) {
  const groups = new Map();
  for (const d of list) {
    const k = keyFn(d);
    if (k == null || k === '') continue;
    let g = groups.get(k);
    if (!g) { g = { key: k, total: 0, auto: 0, hitl: 0, closed: 0, frt: [] }; groups.set(k, g); }
    g.total++;
    if (d.autoResolved) g.auto++;
    if (d.status === 'hitl') g.hitl++;
    if (d.closed) g.closed++;
    if (d.firstResponseMs != null) g.frt.push(d.firstResponseMs);
  }
  return [...groups.values()].map((g) => ({
    key: g.key, total: g.total, auto: g.auto, hitl: g.hitl, closed: g.closed,
    automation_rate: pct(g.auto, g.total),
    median_first_response_ms: median(g.frt),
  })).sort((a, b) => b.total - a.total);
}

// --- API principal ---
// computeAttentionMetrics(store, rawFilters) -> objeto con overview, funnel, series, breakdowns,
// rankings, anomalies y filters_available. Todo derivado de datos reales, nunca sintetico.
export function computeAttentionMetrics(store, rawFilters = {}) {
  const f = normalizeFilters(rawFilters);
  const byConv = messagesByConversation(store);
  const allConvs = store.all('att_conversations');
  const derivedAll = allConvs.map((c) => deriveConversation(c, byConv.get(c.id) || []));
  const list = derivedAll.filter((d) => matchFilters(d, f));

  const total = list.length;
  const byStatus = { open: 0, hitl: 0, attended: 0, closed: 0 };
  for (const d of list) if (byStatus[d.status] != null) byStatus[d.status]++;

  const classified = list.filter((d) => d.classified).length;
  const autoResolved = list.filter((d) => d.autoResolved).length;
  const escalated = list.filter((d) => d.escalated).length;
  const assigned = list.filter((d) => d.assigned).length;
  const attended = list.filter((d) => d.attended).length;
  const closed = list.filter((d) => d.closed).length;

  const frt = list.filter((d) => d.firstResponseMs != null).map((d) => d.firstResponseMs);
  const agentRt = list.filter((d) => d.firstAgentMs != null).map((d) => d.firstAgentMs);
  const resT = list.filter((d) => d.resolutionMs != null).map((d) => d.resolutionMs);

  const msgTotals = list.reduce((acc, d) => {
    acc.total += d.msgCount; acc.customer += d.inbound; acc.bot += d.byBot; acc.agent += d.byAgent; return acc;
  }, { total: 0, customer: 0, bot: 0, agent: 0 });

  const distinctCustomers = new Set(list.filter((d) => d.customer_id != null).map((d) => d.customer_id)).size;
  const distinctContacts = new Set(list.map((d) => d.contact_id)).size;

  const overview = {
    total,
    by_status: byStatus,
    classified, auto_resolved: autoResolved, escalated, assigned, attended, closed,
    automation_rate: pct(autoResolved, total),
    escalation_rate: pct(escalated, total),
    resolution_rate: pct(closed, total),
    backlog: byStatus.hitl,
    backlog_unassigned: list.filter((d) => d.status === 'hitl' && d.assigned_user_id == null).length,
    first_response: { median_ms: median(frt), avg_ms: mean(frt), p90_ms: percentile(frt, 90), n: frt.length },
    agent_response: { median_ms: median(agentRt), avg_ms: mean(agentRt), p90_ms: percentile(agentRt, 90), n: agentRt.length },
    resolution: { median_ms: median(resT), avg_ms: mean(resT), p90_ms: percentile(resT, 90), n: resT.length },
    messages: msgTotals,
    distinct_customers: distinctCustomers,
    distinct_contacts: distinctContacts,
  };

  // --- Funnel paso a paso (cada paso: conteo + % del total + % de conversion vs paso previo) ---
  const steps = [
    { key: 'recibida', count: total },
    { key: 'clasificada', count: classified },
    { key: 'derivada', count: escalated },
    { key: 'asignada', count: assigned },
    { key: 'atendida', count: attended },
    { key: 'cerrada', count: closed },
  ];
  let prev = total;
  const funnel = steps.map((s) => {
    const step = { key: s.key, count: s.count, of_total: pct(s.count, total), of_prev: prev > 0 ? pct(s.count, prev) : 0 };
    prev = s.count;
    return step;
  });
  // Rama automatica (sale del ciclo humano tras clasificar): la marcamos aparte.
  const autoBranch = { key: 'auto_resuelta', count: autoResolved, of_total: pct(autoResolved, total) };

  // --- Serie temporal por dia (para el grafico de tendencia) ---
  const dayMap = new Map();
  for (const d of list) {
    if (!Number.isFinite(d.created)) continue;
    const day = new Date(d.created).toISOString().slice(0, 10);
    let row = dayMap.get(day);
    if (!row) { row = { date: day, recibidas: 0, auto: 0, derivadas: 0, cerradas: 0 }; dayMap.set(day, row); }
    row.recibidas++;
    if (d.autoResolved) row.auto++;
    if (d.escalated) row.derivadas++;
    if (d.closed) row.cerradas++;
  }
  const series = [...dayMap.values()].sort((a, b) => a.date.localeCompare(b.date));

  // --- Breakdowns ---
  const by_channel = breakdownBy(list, (d) => d.channel);
  const by_intent = breakdownBy(list, (d) => d.intent);
  const by_status_arr = [...tally(list, (d) => d.status)].map(([key, count]) => ({ key, count }));
  const by_brain = [...tally(list.filter((d) => d.brain), (d) => d.brain)].map(([key, count]) => ({ key, count }));

  // --- Rankings ---
  // REPs: agrupado por assigned_user_id (el REP dueno de la conversacion = su carga real).
  const repGroups = new Map();
  for (const d of list) {
    if (d.assigned_user_id == null) continue;
    let g = repGroups.get(d.assigned_user_id);
    if (!g) { g = { user_id: d.assigned_user_id, total: 0, attended: 0, closed: 0, backlog: 0, unread: 0, art: [] }; repGroups.set(d.assigned_user_id, g); }
    g.total++;
    if (d.attended) g.attended++;
    if (d.closed) g.closed++;
    if (d.status === 'hitl') g.backlog++;
    g.unread += d.unread;
    if (d.firstAgentMs != null) g.art.push(d.firstAgentMs);
  }
  const reps = [...repGroups.values()].map((g) => {
    const u = store.get('users', g.user_id);
    return {
      user_id: g.user_id,
      name: u ? (u.full_name || u.username) : ('#' + g.user_id),
      total: g.total, attended: g.attended, closed: g.closed, backlog: g.backlog, unread: g.unread,
      median_agent_response_ms: median(g.art),
    };
  }).sort((a, b) => b.total - a.total);

  // Carteras (areas): agrupado por pool_slug.
  const poolGroups = new Map();
  for (const d of list) {
    if (!d.pool_slug) continue;
    let g = poolGroups.get(d.pool_slug);
    if (!g) { g = { slug: d.pool_slug, total: 0, attended: 0, backlog: 0, res: [] }; poolGroups.set(d.pool_slug, g); }
    g.total++;
    if (d.attended) g.attended++;
    if (d.status === 'hitl') g.backlog++;
    if (d.resolutionMs != null) g.res.push(d.resolutionMs);
  }
  const areas = [...poolGroups.values()].map((g) => {
    const pool = store.findOne('att_pools', (p) => p.slug === g.slug);
    const rep = pool && pool.rep_user_id != null ? store.get('users', pool.rep_user_id) : null;
    return {
      slug: g.slug, name: pool ? pool.name : g.slug,
      rep_name: rep ? (rep.full_name || rep.username) : null,
      total: g.total, attended: g.attended, backlog: g.backlog,
      median_resolution_ms: median(g.res),
    };
  }).sort((a, b) => b.total - a.total);

  // Afiliados (contactos) por volumen.
  const contactGroups = new Map();
  for (const d of list) {
    let g = contactGroups.get(d.contact_id);
    if (!g) { g = { contact_id: d.contact_id, convs: 0, msgs: 0, customer_id: d.customer_id }; contactGroups.set(d.contact_id, g); }
    g.convs++; g.msgs += d.msgCount;
  }
  const affiliates = [...contactGroups.values()].map((g) => {
    const c = store.get('att_contacts', g.contact_id);
    const cust = g.customer_id != null ? store.get('crm_customers', g.customer_id) : null;
    return {
      contact_id: g.contact_id,
      name: c ? (c.display_name || c.external_id) : ('#' + g.contact_id),
      channel: c ? c.channel : null,
      customer_name: cust ? cust.name : null,
      conversations: g.convs, messages: g.msgs,
    };
  }).sort((a, b) => b.conversations - a.conversations || b.messages - a.messages).slice(0, 20);

  // --- Anormalidades ---
  const nowTs = list.reduce((mx, d) => Math.max(mx, d.updated || 0, d.created || 0), 0) || Date.now();
  const anomalies = [];
  // 1) SLA de primera respuesta HUMANA (conversaciones derivadas): agente tardo > umbral, o aun
  //    sin respuesta humana y ya envejecio por encima del umbral.
  for (const d of list) {
    if (!d.escalated) continue;
    if (d.firstAgentMs != null) {
      if (d.firstAgentMs > f.sla_agent_min * MIN) {
        anomalies.push({ type: 'sla_agent', conversation_id: d.id, severity: 'warn', value_ms: d.firstAgentMs, pool_slug: d.pool_slug, assigned_user_id: d.assigned_user_id });
      }
    } else if (d.status === 'hitl') {
      const ageMs = nowTs - (d.updated || d.created || nowTs);
      if (ageMs > f.sla_agent_min * MIN) {
        anomalies.push({ type: 'sla_agent_pending', conversation_id: d.id, severity: 'danger', value_ms: ageMs, pool_slug: d.pool_slug, assigned_user_id: d.assigned_user_id });
      }
    }
  }
  // 2) Backlog SIN asignar (hitl sin REP) envejecido.
  for (const d of list) {
    if (d.status === 'hitl' && d.assigned_user_id == null) {
      const ageMs = nowTs - (d.updated || d.created || nowTs);
      if (ageMs > f.backlog_min * MIN) {
        anomalies.push({ type: 'backlog_unassigned', conversation_id: d.id, severity: 'danger', value_ms: ageMs, pool_slug: d.pool_slug });
      }
    }
  }
  // 3) Estancadas: en curso/derivada con no leidos y sin actividad por > umbral.
  for (const d of list) {
    if ((d.status === 'hitl' || d.status === 'open') && d.unread > 0) {
      const ageMs = nowTs - (d.updated || d.created || nowTs);
      if (ageMs > f.stuck_min * MIN) {
        anomalies.push({ type: 'stuck', conversation_id: d.id, severity: 'warn', value_ms: ageMs, unread: d.unread, assigned_user_id: d.assigned_user_id });
      }
    }
  }
  // 4) Outliers de resolucion: cerradas cuyo tiempo de resolucion supera media + 2*desvio.
  if (resT.length >= 4) {
    const m = resT.reduce((a, b) => a + b, 0) / resT.length;
    const sd = stddev(resT);
    const thr = m + 2 * sd;
    for (const d of list) {
      if (d.resolutionMs != null && d.resolutionMs > thr && d.resolutionMs > 5 * MIN) {
        anomalies.push({ type: 'resolution_outlier', conversation_id: d.id, severity: 'warn', value_ms: d.resolutionMs, threshold_ms: Math.round(thr), pool_slug: d.pool_slug });
      }
    }
  }
  // Enriquecer cada anomalia con el afiliado (para mostrarla accionable).
  for (const a of anomalies) {
    const conv = store.get('att_conversations', a.conversation_id);
    a.contact = conv ? (conv.contact_display || conv.contact_external_id) : ('#' + a.conversation_id);
    a.channel = conv ? conv.channel : null;
  }
  anomalies.sort((a, b) => (b.value_ms || 0) - (a.value_ms || 0));
  const anomalySummary = {
    total: anomalies.length,
    by_type: [...tally(anomalies, (a) => a.type)].map(([key, count]) => ({ key, count })),
  };

  // --- Opciones de filtro disponibles (derivadas de TODA la data, no de la ya filtrada) ---
  const filters_available = {
    channels: [...new Set(derivedAll.map((d) => d.channel).filter(Boolean))].sort(),
    intents: [...new Set(derivedAll.map((d) => d.intent).filter(Boolean))].sort(),
    statuses: ['open', 'hitl', 'attended', 'closed'],
    reps: [...new Set(derivedAll.map((d) => d.assigned_user_id).filter((x) => x != null))].map((uid) => {
      const u = store.get('users', uid);
      return { id: uid, name: u ? (u.full_name || u.username) : ('#' + uid) };
    }).sort((a, b) => String(a.name).localeCompare(String(b.name))),
    pools: store.all('att_pools').filter((p) => p.active !== 0).map((p) => ({ slug: p.slug, name: p.name })),
  };

  return {
    filters: { from: f.from, to: f.to, channel: f.channel, intent: f.intent, status: f.status, rep: f.rep, pool: f.pool, customer_id: f.customer_id, contact_id: f.contact_id, handler: f.handler, sla_agent_min: f.sla_agent_min, backlog_min: f.backlog_min, stuck_min: f.stuck_min, windowed: f.windowed, default_window_days: DEFAULT_WINDOW_DAYS },
    overview,
    funnel, auto_branch: autoBranch,
    series,
    breakdowns: { by_channel, by_intent, by_status: by_status_arr, by_brain },
    rankings: { reps, areas, channels: by_channel, affiliates },
    anomalies, anomaly_summary: anomalySummary,
    filters_available,
  };
}
