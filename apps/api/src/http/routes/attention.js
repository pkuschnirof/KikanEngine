// Rutas de la Mesa de Atencion omnicanal. Tres superficies:
//  - INBOUND (ingesta de un mensaje entrante): POST /attention/inbound  { channel, payload }.
//    Es el camino de la SIMULACION y de los tests locales; el webhook real de Meta/email es un
//    enganche credencial-gated posterior (mismo ingestMessage por dentro).
//  - BANDEJA HITL (agente): GET /attention/conversations[/:id], POST .../reply, POST .../close.
//    Autenticada por perfil (la cola de atencion de la Mesa; artefacto aparte del work_queue).
//  - CONFIG + STATUS (admin): GET/PUT /admin/attention/config, cuentas, reglas, status.
// Errores como ForgeError {code,what,why,fix}. ASCII puro.
import { Router } from 'express';
import { requireAdmin } from '../middleware/auth.js';
import { inboundRateLimit } from '../middleware/security.js';
import { auditConfig } from '../../observability/audit.js';
import { attentionConfig, setAttentionConfig } from '../../config/attention.js';
import { attentionRules, setAttentionRules, RULE_FIELDS, RULE_OPS, TARGET_KINDS } from '../../config/attentionRules.js';
import { brainStatus } from '../../domain/brain.js';
import { speechStatus } from '../../domain/speech.js';
import { telephonyStatus, simulateCall } from '../../domain/telephony.js';
import { listChannels } from '../../engine/channels/index.js';
import {
  ingestMessage, listConversations, getConversation, replyFromAgent, closeConversation,
  assignConversation, listContacts, contactHistory, unreadTotal,
} from '../../domain/attention.js';
import {
  listAccounts, accountStatus, upsertAccount, removeAccount, ACCOUNTABLE_CHANNELS,
} from '../../domain/attentionAccounts.js';
import { poolsOverview, attentionReps, isSupervisor } from '../../domain/pools.js';
import { computeAttentionMetrics } from '../../domain/attentionMetrics.js';
import { conversationCampaignRows } from '../../domain/campaignResponses.js';

const errBody = (e) => ({ error: { code: e.code || 'E_INTERNAL', what: e.what || e.message, why: e.why || '', fix: e.fix || '' } });

