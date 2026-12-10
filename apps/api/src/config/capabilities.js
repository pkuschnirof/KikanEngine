// Catalogo de FUNCIONALIDADES (capabilities) del sistema + helpers de permiso por perfil.
// Una funcionalidad es una unidad que el administrador habilita POR PERFIL y POR SUPERFICIE
// (escritorio / celular). Dos grupos:
//   - pantallas (screens): las vistas de la consola de oficina. surface: solo escritorio.
//   - operaciones (kawas): cada circuito. surface: derivada del pipeline (mobile/desktop/mixed);
//     por eso entrada_insumos (mobile) y cambio_receta (desktop) se marcan distinto.
//
// El perfil guarda capabilities_json = { <key>: { desktop:bool, mobile:bool } }. Un mapa
// VACIO (o ausente) significa "usar los defaults del sistema": un perfil sin configurar se
// comporta como hoy (retrocompatible, no deja a nadie afuera). En cuanto el admin marca la
// matriz, el gating se aplica en la consola y el celular. El candado real de EJECUCION sigue
// en el server (control por oposicion, requireAdmin): la matriz gobierna la VISIBILIDAD.
import { i18n } from '../catalog/loader.js';
import { effectiveScope } from './domains.js';

// Pantallas de la consola. group alinea con las secciones del arbol de navegacion.
// admin:true => la pantalla es de administracion (Sistema); no se le aplica gating por perfil
// operativo (solo el administrador la ve). Las pantallas son SOLO de escritorio.
export const SCREEN_CAPS = [
  { key: 'screen.dashboard', label: 'Operaciones', group: 'General' },
  { key: 'screen.cola', label: 'Mi cola', group: 'General' },
  { key: 'screen.asistente', label: 'Asistente', group: 'General' },
  { key: 'screen.stock', label: 'Stock', group: 'Deposito', module: 'stock' },
  { key: 'screen.catalogo', label: 'Catalogo', group: 'Deposito', module: 'stock' },
  { key: 'screen.inventario', label: 'Inventario', group: 'Deposito', module: 'stock' },
  { key: 'screen.kanban', label: 'Tablero', group: 'Fabrica', module: 'fabricacion' },
  { key: 'screen.recetas', label: 'Recetas', group: 'Fabrica', module: 'fabricacion' },
  { key: 'screen.compras', label: 'Compras', group: 'Fabrica', module: 'fabricacion' },
  { key: 'screen.datos', label: 'Datos maestros', group: 'Sistema', admin: true },
  { key: 'screen.agendas', label: 'Agendas', group: 'Sistema', admin: true },
  { key: 'screen.traza', label: 'Traza', group: 'Sistema', admin: true },
  { key: 'screen.auditoria', label: 'Auditoria', group: 'Sistema', admin: true },
  { key: 'screen.sistema', label: 'Sistema', group: 'Sistema', admin: true },
  { key: 'screen.admin', label: 'Configuracion', group: 'Sistema', admin: true },
];

const SCREEN_KEYS = new Set(SCREEN_CAPS.map((c) => c.key));

// Dominio de una definicion (kawa/sazanami/accion). Default 'erp' (Demo ERP es ERP);
// una def CRM lo declara explicitamente. Fuente unica para no repetir el default.
export function domainOf(def = {}) {
  return def && def.domain ? String(def.domain) : 'erp';
}

// Superficies que soporta una operacion (kawa). 'mixed'/desconocido => ambas.
function opSurfaces(surface) {
  if (surface === 'mobile') return ['mobile'];
  if (surface === 'desktop') return ['desktop'];
  return ['desktop', 'mobile'];
}

// Arma el catalogo COMPLETO de funcionalidades para la matriz del editor de perfiles:
// pantallas (fijas) + operaciones (derivadas del catalogo vivo de kawas). surfaceOf recibe
// una fn (kawaSurface) para no acoplar este modulo al motor de la cola.
export function buildCapabilityCatalog(catalog, surfaceOf, lang = 'es') {
  const screens = SCREEN_CAPS.map((c) => ({
    key: c.key, label: c.label, group: c.group, kind: 'screen',
    admin: c.admin === true, module: c.module || null, surfaces: ['desktop'],
  }));
  const ops = [...catalog.pipelines.values()].map((p) => {
    // Dominio/modulo EFECTIVOS: la asignacion del admin (config/domains.js) overridea el
    // estatico del def. Asi la matriz de perfiles y el gating del celular reflejan lo asignado.
    const sc = effectiveScope('kawa', p.slug, domainOf(p), p.module || null);
    return {
      key: 'op.' + p.slug, label: i18n(p.name_i18n, lang), group: 'Operaciones', kind: 'operation',
      admin: false, module: sc.module, domain: sc.domain,
      surfaces: opSurfaces(typeof surfaceOf === 'function' ? surfaceOf(p) : p.surface),
    };
  });
  return { items: [...screens, ...ops] };
}

// Normaliza un mapa de capabilities entrante a { <key>: {desktop:bool, mobile:bool} }.
// Descarta claves no reconocidas de pantalla; deja pasar las de operacion (op.<slug>) porque
// el catalogo de kawas es dinamico. Nunca lanza (config, no negocio).
export function normalizeCapabilities(raw = {}) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    const isScreen = SCREEN_KEYS.has(k);
    const isOp = /^op\.[a-z0-9_]+$/.test(k);
    if (!isScreen && !isOp) continue;
    out[k] = { desktop: !!(v && v.desktop), mobile: !!(v && v.mobile) };
  }
  return out;
}

// True si el perfil tiene la matriz configurada (al menos una entrada). Un mapa vacio =>
// "usar defaults" (no gatea nada).
export function capabilitiesConfigured(map) {
  return !!map && typeof map === 'object' && Object.keys(map).length > 0;
}

// True si la funcionalidad esta habilitada para el perfil en esa superficie. Si el perfil
// NO tiene matriz configurada, TODO esta habilitado (fail-open a los defaults, retrocompatible).
export function capabilityGranted(map, key, surface = 'desktop') {
  if (!capabilitiesConfigured(map)) return true;
  const e = map[key];
  return !!(e && e[surface]);
}
