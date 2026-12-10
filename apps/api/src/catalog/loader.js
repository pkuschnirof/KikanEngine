// Carga el catalogo declarativo desde definitions/ (fuente de la verdad):
//   definitions/pipelines/*.json        -> kawas (procesos multi-etapa)
//   definitions/sazanami/*.json          -> sazanamis (automatizaciones por evento)
//   definitions/workflow_actions/**/*.json -> catalogo de acciones (paleta + schemas)
// Valida los campos requeridos e indexa por slug (equivalente a los seeders de crm_desa).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const DEFS_ROOT = join(__dirname, '..', '..', 'definitions');

// Lee y parsea un JSON. Devuelve null si el archivo desaparecio entre el listado y
// la lectura (TOCTOU) o si esta corrupto -> el catalogo no cae por un archivo suelto;
// el llamador lo registra como warning y sigue (cero dano silencioso, arranque robusto).
function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

function listJson(dir, recursive = false, acc = []) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return acc;
  }
  for (const name of entries) {
    const full = join(dir, name);
    // TOCTOU: un archivo puede desaparecer entre readdir y stat (p.ej. un test que crea y
    // borra un pipeline temporal en paralelo). Un stat que falla NO debe tumbar la carga
    // del catalogo: se saltea la entrada (cero dano silencioso, arranque robusto).
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      if (recursive) listJson(full, true, acc);
    } else if (name.endsWith('.json')) {
      acc.push(full);
    }
  }
  return acc;
}

export function loadCatalog(root = DEFS_ROOT) {
  const warnings = [];
  const pipelines = new Map();
  const sazanami = new Map();
  const actions = new Map();

  // pipelines (kawa)
  for (const f of listJson(join(root, 'pipelines'))) {
    const def = readJson(f);
    if (!def) { warnings.push(`pipeline ilegible (desaparecio o corrupto): ${f}`); continue; }
    if (!def.slug || !Array.isArray(def.stages)) {
      warnings.push(`pipeline invalido (falta slug/stages): ${f}`);
      continue;
    }
    // __file: ruta de origen en disco. La usa el writer (config editable) para
    // reescribir la misma definicion. No se persiste (se limpia al serializar).
    Object.defineProperty(def, '__file', { value: f, enumerable: false });
    pipelines.set(def.slug, def);
  }

  // sazanami
  for (const f of listJson(join(root, 'sazanami'))) {
    const def = readJson(f);
    if (!def) { warnings.push(`sazanami ilegible (desaparecio o corrupto): ${f}`); continue; }
    if (!def.slug) {
      warnings.push(`sazanami invalido (falta slug): ${f}`);
      continue;
    }
    def.trigger_type = def.trigger_type || 'manual';
    def.chain_json = def.chain_json || [];
    def.active = def.active !== false;
    def.version = def.version || 1;
    Object.defineProperty(def, '__file', { value: f, enumerable: false });
    sazanami.set(def.slug, def);
  }

  // workflow_actions (recursivo por categoria)
  for (const f of listJson(join(root, 'workflow_actions'), true)) {
    const def = readJson(f);
    if (!def) { warnings.push(`workflow_action ilegible (desaparecio o corrupto): ${f}`); continue; }
    if (!def.slug || !def.name_i18n || !def.action_type) {
      warnings.push(`workflow_action invalido (falta slug/name_i18n/action_type): ${f}`);
      continue;
    }
    def.active = def.active !== false;
    def.default_event = def.default_event || 'on_enter';
    def.assign_mode_default = def.assign_mode_default || 'automatic';
    Object.defineProperty(def, '__file', { value: f, enumerable: false });
    actions.set(def.slug, def);
  }

  return { pipelines, sazanami, actions, warnings };
}

// Resuelve un texto i18n al idioma pedido con fallback a 'es'.
export function i18n(map, lang = 'es') {
  if (!map) return '';
  return map[lang] || map.es || map.en || Object.values(map)[0] || '';
}

// Modulos del ERP: agrupan los kawas por area funcional (campo `module` de cada pipeline).
// Alimentan el filtro por burbujas de Operaciones y las secciones del arbol de navegacion.
// Un slug desconocido cae al propio slug como etiqueta (nunca rompe: modulo libre-configurable).
export const MODULES = {
  stock: { slug: 'stock', name_i18n: { es: 'Stock', en: 'Stock' } },
  fabricacion: { slug: 'fabricacion', name_i18n: { es: 'Fabricacion', en: 'Manufacturing' } },
  venta: { slug: 'venta', name_i18n: { es: 'Venta', en: 'Sales' } },
  postventa: { slug: 'postventa', name_i18n: { es: 'Postventa', en: 'After-sales' } },
  campanias: { slug: 'campanias', name_i18n: { es: 'Campanas', en: 'Campaigns' } },
  sistema: { slug: 'sistema', name_i18n: { es: 'Sistema', en: 'System' } },
};

export function moduleView(slug, lang = 'es') {
  if (!slug) return null;
  const m = MODULES[slug];
  return { slug, name: m ? i18n(m.name_i18n, lang) : slug };
}