export function buildAttentionRouter(system) {
  const r = Router();
  const wrap = (fn) => async (req, res) => {
    try { await fn(req, res); }
    catch (e) { res.status(e.httpStatus || e.status || 500).json(errBody(e)); }
  };

  // --- INBOUND: ingesta de un mensaje entrante (simulacion / test / webhook interno) ---
  // AUD-SEC-02 (cerrado): esta puerta estaba TOTALMENTE abierta -- cualquiera en la red podia
  // inyectar "un mensaje de un cliente" y potencialmente disparar una venta o un caso real. Hoy
  // el UNICO camino real hacia aca es la consola autenticada ("Simular mensaje entrante" en la
  // Mesa), asi que exige sesion valida. El webhook PUBLICO de Meta/email (PND-024, bloqueado por
  // el deploy con dominio+HTTPS) va a sumar un segundo camino verificado por FIRMA de Meta, no
  // por sesion -- no es este mismo candado, es una entrada nueva cuando ese tramo se cablee.
  r.post('/attention/inbound', inboundRateLimit, wrap(async (req, res) => {
    if (!req.user) {
      return res.status(401).json({ error: { code: 'E_NO_PROFILE', what: 'Falta autenticarse', why: 'La ingesta de mensajes de la Mesa exige una sesion valida.', fix: 'Ingrese con un perfil habilitado antes de simular un mensaje entrante.' } });
    }
    const channel = req.body?.channel || 'simulacion';
    // Acepta { channel, payload } o el atajo plano { channel, from, text }.
    const payload = req.body?.payload || { from: req.body?.from, text: req.body?.text, from_display: req.body?.from_display, external_id: req.body?.external_id, account_slug: req.body?.account_slug, to: req.body?.to };
    const result = await ingestMessage(system, { channel, payload });
    res.json(result);
  }));

  const noProfile = { code: 'E_NO_PROFILE', what: 'Falta el perfil', why: 'La Mesa de Atencion exige identificacion.', fix: 'Ingrese con un perfil.' };

  // --- BANDEJA HITL (perfil autenticado) ---
  // Un REP ve solo lo suyo (+ lo sin asignar); un supervisor (Coordinador/admin) ve todo. El
  // filtro por user_id + perfil lo aplica listConversations en el server (el candado no vive aca).
  r.get('/attention/conversations', (req, res) => {
    if (!req.user) return res.status(401).json({ error: noProfile });
    const status = req.query.status || null;
    const account = req.query.account || null;
    const rows = listConversations(system, { status, account, profile: req.user.profile, user_id: req.user.id });
    res.json({ data: rows, meta: { count: rows.length } });
  });

  // Total de no leidos VISIBLES para el perfil/usuario: alimenta el badge del menu (aviso global
  // tipo WhatsApp). Liviano: un solo numero, sin traer la bandeja completa en cada poll.
  r.get('/attention/unread', (req, res) => {
    if (!req.user) return res.status(401).json({ error: noProfile });
    const total = unreadTotal(system, { profile: req.user.profile, user_id: req.user.id });
    res.json({ total });
  });

  // Cuentas activas (para el filtro por cuenta de la bandeja). Read-only, autenticada.
  r.get('/attention/accounts', (req, res) => {
    if (!req.user) return res.status(401).json({ error: noProfile });
    const rows = listAccounts(system.store, { active_only: true }).map((a) => accountStatus(system.store, a));
    res.json({ data: rows, meta: { count: rows.length } });
  });

  r.get('/attention/conversations/:id', (req, res) => {
    if (!req.user) return res.status(401).json({ error: noProfile });
    const conv = getConversation(system, req.params.id);
    if (!conv) return res.status(404).json({ error: { code: 'E_ATT_NO_CONV', what: 'Conversacion inexistente', why: 'No existe esa conversacion.', fix: 'Verifique el id.' } });
    res.json(conv);
  });

  // Detalle de campana para ESTA conversacion: por cada mensaje saliente que vino de una campana,
  // el documento completo enviado (encuesta/informacion/promocion) + la respuesta ya parseada (si
  // es encuesta de puntos fijos). Abierto a cualquier perfil autenticado (mismo candado que abrir
  // la conversacion): es la trazabilidad de ORIGEN que pide la Mesa, no una operacion comercial.
  r.get('/attention/conversations/:id/campaign', (req, res) => {
    if (!req.user) return res.status(401).json({ error: noProfile });
    res.json({ data: conversationCampaignRows(system, req.params.id) });
  });

  r.post('/attention/conversations/:id/reply', wrap(async (req, res) => {
    if (!req.user) return res.status(401).json(errBody({ ...noProfile, status: 401 }));
    const conv = await replyFromAgent(system, req.params.id, req.body?.text, { actor: req.user });
    res.json(conv);
  }));

  r.post('/attention/conversations/:id/close', wrap(async (req, res) => {
    if (!req.user) return res.status(401).json(errBody({ ...noProfile, status: 401 }));
    const conv = closeConversation(system, req.params.id, { actor: req.user });
    res.json(conv);
  }));

  // Ruteo MANUAL a un REP (lo usa el Coordinador de Atencion). body: { user_id, profile? }.
  r.post('/attention/conversations/:id/assign', wrap(async (req, res) => {
    if (!req.user) return res.status(401).json(errBody({ ...noProfile, status: 401 }));
    const conv = assignConversation(system, req.params.id, { user_id: req.body?.user_id ?? null, profile: req.body?.profile ?? null, actor: req.user });
    res.json(conv);
  }));

  // Pools (carteras) + REPs disponibles: para mostrar el ruteo y elegir a quien reasignar.
  r.get('/attention/pools', (req, res) => {
    if (!req.user) return res.status(401).json({ error: noProfile });
    res.json({ data: poolsOverview(system.store), meta: { reps: attentionReps(system.store) } });
  });

  // --- Historial de un afiliado (contacto), incluyendo lo respondido por la IA ---
  r.get('/attention/contacts', (req, res) => {
    if (!req.user) return res.status(401).json({ error: noProfile });
    const rows = listContacts(system, { q: req.query.q || null });
    res.json({ data: rows, meta: { count: rows.length } });
  });

  r.get('/attention/contacts/:id/history', wrap(async (req, res) => {
    if (!req.user) return res.status(401).json(errBody({ ...noProfile, status: 401 }));
    res.json(contactHistory(system, req.params.id));
  }));

  // --- METRICAS de la Mesa (paso a paso + filtros + rankings + anormalidades) ---
  // Solo para SUPERVISORES (admin / Coordinador de Atencion / perfiles comerciales): un REP
  // atiende, no supervisa el tablero de gestion. El candado vive en el server, no en la pantalla.
  r.get('/attention/metrics', (req, res) => {
    if (!req.user) return res.status(401).json({ error: noProfile });
    if (!isSupervisor(req.user.profile)) {
      return res.status(403).json(errBody({ code: 'E_FORBIDDEN', what: 'Metricas restringidas', why: 'Las metricas de la Mesa son para perfiles supervisores.', fix: 'Ingrese como Coordinador/Gerente o Administrador.' }));
    }
    res.json(computeAttentionMetrics(system.store, req.query || {}));
  });

  return r;
}

