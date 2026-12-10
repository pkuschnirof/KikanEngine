// i18n del frontend (consola de escritorio). Modelo NAC-3, 10 idiomas.
//
// CLAVE = el texto en ESPANOL (fuente). t('Stock consolidado') devuelve la traduccion
// del idioma activo o, si falta, la clave misma (fallback a espanol). Asi:
//  - es.json puede quedar {} (la clave YA es el texto es) -> nunca rompe.
//  - agregar un idioma o completar una traduccion es solo editar un catalogo, sin tocar codigo.
//  - simetria productor/consumidor: la misma clave-es se usa en toda la app.
//
// El idioma activo es global (localStorage 'yujin.lang'); cambiarlo notifica a los
// suscriptores. App usa useLang() (useSyncExternalStore) para re-renderizar todo el arbol
// al cambiar, de modo que cada t() se re-evalua. RTL automatico para arabe.
//
// VOCABULARIO CUSTOMIZABLE (terminologia por rubro, ej "Cliente" -> "Afiliado" en salud):
// overrides por clave-es + idioma que vienen del server (config/vocabulary.js, expuesto en
// GET /me/capabilities). Se cachean en localStorage para que t() los vea DESDE EL ARRANQUE
// (incluidos los t() evaluados a nivel modulo, ej TABS de una pantalla) -- mismo motivo que
// setLang() recarga la app: sin esto, un override recien llegado del server no alcanzaria a
// las constantes ya evaluadas.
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

// Idiomas soportados (etiqueta en su propia lengua). Orden del selector.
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
  } catch { /* sin storage: default es */ }
  return 'es';
}

let current = initialLang();
const subs = new Set();

// Aplica direccion del documento (RTL para arabe) sin romper en entornos sin document (tests).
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
  // Recarga la app para que TODO tome el idioma nuevo, incluidas las etiquetas resueltas a
  // nivel modulo (pestañas, tiles) y la direccion del documento (RTL). El idioma y el perfil
  // persisten en localStorage, asi que la recarga es transparente. En entornos sin window
  // (tests jsdom) cae al re-render por suscripcion.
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

// Hook para el root: re-renderiza cuando cambia el idioma (cascada a todo el arbol).
export function useLang() {
  return useSyncExternalStore(subscribe, getLang, getLang);
}

const VOCAB_KEY = 'yujin.vocabulary';

function initialVocabulary() {
  try {
    const raw = localStorage.getItem(VOCAB_KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* sin storage o JSON invalido: sin overrides */ }
  return {};
}

let vocabulary = initialVocabulary(); // { "<clave-es>": { "<lang>": "texto" } }

// Aplica los overrides de terminologia que llegan de GET /me/capabilities. Si difieren de lo
// cacheado, persiste y recarga (mismo criterio que setLang: garantiza que TODO -- incluidas
// las constantes de modulo evaluadas al importar -- quede consistente). No reload en tests
// (sin window) ni si no hay cambio real (evita recargar en cada login sin necesidad).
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

// Traduce una clave-es. vars: { name: valor } reemplaza {name} en el texto. Si la clave tiene
// un override de vocabulario para el idioma activo, gana sobre el catalogo de idioma.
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
