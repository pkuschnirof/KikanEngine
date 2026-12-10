// Cargador de plugins de accion por directorio. El motor levanta TODOS los
// *.plugin.js de este directorio (y, opcionalmente, de un directorio EXTERNO
// configurable via YERP_PLUGINS_DIR) en cada arranque, y los registra en el
// registry de acciones. Agregar un plugin nuevo = soltar un archivo
// <slug>.plugin.js y reiniciar. Cero edicion de bootstrap ni de registry.js.
//
// Un plugin es un modulo ESM que exporta:
//   export const slug = 'receive_goods';            // clave del plugin (obligatoria)
//   export const meta = { group, title, guarded };  // metadata opcional (para la paleta)
//   export async function handler(cfg, x) { ... }    // cuerpo (obligatorio; o export default)
//
// Convive con las acciones genericas de registry.js (mobile / notify / condition /
// el dispatcher "plugin"), que son primitivas del motor, no plugins de dominio.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerPlugin } from '../actions/registry.js';
import { config } from '../../config/index.js';
import { logger } from '../../observability/logger.js';

const SUFFIX = '.plugin.js';

// Carga todos los *.plugin.js de un directorio y los registra. Devuelve
// { loaded, failed }. NO lanza: un archivo roto se anota en `failed` y no tumba
// el arranque (fail-open del cargador). Un plugin que no expone slug+handler NO
// se registra (fail-closed del plugin: nada a medias en el catalogo del motor).
export async function loadPluginsFrom(dir, { register = registerPlugin } = {}) {
  const loaded = [];
  const failed = [];
  let entries;
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return { loaded, failed }; // directorio inexistente (ej. externo no configurado)
  }
  for (const file of entries.sort()) {
    if (!file.endsWith(SUFFIX)) continue;
    const full = path.join(dir, file);
    try {
      const mod = await import(pathToFileURL(full).href);
      const slug = mod.slug || (mod.meta && mod.meta.slug);
      const fn = mod.handler || mod.default;
      if (!slug || typeof fn !== 'function') {
        failed.push({ file, reason: 'el modulo no exporta slug + handler' });
        continue;
      }
      register(slug, fn);
      loaded.push(slug);
    } catch (err) {
      failed.push({ file, reason: err.message });
    }
  }
  return { loaded, failed };
}

// --- Carga en el arranque (top-level await: queda resuelta antes de que
// bootstrap.js corra buildSystem, sin volver asincrono al motor). ---
const builtinDir = path.dirname(fileURLToPath(import.meta.url));
const builtin = await loadPluginsFrom(builtinDir);
const external = config.pluginsDir ? await loadPluginsFrom(config.pluginsDir) : { loaded: [], failed: [] };

export const loadedPlugins = [...builtin.loaded, ...external.loaded];
export const failedPlugins = [...builtin.failed, ...external.failed];

for (const f of failedPlugins) {
   
  logger.warn('plugins', 'no se cargo un plugin', { file: f.file, reason: f.reason });
}
