// Autenticacion real (AUD-SEC-01): password hasheado + token de sesion firmado, verificado
// en el server en cada request. Cero dependencias nuevas: scrypt y HMAC son de node:crypto.
import { scryptSync, randomBytes, timingSafeEqual, createHmac } from 'node:crypto';
import { logger } from '../observability/logger.js';

const SCRYPT_KEYLEN = 64;
const DEFAULT_TTL_SEC = 12 * 60 * 60; // 12hs: una jornada de trabajo.

export function hashPassword(plain) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(String(plain), salt, SCRYPT_KEYLEN).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

// null/undefined/'!' = cuenta sin clave local (sembrada en modo demo) -> login rechazado
// con un error accionable, nunca "silenciosamente aceptado".
export function verifyPassword(plain, stored) {
  if (!stored || stored === '!') return false;
  const parts = String(stored).split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = scryptSync(String(plain), salt, SCRYPT_KEYLEN);
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

function b64url(input) {
  return Buffer.from(input).toString('base64url');
}

function sign(data, secret) {
  return createHmac('sha256', secret).update(data).digest('base64url');
}

// Token de sesion: header.payload.firma (mismo espiritu que JWT, sin dependencia externa).
// El payload lleva SIEMPRE profile/is_admin resueltos por el server al loguear -> el cliente
// no puede reclamar un perfil que no le corresponde (a diferencia del header x-profile viejo).
export function signSession(claims, secret, ttlSec = DEFAULT_TTL_SEC) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'YUJIN-SESSION' }));
  const payload = b64url(JSON.stringify({ ...claims, iat: now, exp: now + ttlSec }));
  const sig = sign(`${header}.${payload}`, secret);
  return `${header}.${payload}.${sig}`;
}

export function verifySession(token, secret) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts;
  const expected = sign(`${header}.${payload}`, secret);
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) return null;
  let claims;
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  const now = Math.floor(Date.now() / 1000);
  if (typeof claims.exp === 'number' && claims.exp < now) return null;
  return claims;
}

// La clave de firma NUNCA se persiste en config declarativa (SQ 3 / cero secretos en JSON).
// Precedencia: env YERP_AUTH_SECRET > una generada al arrancar (memoizada en el objeto system).
// Con store persistente (MariaDB) generar una efimera es riesgoso -- de reiniciar el proceso
// se invalidan TODAS las sesiones vivas -- asi que se advierte fuerte por consola (cero dano
// silencioso, SQ 0.3), sin tumbar el arranque (seria peor para un sistema ya en uso).
export function resolveAuthSecret(system) {
  if (system.__authSecret) return system.__authSecret;
  const fromEnv = process.env.YERP_AUTH_SECRET;
  if (fromEnv && fromEnv.length >= 16) {
    system.__authSecret = fromEnv;
    return system.__authSecret;
  }
  const ephemeral = randomBytes32Hex();
  const persistent = typeof system.store?.flush === 'function';
  logger.warn('auth', 'YERP_AUTH_SECRET no esta seteada -- se genero una clave efimera para esta corrida', {
    persistent,
    impacto: persistent
      ? 'store persistente (MariaDB): al reiniciar el proceso TODAS las sesiones activas expiran de golpe'
      : 'store en memoria (demo): esperable, las sesiones no sobreviven un reinicio igual que el resto de los datos',
  });
  system.__authSecret = ephemeral;
  return system.__authSecret;
}

function randomBytes32Hex() {
  return randomBytes(32).toString('hex');
}
