// Writer del catalogo declarativo (config editable desde la consola admin).
//
// La fuente de la verdad de kawas/sazanamis/acciones son los archivos JSON bajo
// definitions/ (ver loader.js). Este modulo permite EDITARLOS desde la UI: valida,
// reescribe el mismo archivo en disco (persistencia real, sobrevive reinicios) y
// muta el Map vivo del catalogo para que el cambio tenga efecto SIN reiniciar
// (los motores kawa/sazanami leen el Map en cada dispatch). Equivale a los ABM de
// kawas/sazanamis del crm_desa, pero sobre archivos en vez de tablas.
//
// Reglas duras:
//  - slug ^[a-z][a-z0-9_]*$: es tambien el nombre de archivo -> corta path traversal.
//  - los campos internos (__file, ...) NO se serializan al disco.
//  - edicion por whitelist: nunca se pisan campos que no vengan en el patch.
import { writeFileSync, unlinkSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DEFS_ROOT } from './loader.js';
import { DomainError } from '../domain/errors.js';
import { isSensitiveGuard, isLockEngaged } from './guardLocks.js';

const SLUG_RE = /^[a-z][a-z0-9_]*$/;

export function assertSlug(slug) {
  if (typeof slug !== 'string' || !SLUG_RE.test(slug)) {
    throw new DomainError(
      'E_VALIDATION',
      'Slug invalido',
      `"${slug}" no cumple el formato de identificador (minusculas, numeros y guion bajo, empezando por letra).`,
      'Use un slug como "alerta_vencimiento" o "recibo_calidad".',
      400,
    );
  }
  return slug;
}

// Normaliza un campo i18n: acepta {es,en,...} o un string suelto (lo envuelve en {es}).
function normI18n(value) {
  if (value == null) return undefined;
  if (typeof value === 'string') return { es: value };
  if (typeof value === 'object') return value;
  return undefined;
}

// Copia sin los campos internos (__*). Es lo que se persiste al disco.
function cleanDef(def) {
  const out = {};
  for (const [k, v] of Object.entries(def)) {
    if (k.startsWith('__')) continue;
    out[k] = v;
  }
  return out;
}

function persist(file, def) {
  writeFileSync(file, JSON.stringify(cleanDef(def), null, 2) + '\n', 'utf8');
}

function setFile(def, file) {
  Object.defineProperty(def, '__file', { value: file, enumerable: false, configurable: true });
}

// ---------------------------------------------------------------------------
// Sazanamis (automatizaciones)
// ---------------------------------------------------------------------------
const SAZANAMI_DIR = join(DEFS_ROOT, 'sazanami');

export function createSazanami(catalog, input = {}) {
  const slug = assertSlug(input.slug);
  if (catalog.sazanami.has(slug)) {
    throw new DomainError('E_CONFLICT', 'La sazanami ya existe', `Ya hay una automatizacion con slug ${slug}.`, 'Use otro slug o edite la existente.', 409);
  }
  const name_i18n = normI18n(input.name_i18n) || normI18n(input.name);
  if (!name_i18n) throw new DomainError('E_VALIDATION', 'Falta el nombre', 'Una sazanami necesita name_i18n (o name).', 'Envie name.', 400);
  const def = {
    slug,
    name_i18n,
    description_i18n: normI18n(input.description_i18n) || normI18n(input.description) || { es: '' },
    trigger_type: input.trigger_type || 'manual',
    trigger_config_json: input.trigger_config_json || {},
    chain_json: Array.isArray(input.chain_json) ? input.chain_json : [],
    domain: (input.domain === 'crm' || input.domain === 'erp') ? input.domain : 'erp',
    module: (typeof input.module === 'string' && SLUG_RE.test(input.module)) ? input.module : null,
    version: 1,
    active: input.active !== false,
  };
  const file = join(SAZANAMI_DIR, `${slug}.json`);
  persist(file, def);
  setFile(def, file);
  catalog.sazanami.set(slug, def);
  return def;
}

// Campos editables de una sazanami. Editar bumpea la version (auditoria).
const SAZANAMI_PATCH = ['name_i18n', 'description_i18n', 'trigger_type', 'trigger_config_json', 'chain_json', 'active', 'ui_layout', 'domain', 'module'];

