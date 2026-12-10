// Ruteo de la Mesa de Atencion: (1) el MOTOR DE REGLAS que decide a que REP/cartera/perfil se
// deriva una conversacion, y (2) la DETECCION DE GESTION EN CURSO (si el afiliado ya tiene una
// corrida abierta -> continuidad, no duplicar). Ambos son PUROS (solo leen el store) -> testeables
// sin motor ni red. El motor de reglas reutiliza los operadores de engine/context.js (una sola
// fuente de verdad para las comparaciones). ASCII puro.
import { evalCondition } from '../engine/context.js';

// --- Motor de reglas ---
// facts = objeto plano con las senales de la conversacion: { account, channel, intent,
// confidence, customer_pool, has_open_management, text, customer_id }. Una regla matchea segun su
// modo: 'all' (todas las condiciones) o 'any' (al menos una). Sin condiciones = catch-all (matchea
// siempre) -> sirve como regla final por defecto.
export function ruleMatches(rule, facts) {
  const conds = rule.conditions || [];
  if (!conds.length) return true;
  if (rule.match === 'any') return conds.some((c) => evalCondition(c, facts));
  return conds.every((c) => evalCondition(c, facts));
}

// Devuelve la PRIMERA regla activa que matchea, con su target. null si ninguna.
export function evaluateRules(rules, facts) {
  for (const rule of rules || []) {
    if (rule.active === false) continue;
    if (ruleMatches(rule, facts)) return { rule_id: rule.id, rule_name: rule.name, target: rule.target };
  }
  return null;
}

// Resuelve un target de regla a la asignacion concreta { assigned_user_id, assigned_profile,
// pool_slug }. Un target invalido (usuario/cartera inexistente) devuelve null -> el llamador cae
// al ruteo por pool historico (nunca deja la conversacion en el aire).
export function resolveTarget(store, target) {
  if (!target || !target.kind) return null;
  if (target.kind === 'user') {
    const user = store.get('users', Number(target.value));
    if (!user) return null;
    const link = store.findOne('user_profiles', (up) => up.user_id === user.id);
    const prof = link ? store.get('profiles', link.profile_id) : null;
    return { assigned_user_id: user.id, assigned_profile: prof ? prof.slug : 'rep_atencion', pool_slug: null };
  }
  if (target.kind === 'pool') {
    const pool = store.findOne('att_pools', (p) => p.slug === String(target.value) && p.active !== 0);
    if (!pool) return null;
    return {
      assigned_user_id: pool.rep_user_id != null ? pool.rep_user_id : null,
      assigned_profile: pool.rep_profile || 'rep_atencion',
      pool_slug: pool.slug,
    };
  }
  if (target.kind === 'profile') {
    return { assigned_user_id: null, assigned_profile: String(target.value), pool_slug: null };
  }
  return null;
}

// Arma las FACTS de una conversacion para el motor de reglas.
export function buildRoutingFacts(store, conv, { intent = null, confidence = null, text = null, has_open_management = false } = {}) {
  const cust = conv.customer_id != null ? store.get('crm_customers', conv.customer_id) : null;
  return {
    account: conv.account_slug || null,
    channel: conv.channel || null,
    intent: intent || conv.last_intent || null,
    confidence: confidence != null ? Number(confidence) : (conv.last_confidence != null ? Number(conv.last_confidence) : null),
    customer_pool: cust ? (cust.pool || null) : null,
    customer_id: conv.customer_id != null ? conv.customer_id : null,
    has_open_management: !!has_open_management,
    text: text != null ? String(text) : '',
  };
}

// --- Gestion en curso ---
// Busca una corrida ABIERTA (Venta/Postventa u otra) originada por la Mesa y ligada al afiliado
// (por customer_id) o a la conversacion (por conversation_id). Devuelve la mas reciente o null.
// Con esto: al llegar un mensaje nuevo de un afiliado con gestion abierta, se rutea la
// continuidad al dueno y NO se dispara una transaccion duplicada.
export function findOpenManagement(store, { customer_id = null, conversation_id = null } = {}) {
  if (customer_id == null && conversation_id == null) return null;
  const runs = store.all('pipeline_runs')
    .filter((r) => r.run_status === 'active' && r.context && r.context.source === 'attention')
    .filter((r) => {
      const c = r.context || {};
      const byCustomer = customer_id != null && c.customer_id != null && String(c.customer_id) === String(customer_id);
      const byConv = conversation_id != null && c.conversation_id != null && String(c.conversation_id) === String(conversation_id);
      return byCustomer || byConv;
    })
    .sort((a, b) => (b.id || 0) - (a.id || 0));
  if (!runs.length) return null;
  const run = runs[0];
  return { run_id: run.id, pipeline_slug: run.pipeline_slug, created_by: run.created_by || null, current_stage: run.current_stage || null };
}
