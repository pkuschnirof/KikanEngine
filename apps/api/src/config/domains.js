// Capacidades del sistema: VISIBILIDAD por DOMINIO (erp / crm) y MODULO (subdominio), mas la
// ASIGNACION de cada definicion (kawa / sazanami / accion) a un dominio + modulo. El
// administrador decide QUE areas se ven y a que area pertenece cada item. Los kawas,
// sazanamis y acciones traen un dominio/modulo ESTATICO en su JSON; esta capa lo puede
// OVERRIDEAR sin tocar el archivo (config pura, on-the-fly, auditable). Un item cuyo dominio
// o modulo efectivo esta deshabilitado no se ofrece.
//
// Los MODULOS son DINAMICOS: al catalogo semilla (stock, fabricacion, ...) el admin le suma
// modulos propios; un modulo agregado aparece en los toggles de dominio, en el selector de
// asignacion por item y en la matriz de perfiles. domain='all' (Todos) = visible en ERP y CRM.
//
// Es config MUTABLE y PERSISTIDA (definitions/domain_config.json), COMPLEMENTARIA al perfil de
// instancia (config/instance.js) que es INMUTABLE por despliegue (vertical / enabled_modules).
// El perfil de instancia dice que trae el binario de ESTE cliente; esta config dice que elige
// MOSTRAR el administrador dentro de eso. DEFAULT: todo habilitado, sin asignaciones -> nace
// inerte (no oculta ni reasigna nada sin configurar).
//
// Deshabilitar un dominio/modulo OCULTA en la UI (nav + Operaciones + Tablero) Y BLOQUEA la
// EJECUCION (AUD-FALT-08, cerrado): KawaEngine.startRun y SazanamiEngine.emit/emitBySlug
// rechazan arrancar un kawa/sazanami cuyo dominio o modulo efectivo esta apagado, venga la orden
// de donde venga (API directa, la Mesa, una agenda). La seccion Sistema (config) del admin queda
// SIEMPRE visible.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DEFS_ROOT } from '../catalog/loader.js';

const CONFIG_FILE = join(DEFS_ROOT, 'domain_config.json');

// Dominios verticales del framework agnostico ERP/CRM.
export const DOMAINS = [
  { key: 'erp', label: 'ERP' },
  { key: 'crm', label: 'CRM' },
];

// Modulos (subdominios) SEMILLA y a que dominio pertenecen. 'sistema' es transversal (se ancla
// a erp para tener un dueno, pero la seccion de configuracion del admin nunca se oculta). El
// admin puede sumar modulos propios encima de esta semilla (custom_modules, persistidos).
export const SUBDOMAINS = [
  { key: 'stock', label: 'Stock', domain: 'erp' },
  { key: 'fabricacion', label: 'Fabricacion', domain: 'erp' },
  { key: 'facturacion', label: 'Facturacion', domain: 'erp' },
  { key: 'venta', label: 'Venta', domain: 'crm' },
  { key: 'postventa', label: 'Postventa', domain: 'crm' },
  { key: 'mensajeria', label: 'Mensajeria', domain: 'crm' },
  { key: 'campanias', label: 'Campanas', domain: 'crm' },
  { key: 'atencion_clientes', label: 'Atencion a clientes', domain: 'crm' },
  { key: 'sistema', label: 'Sistema', domain: 'erp' },
];

// Tipos de definicion que se pueden asignar a un dominio/modulo. Las vistas generativas
// (config/views.js) se gatean por su propio domain/module (visibleForScope) sin entrar en
// esta matriz de override -- su dominio/subdominio se edita en la propia definicion de la vista.
export const ASSIGNABLE_TYPES = ['kawa', 'sazanami', 'action'];

const DOMAIN_KEYS = new Set(DOMAINS.map((d) => d.key));
const SEED_KEYS = new Set(SUBDOMAINS.map((s) => s.key));
const KEY_RE = /^[a-z][a-z0-9_]{1,39}$/; // slug de modulo: minusculas, cifras y guion bajo

let domains = {}; // { erp:true, crm:true }
let subdomains = {}; // { stock:true, ... } estado enabled de TODOS los modulos (semilla + custom)
let customModules = []; // [{ key, label, domain }] agregados por el admin
let assignments = {}; // { "<type>:<slug>": { domain, module } } override por item
let meta = { updated_at: null, updated_by: null };

