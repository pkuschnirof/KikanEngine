// Credenciales de los canales REALES de la Mesa de Atencion (email/WABA/IG/Messenger).
// Mismo patron que attention_config.json y domain_config.json: el DEFAULT es "sin credenciales"
// (canal gated), y un archivo LOCAL gitignoreado (definitions/channels_config.json) o variables
// de entorno aportan las credenciales del despliegue. NUNCA se versiona el archivo con secretos.
// Precedencia: env > cuenta (accounts[<slug>]) > archivo a nivel canal > vacio (gated).
// MULTI-CUENTA: un canal puede tener VARIAS cuentas (dos lineas WABA, dos casillas); cada cuenta
// trae sus propias credenciales bajo la clave accounts.<slug> del archivo. channelCredsForAccount
// resuelve las de la cuenta y cae a las del canal si la cuenta no las define (retrocompatible).
// ASCII puro, cero hardcode de secretos.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DEFS_ROOT } from '../catalog/loader.js';
const EMAIL_FROM_NAME_DEFAULT = 'Yujin';
const WABA_API_VERSION_DEFAULT = 'v21.0';

// Ruta del archivo de credenciales, overrideable por env (patron de guardLocks) -> los tests
// pueden apuntar a un archivo inexistente para simular "sin credenciales locales".
function configFile() {
  return process.env.YERP_CHANNELS_CONFIG_FILE || join(DEFS_ROOT, 'channels_config.json');
}

let fileCreds = {};
function load() {
  const file = configFile();
  if (existsSync(file)) {
    try { fileCreds = JSON.parse(readFileSync(file, 'utf8')) || {}; }
    catch { fileCreds = {}; } // corrupto: caemos a gated sin frenar el arranque
  } else {
    fileCreds = {};
  }
}
load();

// Re-lee el archivo de credenciales (util para tests que cambian YERP_CHANNELS_CONFIG_FILE).
export function reloadChannelCreds() { load(); }

// Credenciales por env (tienen precedencia sobre el archivo). Solo lo que aporta cada canal.
function envCreds(slug) {
  if (slug === 'email') {
    if (process.env.SENDGRID_KEY) {
      return {
        provider: 'sendgrid',
        sendgrid_key: process.env.SENDGRID_KEY,
        from: process.env.EMAIL_FROM || null,
        from_name: process.env.EMAIL_FROM_NAME || EMAIL_FROM_NAME_DEFAULT,
      };
    }
    return null;
  }
  if (slug === 'whatsapp_waba') {
    if (process.env.WABA_TOKEN && process.env.WABA_PHONE_NUMBER_ID) {
      return {
        access_token: process.env.WABA_TOKEN,
        phone_number_id: process.env.WABA_PHONE_NUMBER_ID,
        api_version: process.env.WABA_API_VERSION || WABA_API_VERSION_DEFAULT,
      };
    }
    return null;
  }
  return null;
}

// Credenciales a nivel CANAL (env > archivo). Es el comportamiento historico (una cuenta por
// canal): se mantiene para no romper llamadas existentes.
export function channelCreds(slug) {
  const env = envCreds(slug);
  if (env) return env;
  const f = fileCreds[slug];
  if (f && typeof f === 'object' && Object.keys(f).length) return f;
  return null;
}

// Credenciales de una CUENTA concreta del canal. Precedencia: env (a nivel canal) > accounts.<slug>
// del archivo > creds del canal. Sin accountSlug se comporta como channelCreds (retrocompatible).
export function channelCredsForAccount(slug, accountSlug = null) {
  const env = envCreds(slug);
  if (env) return env;
  if (accountSlug && fileCreds.accounts && typeof fileCreds.accounts === 'object') {
    const a = fileCreds.accounts[accountSlug];
    if (a && typeof a === 'object' && Object.keys(a).length) return a;
  }
  return channelCreds(slug);
}

// Un canal esta configurado cuando tiene las credenciales MINIMAS para enviar.
export function channelConfigured(slug) {
  const c = channelCreds(slug);
  return credsSufficient(slug, c);
}

// Idem para una CUENTA concreta (la consola muestra el estado por cuenta).
export function accountConfigured(slug, accountSlug) {
  return credsSufficient(slug, channelCredsForAccount(slug, accountSlug));
}

function credsSufficient(slug, c) {
  if (!c) return false;
  if (slug === 'email') return !!(c.sendgrid_key && c.from);
  if (slug === 'whatsapp_waba') return !!(c.access_token && c.phone_number_id);
  return false;
}
