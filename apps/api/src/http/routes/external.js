// API EXTERNA de INTEGRACION (acceso por api_key) montada en /api/v1. Read-only por
// diseno: expone consultas para integraciones (compras, ventas, BI, tableros, otros
// sistemas del cliente) sin darles capacidad de mutar el ERP -- las mutaciones siguen
// pasando por los pipelines y la consola. La autenticacion es por api_key
// (requireApiKey); la clave define scope de auditoria.
//
// DESCUBRIMIENTO (Etapa 1 framework ERP/CRM): como el mismo codigo corre una instancia
// per tenant (one ERP, one CRM), una integracion necesita saber CONTRA
// QUE instancia habla. /instance da el descriptor del cliente/vertical/entorno y
// /capabilities el contrato de modulos + recursos habilitados en esta instancia.
//
// CONTRATO ESTABLE DE LISTADOS (robustez para 100 usuarios concurrentes + 20000 clientes):
// todo endpoint de coleccion responde el envelope { data: [...], meta: {...} } con
// paginacion del lado servidor (limit/offset), orden estable por id y filtros consistentes.
// El tope de pagina protege al servidor de una integracion que pida "todo" de una tabla que
// crece. Errores como ForgeError {code,what,why,fix}. Stock = suma del ledger append-only.
import { Router } from 'express';
import { requireApiKey } from '../middleware/apiKey.js';
import { instanceDescriptor, instanceCapabilities } from '../../config/instance.js';
import { resolvePrice, publishedVersions, dayKey } from '../../domain/pricing.js';

// --- Paginacion + envelope estable ---
// limit por defecto 50, tope 500 (una integracion que necesita todo pagina con offset).
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 500;

function pageParams(req) {
  let limit = Number.parseInt(req.query.limit, 10);
  if (!Number.isFinite(limit) || limit <= 0) limit = DEFAULT_LIMIT;
  if (limit > MAX_LIMIT) limit = MAX_LIMIT;
  let offset = Number.parseInt(req.query.offset, 10);
  if (!Number.isFinite(offset) || offset < 0) offset = 0;
  return { limit, offset };
}

// Devuelve { data, meta } sobre una lista ya filtrada. Orden estable (por id asc) para que
// la paginacion sea deterministica entre llamadas.
function envelope(req, list) {
  const { limit, offset } = pageParams(req);
  const sorted = [...list].sort((a, b) => Number(a.id || 0) - Number(b.id || 0));
  const total = sorted.length;
  const data = sorted.slice(offset, offset + limit);
  return { data, meta: { total, count: data.length, limit, offset, has_more: offset + data.length < total } };
}

const truthy = (v) => v === '1' || v === 'true' || v === 'yes';

