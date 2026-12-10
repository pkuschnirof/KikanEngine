// BD RAG con mecanismo de consultas.
//
// Corpus: se INGESTA desde el estado del ERP (catalogo de productos, recetas/BOM,
// presentaciones, ubicaciones y las fichas kawa/sazanami) hacia la tabla
// rag_documents del store -> queda PERSISTIDO (write-through a MariaDB) y es
// reproyectable. Es DERIVADO: reindexar es idempotente por `ref` y se puede rehacer
// en cualquier momento sin perder nada (SQ 0.3, cero dano silencioso).
//
// Recuperacion: BM25-lite sobre el corpus (lexico, sin depender de ningun servicio externo ni de una
// API key). La GENERACION de respuesta en lenguaje natural es una capa fina opcional
// por encima (BYOK): este modulo entrega los pasajes fundados + su fuente para que
// esa capa cite. Sin clave, el mecanismo de consulta ya es util por si mismo.
//
// Honesto: NO es embeddings vectoriales; es recuperacion lexica normalizada (acentos,
// stopwords ES). Es el "mecanismo de consultas de la bd RAG" pedido; el salto a
// vectores es un reemplazo del scorer, no del contrato (queryRag mantiene su firma).
import { viewsMap } from '../config/views.js';
import { listKnowledgeDocs } from '../config/knowledgeBase.js';

// Stopwords ES minimas (no aportan a la recuperacion).
const STOP = new Set([
  'de', 'la', 'el', 'en', 'y', 'a', 'los', 'las', 'un', 'una', 'por', 'con', 'para',
  'del', 'al', 'se', 'que', 'su', 'lo', 'como', 'mas', 'o', 'este', 'esta', 'es',
]);

// Plegado de plural ES (aproximado, sin diccionario): frascos->frasco, lotes->lote.
// Se aplica por igual al corpus y a la consulta -> "donde hay frascos" matchea "Frasco".
// No es un stemmer completo (no toca genero ni irregulares); mejora el recall lexico.
// Exportado para que la busqueda textual (/search) use el MISMO criterio que el RAG.
export function singularize(t) {
  if (t.length > 4 && t.endsWith('es')) return t.slice(0, -2);
  if (t.length > 3 && t.endsWith('s')) return t.slice(0, -1);
  return t;
}
const foldPlural = singularize;

// Tokeniza: minusculas, sin acentos, alfanumerico, sin stopwords, len>=2, plural plegado.
export function tokenize(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2 && !STOP.has(t))
    .map(foldPlural);
}

// Construye los documentos RAG desde el estado del ERP. Cada doc: { ref, kind, title, text }.
// `ref` es estable -> reindexar no duplica (upsert por ref).
export function buildRagDocuments(system) {
  const { store, catalog } = system;
  const docs = [];
  const codeOf = (id) => store.get('products', id)?.code || '';
  const nameOf = (id) => store.get('products', id)?.name || '';

  for (const p of store.all('products')) {
    const roles = [
      p.is_material ? 'insumo' : null,
      p.is_semifinished ? 'semielaborado' : null,
      p.is_finished ? 'terminado' : null,
    ].filter(Boolean).join(' ');
    const pres = store.find('product_presentations', (x) => x.product_id === p.id)
      .map((x) => `${x.level_name} codigo ${x.barcode || 's/codigo'}`).join('; ');
    docs.push({
      ref: `product:${p.id}`, kind: 'product', title: `${p.name} (${p.code})`,
      text: `Producto ${p.name} codigo ${p.code} unidad ${p.base_uom} roles ${roles}. `
        + `Punto de reposicion ${p.reorder_point || 0}. Presentaciones: ${pres || 'ninguna'}.`,
    });
  }

  for (const rc of store.all('recipes')) {
    const items = store.find('recipe_items', (it) => it.recipe_id === rc.id)
      .map((it) => `${it.qty} ${it.uom} de ${nameOf(it.component_product_id)} (${codeOf(it.component_product_id)})`).join(', ');
    docs.push({
      ref: `recipe:${rc.id}`, kind: 'recipe', title: `Receta ${rc.name || nameOf(rc.output_product_id)}`,
      text: `Receta de ${nameOf(rc.output_product_id)} (${codeOf(rc.output_product_id)}) rinde ${rc.yield_qty}. Componentes: ${items || 'sin items'}.`,
    });
  }

  for (const loc of store.all('locations')) {
    docs.push({ ref: `location:${loc.id}`, kind: 'location', title: `Ubicacion ${loc.name}`, text: `Ubicacion ${loc.name} tipo ${loc.kind}.` });
  }

  if (catalog?.pipelines) {
    for (const pl of catalog.pipelines.values()) {
      const stages = (pl.stages || []).map((s) => s.slug).join(' -> ');
      const name = pl.name_i18n?.es || pl.slug;
      const desc = pl.description_i18n?.es || '';
      docs.push({ ref: `pipeline:${pl.slug}`, kind: 'pipeline', title: `Circuito ${name}`, text: `Circuito (kawa) ${name}. ${desc} Etapas: ${stages}.` });
    }
  }
  if (catalog?.sazanami) {
    for (const sz of catalog.sazanami.values()) {
      const name = sz.name_i18n?.es || sz.slug;
      docs.push({ ref: `sazanami:${sz.slug}`, kind: 'sazanami', title: `Automatizacion ${name}`, text: `Automatizacion (sazanami) ${name} disparada por ${sz.trigger_type}.` });
    }
  }

  // Vistas generativas: cada vista es una grilla consultable (1+ tablas). Se ingesta para que
  // el asistente sepa QUE vistas existen y de que dominio/subdominio son -> "que vistas hay de
  // stock", "donde veo el catalogo". El corpus las describe por su forma (base + joins + columnas),
  // no por sus filas (los datos vivos se piden a /views/:slug/data). Se auto-registra igual que un
  // kawa: el reindex se dispara al crear/editar/borrar una vista (entity 'view' en el choke-point).
  for (const v of viewsMap().values()) {
    const t = (m) => (m && (m.es || m.en || Object.values(m)[0])) || '';
    const title = t(v.title_i18n) || v.slug;
    const desc = t(v.description_i18n);
    const cols = (v.columns || []).map((c) => c.label_i18n ? t(c.label_i18n) : c.key).filter(Boolean).join(', ');
    const tables = [v.base, ...((v.joins || []).map((j) => j.table))].filter(Boolean).join(', ');
    docs.push({
      ref: `view:${v.slug}`, kind: 'view', title: `Vista ${title}`,
      text: `Vista generativa ${title} del dominio ${v.domain || 'erp'} modulo ${v.module || 'todos'}. ${desc} `
        + `Junta las tablas ${tables}. Columnas: ${cols || 'ninguna'}.`,
    });
  }
  // Base de conocimiento institucional (politicas/beneficios/FAQ escritos a mano, ver
  // config/knowledgeBase.js). No sale de una tabla del ERP -- es el contenido de negocio que
  // funda las respuestas de la Mesa sobre temas que el catalogo no puede describir por si solo
  // (una politica de renovacion, un beneficio, una FAQ).
  for (const kb of listKnowledgeDocs()) {
    docs.push({ ref: `kb:${kb.slug}`, kind: 'kb', title: kb.title, text: kb.text });
  }

  return docs;
}