export function updateSazanami(catalog, slug, patch = {}) {
  const def = catalog.sazanami.get(slug);
  if (!def) throw new DomainError('E_NOT_FOUND', 'Sazanami inexistente', `No hay automatizacion ${slug}.`, 'Revise /admin/config/sazanami.', 404);
  let changed = false;
  for (const k of SAZANAMI_PATCH) {
    if (!(k in patch)) continue;
    let v = patch[k];
    if (k === 'name_i18n' || k === 'description_i18n') v = normI18n(v);
    if (k === 'ui_layout') v = (v && typeof v === 'object') ? sanitizeLayout(v) : undefined;
    if (v === undefined) continue;
    def[k] = v;
    changed = true;
  }
  if (changed) def.version = (def.version || 1) + 1;
  persist(def.__file || join(SAZANAMI_DIR, `${slug}.json`), def);
  return def;
}

export function deleteSazanami(catalog, slug) {
  const def = catalog.sazanami.get(slug);
  if (!def) throw new DomainError('E_NOT_FOUND', 'Sazanami inexistente', `No hay automatizacion ${slug}.`, 'Revise /admin/config/sazanami.', 404);
  const file = def.__file || join(SAZANAMI_DIR, `${slug}.json`);
  if (existsSync(file)) unlinkSync(file);
  catalog.sazanami.delete(slug);
  return { slug, deleted: true };
}

// ---------------------------------------------------------------------------
// Acciones (paleta reutilizable)
// ---------------------------------------------------------------------------
const ACTIONS_DIR = join(DEFS_ROOT, 'workflow_actions');

export function createAction(catalog, input = {}) {
  const slug = assertSlug(input.slug);
  if (catalog.actions.has(slug)) {
    throw new DomainError('E_CONFLICT', 'La accion ya existe', `Ya hay una accion con slug ${slug}.`, 'Use otro slug o edite la existente.', 409);
  }
  const name_i18n = normI18n(input.name_i18n) || normI18n(input.name);
  if (!name_i18n) throw new DomainError('E_VALIDATION', 'Falta el nombre', 'Una accion necesita name_i18n (o name).', 'Envie name.', 400);
  if (!input.action_type) throw new DomainError('E_VALIDATION', 'Falta action_type', 'Una accion necesita un tipo (plugin, notify, mobile, ...).', 'Envie action_type.', 400);
  const category = SLUG_RE.test(input.category || '') ? input.category : 'custom';
  const def = {
    slug,
    name_i18n,
    action_type: input.action_type,
    default_event: input.default_event || 'on_enter',
    assign_mode_default: input.assign_mode_default || 'automatic',
    config_schema_json: input.config_schema_json || {},
    domain: (input.domain === 'crm' || input.domain === 'erp') ? input.domain : 'erp',
    module: (typeof input.module === 'string' && SLUG_RE.test(input.module)) ? input.module : null,
    active: input.active !== false,
  };
  const dir = join(ACTIONS_DIR, category);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const file = join(dir, `${slug}.json`);
  persist(file, def);
  setFile(def, file);
  catalog.actions.set(slug, def);
  return def;
}

// El editor de acciones tambien toca la "implementacion": la direccion del plugin y las
// variables de entrada/salida viven en config_template_json (p.ej. { plugin: "transfer_stock_w2w", ... })
// y el contrato de entrada en config_schema_json. Por eso ambos entran al patch.
const ACTION_PATCH = ['name_i18n', 'description_i18n', 'action_type', 'default_event', 'assign_mode_default', 'config_schema_json', 'config_template_json', 'active', 'domain', 'module'];

export function updateAction(catalog, slug, patch = {}) {
  const def = catalog.actions.get(slug);
  if (!def) throw new DomainError('E_NOT_FOUND', 'Accion inexistente', `No hay accion ${slug}.`, 'Revise /admin/config/actions.', 404);
  if (!def.__file) throw new DomainError('E_CONFLICT', 'Origen desconocido', `La accion ${slug} no tiene archivo de origen conocido.`, 'Recargue el catalogo.', 409);
  for (const k of ACTION_PATCH) {
    if (!(k in patch)) continue;
    let v = patch[k];
    if (k === 'name_i18n' || k === 'description_i18n') v = normI18n(v);
    if (v === undefined) continue;
    def[k] = v;
  }
  persist(def.__file, def);
  return def;
}

export function deleteAction(catalog, slug) {
  const def = catalog.actions.get(slug);
  if (!def) throw new DomainError('E_NOT_FOUND', 'Accion inexistente', `No hay accion ${slug}.`, 'Revise /admin/config/actions.', 404);
  const file = def.__file;
  if (file && existsSync(file)) unlinkSync(file);
  catalog.actions.delete(slug);
  return { slug, deleted: true };
}