export function buildExternalRouter(system) {
  const { store, catalog, instance } = system;
  const r = Router();

  const wrap = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      const status = e.httpStatus || 500;
      res.status(status).json({ error: e.toJSON ? e.toJSON() : { code: 'E_INTERNAL', what: e.message } });
    }
  };

  // Toda la API externa exige api_key valida.
  r.use(requireApiKey);

  const productView = (p) => ({
    id: p.id, code: p.code, name: p.name, base_uom: p.base_uom,
    is_material: !!p.is_material, is_finished: !!p.is_finished, is_semifinished: !!p.is_semifinished,
    reorder_point: Number(p.reorder_point || 0), active: p.active !== 0,
  });

  // Ping autenticado: confirma la clave y da metadatos utiles a la integracion,
  // incluida la identidad de la instancia (cliente/vertical/entorno).
  r.get('/health', (req, res) => res.json({
    ok: true, service: 'yujin-erp-api', api: (instance && instance.api.version) || 'v1',
    client: (instance && instance.client_slug) || null,
    vertical: (instance && instance.vertical) || null,
    environment: (instance && instance.environment) || null,
    label: req.apiClient.label,
    products: store.all('products').length,
    pipelines: catalog.pipelines.size,
  }));

  // Descriptor de la instancia: quien es este despliegue (cliente/vertical/entorno/modulos).
  // Deja a una integracion adaptarse sin hardcodear contra que cliente esta hablando.
  r.get('/instance', (req, res) => {
    if (!instance) return res.status(503).json({ error: { code: 'E_NO_INSTANCE', what: 'Instancia sin perfil', why: 'El servicio no resolvio un perfil de instancia.', fix: 'Configure INSTANCE_PROFILE o INSTANCE_PROFILE_PATH y reinicie.' } });
    res.json(instanceDescriptor(instance));
  });

  // Contrato de capacidades: modulos habilitados + endpoints REST v1 disponibles aqui.
  r.get('/capabilities', (req, res) => {
    if (!instance) return res.status(503).json({ error: { code: 'E_NO_INSTANCE', what: 'Instancia sin perfil', why: 'El servicio no resolvio un perfil de instancia.', fix: 'Configure INSTANCE_PROFILE o INSTANCE_PROFILE_PATH y reinicie.' } });
    res.json(instanceCapabilities(instance));
  });

  // Catalogo de productos. Filtros: ?q= (nombre/codigo), ?role=material|finished|semifinished,
  // ?active=true|false, ?code= (exacto). Paginado { data, meta }.
  r.get('/products', (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const role = String(req.query.role || '').trim().toLowerCase();
    const code = String(req.query.code || '').trim();
    let list = store.all('products');
    if (q) list = list.filter((p) => String(p.name || '').toLowerCase().includes(q) || String(p.code || '').toLowerCase().includes(q));
    if (code) list = list.filter((p) => String(p.code || '') === code);
    if (role === 'material') list = list.filter((p) => !!p.is_material);
    else if (role === 'finished') list = list.filter((p) => !!p.is_finished);
    else if (role === 'semifinished') list = list.filter((p) => !!p.is_semifinished);
    if (req.query.active !== undefined) {
      const want = truthy(String(req.query.active));
      list = list.filter((p) => (p.active !== 0) === want);
    }
    const env = envelope(req, list);
    res.json({ ...env, data: env.data.map(productView) });
  });

  r.get('/products/:id', wrap((req, res) => {
    const p = store.get('products', Number(req.params.id));
    if (!p) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Producto inexistente', why: `No hay producto id ${req.params.id}.`, fix: 'Consulte /api/v1/products.' } });
    const presentations = store.find('product_presentations', (x) => x.product_id === p.id);
    res.json({ ...productView(p), presentations });
  }));

  // Busqueda textual: FULLTEXT MariaDB sobre el read-model si esta listo; fallback en memoria.
  // Contrato: { q, mode, data, meta }. Respeta ?limit (tope MAX_LIMIT).
  r.get('/search', wrap(async (req, res) => {
    const q = String(req.query.q || '').trim();
    const { limit } = pageParams(req);
    if (!q) return res.json({ q, mode: 'empty', data: [], meta: { total: 0, count: 0, limit, offset: 0, has_more: false } });
    if (store.relationalReady && typeof store.query === 'function') {
      const rows = await store.query(
        'SELECT id, code, name, base_uom, active, ' +
          'MATCH(name) AGAINST (? IN NATURAL LANGUAGE MODE) AS score ' +
          'FROM products WHERE MATCH(name) AGAINST (? IN NATURAL LANGUAGE MODE) ' +
          'OR name LIKE ? OR code LIKE ? ORDER BY score DESC LIMIT ?',
        [q, q, `%${q}%`, `%${q}%`, limit],
      );
      return res.json({ q, mode: 'fulltext', data: rows, meta: { total: rows.length, count: rows.length, limit, offset: 0, has_more: false } });
    }
    const needle = q.toLowerCase();
    const all = store
      .find('products', (p) => String(p.name || '').toLowerCase().includes(needle) || String(p.code || '').toLowerCase().includes(needle));
    const data = all
      .slice(0, limit)
      .map((p) => ({ id: p.id, code: p.code, name: p.name, base_uom: p.base_uom, active: p.active }));
    res.json({ q, mode: 'memory', data, meta: { total: all.length, count: data.length, limit, offset: 0, has_more: all.length > data.length } });
  }));

  // Stock consolidado por producto/ubicacion (suma del ledger firmado). Filtros: ?q=,
  // ?location=deposito|fabrica|reparto|<tipo> (solo esa columna), ?below_reorder=true.
  r.get('/stock', (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const loc = String(req.query.location || '').trim().toLowerCase();
    const onlyBelow = req.query.below_reorder !== undefined && truthy(String(req.query.below_reorder));
    const byProdLoc = new Map();
    for (const m of store.all('stock_movements')) {
      const k = `${m.product_id}|${m.location_kind}`;
      byProdLoc.set(k, (byProdLoc.get(k) || 0) + Number(m.qty || 0));
    }
    let products = store.all('products');
    if (q) products = products.filter((p) => String(p.name || '').toLowerCase().includes(q) || String(p.code || '').toLowerCase().includes(q));
    let rows = products.map((p) => {
      const cell = (kind) => byProdLoc.get(`${p.id}|${kind}`) || 0;
      const dep = cell('deposito'), fab = cell('fabrica'), rep = cell('reparto');
      const total = dep + fab + rep;
      const row = { id: p.id, product_id: p.id, code: p.code, name: p.name, base_uom: p.base_uom, deposito: dep, fabrica: fab, reparto: rep, total, reorder_point: Number(p.reorder_point || 0), below_reorder: total < Number(p.reorder_point || 0) };
      if (loc) row.location_qty = cell(loc);
      return row;
    });
    if (onlyBelow) rows = rows.filter((x) => x.below_reorder);
    res.json(envelope(req, rows));
  });

  // Corridas de pipeline (estado, para tableros externos). Solo lectura. Filtros:
  // ?pipeline= (slug), ?status= (run_status). Paginado { data, meta }.
  r.get('/runs', (req, res) => {
    const pipeline = req.query.pipeline ? String(req.query.pipeline) : null;
    const status = req.query.status ? String(req.query.status) : null;
    let runs = store.all('pipeline_runs');
    if (pipeline) runs = runs.filter((rn) => rn.pipeline_slug === pipeline);
    if (status) runs = runs.filter((rn) => rn.run_status === status);
    const env = envelope(req, runs);
    res.json({ ...env, data: env.data.map((rn) => ({ id: rn.id, pipeline_slug: rn.pipeline_slug, current_stage: rn.current_stage, run_status: rn.run_status, created_at: rn.created_at, updated_at: rn.updated_at })) });
  });

  // Listas de precio publicadas (para que una integracion descubra que listas existen).
  r.get('/price-lists', (req, res) => {
    const today = dayKey(new Date().toISOString());
    const lists = store.all('price_lists').filter((pl) => pl.active !== 0).map((pl) => {
      const open = publishedVersions(store, pl.id).filter((v) => {
        const to = v.effective_to ? dayKey(v.effective_to) : null;
        return dayKey(v.effective_from) <= today && (to === null || today < to);
      });
      const current = open.length ? open[open.length - 1] : null;
      return { id: pl.id, code: pl.code, name: pl.name, currency: pl.currency || 'ARS', current_version: current ? current.version : null };
    });
    res.json(envelope(req, lists));
  });

  // Resolucion de precio vigente: ?list=<code|id>&product=<id>&presentation=<id>&at=<ISO>.
  // Fuente unica para que una integracion tome el precio de la version vigente (read-only).
  r.get('/prices', wrap((req, res) => {
    const product_id = Number(req.query.product);
    if (!product_id) return res.status(400).json({ error: { code: 'E_VALIDATION', what: 'Falta product', why: 'Se necesita el id de producto.', fix: 'Envie ?product=<id>.' } });
    if (req.query.list === undefined) return res.status(400).json({ error: { code: 'E_VALIDATION', what: 'Falta list', why: 'Se necesita la lista de precios.', fix: 'Envie ?list=<code|id>.' } });
    const listRef = /^[a-z][a-z0-9_]*$/.test(String(req.query.list)) ? String(req.query.list) : Number(req.query.list);
    const resolved = resolvePrice(store, {
      list: listRef, product_id,
      presentation_id: req.query.presentation ? Number(req.query.presentation) : null,
      at: req.query.at || null,
    });
    if (!resolved) return res.status(404).json({ error: { code: 'E_PRICE_NOT_FOUND', what: 'Sin precio vigente', why: 'No hay una version publicada vigente con precio para ese producto en esa lista/fecha.', fix: 'Publique una version con ese precio o revise la fecha.' } });
    res.json(resolved);
  }));

  return r;
}
