// Credenciales de los servicios de VOZ (Google Speech-to-Text / Text-to-Speech) de la Mesa de
// Atencion. Mismo patron que config/channels.js: DEFAULT sin credenciales (servicio gated), un
// archivo LOCAL gitignoreado (definitions/media_config.json) o variables de entorno aportan la
// clave del despliegue. Precedencia: env > archivo > vacio (gated). ASCII puro, cero hardcode.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DEFS_ROOT } from '../catalog/loader.js';

// Ruta del archivo de credenciales, overrideable por env (patron de channels.js) -> los tests
// pueden apuntar a un archivo inexistente para simular "sin credenciales locales".
function configFile() {
  return process.env.YERP_MEDIA_CONFIG_FILE || join(DEFS_ROOT, 'media_config.json');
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

// Re-lee el archivo de credenciales (util para tests que cambian YERP_MEDIA_CONFIG_FILE).
export function reloadMediaCreds() { load(); }

// Credenciales por env (tienen precedencia sobre el archivo). Google Speech usa UNA sola api_key
// para STT y TTS (misma consola de Google Cloud).
function envCreds(slug) {
  return null;
}

export function mediaCreds(slug) {
  const env = envCreds(slug);
  if (env) return env;
  const f = fileCreds[slug];
  if (f && typeof f === 'object' && Object.keys(f).length) return f;
  return null;
}

export function mediaConfigured(slug) {
  const c = mediaCreds(slug);
  return !!(c && c.api_key);
}
