// Login real (AUD-SEC-01): usuario + password contra el hash guardado, devuelve un token de
// sesion firmado. Publica (no exige req.user); es la UNICA puerta de entrada a una identidad.
import express from 'express';
import { verifyPassword, signSession, resolveAuthSecret } from '../../domain/auth.js';
import { ADMIN_PROFILES } from '../middleware/auth.js';
import { loginRateLimit } from '../middleware/security.js';

export function buildAuthRouter(system) {
  const router = express.Router();
  const store = system.store;

  router.post('/login', loginRateLimit, async (req, res) => {
    const { username, password } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ error: { code: 'E_VALIDATION', what: 'Falta usuario o clave', why: 'El login exige ambos campos.', fix: 'Complete usuario y clave.' } });
    }
    const user = store.findOne('users', (r) => r.username === username || r.email === username);
    if (!user || !user.active) {
      return res.status(401).json({ error: { code: 'E_LOGIN_FAILED', what: 'Usuario o clave incorrectos', why: 'No hay una cuenta activa con esos datos.', fix: 'Verifique el usuario o pida uno nuevo al administrador.' } });
    }
    if (!verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: { code: 'E_LOGIN_FAILED', what: 'Usuario o clave incorrectos', why: 'La clave no coincide (o la cuenta todavia no tiene clave asignada).', fix: 'Verifique la clave o pida al administrador que le asigne una en Sistema > Usuarios.' } });
    }
    const links = store.find('user_profiles', (r) => r.user_id === user.id);
    const profiles = [];
    for (const link of links) {
      const p = store.findOne('profiles', (r) => r.id === link.profile_id);
      if (p) profiles.push(p);
    }
    if (!profiles.length) {
      return res.status(403).json({ error: { code: 'E_NO_PROFILE_LINKED', what: 'Usuario sin perfil asignado', why: 'La cuenta no tiene ningun rol vinculado.', fix: 'Pida al administrador que le asigne un perfil.' } });
    }
    // Un usuario puede tener mas de un perfil vinculado; el cliente elige cual usar en esta
    // sesion (mismo espiritu que el selector de perfil de hoy, pero ahora AUTENTICADO).
    const wanted = req.body.profile_slug;
    const profile = wanted ? profiles.find((p) => p.slug === wanted) : profiles[0];
    if (!profile) {
      return res.status(403).json({ error: { code: 'E_PROFILE_NOT_LINKED', what: 'Perfil no habilitado para este usuario', why: `La cuenta no tiene vinculado el perfil ${wanted}.`, fix: 'Elija uno de los perfiles vinculados a su usuario.' } });
    }
    const secret = resolveAuthSecret(system);
    const token = signSession({ sub: user.id, username: user.username, profile: profile.slug, is_admin: ADMIN_PROFILES.has(profile.slug) }, secret);
    return res.json({
      token,
      expires_in: 12 * 60 * 60,
      user: { id: user.id, username: user.username, full_name: user.full_name, profile: profile.slug, profile_name: profile.name, is_admin: ADMIN_PROFILES.has(profile.slug) },
      profiles: profiles.map((p) => ({ slug: p.slug, name: p.name })),
    });
  });

  // Lista de usuarios activos para el selector "quien sos" del login (sin exponer password_hash).
  router.get('/users', (req, res) => {
    const users = store.find('users', (r) => r.active);
    res.json({ users: users.map((u) => ({ id: u.id, username: u.username, full_name: u.full_name })) });
  });

  return router;
}
