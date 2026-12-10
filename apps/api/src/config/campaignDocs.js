// Documentos de campana por FUNCION. Cada funcion de campana (encuestas / informacion /
// promociones) tiene su DIRECTORIO propio bajo definitions/campaigns/<funcion>/ con los
// documentos a enviar. Un documento = { slug, title, subject?, body, attachments?, template? }:
// es la "documentacion a enviar" que toma cada sazanami de campana desde el directorio de su
// funcion. Se cargan al arrancar (mismo patron que las vistas / el catalogo); el ABM reescribe
// el archivo en disco Y muta el Map vivo -> ON-THE-FLY, sin reiniciar. Framework agnostico,
// ASCII puro. La ruta base es overrideable con YERP_CAMPAIGN_DOCS_DIR (tests / instalacion).
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { DEFS_ROOT } from '../catalog/loader.js';
import { DomainError } from '../domain/errors.js';

const ROOT = process.env.YERP_CAMPAIGN_DOCS_DIR || join(DEFS_ROOT, 'campaigns');

// Funciones de campana: cada una con su carpeta (== key) y los canales que admite. Las tres
// admiten el canal de simulacion (para probar la campana de punta a punta sin credenciales); en
// encuestas ademas de email y WhatsApp, la simulacion es la que se usa en pruebas de carga.
export const CAMPAIGN_FUNCTIONS = [
  { key: 'encuestas', label_i18n: { es: 'Encuestas', en: 'Surveys' }, channels: ['email', 'whatsapp_waba', 'simulacion'] },
  { key: 'informacion', label_i18n: { es: 'Informacion', en: 'Information' }, channels: ['email', 'whatsapp_waba', 'simulacion'] },
  { key: 'promociones', label_i18n: { es: 'Promociones', en: 'Promotions' }, channels: ['email', 'whatsapp_waba', 'simulacion'] },
];
const FN_KEYS = new Set(CAMPAIGN_FUNCTIONS.map((f) => f.key));
const SLUG_RE = /^[a-z][a-z0-9_-]{1,63}$/;

export function isCampaignFunction(fn) { return FN_KEYS.has(fn); }
export function campaignChannels(fn) {
  const f = CAMPAIGN_FUNCTIONS.find((x) => x.key === fn);
  return f ? f.channels : [];
}

// Map<fn, Map<slug, doc>> (docs con su cuerpo completo, para el motor de envio).
const docs = new Map();
for (const f of CAMPAIGN_FUNCTIONS) docs.set(f.key, new Map());

function fnDir(fn) { return join(ROOT, fn); }

function readDoc(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
}

// Carga (o recarga) todos los documentos de todas las funciones desde disco. Un archivo corrupto
// o sin slug se saltea (cero dano silencioso: no tumba el arranque por un archivo suelto).
export function loadCampaignDocs() {
  for (const f of CAMPAIGN_FUNCTIONS) {
    const m = docs.get(f.key);
    m.clear();
    let entries = [];
    try { entries = readdirSync(fnDir(f.key)); } catch { entries = []; }
    for (const name of entries) {
      if (!name.endsWith('.json')) continue;
      const full = join(fnDir(f.key), name);
      let st;
      try { st = statSync(full); } catch { continue; }
      if (!st.isFile()) continue;
      const raw = readDoc(full);
      if (!raw || !raw.slug) continue;
      m.set(raw.slug, { ...raw, function: f.key });
    }
  }
  return docs;
}
loadCampaignDocs();

// Vista liviana de un documento para la consola (no arrastra el cuerpo entero en los listados).
function docView(d) {
  return {
    slug: d.slug,
    function: d.function,
    title: d.title || d.slug,
    subject: d.subject || null,
    preview: String(d.body || '').slice(0, 140),
    has_template: !!(d.template && d.template.name),
    attachments: Array.isArray(d.attachments) ? d.attachments.length : 0,
    survey_points: Array.isArray(d.survey_points) ? d.survey_points : null,
  };
}

export function listCampaignDocs(fn) {
  if (!FN_KEYS.has(fn)) return [];
  return [...docs.get(fn).values()].map(docView).sort((a, b) => a.slug.localeCompare(b.slug));
}

