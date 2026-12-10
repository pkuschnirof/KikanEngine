// AUD-COD-02: los errores de infraestructura (plugins que no cargan, el tick del orquestador
// que revienta, un shutdown que no cierra limpio) iban solo a console.error/warn -- texto suelto,
// sin nivel, sin hora, sin contexto estructurado, y se perdian apenas se cerraba la terminal.
// Este logger es deliberadamente chico (sin dependencia nueva): cada linea es un JSON con
// {ts, level, scope, message, ...meta}, va a stdout/stderr COMO SIEMPRE (no rompe nada que lea
// la consola de hoy) y ADEMAS queda escrita en logs/api.log (durable, sobrevive a cerrar la
// terminal -- se puede grep/leer despues de un incidente, igual que logs/supervisor.log).
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const LOG_DIR = join(__dirname, '..', '..', '..', '..', 'logs');
const LOG_FILE = join(LOG_DIR, 'api.log');
try { mkdirSync(LOG_DIR, { recursive: true }); } catch { /* sin permiso de escribir logs/: no tumba el proceso */ }

function write(level, scope, message, meta) {
  const entry = { ts: new Date().toISOString(), level, scope, message, ...meta };
  const line = JSON.stringify(entry);
  (level === 'error' ? console.error : console.warn)(`[${scope}] ${message}`, meta && Object.keys(meta).length ? meta : '');
  try { appendFileSync(LOG_FILE, line + '\n'); } catch { /* best-effort: un log que no se pudo escribir no debe tumbar el request */ }
}

export const logger = {
  info: (scope, message, meta = {}) => write('info', scope, message, meta),
  warn: (scope, message, meta = {}) => write('warn', scope, message, meta),
  error: (scope, message, meta = {}) => write('error', scope, message, meta),
};