// ---------------------------------------------------------------------------
// Kawas (pipelines): edicion de METADATOS y presentacion de etapas.
// La ESTRUCTURA (agregar/quitar etapas o tareas) queda fuera de este slice:
// los guards de dominio estan cableados a los slugs de etapa/tarea y tocarlos a
// ciegas rompe invariantes probadas. Aca se edita lo seguro: nombre, descripcion,
// icono, kanji, y el nombre/color/orden visual de cada etapa existente.
const PIPELINE_DIR = join(DEFS_ROOT, 'pipelines');
const PIPELINE_META_PATCH = ['name_i18n', 'description_i18n', 'icon', 'kanji', 'module', 'domain'];

// Crea un kawa NUEVO desde cero (boton "Crear Kawa" en la consola). Nace con una
// estructura minima valida: una etapa activa y una etapa terminal (won), sin tareas
// ni acciones. El diseñador (columnas o lienzo) se encarga del resto. No trae guardas,
// asi que no hay candados que aflojar para editarlo. Persiste el archivo y lo indexa
// en el Map vivo para que aparezca al instante sin reiniciar.
export function createPipeline(catalog, input = {}) {
  const slug = assertSlug(input.slug);
  if (catalog.pipelines.has(slug)) {
    throw new DomainError('E_CONFLICT', 'El kawa ya existe', `Ya hay un circuito con slug ${slug}.`, 'Use otro slug o edite el existente desde el diseñador.', 409);
  }
  const name_i18n = normI18n(input.name_i18n) || normI18n(input.name);
  if (!name_i18n) throw new DomainError('E_VALIDATION', 'Falta el nombre', 'Un kawa necesita name_i18n (o name).', 'Envie name.', 400);
  const def = {
    slug,
    entity_slug: 'pipeline_runs',
    industry_tags: Array.isArray(input.industry_tags) ? input.industry_tags : ['manufacturing'],
    complexity: input.complexity || 'basic',
    icon: input.icon || 'icon-flow',
    kanji: input.kanji || '流',
    module: (typeof input.module === 'string' && SLUG_RE.test(input.module)) ? input.module : null,
    domain: (input.domain === 'crm' || input.domain === 'erp') ? input.domain : 'erp',
    name_i18n,
    description_i18n: normI18n(input.description_i18n) || normI18n(input.description) || { es: '' },
    stages: [
      { slug: 'inicio', stage_type: 'active', sort_order: 1, color: '#c8a24a', name_i18n: { es: 'Inicio', en: 'Start' } },
      { slug: 'hecho', stage_type: 'won', sort_order: 2, color: '#0F6E66', name_i18n: { es: 'Hecho', en: 'Done' } },
    ],
    tasks: [],
    workflow_actions: [],
    required_entities: ['pipeline_runs'],
    profiles: [],
  };
  const file = join(PIPELINE_DIR, `${slug}.json`);
  if (existsSync(file)) {
    throw new DomainError('E_CONFLICT', 'Archivo ocupado', `Ya existe el archivo ${slug}.json en pipelines/.`, 'Use otro slug.', 409);
  }
  if (!existsSync(PIPELINE_DIR)) mkdirSync(PIPELINE_DIR, { recursive: true });
  persist(file, def);
  setFile(def, file);
  catalog.pipelines.set(slug, def);
  return def;
}

export function deletePipeline(catalog, slug) {
  const def = catalog.pipelines.get(slug);
  if (!def) throw new DomainError('E_NOT_FOUND', 'Kawa inexistente', `No hay pipeline ${slug}.`, 'Revise /admin/config/pipelines.', 404);
  // No se borra un kawa con una regla dura candada: primero hay que aflojar en Danger Zone.
  for (const [guard] of guardAnchors(def).entries()) {
    if (isSensitiveGuard(guard) && isLockEngaged(guard)) {
      throw new DomainError('E_GUARD_LOCKED', 'Kawa con regla candada', `El circuito ${slug} contiene la regla dura "${guard}" con el candado puesto.`, 'Deshabilite el candado en la Danger Zone antes de borrar el circuito.', 409);
    }
  }
  const file = def.__file || join(PIPELINE_DIR, `${slug}.json`);
  if (existsSync(file)) unlinkSync(file);
  catalog.pipelines.delete(slug);
  return { slug, deleted: true };
}

