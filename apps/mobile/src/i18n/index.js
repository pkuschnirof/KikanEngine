// i18n de la app mobile (cola de trabajo del celular). Mismo modelo que la consola:
// CLAVE = texto en espanol (fuente); fallback a la clave si falta la traduccion.
// 10 idiomas NAC-3. El idioma activo es global (localStorage 'yujin.lang', compartido
// con la consola); cambiarlo re-renderiza el arbol via useLang(). RTL para arabe.
import { useSyncExternalStore } from 'react';
import es from './catalogs/es.json';
import en from './catalogs/en.json';
import pt from './catalogs/pt.json';
import fr from './catalogs/fr.json';
import it from './catalogs/it.json';
import de from './catalogs/de.json';
import zh from './catalogs/zh.json';
import ja from './catalogs/ja.json';
import ar from './catalogs/ar.json';
import hi from './catalogs/hi.json';

const CATALOGS = { es, en, pt, fr, it, de, zh, ja, ar, hi };

export const LANGS = [
  { code: 'es', label: 'Espanol' },
  { code: 'en', label: 'English' },
  { code: 'pt', label: 'Portugues' },
  { code: 'fr', label: 'Francais' },
  { code: 'it', label: 'Italiano' },
  { code: 'de', label: 'Deutsch' },
  { code: 'zh', label: '中文' },
  { code: 'ja', label: '日本語' },
  { code: 'ar', label: 'العربية' },
  { code: 'hi', label: 'हिन्दी' },
];

const RTL = new Set(['ar']);
const STORAGE_KEY = 'yujin.lang';

function initialLang() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && CATALOGS[saved]) return saved;
  } catch { /* default es */ }
  return 'es';
}

let current = initialLang();
const subs = new Set();

function applyDir(lang) {
  try {
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.setAttribute('dir', RTL.has(lang) ? 'rtl' : 'ltr');
      document.documentElement.setAttribute('lang', lang);
    }
  } catch { /* noop */ }
}
applyDir(current);

export function getLang() { return current; }

export function setLang(lang) {
  if (!CATALOGS[lang] || lang === current) return;
  current = lang;
  try { localStorage.setItem(STORAGE_KEY, lang); } catch { /* noop */ }
  applyDir(lang);
  // Recarga la app para que TODO tome el idioma nuevo (etiquetas de modulo + RTL). El idioma
  // y el perfil persisten; en tests (sin window) cae al re-render por suscripcion.
  let reloaded = false;
  try {
    if (typeof window !== 'undefined' && window.location && typeof window.location.reload === 'function') {
      window.location.reload();
      reloaded = true;
    }
  } catch { reloaded = false; }
  if (!reloaded) subs.forEach((fn) => fn());
}

function subscribe(fn) { subs.add(fn); return () => subs.delete(fn); }

export function useLang() {
  return useSyncExternalStore(subscribe, getLang, getLang);
}

// Vocabulario customizable por rubro (ej "Cliente" -> "Afiliado"/"Paciente"), mismo modelo
// que la consola web (config/vocabulary.js, expuesto en GET /me/capabilities). Cacheado en
// localStorage para que t() lo vea desde el arranque, incluidas constantes de modulo.
const VOCAB_KEY = 'yujin.vocabulary';

function initialVocabulary() {
  try {
    const raw = localStorage.getItem(VOCAB_KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* sin storage o JSON invalido: sin overrides */ }
  return {};
}

let vocabulary = initialVocabulary(); // { "<clave-es>": { "<lang>": "texto" } }

export function setVocabulary(overrides) {
  const next = overrides && typeof overrides === 'object' ? overrides : {};
  if (JSON.stringify(next) === JSON.stringify(vocabulary)) return;
  vocabulary = next;
  try { localStorage.setItem(VOCAB_KEY, JSON.stringify(next)); } catch { /* noop */ }
  try {
    if (typeof window !== 'undefined' && window.location && typeof window.location.reload === 'function') {
      window.location.reload();
      return;
    }
  } catch { /* noop */ }
  subs.forEach((fn) => fn());
}

export function t(key, vars) {
  const override = vocabulary[key] && vocabulary[key][current];
  const cat = CATALOGS[current];
  let out = override != null
    ? override
    : (cat && Object.prototype.hasOwnProperty.call(cat, key)) ? cat[key] : key;
  if (out == null) out = key;
  if (vars) {
    for (const k of Object.keys(vars)) {
      out = out.split('{' + k + '}').join(String(vars[k]));
    }
  }
  return out;
}