// Documento COMPLETO (con body/subject/attachments/template) para el motor de envio.
export function getCampaignDoc(fn, slug) {
  if (!FN_KEYS.has(fn)) return null;
  return docs.get(fn).get(slug) || null;
}

// Catalogo de funciones + sus documentos (para poblar los selectores de la pantalla Campanas).
export function campaignDocCatalog() {
  return CAMPAIGN_FUNCTIONS.map((f) => ({
    key: f.key,
    label_i18n: f.label_i18n,
    channels: f.channels,
    documents: listCampaignDocs(f.key),
  }));
}

// --- ABM de documentos (on-the-fly + persistente) ---
function validateDocInput(fn, input = {}) {
  if (!FN_KEYS.has(fn)) {
    throw new DomainError('E_CAMPAIGN_FUNCTION', `Funcion de campana invalida: ${fn}`,
      'La funcion no es una de las carpetas de campana.',
      `Use una de: ${[...FN_KEYS].join(', ')}.`, 400);
  }
  const slug = String(input.slug || '').trim();
  if (!SLUG_RE.test(slug)) {
    throw new DomainError('E_CAMPAIGN_DOC_SLUG', 'Slug de documento invalido',
      'El slug debe empezar con letra y usar minusculas, cifras, guion o guion bajo.',
      'Ej: satisfaccion_general.', 400);
  }
  const body = String(input.body || '').trim();
  if (!body) {
    throw new DomainError('E_CAMPAIGN_DOC_EMPTY', 'Documento sin cuerpo',
      'Un documento de campana necesita el texto a enviar.',
      'Cargue el campo body (usa {name} para personalizar).', 422);
  }
  const doc = { slug, function: fn, title: String(input.title || slug).slice(0, 200), body };
  if (input.subject) doc.subject = String(input.subject).slice(0, 300);
  if (Array.isArray(input.attachments)) doc.attachments = input.attachments;
  if (input.template && typeof input.template === 'object' && input.template.name) {
    doc.template = { name: String(input.template.name), language: String(input.template.language || 'es_AR') };
  }
  // Encuestas de puntos fijos (opcional): la documentacion declara SUS puntos {key,label}; el
  // afiliado responde con un numero por punto en ese orden (parser en domain/campaignResponses.js).
  // Sin esta lista, una respuesta se guarda como texto libre (sin desglose por punto).
  if (Array.isArray(input.survey_points) && input.survey_points.length) {
    doc.survey_points = input.survey_points.map((p, i) => (p && typeof p === 'object')
      ? { key: String(p.key || `p${i + 1}`), label: String(p.label || p.key || `Punto ${i + 1}`) }
      : { key: `p${i + 1}`, label: String(p) });
  }
  return doc;
}

function persistDoc(fn, doc) {
  const dir = fnDir(fn);
  try {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const { function: _fn, ...body } = doc; // el archivo no repite la funcion (la da la carpeta)
    writeFileSync(join(dir, `${doc.slug}.json`), JSON.stringify(body, null, 2) + '\n', 'utf8');
  } catch {
    // No poder escribir no debe tumbar la operacion: queda en memoria (mismo criterio que domains.js).
  }
}

export function upsertCampaignDoc(fn, input) {
  const doc = validateDocInput(fn, input);
  const existed = docs.get(fn).has(doc.slug);
  persistDoc(fn, doc);
  docs.get(fn).set(doc.slug, doc);
  return { created: !existed, document: docView(doc) };
}

export function removeCampaignDoc(fn, slug) {
  if (!FN_KEYS.has(fn) || !docs.get(fn).has(slug)) {
    throw new DomainError('E_CAMPAIGN_DOC_NOT_FOUND', 'Documento inexistente',
      'No hay un documento con ese slug en la funcion indicada.',
      'Revise la lista de documentos de la funcion.', 404);
  }
  try { unlinkSync(join(fnDir(fn), `${slug}.json`)); } catch { /* ya no estaba en disco */ }
  docs.get(fn).delete(slug);
  return { deleted: true, slug };
}