// Lista efectiva de modulos: semilla + custom (custom no puede pisar una clave semilla).
export function allModules() {
  const out = SUBDOMAINS.map((s) => ({ ...s }));
  for (const m of customModules) {
    if (!SEED_KEYS.has(m.key)) out.push({ key: m.key, label: m.label, domain: m.domain, custom: true });
  }
  return out;
}
function moduleKeys() {
  return new Set(allModules().map((m) => m.key));
}

function normDomains(raw = {}) {
  const out = {};
  for (const d of DOMAINS) out[d.key] = raw[d.key] !== false; // default habilitado
  return out;
}
function normSubdomains(raw = {}) {
  const out = {};
  for (const s of allModules()) out[s.key] = raw[s.key] !== false;
  return out;
}
function normCustomModules(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set(SEED_KEYS);
  const out = [];
  for (const m of raw) {
    const key = String(m?.key || '').trim();
    if (!KEY_RE.test(key) || seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      label: String(m?.label || key).slice(0, 60),
      domain: DOMAIN_KEYS.has(m?.domain) ? m.domain : 'erp',
    });
  }
  return out;
}
function normAssignments(raw = {}) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  const mods = moduleKeys();
  for (const [k, v] of Object.entries(raw)) {
    const [type] = k.split(':');
    if (!ASSIGNABLE_TYPES.includes(type) || !v || typeof v !== 'object') continue;
    const domain = v.domain === 'all' || DOMAIN_KEYS.has(v.domain) ? v.domain : null;
    const module = v.module && mods.has(v.module) ? v.module : null;
    if (!domain && !module) continue;
    out[k] = { domain: domain || 'erp', module };
  }
  return out;
}

function loadPersisted() {
  let parsed = {};
  if (existsSync(CONFIG_FILE)) {
    try { parsed = JSON.parse(readFileSync(CONFIG_FILE, 'utf8')); }
    catch { parsed = {}; } // archivo corrupto: caemos a "todo habilitado" sin frenar el arranque
  }
  customModules = normCustomModules(parsed.custom_modules);
  domains = normDomains(parsed.domains);
  subdomains = normSubdomains(parsed.subdomains); // depende de customModules ya cargado
  assignments = normAssignments(parsed.assignments);
  meta = { updated_at: parsed.updated_at || null, updated_by: parsed.updated_by || null };
}
loadPersisted();

function persist() {
  const state = {
    domains, subdomains, custom_modules: customModules, assignments,
    updated_at: meta.updated_at, updated_by: meta.updated_by,
  };
  try {
    writeFileSync(CONFIG_FILE, JSON.stringify(state, null, 2) + '\n', 'utf8');
  } catch {
    // no poder escribir no debe tumbar la operacion; queda en memoria
  }
}

function touch(who) {
  meta = { updated_at: new Date().toISOString(), updated_by: who || null };
  persist();
}

// Vista para la consola: dominios y modulos (con dueno + estado) + metadatos de auditoria.
export function domainsView() {
  return {
    domains: DOMAINS.map((d) => ({ ...d, enabled: domains[d.key] !== false })),
    subdomains: allModules().map((s) => ({ ...s, enabled: subdomains[s.key] !== false })),
    updated_at: meta.updated_at,
    updated_by: meta.updated_by,
  };
}

// ---- Visibilidad ----
// True si el dominio esta visible. 'all' (Todos) => siempre visible. Desconocido => visible.
export function domainVisible(key) {
  if (key === 'all') return true;
  if (!key || !DOMAIN_KEYS.has(key)) return true;
  return domains[key] !== false;
}
// True si el modulo (subdominio) esta visible. Desconocido => visible.
export function subdomainVisible(key) {
  if (!key || !moduleKeys().has(key)) return true;
  return subdomains[key] !== false;
}
// True si una definicion con ese dominio + module debe VERSE (regla estatica, sin assignment).
export function visibleForDomain(domain, module) {
  return domainVisible(domain) && (module ? subdomainVisible(module) : true);
}

// ---- Asignacion por item (override del dominio/modulo estatico) ----
export function scopeKey(type, slug) { return `${type}:${slug}`; }

