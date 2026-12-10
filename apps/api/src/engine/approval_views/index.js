// Registro drop-in de VISTAS DE APROBACION. Cada tarea de aprobacion declara (configurable,
// igual que exec_view / validator) que plugin arma la info que el modal muestra para decidir.
// El motor levanta TODOS los *.view.js de este directorio (y del externo YERP_PLUGINS_DIR)
// en cada arranque. Agregar una vista nueva = soltar un archivo <slug>.view.js y reiniciar:
// cero edicion de rutas ni de frontend.
//
// Un plugin de vista es un modulo ESM que exporta:
//   export const slug = 'recipe_change';                 // clave (obligatoria)
//   export const label = 'Cambio de receta';             // etiqueta para el desplegable del disenador
//   export function build(approval, ctx) { return { title, summary, blocks } }  // (obligatoria)
//
// build(approval, { store, run, catalog }) devuelve BLOQUES ESTRUCTURADOS, renderer-agnostico:
//   { title, summary, blocks: [ {type:'fields',...} | {type:'table',...} | {type:'note',...} ] }
// El frontend tiene UN solo renderer generico de bloques -> ninguna vista escribe codigo de UI.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { config } from '../../config/index.js';
import { logger } from '../../observability/logger.js';

const SUFFIX = '.view.js';
const registry = new Map(); // slug -> { slug, label, build }

// Mapa de fallback template_slug -> vista, para aprobaciones creadas ANTES de que la accion
// declarara approval_view (retrocompatibilidad: sin tocar corridas viejas ya muestran contexto).
const TEMPLATE_VIEW = {
  aprobacion_cambio_receta: 'recipe_change',
};

async function loadViewsFrom(dir) {
  const loaded = [];
  const failed = [];
  let entries;
  try { entries = fs.readdirSync(dir); } catch { return { loaded, failed }; }
  for (const file of entries.sort()) {
    if (!file.endsWith(SUFFIX)) continue;
    try {
      const mod = await import(pathToFileURL(path.join(dir, file)).href);
      const slug = mod.slug || (mod.meta && mod.meta.slug);
      const build = mod.build || mod.default;
      if (!slug || typeof build !== 'function') {
        failed.push({ file, reason: 'el modulo no exporta slug + build' });
        continue;
      }
      registry.set(slug, { slug, label: mod.label || slug, build });
      loaded.push(slug);
    } catch (err) {
      failed.push({ file, reason: err.message });
    }
  }
  return { loaded, failed };
}

const builtinDir = path.dirname(fileURLToPath(import.meta.url));
const builtin = await loadViewsFrom(builtinDir);
const external = config.pluginsDir ? await loadViewsFrom(config.pluginsDir) : { loaded: [], failed: [] };

export const loadedApprovalViews = [...builtin.loaded, ...external.loaded];
export const failedApprovalViews = [...builtin.failed, ...external.failed];
for (const f of failedApprovalViews) {
   
  logger.warn('approval_views', 'no se cargo un plugin', { file: f.file, reason: f.reason });
}

export function getApprovalView(slug) {
  return registry.get(slug) || null;
}

// Slug de vista efectivo de una aprobacion: lo declarado en la accion (approval_view) manda;
// si no, cae por convencion de template_slug; si nada, 'default'.
export function resolveApprovalView(approval = {}) {
  return approval.approval_view || TEMPLATE_VIEW[approval.template_slug] || 'default';
}

// Lista para el desplegable del disenador (mismo shape que exec_views / validators).
export function listApprovalViews() {
  return [...registry.values()]
    .map((v) => ({ slug: v.slug, label: v.label }))
    .sort((a, b) => (a.slug === 'default' ? -1 : b.slug === 'default' ? 1 : a.slug.localeCompare(b.slug)));
}