export function updatePipelineMeta(catalog, slug, patch = {}) {
  const def = catalog.pipelines.get(slug);
  if (!def) throw new DomainError('E_NOT_FOUND', 'Kawa inexistente', `No hay pipeline ${slug}.`, 'Revise /admin/config/pipelines.', 404);
  for (const k of PIPELINE_META_PATCH) {
    if (!(k in patch)) continue;
    let v = patch[k];
    if (k === 'name_i18n' || k === 'description_i18n') v = normI18n(v);
    if (v === undefined) continue;
    def[k] = v;
  }
  // Presentacion de etapas: solo name_i18n/color/sort_order de etapas EXISTENTES.
  if (Array.isArray(patch.stages)) {
    for (const sp of patch.stages) {
      const st = (def.stages || []).find((s) => s.slug === sp.slug);
      if (!st) continue; // no se crean/eliminan etapas por aca
      if (sp.name_i18n !== undefined) st.name_i18n = normI18n(sp.name_i18n);
      if (sp.color !== undefined) st.color = sp.color;
      if (sp.sort_order !== undefined) st.sort_order = sp.sort_order;
    }
  }
  persist(def.__file || join(PIPELINE_DIR, `${slug}.json`), def);
  return def;
}

// ---------------------------------------------------------------------------
// Kawas (pipelines): edicion de ESTRUCTURA desde el diseñador visual.
// Reemplaza stages/tasks/workflow_actions. Valida integridad referencial y hace
// cumplir los CANDADOS: una guarda sensible NO se puede quitar/mover mientras su
// candado este puesto (ver guardLocks.js). Para tocarla hay que deshabilitar el
// candado en la Danger Zone primero.
// ---------------------------------------------------------------------------

// Extrae el conjunto de "anclajes" de guardas de un def: donde vive cada guarda.
// Devuelve un Map<guardName, Set<anchorKey>>. Un anchor identifica el lugar exacto
// (tarea o accion+fase) para que mover una guarda cuente como quitarla de su lugar.
function guardAnchors(def) {
  const map = new Map();
  const add = (guard, anchor) => {
    if (!map.has(guard)) map.set(guard, new Set());
    map.get(guard).add(anchor);
  };
  for (const t of def.tasks || []) {
    const tk = t.key || t.slug || '?';
    for (const g of t.guards || []) add(g, `task:${tk}:${g}`);
  }
  for (const wa of def.workflow_actions || []) {
    const guards = (wa.config_json && Array.isArray(wa.config_json.guards)) ? wa.config_json.guards : [];
    for (const g of guards) add(g, `wa:${wa.phase_key}:${wa.event || ''}:${wa.execution_order ?? 0}:${g}`);
  }
  return map;
}

const SLUG_RE_LOOSE = /^[a-z][a-z0-9_]*$/;

function validateStructure(next) {
  if (!Array.isArray(next.stages) || next.stages.length === 0) {
    throw new DomainError('E_VALIDATION', 'Estructura invalida', 'Un kawa necesita al menos una etapa.', 'Agregue etapas antes de guardar.', 400);
  }
  const stageSlugs = new Set();
  for (const s of next.stages) {
    if (!s.slug || !SLUG_RE_LOOSE.test(s.slug)) {
      throw new DomainError('E_VALIDATION', 'Etapa con slug invalido', `La etapa "${s.slug}" no cumple el formato de identificador.`, 'Use minusculas, numeros y guion bajo (empezando por letra).', 400);
    }
    if (stageSlugs.has(s.slug)) {
      throw new DomainError('E_VALIDATION', 'Etapa duplicada', `Hay dos etapas con slug "${s.slug}".`, 'Cada etapa necesita un slug unico.', 400);
    }
    stageSlugs.add(s.slug);
  }
  const taskKeys = new Set();
  for (const t of next.tasks || []) {
    const tk = t.key || t.slug;
    if (!tk || !SLUG_RE_LOOSE.test(tk)) {
      throw new DomainError('E_VALIDATION', 'Tarea con key invalida', `La tarea "${tk}" no cumple el formato de identificador.`, 'Use minusculas, numeros y guion bajo.', 400);
    }
    if (taskKeys.has(tk)) {
      throw new DomainError('E_VALIDATION', 'Tarea duplicada', `Hay dos tareas con key "${tk}".`, 'Cada tarea necesita una key unica.', 400);
    }
    taskKeys.add(tk);
    if (t.stage_slug && !stageSlugs.has(t.stage_slug)) {
      throw new DomainError('E_VALIDATION', 'Tarea sin etapa', `La tarea "${tk}" referencia la etapa inexistente "${t.stage_slug}".`, 'Apunte la tarea a una etapa existente o cree esa etapa.', 400);
    }
  }
  for (const wa of next.workflow_actions || []) {
    if (wa.phase_key && !stageSlugs.has(wa.phase_key)) {
      throw new DomainError('E_VALIDATION', 'Accion sin etapa', `Una workflow_action referencia la etapa inexistente "${wa.phase_key}".`, 'Apunte la accion a una etapa existente.', 400);
    }
  }
}

