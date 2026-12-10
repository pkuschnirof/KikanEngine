// Base de conocimiento institucional (FAQ/politicas/planes) para el RAG de la Mesa de Atencion.
// Complementa al corpus DERIVADO del ERP (productos/recetas/vistas, ver domain/rag.js): esto es
// contenido de NEGOCIO escrito a mano (una politica de renovacion, un beneficio, una FAQ) que no
// sale de ninguna tabla. Mismo patron drop-in que campaignDocs.js: directorio de JSON planos,
// cargado al arrancar, overrideable con YERP_KNOWLEDGE_DIR (tests / instalacion). ASCII puro.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DEFS_ROOT } from '../catalog/loader.js';

const ROOT = process.env.YERP_KNOWLEDGE_DIR || join(DEFS_ROOT, 'knowledge');

// Map<slug, {slug,title,tags,text}>
const docs = new Map();

function readDoc(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
}

// Carga (o recarga) los documentos desde disco. Un archivo corrupto o sin slug/text se saltea
// (cero dano silencioso: no tumba el arranque por un archivo suelto).
export function loadKnowledgeDocs() {
  docs.clear();
  let entries = [];
  try { entries = readdirSync(ROOT); } catch { entries = []; }
  for (const name of entries) {
    if (!name.endsWith('.json')) continue;
    const full = join(ROOT, name);
    let st;
    try { st = statSync(full); } catch { continue; }
    if (!st.isFile()) continue;
    const raw = readDoc(full);
    if (!raw || !raw.slug || !raw.text) continue;
    docs.set(raw.slug, {
      slug: raw.slug,
      title: String(raw.title || raw.slug),
      tags: Array.isArray(raw.tags) ? raw.tags : [],
      text: String(raw.text),
    });
  }
  return docs;
}
loadKnowledgeDocs();

export function listKnowledgeDocs() {
  return [...docs.values()];
}
