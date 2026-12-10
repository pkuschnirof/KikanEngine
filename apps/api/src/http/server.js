import express from 'express';
import { createAttachUser } from './middleware/auth.js';
import { attachApiClient } from './middleware/apiKey.js';
import { buildRouter } from './routes/index.js';
import { buildExternalRouter } from './routes/external.js';
import { buildAuthRouter } from './routes/auth.js';
import { buildTelephonyWebhookRouter } from './routes/telephony.js';
import { buildInboundWebhooksRouter } from './routes/webhooks.js';
import { verifySession, resolveAuthSecret } from '../domain/auth.js';
import { securityMiddleware } from './middleware/security.js';
import { debugTrace } from '../observability/debug.js';

// allowHeaderAuth: SOLO la bateria de pruebas lo pasa en true (ver apps/api/test/*.test.js).
// El arranque real (src/index.js) nunca lo pasa -> ahi el unico camino de identidad es un
// token de /api/auth/login firmado por el server (AUD-SEC-01).
export function createServer(system, { lang = 'es', allowHeaderAuth = false } = {}) {
  const app = express();
  app.use(securityMiddleware(system));
  // verify: guarda el body crudo (bytes exactos) ademas del parseado -- lo necesita el webhook de
  // Meta para calcular X-Hub-Signature-256 (el HMAC es sobre los bytes tal cual llegaron, no sobre
  // una re-serializacion del JSON parseado, que podria no ser byte-a-byte identica).
  app.use(express.json({ limit: '2mb', verify: (req, _res, buf) => { req.rawBody = buf; } }));
  // Depuracion (canal 'http'): metodo, ruta, estado y duracion de cada request cuando el
  // canal esta ON. Nace inerte (canal OFF) y no cuesta nada mientras este apagado.
  app.use((req, res, next) => {
    const t0 = Date.now();
    res.on('finish', () => {
      debugTrace(system.store, 'http', 'request', {
        method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - t0,
      });
    });
    next();
  });
  const authSecret = resolveAuthSecret(system);
  app.use(createAttachUser(authSecret, { allowHeaderAuth, verifySession })); // token de /api/auth/login (o header solo en tests)
  app.use('/api/auth', buildAuthRouter(system)); // login/usuarios: publico, no exige req.user
  app.use(attachApiClient(system.store)); // api_key (API externa) via x-api-key / Bearer
  // Durabilidad: con store persistente, vacia la cola de escritura a MariaDB
  // ANTES de responder, para que un cambio quede firme en cuanto el cliente
  // recibe el 200 (sobrevive a un apagado inmediato).
  if (system.store?.flush) {
    app.use((req, res, next) => {
      const orig = res.json.bind(res);
      res.json = (body) => {
        system.store.flush().then(() => orig(body), () => orig(body));
        return res;
      };
      next();
    });
  }
  // API externa por api_key (read-only). Se monta ANTES de /api para que /api/v1/*
  // lo resuelva el router externo y no la consola.
  app.use('/api/v1', buildExternalRouter(system));
  // Webhooks de Twilio Voice (telefonia IP): PUBLICOS, verificados por firma (no por sesion) --
  // se montan antes de /api para que ninguna capa de auth de la consola los intercepte.
  app.use('/api/telephony', buildTelephonyWebhookRouter(system));
  // Webhooks de mensajeria entrante (Meta + email): PUBLICOS, verificados por firma/token (no por
  // sesion) -- mismo criterio que /api/telephony, montados antes de /api.
  app.use('/webhooks', buildInboundWebhooksRouter(system));
  app.use('/api', buildRouter(system, lang));
  // fallback 404 JSON
  app.use((req, res) => res.status(404).json({ error: { code: 'E_NOT_FOUND', what: `Ruta ${req.method} ${req.path} inexistente` } }));
  return app;
}
