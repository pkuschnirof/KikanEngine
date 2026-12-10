#!/usr/bin/env node
// AUD-CONT-03: el API corria como un unico proceso sin nada que lo reviva si se caia (un error
// no atrapado, un OOM, etc. tumbaba el sistema hasta que alguien lo notara "a mano"). Este
// supervisor es un proceso PADRE liviano (sin dependencias nuevas) que:
//  1) levanta `node src/index.js` como hijo,
//  2) si el hijo se cae, lo reinicia con backoff creciente,
//  3) dejа registro DURABLE de cada caida en logs/supervisor.log (con hora + codigo/senal),
//  4) si se cae demasiadas veces seguidas (crash-loop), deja de reintentar y ALERTA fuerte
//     (log CRITICAL + email best-effort si hay credenciales) en vez de consumir CPU al pedo
//     reintentando para siempre (cero dano silencioso).
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const API_DIR = join(ROOT, 'apps', 'api');
const LOG_DIR = join(ROOT, 'logs');
const LOG_FILE = join(LOG_DIR, 'supervisor.log');
mkdirSync(LOG_DIR, { recursive: true });

const MAX_RESTARTS = Number(process.env.SUPERVISOR_MAX_RESTARTS || 5);
const WINDOW_MS = Number(process.env.SUPERVISOR_WINDOW_MS || 5 * 60_000);
const restarts = [];

function log(line) {
  const stamped = `[${new Date().toISOString()}] ${line}`;
  console.log(stamped);
  appendFileSync(LOG_FILE, stamped + '\n');
}

async function alertCrashLoop(reason) {
  log(`CRITICAL: ${reason} -- el supervisor DEJA de reintentar. Revisar logs/supervisor.log y levantar a mano cuando se resuelva la causa.`);
  const { YERP_ALERT_EMAIL_TO: to, YERP_SENDGRID_KEY: key, YERP_SENDGRID_FROM: from } = process.env;
  if (!to || !key || !from) {
    log('(sin YERP_ALERT_EMAIL_TO/YERP_SENDGRID_KEY/YERP_SENDGRID_FROM configurados -- alerta solo por log)');
    return;
  }
  try {
    const res = await fetch('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: to }] }],
        from: { email: from },
        subject: '[Yujin Kikan] El API entro en crash-loop y dejo de reintentar',
        content: [{ type: 'text/plain', value: `${reason}\n\nRevisar logs/supervisor.log en el servidor.` }],
      }),
    });
    log(res.ok ? 'Alerta por email enviada.' : `No se pudo enviar la alerta por email (status ${res.status}).`);
  } catch (e) {
    log(`No se pudo enviar la alerta por email: ${e.message}`);
  }
}

function backoffMs(attempt) {
  return Math.min(30_000, 1000 * 2 ** attempt);
}

async function runOnce(attempt) {
  log(`Arrancando el API (intento #${attempt + 1})...`);
  const child = spawn(process.execPath, ['src/index.js'], { cwd: API_DIR, stdio: 'inherit', env: process.env });

  return new Promise((resolve) => {
    child.on('exit', (code, signal) => {
      resolve({ code, signal });
    });
  });
}

async function main() {
  let attempt = 0;
  // Apagado ordenado del supervisor: no queremos que matar este proceso deje al hijo huerfano.
  let child;
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => { log(`Supervisor recibio ${sig}, apagando.`); process.exit(0); });
  }
  for (;;) {
    const startedAt = Date.now();
    const { code, signal } = await runOnce(attempt);
    log(`El API se cayo (code=${code} signal=${signal}).`);

    const now = Date.now();
    restarts.push(now);
    while (restarts.length && now - restarts[0] > WINDOW_MS) restarts.shift();
    if (restarts.length > MAX_RESTARTS) {
      await alertCrashLoop(`${restarts.length} caidas en los ultimos ${Math.round(WINDOW_MS / 60000)} minutos.`);
      process.exit(1);
    }

    const ranMs = now - startedAt;
    attempt = ranMs > WINDOW_MS ? 0 : attempt + 1; // corrio "sano" un buen rato -> resetea el backoff
    const wait = backoffMs(attempt);
    log(`Reintentando en ${Math.round(wait / 1000)}s...`);
    await new Promise((r) => setTimeout(r, wait));
  }
}

main();