// Compara anclajes antes/despues. Si una guarda cuyo CANDADO esta puesto pierde
// alguno de sus anclajes (la quitaron o la movieron), rechaza con E_GUARD_LOCKED.
function enforceGuardLocks(before, after) {
  const b = guardAnchors(before);
  const a = guardAnchors(after);
  for (const [guard, anchors] of b.entries()) {
    if (!isSensitiveGuard(guard)) continue;
    if (!isLockEngaged(guard)) continue; // candado deshabilitado en Danger Zone -> se permite
    const now = a.get(guard) || new Set();
    for (const anchor of anchors) {
      if (!now.has(anchor)) {
        throw new DomainError(
          'E_GUARD_LOCKED',
          'Guarda protegida por candado',
          `La regla dura "${guard}" tiene el candado puesto y no se puede quitar ni mover desde el lienzo (anclaje afectado: ${anchor}).`,
          'Deshabilite el candado en la Danger Zone (Configuracion > Danger Zone) y reintente el guardado.',
          409,
        );
      }
    }
  }
}

// Campos de presentacion editables de una etapa desde el diseñador.
function normStage(s) {
  const out = { slug: s.slug, stage_type: s.stage_type || 'active', sort_order: s.sort_order ?? 0 };
  if (s.color !== undefined) out.color = s.color;
  out.name_i18n = normI18n(s.name_i18n) || normI18n(s.name) || { es: s.slug };
  return out;
}

const STRUCT_META_PATCH = ['name_i18n', 'description_i18n', 'icon', 'kanji'];

// Sanea un mapa de posiciones nodeId -> {x,y}: solo claves string y coords numericas
// finitas y acotadas. Corta payloads enormes o valores no numericos.
function sanitizeLayout(raw) {
  const out = {};
  let n = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (n >= 500) break; // tope defensivo
    if (typeof k !== 'string' || !v || typeof v !== 'object') continue;
    const x = Number(v.x);
    const y = Number(v.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    out[k] = { x: Math.max(-10000, Math.min(10000, Math.round(x))), y: Math.max(-10000, Math.min(10000, Math.round(y))) };
    n += 1;
  }
  return out;
}

export function updatePipelineStructure(catalog, slug, patch = {}) {
  const def = catalog.pipelines.get(slug);
  if (!def) throw new DomainError('E_NOT_FOUND', 'Kawa inexistente', `No hay pipeline ${slug}.`, 'Revise /admin/config/pipelines.', 404);

  // Construye el def resultante (merge: conserva lo que el patch no trae).
  const next = { ...def };
  for (const k of STRUCT_META_PATCH) {
    if (!(k in patch)) continue;
    let v = patch[k];
    if (k === 'name_i18n' || k === 'description_i18n') v = normI18n(v);
    if (v === undefined) continue;
    next[k] = v;
  }
  if (Array.isArray(patch.stages)) next.stages = patch.stages.map(normStage);
  if (Array.isArray(patch.tasks)) next.tasks = patch.tasks;
  if (Array.isArray(patch.workflow_actions)) next.workflow_actions = patch.workflow_actions;
  // ui_layout: posiciones {x,y} de los nodos en el lienzo libre (estilo n8n). Es
  // presentacion pura (no afecta la ejecucion) pero se persiste para conservar el
  // dibujo entre sesiones. Se sanea a numeros para no guardar basura.
  if (patch.ui_layout && typeof patch.ui_layout === 'object') next.ui_layout = sanitizeLayout(patch.ui_layout);

  // 1) Integridad referencial. 2) Candados (no se afloja una regla dura por descuido).
  validateStructure(next);
  enforceGuardLocks(def, next);

  // Aplica al Map vivo (sin __*) y persiste. Reusa __file del original.
  const file = def.__file || join(PIPELINE_DIR, `${slug}.json`);
  for (const k of Object.keys(def)) if (!k.startsWith('__')) delete def[k];
  Object.assign(def, next);
  persist(file, def);
  return def;
}
