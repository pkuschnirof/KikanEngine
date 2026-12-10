// Credenciales de TELEFONIA IP (Twilio Voice) de la Mesa de Atencion. Mismo patron que
// config/channels.js y config/media.js: DEFAULT sin credenciales (canal gated), un archivo LOCAL
// gitignoreado (definitions/telephony_config.json) o variables de entorno aportan las del
// despliegue. Precedencia: env > archivo > vacio (gated). ASCII puro, cero hardcode de secretos.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DEFS_ROOT } from '../catalog/loader.js';

// Ruta overrideable por env (patron de channels.js/media.js) -> los tests pueden apuntar a un
// archivo inexistente para simular "sin credenciales locales".
function configFile() {
  return process.env.YERP_TELEPHONY_CONFIG_FILE || join(DEFS_ROOT, 'telephony_config.json');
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

// Re-lee el archivo de credenciales (util para tests que cambian YERP_TELEPHONY_CONFIG_FILE).
export function reloadTelephonyCreds() { load(); }

function envCreds() {
  if (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN) {
    return {
      account_sid: process.env.TWILIO_ACCOUNT_SID,
      auth_token: process.env.TWILIO_AUTH_TOKEN,
      phone_number: process.env.TWILIO_PHONE_NUMBER || null,
    };
  }
  return null;
}

export function telephonyCreds() {
  const env = envCreds();
  if (env) return env;
  if (fileCreds && typeof fileCreds === 'object' && Object.keys(fileCreds).length) return fileCreds;
  return null;
}

// Configurado = tiene lo minimo para RECIBIR llamadas con confianza: verificar la firma de
// Twilio (auth_token) y saber de que cuenta se trata (account_sid, para descargar grabaciones).
export function telephonyConfigured() {
  const c = telephonyCreds();
  return !!(c && c.account_sid && c.auth_token);
}