// Dominio + modulo EFECTIVOS de un item: el assignment si existe, si no el estatico del def.
export function effectiveScope(type, slug, staticDomain = 'erp', staticModule = null) {
  const a = assignments[scopeKey(type, slug)];
  if (a) return { domain: a.domain || staticDomain || 'erp', module: a.module != null ? a.module : null, assigned: true };
  return { domain: staticDomain || 'erp', module: staticModule != null ? staticModule : null, assigned: false };
}

// True si el item debe VERSE, resolviendo primero su dominio/modulo efectivo.
export function visibleForScope(type, slug, staticDomain = 'erp', staticModule = null) {
  const s = effectiveScope(type, slug, staticDomain, staticModule);
  return domainVisible(s.domain) && (s.module ? subdomainVisible(s.module) : true);
}

// ---- Mutaciones (todas persisten + tocan auditoria) ----
// Aplica un patch { domains:{...}, subdomains:{...} } (encender/apagar). Ignora claves desconocidas.
export function setDomainVisibility(patch = {}, { who = null } = {}) {
  let touched = false;
  const mods = moduleKeys();
  for (const [k, v] of Object.entries(patch.domains || {})) {
    if (DOMAIN_KEYS.has(k)) { domains[k] = v !== false; touched = true; }
  }
  for (const [k, v] of Object.entries(patch.subdomains || {})) {
    if (mods.has(k)) { subdomains[k] = v !== false; touched = true; }
  }
  if (touched) touch(who);
  return domainsView();
}

// Agrega un modulo dinamico. Falla (throw) con clave invalida o duplicada -> el router lo
// traduce a ForgeError. Nace habilitado.
export function addModule({ key, label, domain } = {}, { who = null } = {}) {
  const k = String(key || '').trim().toLowerCase();
  if (!KEY_RE.test(k)) { const e = new Error('clave de modulo invalida'); e.code = 'E_MODULE_KEY'; throw e; }
  if (moduleKeys().has(k)) { const e = new Error('el modulo ya existe'); e.code = 'E_MODULE_EXISTS'; throw e; }
  customModules.push({ key: k, label: String(label || k).slice(0, 60), domain: DOMAIN_KEYS.has(domain) ? domain : 'erp' });
  subdomains[k] = true;
  touch(who);
  return domainsView();
}

// Quita un modulo dinamico (solo los custom; la semilla no se borra). Limpia sus asignaciones.
export function removeModule(key, { who = null } = {}) {
  const k = String(key || '').trim();
  if (SEED_KEYS.has(k)) { const e = new Error('no se puede quitar un modulo del sistema'); e.code = 'E_MODULE_SEED'; throw e; }
  const before = customModules.length;
  customModules = customModules.filter((m) => m.key !== k);
  if (customModules.length === before) { const e = new Error('modulo inexistente'); e.code = 'E_MODULE_NOT_FOUND'; throw e; }
  delete subdomains[k];
  for (const [ak, av] of Object.entries(assignments)) {
    if (av.module === k) assignments[ak] = { ...av, module: null };
  }
  touch(who);
  return domainsView();
}

// Setea (o limpia) la asignacion de dominio/modulo de un item. domain in erp|crm|all; module
// null = todos los modulos. Un item vuelto al estatico se limpia pasando reset:true.
export function setAssignment({ type, slug, domain, module, reset } = {}, { who = null } = {}) {
  if (!ASSIGNABLE_TYPES.includes(type) || !slug) {
    const e = new Error('tipo o slug invalido'); e.code = 'E_ASSIGN_TARGET'; throw e;
  }
  const key = scopeKey(type, slug);
  if (reset) { delete assignments[key]; touch(who); return assignmentsView(); }
  const dom = domain === 'all' || DOMAIN_KEYS.has(domain) ? domain : 'erp';
  const mod = module && moduleKeys().has(module) ? module : null;
  assignments[key] = { domain: dom, module: mod };
  touch(who);
  return assignmentsView();
}

// Vista cruda de las asignaciones (para que el router arme la matriz junto al catalogo vivo).
export function assignmentsView() {
  return { assignments: { ...assignments }, updated_at: meta.updated_at, updated_by: meta.updated_by };
}
