// Perfiles operativos de la planta + el administrador del sistema. El Login guarda
// el elegido en localStorage bajo 'yujin.profile'. Los slugs coinciden con los de
// las pipelines y con apps/api/src/data/seedIdentity.js (simetria productor/consumidor).
export const PROFILES = [
  { slug: 'administrador', name: 'Administrador', scope: 'global', admin: true, user: 'admin' },
  { slug: 'encargado_deposito', name: 'Encargado de Deposito', scope: 'deposito' },
  { slug: 'encargado_fabrica', name: 'Encargado de Fabrica', scope: 'fabrica' },
  { slug: 'encargado_reparto', name: 'Encargado de Reparto', scope: 'reparto' },
  { slug: 'gerente_planta', name: 'Gerente de Planta', scope: 'global' },
  // Perfiles comerciales del CRM (venta/postventa + Mesa de Atencion). Mismos slugs que
  // seedIdentity.js (simetria productor/consumidor): sin esto, la Mesa y los circuitos de
  // Venta/Postventa solo se pueden operar como Administrador.
  { slug: 'vendedor', name: 'Vendedor', scope: 'global' },
  { slug: 'coordinador_comercial', name: 'Coordinador Comercial', scope: 'global' },
  { slug: 'gerente_comercial', name: 'Gerente Comercial', scope: 'global' },
  // Perfiles de la Mesa de Atencion omnicanal. El REP atiende su cartera de clientes; el
  // Coordinador ve toda la bandeja y rutea/reasigna. Mismos slugs que seedIdentity.js.
  { slug: 'rep_atencion', name: 'REP de Atencion', scope: 'global' },
  { slug: 'coordinador_atencion', name: 'Coordinador de Atencion', scope: 'global' },
];

export function isAdmin(profile) {
  return !!(profile && (profile.admin || profile.slug === 'administrador'));
}

// Perfiles comerciales del CRM. Ademas de Venta/Postventa y la Mesa, gestionan el Orquestador
// de Campanas. Simetria con COMMERCIAL_PROFILES del server (apps/api/src/http/middleware/auth.js).
export const COMMERCIAL_SLUGS = new Set(['vendedor', 'coordinador_comercial', 'gerente_comercial']);

export function isCommercial(profile) {
  return !!(profile && COMMERCIAL_SLUGS.has(profile.slug));
}

const KEY = 'yujin.profile';

export function loadProfile() {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveProfile(profile) {
  localStorage.setItem(KEY, JSON.stringify(profile));
}

export function clearProfile() {
  localStorage.removeItem(KEY);
}
