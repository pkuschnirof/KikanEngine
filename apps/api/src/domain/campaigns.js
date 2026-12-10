// Orquestador de Campanas (CRM): planifica el envio de encuestas / informacion / promociones a
// una lista de afiliados por un canal, en estilo CRON. Una CAMPANA es, en el modelo, una AGENDA
// del orquestador (tabla 'schedules') que apunta al SAZANAMI plantilla de su (funcion, canal) y
// lleva en su contexto el documento a enviar + la lista de afiliados. No hay tabla nueva: se
// reutiliza el reloj cron ya probado (Orchestrator -> emitBySlug(sazanami, context)). El sazanami
// toma el documento desde el directorio de la funcion (campaign_send) y envia; la respuesta del
// afiliado entra al circuito de la Mesa de Atencion. ASCII puro. Framework agnostico.
import { DomainError } from './errors.js';
import { getCampaignDoc, campaignChannels, isCampaignFunction } from '../config/campaignDocs.js';

const CAMPAIGN_PREFIX = 'campania_';

// (funcion, canal) -> slug del sazanami plantilla que ejecuta el envio. Encuestas tiene un
// sazanami por canal (email / WhatsApp / simulacion); informacion y promociones toman el canal
// del contexto.
export function campaignSazanami(fn, channel) {
  if (fn === 'encuestas') {
    if (channel === 'whatsapp_waba') return 'campania_encuesta_whatsapp';
    if (channel === 'simulacion') return 'campania_encuesta_simulacion';
    return 'campania_encuesta_email';
  }
  if (fn === 'informacion') return 'campania_informacion';
  if (fn === 'promociones') return 'campania_promocion';
  return null;
}

export function isCampaignSchedule(s) {
  return !!s && String(s.target_kind) === 'sazanami' && String(s.target_slug || '').startsWith(CAMPAIGN_PREFIX);
}

export function campaignView(s) {
  const c = s.context_json || {};
  const recipients = Array.isArray(c.recipients) ? c.recipients : [];
  return {
    id: s.id,
    name: s.name,
    function: c.function || null,
    document: c.document || null,
    channel: c.channel || null,
    subject: c.subject || null,
    recipients_count: recipients.length,
    recipients,
    cron_expr: s.cron_expr,
    enabled: s.enabled !== false,
    sazanami: s.target_slug,
    run_count: s.run_count || 0,
    last_run_at: s.last_run_at || null,
    last_result: s.last_result || null,
    last_error: s.last_error || null,
  };
}

export function listCampaigns(system) {
  return system.store.all('schedules').filter(isCampaignSchedule).map(campaignView).sort((a, b) => a.id - b.id);
}

export function getCampaign(system, id) {
  const s = system.store.get('schedules', Number(id));
  if (!s || !isCampaignSchedule(s)) return null;
  return campaignView(s);
}

// --- Errores accionables reutilizables ---
function functionErr(fn) {
  return new DomainError('E_CAMPAIGN_FUNCTION', `Funcion de campana invalida: ${fn}`,
    'La funcion no es una de las carpetas de campana.',
    'Use function: encuestas | informacion | promociones.', 400);
}
function channelErr(fn, channel, allowed) {
  return new DomainError('E_CAMPAIGN_CHANNEL', `Canal '${channel}' no valido para ${fn}`,
    `La funcion ${fn} admite: ${allowed.join(', ')}.`,
    'Elija un canal permitido para esa funcion.', 400);
}
function docNotFoundErr(fn, slug) {
  return new DomainError('E_CAMPAIGN_DOC_NOT_FOUND', `Documento '${slug}' inexistente en ${fn}`,
    'No hay un documento con ese slug en el directorio de la funcion.',
    `Cargue el documento en la funcion ${fn} o elija otro.`, 404);
}
function noRecipientsErr() {
  return new DomainError('E_CAMPAIGN_NO_RECIPIENTS', 'Sin afiliados',
    'Una campana necesita al menos un afiliado destinatario.',
    'Agregue afiliados a la lista de la campana.', 422);
}
function notFoundErr(id) {
  return new DomainError('E_CAMPAIGN_NOT_FOUND', `Campana ${id} inexistente`,
    'No hay una campana con ese id.', 'Revise la lista de campanas.', 404);
}

// Normaliza la lista de afiliados: array de strings (email/telefono) u objetos
// {external_id|email|phone|to, name}. El dedupe fino lo hace el motor de envio; aca dejamos
// una forma estable {external_id, name?} y validamos que no quede vacia.
function normalizeRecipients(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const r of raw) {
    if (r && typeof r === 'object') {
      const external_id = String(r.external_id ?? r.to ?? r.email ?? r.phone ?? '').trim();
      if (!external_id) continue;
      const item = { external_id };
      if (r.name) item.name = String(r.name);
      out.push(item);
    } else {
      const external_id = String(r || '').trim();
      if (external_id) out.push({ external_id });
    }
  }
  return out;
}

function validateNew(input = {}) {
  const fn = input.function;
  if (!isCampaignFunction(fn)) throw functionErr(fn);
  const channel = input.channel;
  const allowed = campaignChannels(fn);
  if (!allowed.includes(channel)) throw channelErr(fn, channel, allowed);
  const doc = getCampaignDoc(fn, input.document);
  if (!doc) throw docNotFoundErr(fn, input.document);
  const recipients = normalizeRecipients(input.recipients);
  if (!recipients.length) throw noRecipientsErr();
  const sazanami = campaignSazanami(fn, channel);
  return { fn, channel, doc, recipients, sazanami };
}

