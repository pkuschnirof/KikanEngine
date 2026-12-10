// Registro de VISTAS generativas: persistencia + auto-registro como funcionalidad de subdominio.
//
// La fuente de la verdad son archivos JSON bajo definitions/views/<slug>.json (config DECLARATIVA,
// como kawas/sazanamis). Este modulo los CARGA al arrancar y ofrece el ABM (crear/editar/borrar)
// que valida (domain/views.js), reescribe el archivo Y muta el Map vivo -> el cambio tiene efecto
// ON-THE-FLY (la grilla y el ETL releen el Map). Mismo ciclo que el writer del catalogo.
//
// AUTO-REGISTRO: una vista trae domain (erp/crm) + module (subdominio). Se ofrece SOLO si su
// dominio/subdominio esta habilitado -> apenas se guarda, pasa a formar parte de la funcionalidad
// de ese subdominio (aparece en el arbol de navegacion, gateado igual que un kawa). No hay un paso
// extra de "registrar": clasificarla bien YA la registra.
//
// ORQUESTABLE: Forge crea/edita vistas por el backend (POST/PUT /admin/views); un humano por el
// frontend respectivo. Ambos caminos pasan por el mismo validador + persistencia. ASCII puro.
import { readFileSync, readdirSync, writeFileSync, unlinkSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DEFS_ROOT } from '../catalog/loader.js';
import { DomainError } from '../domain/errors.js';
import { validateViewDef } from '../domain/views.js';
import { visibleForScope } from './domains.js';

const VIEWS_DIR = join(DEFS_ROOT, 'views');

// Map vivo slug -> def (con __file no enumerable, como el catalogo).
const views = new Map();

function setFile(def, file) {
  Object.defineProperty(def, '__file', { value: file, enumerable: false, configurable: true });
}
function cleanDef(def) {
  const out = {};
  for (const [k, v] of Object.entries(def)) { if (!k.startsWith('__')) out[k] = v; }
  return out;
}
function persist(def) {
  if (!existsSync(VIEWS_DIR)) mkdirSync(VIEWS_DIR, { recursive: true });
  const file = def.__file || join(VIEWS_DIR, `${def.slug}.json`);
  writeFileSync(file, JSON.stringify(cleanDef(def), null, 2) + '\n', 'utf8');
  if (!def.__file) setFile(def, file);
}

// Carga inicial desde disco. Un archivo ilegible/corrupto NO tumba el arranque (cero dano
// silencioso, arranque robusto): se saltea. Idempotente (se puede re-llamar en tests).
export function loadViews() {
  views.clear();
  let entries = [];
  try { entries = readdirSync(VIEWS_DIR); } catch { entries = []; }
  for (const name of entries) {
    if (!name.endsWith('.json')) continue;
    const full = join(VIEWS_DIR, name);
    try {
      if (!statSync(full).isFile()) continue;
      const def = JSON.parse(readFileSync(full, 'utf8'));
      if (!def || !def.slug || !def.base) continue;
      setFile(def, full);
      views.set(def.slug, def);
    } catch { /* archivo suelto: se saltea */ }
  }
  return views;
}
loadViews();

// Metadatos de una vista para el listado (sin la definicion completa).
function metaView(def, lang = 'es') {
  const t = (m) => (m && (m[lang] || m.es || m.en || Object.values(m)[0])) || '';
  return {
    slug: def.slug,
    title: t(def.title_i18n),
    description: t(def.description_i18n),
    domain: def.domain || 'erp',
    module: def.module || null,
    base: def.base,
    columns: (def.columns || []).length,
    sources: 1 + (def.joins || []).length,
  };
}

// Lista de vistas VISIBLES para el nav (gateadas por dominio/subdominio habilitado del admin).
// Es el "auto-registro": una vista aparece como funcionalidad de subdominio sin paso extra.
export function listViews({ lang = 'es', includeHidden = false } = {}) {
  const out = [];
  for (const def of views.values()) {
    if (!includeHidden && !visibleForScope('view', def.slug, def.domain || 'erp', def.module || null)) continue;
    out.push(metaView(def, lang));
  }
  return out.sort((a, b) => a.slug.localeCompare(b.slug));
}

export function getView(slug) { return views.get(slug) || null; }
export function viewsMap() { return views; }

// --- ABM (todas persisten + mutan el Map vivo) ---
export function createView(store, input = {}) {
  const def = validateViewDef(store, input);
  if (views.has(def.slug)) {
    throw new DomainError('E_CONFLICT', 'La vista ya existe', `Ya hay una vista con slug ${def.slug}.`, 'Use otro slug o edite la existente.', 409);
  }
  const now = new Date().toISOString();
  def.created_at = now;
  def.updated_at = now;
  persist(def);
  views.set(def.slug, def);
  return def;
}

export function updateView(store, slug, input = {}) {
  const existing = views.get(slug);
  if (!existing) throw new DomainError('E_NOT_FOUND', 'Vista inexistente', `No hay una vista ${slug}.`, 'Revise /views.', 404);
  // Se valida la definicion ENTERA resultante (merge de lo existente + el patch), con el slug fijo.
  const merged = { ...cleanDef(existing), ...input, slug };
  const def = validateViewDef(store, merged);
  def.created_at = existing.created_at || new Date().toISOString();
  def.updated_at = new Date().toISOString();
  setFile(def, existing.__file || join(VIEWS_DIR, `${slug}.json`));
  persist(def);
  views.set(slug, def);
  return def;
}

export function deleteView(slug) {
  const def = views.get(slug);
  if (!def) throw new DomainError('E_NOT_FOUND', 'Vista inexistente', `No hay una vista ${slug}.`, 'Revise /views.', 404);
  const file = def.__file || join(VIEWS_DIR, `${slug}.json`);
  if (existsSync(file)) unlinkSync(file);
  views.delete(slug);
  return { slug, deleted: true };
}
