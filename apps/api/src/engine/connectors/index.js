// Cargador de conectores por directorio (drop-in), espejo de engine/plugins/index.js.
// Levanta todos los *.connector.js de este dir (y opcionalmente de YERP_CONNECTORS_DIR).
// Un modulo de conector exporta:
//   export const slug = 'catalog_products';
//   export const meta = { title, group, direction:'in'|'out'|'both', requires_credentials };
//   export async function read(cfg, x) { ... }   // opcional (fuente)
//   export async function write(cfg, x, rows) { ... } // opcional (destino)
// O, para registrar VARIOS de un archivo, exporta:  export const connectors = [ {slug, meta, read, write}, ... ]
// NO lanza: un archivo roto se anota en `failed` y no tumba el arranque.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerConnector } from './registry.js';
import { logger } from '../../observability/logger.js';

const SUFFIX = '.connector.js';

export async function loadConnectorsFrom(dir, { register = registerConnector } = {}) {
  const loaded = [];
  const failed = [];
  let entries;
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return { loaded, failed };
  }
  for (const file of entries.sort()) {
    if (!file.endsWith(SUFFIX)) continue;
    const full = path.join(dir, file);
    try {
      const mod = await import(pathToFileURL(full).href);
      const bulk = Array.isArray(mod.connectors) ? mod.connectors : null;
      if (bulk) {
        for (const c of bulk) {
          if (c && c.slug && register(c)) loaded.push(c.slug);
          else failed.push({ file, reason: `conector sin slug en connectors[]` });
        }
        continue;
      }
      const slug = mod.slug || (mod.meta && mod.meta.slug);
      const def = { slug, meta: mod.meta || {}, read: mod.read, write: mod.write };
      if (!slug || (typeof def.read !== 'function' && typeof def.write !== 'function')) {
        failed.push({ file, reason: 'el modulo no exporta slug + read/write' });
        continue;
      }
      register(def);
      loaded.push(slug);
    } catch (err) {
      failed.push({ file, reason: err.message });
    }
  }
  return { loaded, failed };
}

const builtinDir = path.dirname(fileURLToPath(import.meta.url));
const builtin = await loadConnectorsFrom(builtinDir);
const externalDir = process.env.YERP_CONNECTORS_DIR || null;
const external = externalDir ? await loadConnectorsFrom(externalDir) : { loaded: [], failed: [] };

export const loadedConnectors = [...builtin.loaded, ...external.loaded];
export const failedConnectors = [...builtin.failed, ...external.failed];

for (const f of failedConnectors) {
   
  logger.warn('connectors', 'no se cargo un conector', { file: f.file, reason: f.reason });
}
