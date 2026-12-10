// Perfiles operativos de la planta + administrador. El Login guarda el elegido en
// localStorage bajo 'yujin.profile'. Los slugs coinciden con las pipelines y con
// apps/api/src/data/seedIdentity.js (simetria productor/consumidor). El administrador
// gestiona la configuracion desde la consola de escritorio; en el celular su bandeja
// puede estar vacia (no opera movimientos), pero el perfil se lista por consistencia.
export const PROFILES = [
  { slug: 'encargado_deposito', name: 'Encargado de Deposito', scope: 'deposito' },
  { slug: 'encargado_fabrica', name: 'Encargado de Fabrica', scope: 'fabrica' },
  { slug: 'encargado_reparto', name: 'Encargado de Reparto', scope: 'reparto' },
  { slug: 'gerente_planta', name: 'Gerente de Planta', scope: 'global' },
  { slug: 'administrador', name: 'Administrador', scope: 'global', admin: true },
  // Perfiles de la Mesa de Atencion: atienden la bandeja de chat omnicanal desde el celular.
  // El REP ve su cartera; el Coordinador ve toda la bandeja y rutea. Mismos slugs que la API.
  { slug: 'rep_atencion', name: 'REP de Atencion', scope: 'global' },
  { slug: 'coordinador_atencion', name: 'Coordinador de Atencion', scope: 'global' },
];

// Perfiles que ven la bandeja de la Mesa de Atencion en el celular (chat omnicanal).
export function isAttention(profile) {
  return !!(profile && (profile.admin || profile.slug === 'rep_atencion' || profile.slug === 'coordinador_atencion'));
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
