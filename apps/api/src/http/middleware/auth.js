// AUD-SEC-01 (cerrado): la identidad ya NO se acepta de un header que manda el cliente sin
// verificar -- attachUser exige un token de sesion FIRMADO por el server (ver domain/auth.js,
// emitido por POST /api/auth/login contra password_hash real). El unico resabio de los headers
// x-profile/x-user-id es un bypass EXPLICITO para la bateria de pruebas (allowHeaderAuth:true,
// nunca prendido por el arranque real -- ver http/server.js), asi los tests siguen simulando
// un perfil sin tener que loguearse en cada request.
const PROFILE_SCOPE = {
  encargado_deposito: 'deposito',
  encargado_fabrica: 'fabrica',
  encargado_reparto: 'reparto',
  gerente_planta: 'global',
  // Administrador: acceso transversal a la configuracion (kawas/sazanamis/acciones/roles).
  // Scope global para no chocar con los guards de oposicion; el flag is_admin habilita /admin.
  administrador: 'global',
  // Perfiles comerciales (CRM) y de la Mesa de Atencion: scope global (sin oposicion de deposito).
  vendedor: 'global',
  coordinador_comercial: 'global',
  gerente_comercial: 'global',
  rep_atencion: 'global',
  coordinador_atencion: 'global',
};

// Perfiles que pueden entrar a la consola de configuracion (/admin).
const ADMIN_PROFILES = new Set(['administrador']);

// Perfiles COMERCIALES del CRM. Ademas de operar Venta/Postventa y la Mesa, gestionan el
// Orquestador de Campanas (planificar envios cron de encuestas/informacion/promociones).
const COMMERCIAL_PROFILES = new Set(['vendedor', 'coordinador_comercial', 'gerente_comercial']);

// Fabrica del middleware. `secret` firma/verifica el token de sesion; `allowHeaderAuth`
// habilita el bypass de tests (x-profile/x-user-id sin verificar) -- default false, lo prende
// SOLO la bateria de pruebas al construir el server explicitamente.
export function createAttachUser(secret, { allowHeaderAuth = false, verifySession } = {}) {
  return function attachUser(req, _res, next) {
    const authHeader = req.header('authorization') || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    if (bearer) {
      const claims = verifySession(bearer, secret);
      if (claims) {
        req.user = {
          id: claims.sub ?? null,
          profile: claims.profile,
          is_admin: !!claims.is_admin,
          roles: [{ profile: claims.profile, location_scope: PROFILE_SCOPE[claims.profile] || null }],
        };
        return next();
      }
    }
    if (allowHeaderAuth) {
      const profile = req.header('x-profile') || null;
      const userId = req.header('x-user-id') || null;
      if (profile) {
        req.user = {
          id: userId ? Number(userId) : null,
          profile,
          is_admin: ADMIN_PROFILES.has(profile),
          roles: [{ profile, location_scope: PROFILE_SCOPE[profile] || null }],
        };
        return next();
      }
    }
    req.user = null;
    next();
  };
}

// Guard de la consola de configuracion. La regla vive en el servidor, no en la
// pantalla: aunque el frontend muestre el menu, sin perfil administrador el server
// responde 403 con un ForgeError accionable.
export function requireAdmin(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: { code: 'E_NO_PROFILE', what: 'Falta el perfil', why: 'La consola de configuracion exige identificacion.', fix: 'Ingrese con un perfil administrador.' } });
  }
  if (!req.user.is_admin) {
    return res.status(403).json({ error: { code: 'E_NOT_ADMIN', what: 'Acceso denegado a configuracion', why: 'El perfil actual no es administrador.', fix: 'Ingrese con el perfil Administrador para configurar kawas, sazanamis, acciones y roles.' } });
  }
  next();
}

// Guard reutilizable: admite al administrador (transversal) O a un conjunto de perfiles
// declarado. La regla vive en el server, no en la pantalla: aunque el frontend muestre el
// menu, sin un perfil habilitado el server responde 403 con un ForgeError accionable. Se usa
// para secciones que no son solo-admin pero tampoco abiertas (p.ej. Campanas -> comerciales).
export function requireProfiles(profiles, { label = 'esta seccion' } = {}) {
  const allowed = profiles instanceof Set ? profiles : new Set(profiles);
  return function guard(req, res, next) {
    if (!req.user) {
      return res.status(401).json({ error: { code: 'E_NO_PROFILE', what: 'Falta el perfil', why: 'Esta seccion exige identificacion.', fix: 'Ingrese con un perfil habilitado.' } });
    }
    if (!req.user.is_admin && !allowed.has(req.user.profile)) {
      return res.status(403).json({ error: { code: 'E_NOT_ALLOWED', what: 'Acceso denegado', why: `El perfil actual no puede operar ${label}.`, fix: 'Ingrese con un perfil habilitado (administrador o comercial).' } });
    }
    next();
  };
}

export { PROFILE_SCOPE, ADMIN_PROFILES, COMMERCIAL_PROFILES };
