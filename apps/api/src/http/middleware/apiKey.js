// Autenticacion de la API EXTERNA por api_key. Es una via de acceso distinta a la
// consola (que usa perfil): sirve para integraciones (compras, ventas, BI) que
// consultan el ERP desde afuera. Cero hardcode de secretos: las claves se generan y
// se guardan HASHEADAS (SHA-256) en la tabla api_keys; el texto plano se muestra UNA
// sola vez al crearla y no vuelve a existir en reposo. La regla vive en el servidor.
import { createHash, randomBytes } from 'node:crypto';

const KEY_PREFIX = 'yerp_';

// Genera una clave nueva: { raw (mostrar una vez), prefix (display), hash (reposo) }.
export function generateApiKey() {
  const secret = randomBytes(24).toString('base64url'); // 32 chars url-safe
  const raw = `${KEY_PREFIX}${secret}`;
  return { raw, prefix: raw.slice(0, KEY_PREFIX.length + 6), hash: hashApiKey(raw) };
}

export function hashApiKey(raw) {
  return createHash('sha256').update(String(raw)).digest('hex');
}

// Extrae la clave del request: header x-api-key o Authorization: Bearer <key>.
function extractKey(req) {
  const direct = req.header('x-api-key');
  if (direct) return direct.trim();
  const auth = req.header('authorization') || '';
  const m = /^Bearer\s+(.+)$/i.exec(auth);
  return m ? m[1].trim() : null;
}

// Adjunta req.apiClient si el request trae una api_key valida y activa. No corta el
// flujo (eso lo hace requireApiKey): asi las rutas internas pueden ignorarlo.
export function attachApiClient(store) {
  return function attach(req, _res, next) {
    req.apiClient = null;
    const raw = extractKey(req);
    if (!raw) return next();
    const hash = hashApiKey(raw);
    const row = store.findOne('api_keys', (k) => k.key_hash === hash && k.active !== 0);
    if (row) {
      req.apiClient = { id: row.id, label: row.label, scope_profile: row.scope_profile || null };
      // Marca de uso (auditoria). Best-effort: no bloquea la consulta.
      store.update('api_keys', row.id, { last_used_at: new Date().toISOString() });
    }
    next();
  };
}

// Guard de la API externa: exige una api_key valida. ForgeError accionable.
export function requireApiKey(req, res, next) {
  if (!req.apiClient) {
    return res.status(401).json({
      error: {
        code: 'E_NO_API_KEY',
        what: 'Falta una api_key valida',
        why: 'La API externa exige autenticacion por clave.',
        fix: 'Envie el header x-api-key o Authorization: Bearer <clave>. Un administrador genera claves en /admin/api-keys.',
      },
    });
  }
  next();
}