// Rutas de configuracion + estado (solo admin) -- se montan bajo /admin.
export function buildAttentionAdminRouter(system) {
  const r = Router();
  r.use(requireAdmin);
  const who = (req) => req.user?.email || req.user?.profile || null;

  r.get('/attention/config', (_req, res) => res.json(attentionConfig()));

  r.put('/attention/config', (req, res) => {
    const cfg = setAttentionConfig(req.body || {}, { who: who(req) });
    auditConfig(system, req, { entity: 'attention_config', entity_slug: null, action: 'update', reindex: false, summary: 'Mesa de Atencion: politica actualizada' });
    res.json(cfg);
  });

  // Estado: cerebros (multibrain, credencial-gated) + canales (mensajeria) + voz (STT/TTS,
  // credencial-gated) + politica vigente.
  r.get('/attention/status', (_req, res) => {
    res.json({ brains: brainStatus(), channels: listChannels(), speech: speechStatus(), telephony: telephonyStatus(), config: attentionConfig() });
  });

  // Simulacion de una llamada de punta a punta (sin Twilio real): mismo espiritu que "Simular
  // mensaje entrante" del chat -- proba el circuito completo (IVR + IA + derivacion + transcripcion)
  // sin numero ni credenciales de Twilio. body: { from, to?, turns:[{digits?|speech?}], final_transcript? }.
  r.post('/attention/telephony/simulate-call', async (req, res) => {
    try {
      const out = await simulateCall(system, req.body || {});
      res.json(out);
    } catch (e) {
      res.status(e.httpStatus || 500).json(errBody(e));
    }
  });

  // --- CUENTAS por canal (multi-cuenta): ABM. Cada cuenta = una linea/casilla del canal. ---
  r.get('/attention/accounts', (_req, res) => {
    const rows = listAccounts(system.store).map((a) => accountStatus(system.store, a));
    res.json({ data: rows, meta: { channels: [...ACCOUNTABLE_CHANNELS] } });
  });

  r.post('/attention/accounts', (req, res) => {
    const { slug, channel, name, identity, active } = req.body || {};
    const out = upsertAccount(system.store, { slug, channel, name, identity, active: active === false ? 0 : 1 });
    if (out.error === 'E_ACCOUNT_SLUG') return res.status(422).json(errBody({ code: 'E_VALIDATION', what: 'Falta el identificador de la cuenta', why: 'Una cuenta necesita un slug.', fix: 'Envie { slug, channel, ... }.' }));
    if (out.error === 'E_ACCOUNT_CHANNEL') return res.status(422).json(errBody({ code: 'E_VALIDATION', what: 'Canal invalido', why: 'El canal no admite cuentas.', fix: `Use uno de: ${[...ACCOUNTABLE_CHANNELS].join(', ')}.` }));
    auditConfig(system, req, { entity: 'attention_account', entity_slug: out.account.slug, action: out.created ? 'create' : 'update', reindex: false, summary: `Cuenta de atencion ${out.account.slug} (${out.account.channel})` });
    res.json(accountStatus(system.store, out.account));
  });

  r.delete('/attention/accounts/:slug', (req, res) => {
    const ok = removeAccount(system.store, req.params.slug);
    if (!ok) return res.status(404).json(errBody({ code: 'E_ATT_NO_ACCOUNT', what: 'Cuenta inexistente', why: 'No existe esa cuenta.', fix: 'Verifique el slug.' }));
    auditConfig(system, req, { entity: 'attention_account', entity_slug: req.params.slug, action: 'delete', reindex: false, summary: `Cuenta de atencion ${req.params.slug} eliminada` });
    res.json({ ok: true });
  });

  // --- MOTOR DE REGLAS de derivacion: ABM (lista ordenada). ---
  r.get('/attention/rules', (_req, res) => {
    res.json({
      ...attentionRules(),
      options: {
        fields: RULE_FIELDS, ops: RULE_OPS, target_kinds: TARGET_KINDS,
        reps: attentionReps(system.store),
        pools: poolsOverview(system.store).map((p) => ({ slug: p.slug, name: p.name })),
      },
    });
  });

  r.put('/attention/rules', (req, res) => {
    const out = setAttentionRules(req.body?.rules || [], { who: who(req) });
    auditConfig(system, req, { entity: 'attention_rules', entity_slug: null, action: 'update', reindex: false, summary: `Mesa: ${out.rules.length} regla(s) de derivacion` });
    res.json(out);
  });

  // Pools (carteras): alta/edicion de una cartera y su REP asignado (ruteo por pool). El slug es
  // la clave: reusa la fila si ya existe (upsert). rep_user_id = null deja la cartera sin REP.
  r.post('/attention/pools', (req, res) => {
    const { store } = system;
    const slug = String(req.body?.slug || '').trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_');
    if (!slug) return res.status(422).json(errBody({ code: 'E_VALIDATION', what: 'Falta el identificador de la cartera', why: 'Una cartera necesita un slug.', fix: 'Envie { slug, name, rep_user_id }.', status: 422 }));
    const name = String(req.body?.name || slug).trim();
    const repUserId = req.body?.rep_user_id != null ? Number(req.body.rep_user_id) : null;
    if (repUserId != null && !store.get('users', repUserId)) {
      return res.status(404).json(errBody({ code: 'E_ATT_NO_REP', what: 'REP inexistente', why: 'El usuario a asignar no existe.', fix: 'Elija un REP valido.', status: 404 }));
    }
    const existing = store.findOne('att_pools', (p) => p.slug === slug);
    const payload = { slug, name, rep_user_id: repUserId, rep_profile: 'rep_atencion', active: 1 };
    if (existing) store.update('att_pools', existing.id, payload);
    else store.insert('att_pools', { ...payload, created_at: new Date().toISOString() });
    auditConfig(system, req, { entity: 'attention_pool', entity_slug: slug, action: existing ? 'update' : 'create', reindex: false, summary: `Cartera de atencion ${slug}` });
    res.json({ data: poolsOverview(store) });
  });

  // Asignar un cliente a una cartera (pool). null / '' desvincula (queda sin cartera).
  r.put('/attention/customers/:id/pool', (req, res) => {
    const { store } = system;
    const cust = store.get('crm_customers', Number(req.params.id));
    if (!cust) return res.status(404).json(errBody({ code: 'E_ATT_NO_CUSTOMER', what: 'Cliente inexistente', why: 'No existe ese cliente.', fix: 'Verifique el id.', status: 404 }));
    const pool = req.body?.pool ? String(req.body.pool).trim() : null;
    if (pool && !store.findOne('att_pools', (p) => p.slug === pool)) {
      return res.status(404).json(errBody({ code: 'E_ATT_NO_POOL', what: 'Cartera inexistente', why: 'La cartera indicada no existe.', fix: 'Cree la cartera primero.', status: 404 }));
    }
    store.update('crm_customers', cust.id, { pool });
    auditConfig(system, req, { entity: 'attention_pool', entity_slug: pool, action: 'assign_customer', reindex: false, summary: `Cliente ${cust.code} -> cartera ${pool || '(ninguna)'}` });
    res.json(store.get('crm_customers', cust.id));
  });

  return r;
}