// Ingesta idempotente al store (persistido). Es un REEMPLAZO idempotente del corpus:
// upsert por `ref` de todo lo que produce buildRagDocuments Y poda de los docs cuyo `ref`
// ya no existe en la fuente (una vista/producto/receta/kawa borrado no debe quedar como
// eco fantasma en el asistente -> cero dano silencioso, SQ 0.3). El corpus es derivado,
// asi que esta reproyeccion completa es segura y reproducible.
export function reindexRag(system) {
  const { store } = system;
  const docs = buildRagDocuments(system);
  const freshRefs = new Set(docs.map((d) => d.ref));
  let created = 0;
  let updated = 0;
  let pruned = 0;
  for (const d of docs) {
    const existing = store.findOne('rag_documents', (x) => x.ref === d.ref);
    if (existing) {
      store.update('rag_documents', existing.id, { kind: d.kind, title: d.title, text: d.text, tokens: tokenize(`${d.title} ${d.text}`).length, indexed_at: new Date().toISOString() });
      updated += 1;
    } else {
      store.insert('rag_documents', { ref: d.ref, kind: d.kind, title: d.title, text: d.text, tokens: tokenize(`${d.title} ${d.text}`).length, indexed_at: new Date().toISOString() });
      created += 1;
    }
  }
  // Poda: todo doc del corpus cuyo ref ya no lo produce la fuente esta obsoleto.
  for (const stale of store.all('rag_documents').filter((x) => !freshRefs.has(x.ref))) {
    store.remove('rag_documents', stale.id);
    pruned += 1;
  }
  return { total: docs.length, created, updated, pruned };
}

// Recuperacion BM25-lite sobre rag_documents. Devuelve top-k con snippet + score + fuente.
export function queryRag(system, q, { k = 5, kind = null } = {}) {
  const { store } = system;
  const qterms = tokenize(q);
  let corpus = store.all('rag_documents');
  if (kind) corpus = corpus.filter((d) => d.kind === kind);
  if (!qterms.length || !corpus.length) return { q, terms: qterms, count: corpus.length, results: [] };

  // Pre-tokeniza el corpus y arma frecuencias de documento (df) para IDF.
  const K1 = 1.5;
  const B = 0.75;
  const df = new Map();
  const docTerms = corpus.map((d) => {
    const toks = tokenize(`${d.title} ${d.title} ${d.text}`); // titulo pesa doble
    const tf = new Map();
    for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
    for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1);
    return { d, tf, len: toks.length };
  });
  const N = corpus.length;
  const avgdl = docTerms.reduce((s, x) => s + x.len, 0) / N || 1;

  const scored = docTerms.map(({ d, tf, len }) => {
    let score = 0;
    for (const t of qterms) {
      const f = tf.get(t) || 0;
      if (!f) continue;
      const idf = Math.log(1 + (N - df.get(t) + 0.5) / (df.get(t) + 0.5));
      score += idf * ((f * (K1 + 1)) / (f + K1 * (1 - B + B * (len / avgdl))));
    }
    return { d, score };
  }).filter((x) => x.score > 0);

  scored.sort((a, b) => b.score - a.score);
  const results = scored.slice(0, k).map(({ d, score }) => ({
    ref: d.ref, kind: d.kind, title: d.title,
    snippet: String(d.text).slice(0, 240),
    score: Number(score.toFixed(4)),
  }));
  return { q, terms: qterms, count: corpus.length, results };
}
