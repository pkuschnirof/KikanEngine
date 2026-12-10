// Cuentas de atencion (multi-cuenta por canal). Una CUENTA es una instancia configurada de un
// canal: una linea WABA (su phone_number_id), un Instagram (su page id), una casilla de email,
// etc. Un mismo canal puede tener VARIAS cuentas (dos numeros WABA, dos casillas). El entrante
// resuelve de QUE cuenta llego (por su identity de destino) y se estampa en la conversacion y en
// cada mensaje; la respuesta SALE por esa misma cuenta. Es un DATO (att_accounts), editable por
// el admin, no config del binario. Resolucion PURA (solo lee el store) -> testeable sin red.
// ASCII puro.
import { accountConfigured } from '../config/channels.js';
import { telephonyConfigured } from '../config/telephony.js';

// Canales que aceptan multi-cuenta. La simulacion tambien, para poder probar el ruteo por cuenta
// sin credenciales reales.
export const ACCOUNTABLE_CHANNELS = new Set([
  'whatsapp_waba', 'instagram', 'messenger', 'email', 'simulacion', 'telephony',
]);

export function listAccounts(store, { channel = null, active_only = false } = {}) {
  let rows = store.all('att_accounts');
  if (channel) rows = rows.filter((a) => a.channel === channel);
  if (active_only) rows = rows.filter((a) => a.active !== 0);
  return rows.sort((a, b) => String(a.name || a.slug).localeCompare(String(b.name || b.slug)));
}

export function getAccount(store, slug) {
  if (!slug) return null;
  return store.findOne('att_accounts', (a) => a.slug === slug) || null;
}

// Extrae la IDENTITY de DESTINO de un payload entrante: a que cuenta nuestra fue dirigido el
// mensaje. WABA/IG/Messenger: el phone_number_id / id de pagina del webhook de Meta. Email: la
// casilla a la que escribieron (to). Simulacion/otros: un campo account explicito si viene.
export function inboundIdentity(channel, payload = {}) {
  if (payload == null || typeof payload !== 'object') return null;
  if (payload.account_slug) return { by: 'slug', value: String(payload.account_slug) };
  if (channel === 'whatsapp_waba' || channel === 'instagram' || channel === 'messenger') {
    const metaId = payload?.entry?.[0]?.changes?.[0]?.value?.metadata?.phone_number_id
      || payload?.entry?.[0]?.id
      || payload.phone_number_id || payload.to_id || null;
    return metaId ? { by: 'identity', value: String(metaId) } : null;
  }
  if (channel === 'email') {
    const to = payload.to || payload.recipient || payload.mailbox || null;
    return to ? { by: 'identity', value: String(to).toLowerCase() } : null;
  }
  if (payload.to) return { by: 'identity', value: String(payload.to) };
  return null;
}

// Resuelve la cuenta de una conversacion entrante. Precedencia:
//  1) account_slug explicito en el payload (match por slug),
//  2) match por identity de destino (phone_number_id / casilla),
//  3) si el canal tiene EXACTAMENTE una cuenta activa, esa,
//  4) null -> el canal opera sin cuenta (retrocompatible: creds a nivel canal).
export function resolveAccountForInbound(store, channel, payload = {}) {
  const id = inboundIdentity(channel, payload);
  if (id && id.by === 'slug') {
    const bySlug = getAccount(store, id.value);
    if (bySlug && bySlug.active !== 0) return bySlug;
  }
  if (id && id.by === 'identity') {
    const byId = store.findOne('att_accounts', (a) => a.channel === channel && a.active !== 0 && String(a.identity) === id.value);
    if (byId) return byId;
  }
  const actives = listAccounts(store, { channel, active_only: true });
  if (actives.length === 1) return actives[0];
  return null;
}

// Estado de una cuenta para la consola: si sus credenciales estan cargadas (configured) sin
// exponerlas. La simulacion no requiere credenciales -> siempre lista.
export function accountStatus(store, account) {
  return {
    slug: account.slug, channel: account.channel, name: account.name || account.slug,
    identity: account.identity || null, active: account.active !== 0,
    configured: account.channel === 'simulacion' ? true
      : account.channel === 'telephony' ? telephonyConfigured()
      : accountConfigured(account.channel, account.slug),
  };
}

// ABM: upsert por slug (idempotente). channel debe ser accountable. identity es la clave de
// ruteo entrante (opcional; sin ella la cuenta solo se resuelve por ser unica del canal).
export function upsertAccount(store, { slug, channel, name = null, identity = null, active = 1 }) {
  const clean = String(slug || '').trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_');
  if (!clean) return { error: 'E_ACCOUNT_SLUG' };
  if (!ACCOUNTABLE_CHANNELS.has(channel)) return { error: 'E_ACCOUNT_CHANNEL' };
  const existing = store.findOne('att_accounts', (a) => a.slug === clean);
  const payload = {
    slug: clean, channel,
    name: name ? String(name).trim() : clean,
    identity: identity != null && String(identity).trim() ? String(identity).trim() : null,
    active: active ? 1 : 0,
  };
  if (existing) { store.update('att_accounts', existing.id, payload); return { account: store.get('att_accounts', existing.id), created: false }; }
  const row = store.insert('att_accounts', { ...payload, created_at: new Date().toISOString() });
  return { account: row, created: true };
}

export function removeAccount(store, slug) {
  const a = store.findOne('att_accounts', (x) => x.slug === slug);
  if (!a) return false;
  store.remove('att_accounts', a.id);
  return true;
}
