// Valida los catalogos i18n: cada idioma debe cubrir TODAS las claves maestras
// (las que usa el codigo via t(...) + extras), sin faltantes ni claves de sobra vacias.
// es.json puede quedar {} (fallback a la clave). Los demas deben tener toda la clave con
// un valor no vacio y conservar los placeholders {x}.
//
// Uso: node scripts/i18n/validate-catalogs.mjs   (exit 1 si hay faltantes)
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const LANGS = ['es', 'en', 'pt', 'fr', 'it', 'de', 'zh', 'ja', 'ar', 'hi'];
const APPS = ['web', 'mobile'];

// Master list = salida del extractor.
const masterRaw = execFileSync('node', [join(HERE, 'extract-strings.mjs')], { encoding: 'utf8' });
const master = JSON.parse(masterRaw);
const masterSet = new Set(master);

// placeholders {x} presentes en una clave (para verificar que la traduccion los conserva).
function placeholders(s) {
  const out = new Set();
  const re = /\{([a-zA-Z0-9_]+)\}/g;
  let m;
  while ((m = re.exec(s))) out.add(m[1]);
  return out;
}

let problems = 0;
for (const app of APPS) {
  for (const lang of LANGS) {
    const path = join(ROOT, 'apps', app, 'src', 'i18n', 'catalogs', lang + '.json');
    let cat;
    try { cat = JSON.parse(readFileSync(path, 'utf8')); } catch (e) { console.log(`[${app}/${lang}] ILEGIBLE: ${e.message}`); problems++; continue; }
    if (lang === 'es') continue; // es: fallback a la clave, no exige entradas
    const missing = [];
    const emptyVals = [];
    const badPh = [];
    for (const key of master) {
      if (!Object.prototype.hasOwnProperty.call(cat, key)) { missing.push(key); continue; }
      const v = cat[key];
      if (v == null || String(v).trim() === '') { emptyVals.push(key); continue; }
      const need = placeholders(key);
      const got = placeholders(String(v));
      for (const ph of need) if (!got.has(ph)) badPh.push(`${key}  ->  falta {${ph}}`);
    }
    const extraKeys = Object.keys(cat).filter((k) => !masterSet.has(k));
    if (missing.length || emptyVals.length || badPh.length) {
      problems++;
      console.log(`[${app}/${lang}] faltan=${missing.length} vacias=${emptyVals.length} placeholders=${badPh.length}`);
      for (const k of missing.slice(0, 8)) console.log(`   FALTA: ${k}`);
      for (const k of emptyVals.slice(0, 4)) console.log(`   VACIA: ${k}`);
      for (const k of badPh.slice(0, 4)) console.log(`   PH: ${k}`);
    } else {
      console.log(`[${app}/${lang}] OK (${master.length} claves)${extraKeys.length ? ' (+' + extraKeys.length + ' extra)' : ''}`);
    }
  }
}
console.log(`\nMaster keys: ${master.length}`);
if (problems) { console.log(`PROBLEMAS: ${problems}`); process.exit(1); }
console.log('TODOS LOS CATALOGOS COMPLETOS');