export function createCampaign(system, input = {}) {
  const { fn, channel, doc, recipients, sazanami } = validateNew(input);
  const name = String(input.name || '').trim() || `${doc.title} (${fn})`;
  const context = { function: fn, channel, document: doc.slug, recipients };
  if (input.subject) context.subject = String(input.subject);
  // createSchedule valida el cron (5 campos Linux) y que el sazanami exista en el catalogo.
  const s = system.orchestrator.createSchedule({
    name,
    cron_expr: input.cron_expr,
    target_kind: 'sazanami',
    target_slug: sazanami,
    context,
    enabled: input.enabled !== false,
  });
  return campaignView(s);
}

export function updateCampaign(system, id, patch = {}) {
  const s = system.store.get('schedules', Number(id));
  if (!s || !isCampaignSchedule(s)) throw notFoundErr(id);
  const cur = s.context_json || {};
  const fn = cur.function;
  // La funcion es INMUTABLE: define el directorio de documentos y el sazanami de envio.
  if (patch.function !== undefined && patch.function !== fn) {
    throw new DomainError('E_CAMPAIGN_RETARGET', 'No se puede cambiar la funcion de una campana',
      'La funcion define el directorio de documentos y el sazanami de envio.',
      'Cree una campana nueva para la otra funcion.', 400);
  }
  const nextContext = { ...cur };
  if (patch.channel !== undefined) {
    const allowed = campaignChannels(fn);
    if (!allowed.includes(patch.channel)) throw channelErr(fn, patch.channel, allowed);
    // Para encuestas, email y WhatsApp usan sazanamis distintos: cambiar de canal exige recrear.
    if (campaignSazanami(fn, patch.channel) !== s.target_slug) {
      throw new DomainError('E_CAMPAIGN_RETARGET', 'Ese cambio de canal exige recrear la campana',
        'Para encuestas, email y WhatsApp corren en sazanamis distintos, no se puede reapuntar la agenda.',
        'Cree una campana nueva con el otro canal.', 400);
    }
    nextContext.channel = patch.channel;
  }
  if (patch.document !== undefined) {
    if (!getCampaignDoc(fn, patch.document)) throw docNotFoundErr(fn, patch.document);
    nextContext.document = patch.document;
  }
  if (patch.recipients !== undefined) {
    const recipients = normalizeRecipients(patch.recipients);
    if (!recipients.length) throw noRecipientsErr();
    nextContext.recipients = recipients;
  }
  if (patch.subject !== undefined) {
    if (patch.subject) nextContext.subject = String(patch.subject);
    else delete nextContext.subject;
  }
  const schedulePatch = { context: nextContext };
  if (patch.name !== undefined && String(patch.name).trim()) schedulePatch.name = String(patch.name).trim();
  if (patch.cron_expr !== undefined) schedulePatch.cron_expr = patch.cron_expr;
  if (patch.enabled !== undefined) schedulePatch.enabled = patch.enabled !== false;
  const out = system.orchestrator.updateSchedule(s.id, schedulePatch);
  return campaignView(out);
}

export function deleteCampaign(system, id) {
  const s = system.store.get('schedules', Number(id));
  if (!s || !isCampaignSchedule(s)) throw notFoundErr(id);
  return system.orchestrator.deleteSchedule(s.id);
}

// Dispara la campana AHORA (sin esperar el cron): corre el sazanami inline con el contexto de la
// campana y devuelve el resultado real de la corrida (no un "ok" enunciativo).
export async function runCampaignNow(system, id) {
  const s = system.store.get('schedules', Number(id));
  if (!s || !isCampaignSchedule(s)) throw notFoundErr(id);
  return system.orchestrator.runScheduleNow(s.id);
}

// Previsualiza una campana SIN enviar ni persistir: resuelve el documento + valida canal/afiliados
// y devuelve el resumen (para que la pantalla confirme antes de programar).
export function previewCampaign(system, input = {}) {
  const { fn, channel, doc, recipients } = validateNew(input);
  return {
    function: fn,
    channel,
    document: { slug: doc.slug, title: doc.title || doc.slug, subject: input.subject || doc.subject || null },
    recipients_count: recipients.length,
    sample: recipients.slice(0, 5).map((r) => r.external_id),
  };
}

// Candidatos a afiliados desde los clientes CRM, con la clave de contacto que corresponde al
// canal (email para email, telefono para WhatsApp; email o telefono para simulacion). Alimenta el
// selector de afiliados de la pantalla. Filtra por cartera (pool) y por texto (nombre / contacto).
export function affiliatesForChannel(system, { channel = 'email', pool = null, q = null, limit = 500 } = {}) {
  const { store } = system;
  const needle = q ? String(q).toLowerCase() : null;
  const pick = (c) => {
    if (channel === 'whatsapp_waba') return c.phone || null;
    if (channel === 'email') return c.email || null;
    return c.email || c.phone || null; // simulacion u otro: lo que haya
  };
  const out = [];
  for (const c of store.all('crm_customers')) {
    if (c.active === 0) continue;
    if (pool && c.pool !== pool) continue;
    const external_id = pick(c);
    if (!external_id) continue;
    if (needle && !(`${c.name || ''} ${external_id} ${c.code || ''}`.toLowerCase().includes(needle))) continue;
    out.push({ customer_id: c.id, code: c.code || null, name: c.name || external_id, external_id, pool: c.pool || null });
    if (out.length >= limit) break;
  }
  return out;
}
