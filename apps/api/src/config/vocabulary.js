// Vocabulario de negocio CUSTOMIZABLE por instancia: permite renombrar, sin tocar codigo,
// los sustantivos del BK que cambian de sentido segun el rubro del cliente (ej: en salud
// "Cliente" se dice "Afiliado" o "Paciente"; en una mutual, "Socio"). Mismo patron que
// config/domains.js: config MUTABLE, persistida (definitions/vocabulary_config.json,
// COMMITTED -- no lleva secretos, como domain_config.json), on-the-fly, auditable.
//
// El override reusa el modelo Spanish-como-key del i18n del frontend:
// la CLAVE es el termino base tal cual aparece en los t('...') del codigo; el VALOR es
// { <lang>: "texto" } por idioma. Un idioma sin override cae al catalogo original de ese
// idioma (nunca mezcla espanol suelto en una UI en otro idioma). Solo se puede overridear
// un termino de la whitelist CUSTOMIZABLE_TERMS -- evita que el admin rompa una clave de
// i18n cualquiera sin querer; sumar un termino nuevo a la whitelist es una linea aca.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DEFS_ROOT } from '../catalog/loader.js';

const CONFIG_FILE = join(DEFS_ROOT, 'vocabulary_config.json');

// Idiomas soportados por el i18n del frontend (apps/web|mobile/src/i18n/index.js LANGS).
const LANGS = new Set(['es', 'en', 'pt', 'fr', 'it', 'de', 'zh', 'ja', 'ar', 'hi']);
const MAX_LEN = 60;

// Terminos del BK que hoy se repiten en varias pantallas (Mesa, Datos maestros, Metricas,
// Perfil de instancia) y cuyo SENTIDO cambia segun el rubro -- son los candidatos reales a
// personalizar. Cada entrada agrupa las formas (singular/plural) que deben moverse juntas.
// NOTA: 'Cliente' tambien se usa en System.jsx/Promotion.jsx para nombrar la EMPRESA duena
// de este despliegue (perfil de instancia) -- un concepto distinto (Yujin lo dice "Empresa"
// ahi, ver System.jsx) para que overridear el contacto del CRM no le pise ese rotulo.
export const CUSTOMIZABLE_TERMS = [
  {
    group: 'cliente',
    label: 'Cliente / Clientes (contacto del CRM)',
    hint: 'Como se llama en este rubro el contacto/cuenta del CRM. Ej: Afiliado, Paciente, Socio, Asociado.',
    keys: ['Cliente', 'Clientes', 'Cliente actualizado.', 'Cliente creado.'],
  },
  {
    group: 'afiliado',
    label: 'Afiliado / Afiliados (contacto de la Mesa de Atencion)',
    hint: 'Como se llama quien escribe a la Mesa de Atencion (distinto del Cliente vinculado). Ej: Paciente, Socio, Usuario.',
    keys: ['Afiliado', 'Afiliados', 'Afiliados destinatarios', 'Afiliados e historial', 'Afiliados mas activos'],
  },
];

const TERM_KEYS = new Set(CUSTOMIZABLE_TERMS.flatMap((g) => g.keys));

let overrides = {}; // { "<key>": { "<lang>": "texto" } }
let meta = { updated_at: null, updated_by: null };

function normalize(raw = {}) {
  const out = {};
  const src = raw && typeof raw === 'object' ? raw : {};
  for (const [key, byLang] of Object.entries(src)) {
    if (!TERM_KEYS.has(key) || !byLang || typeof byLang !== 'object') continue;
    const entry = {};
    for (const [lang, text] of Object.entries(byLang)) {
      if (!LANGS.has(lang)) continue;
      const s = String(text || '').trim().slice(0, MAX_LEN);
      if (s) entry[lang] = s;
    }
    if (Object.keys(entry).length) out[key] = entry;
  }
  return out;
}

function load() {
  let parsed = {};
  if (existsSync(CONFIG_FILE)) {
    try { parsed = JSON.parse(readFileSync(CONFIG_FILE, 'utf8')); }
    catch { parsed = {}; } // archivo corrupto: cae a "sin overrides" sin frenar el arranque
  }
  overrides = normalize(parsed.overrides);
  meta = { updated_at: parsed.updated_at || null, updated_by: parsed.updated_by || null };
}
load();

// Re-lee desde disco (tests que apuntan YERP_DEFS_ROOT / escriben el archivo directo).
export function reloadVocabularyConfig() { load(); }

function persist() {
  try {
    writeFileSync(CONFIG_FILE, JSON.stringify({ overrides, ...meta }, null, 2) + '\n', 'utf8');
  } catch { /* no poder escribir no tumba la operacion; queda en memoria */ }
}

// Vista para la consola: whitelist de terminos + overrides actuales + auditoria.
export function vocabularyView() {
  return {
    terms: CUSTOMIZABLE_TERMS,
    overrides: { ...overrides },
    updated_at: meta.updated_at,
    updated_by: meta.updated_by,
  };
}

// Mapa liviano { key: { lang: texto } } que consume el frontend para overridear t().
export function vocabularyOverrides() {
  return { ...overrides };
}

// Aplica un patch { "<key>": { "<lang>": "texto"|null } } -- null/"" borra ese idioma para
// esa clave. Ignora claves fuera de la whitelist (no rompe un i18n key cualquiera).
export function setVocabularyOverrides(patch = {}, { who = null } = {}) {
  if (!patch || typeof patch !== 'object') return vocabularyView();
  let touched = false;
  for (const [key, byLang] of Object.entries(patch)) {
    if (!TERM_KEYS.has(key) || !byLang || typeof byLang !== 'object') continue;
    const current = { ...(overrides[key] || {}) };
    for (const [lang, text] of Object.entries(byLang)) {
      if (!LANGS.has(lang)) continue;
      const s = String(text || '').trim().slice(0, MAX_LEN);
      if (s) current[lang] = s; else delete current[lang];
      touched = true;
    }
    if (Object.keys(current).length) overrides[key] = current; else delete overrides[key];
  }
  if (touched) {
    meta = { updated_at: new Date().toISOString(), updated_by: who || null };
    persist();
  }
  return vocabularyView();
}
