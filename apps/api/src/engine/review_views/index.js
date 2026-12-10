// Registro drop-in de VISTAS DE REVISION. Un step manual de tipo revision (exec_view 'review')
// declara -- configurable, igual que exec_view / validator / approval_view -- que plugin arma la
// info de SOLO LECTURA que la Cola muestra para revisar antes de dar "Confirmar revision". El
// motor levanta TODOS los *.view.js de este directorio (y del externo YERP_PLUGINS_DIR) en cada
// arranque. Agregar una vista = soltar un archivo <slug>.view.js y reiniciar: cero edicion de
// rutas ni de frontend (hay UN solo renderer generico de bloques, el mismo que las aprobaciones).
//
// Un plugin de vista es un modulo ESM que exporta:
//   export const slug = 'recipe_impact';                 // clave (obligatoria)
//   export const label = 'Impacto de cambio de receta';  // etiqueta para el desplegable del disenador
//   export function build(task, ctx) { return { title, summary, blocks } }  // (obligatoria)
//
// build(task, { store, run, catalog }) devuelve BLOQUES ESTRUCTURADOS, renderer-agnostico:
//   { title, summary, blocks: [ {type:'fields',...} | {type:'table',...} | {type:'note',...} ] }
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { config } from '../../config/index.js';
import { logger } from '../../observability/logger.js';

const SUFFIX = '.view.js';
const registry = new Map(); // slug -> { slug, label, build }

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

export const loadedReviewViews = [...builtin.loaded, ...external.loaded];
export const failedReviewViews = [...builtin.failed, ...external.failed];
for (const f of failedReviewViews) {
   
  logger.warn('review_views', 'no se cargo un plugin', { file: f.file, reason: f.reason });
}

export function getReviewView(slug) {
  return registry.get(slug) || null;
}

// Slug de vista efectivo de un step de revision: lo declarado en la tarea (review_view) manda;
// si no, 'default' (muestra el contexto de la corrida como campos).
export function resolveReviewView(task = {}) {
  return (task && task.review_view) || 'default';
}

// Lista para el desplegable del disenador (mismo shape que exec_views / validators / approval_views).
export function listReviewViews() {
  return [...registry.values()]
    .map((v) => ({ slug: v.slug, label: v.label }))
    .sort((a, b) => (a.slug === 'default' ? -1 : b.slug === 'default' ? 1 : a.slug.localeCompare(b.slug)));
}
