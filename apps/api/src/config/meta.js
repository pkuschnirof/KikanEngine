// Credenciales del WEBHOOK PUBLICO de Meta (WhatsApp/Instagram/Messenger comparten la misma app +
// firma). Distinto de config/channels.js: aquella es para ENVIAR (access_token por canal/cuenta),
// esta es para RECIBIR con confianza (verificar el challenge de suscripcion + la firma HMAC de
// cada webhook entrante). Mismo patron que config/telephony.js: DEFAULT sin credenciales (webhook
// gated), un archivo LOCAL gitignoreado (definitions/meta_webhook_config.json) o variables de
// entorno aportan las del despliegue. Precedencia: env > archivo > vacio (gated).
// ASCII puro, cero hardcode de secretos.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DEFS_ROOT } from '../catalog/loader.js';

function configFile() {
  return process.env.YERP_META_WEBHOOK_CONFIG_FILE || join(DEFS_ROOT, 'meta_webhook_config.json');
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

// Re-lee el archivo de credenciales (util para tests que cambian YERP_META_WEBHOOK_CONFIG_FILE).
export function reloadMetaWebhookCreds() { load(); }

function envCreds() {
  if (process.env.META_VERIFY_TOKEN || process.env.META_APP_SECRET) {
    return {
      verify_token: process.env.META_VERIFY_TOKEN || null,
      app_secret: process.env.META_APP_SECRET || null,
    };
  }
  return null;
}

export function metaWebhookCreds() {
  const env = envCreds();
  if (env) return env;
  if (fileCreds && typeof fileCreds === 'object' && Object.keys(fileCreds).length) return fileCreds;
  return null;
}

// Configurado = tiene lo minimo para operar el webhook con confianza: verify_token (responder el
// challenge de suscripcion de Meta) y app_secret (verificar la firma de cada POST entrante).
export function metaWebhookConfigured() {
  const c = metaWebhookCreds();
  return !!(c && c.verify_token && c.app_secret);
}
