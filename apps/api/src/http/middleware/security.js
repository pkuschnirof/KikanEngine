// AUD-SEC-03/04: cabeceras de seguridad (helmet), CORS por origen permitido y rate limiting
// por IP. Nace PRUDENTE pero sin romper el uso local: en dev/demo (sin YERP_CORS_ORIGINS
// seteada) permite cualquier origen -- el candado real se activa declarando el/los origenes
// de la consola en produccion (cero hardcode, config por env).
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';

function corsOptions() {
  const raw = process.env.YERP_CORS_ORIGINS;
  if (!raw) return { origin: true, credentials: false }; // dev/demo: sin restriccion declarada
  const allowed = raw.split(',').map((s) => s.trim()).filter(Boolean);
  return {
    origin(origin, cb) {
      if (!origin || allowed.includes(origin)) return cb(null, true);
      cb(new Error('Origen no permitido por CORS'));
    },
    credentials: false,
  };
}

// Rate limit generoso por default (protege de un abuso/loop descontrolado, no de trafico
// legitimo): 600 req/min por IP para la consola, mas estricto en /api/auth/login (fuerza
// bruta de password) y en /attention/inbound (webhook de mensajeria).
export function securityMiddleware(_system) {
  const router = [];
  router.push(helmet({ contentSecurityPolicy: false })); // CSP la define el front (Vite dev server) por separado
  router.push(cors(corsOptions()));
  router.push(rateLimit({ windowMs: 60_000, max: 600, standardHeaders: true, legacyHeaders: false }));
  return router;
}

export const loginRateLimit = rateLimit({
  windowMs: 15 * 60_000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'E_TOO_MANY_ATTEMPTS', what: 'Demasiados intentos de login', why: 'Se detectaron muchos intentos fallidos seguidos desde este origen.', fix: 'Espere unos minutos antes de reintentar.' } },
});

export const inboundRateLimit = rateLimit({
  windowMs: 60_000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'E_TOO_MANY_REQUESTS', what: 'Demasiados mensajes entrantes', why: 'Se supero el limite de mensajes por minuto para esta fuente.', fix: 'Reintente en unos segundos.' } },
});
