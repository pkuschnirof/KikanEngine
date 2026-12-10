// Rutas de VISTAS generativas.
//   Lectura (auth): GET /views (lista visible), /views/:slug (definicion),
//                   /views/:slug/data (ejecuta la vista, envelope paginado).
//   ABM (admin):    GET /admin/views (defs completas), /admin/views/tables (catalogo de tablas),
//                   POST/PUT/DELETE /admin/views[/:slug]  -> valida + persiste + audita + reindexa.
//
// Es la superficie ORQUESTABLE: Forge crea/consulta por estos endpoints; el humano por el
// frontend que los llama. Errores como ForgeError {code,what,why,fix}. ASCII puro.
import { Router } from 'express';
import { requireAdmin } from '../middleware/auth.js';
import { auditConfig } from '../../observability/audit.js';
import { runView, tableCatalog, validateViewDef } from '../../domain/views.js';
import { listViews, getView, createView, updateView, deleteView } from '../../config/views.js';

export function buildViewsRouter(system, lang = 'es') {
  const { store } = system;
  const r = Router();

  const wrap = (fn) => async (req, res) => {
    try { await fn(req, res); }
    catch (e) {
      const status = e.httpStatus || 500;
      res.status(status).json({ error: e.toJSON ? e.toJSON() : { code: 'E_INTERNAL', what: e.message } });
    }
  };
  const bad = (res, code, what, why, fix, status = 400) => res.status(status).json({ error: { code, what, why, fix } });
  const requireAuth = (req, res, next) => {
    if (!req.user) return bad(res, 'E_NO_PROFILE', 'Falta el perfil', 'Esta consulta exige identificacion.', 'Ingrese con un perfil.', 401);
    next();
  };
  const audit = (req, meta) => auditConfig(system, req, meta);

  // ---------- Lectura (perfil autenticado) ----------
  // Lista de vistas VISIBLES (gateadas por dominio/subdominio). La consola arma con esto la
  // seccion del subdominio en el arbol de navegacion.
  r.get('/views', requireAuth, (_req, res) => res.json({ views: listViews({ lang }) }));

  // Definicion completa de una vista (para el disenador y para que el ETL sepa su forma).
  r.get('/views/:slug', requireAuth, (req, res) => {
    const def = getView(req.params.slug);
    if (!def) return bad(res, 'E_NOT_FOUND', 'Vista inexistente', `No hay una vista ${req.params.slug}.`, 'Revise /views.', 404);
    res.json(def);
  });

  // Ejecuta la vista: junta las tablas, aplica filtros y devuelve el envelope paginado
  // { columns, data, meta }. ?limit= (def 50, tope 500) & ?offset=; el resto de la querystring
  // son valores de los filtros que declaran `param`. Fuente para la grilla, el ETL y la RAG.
  r.get('/views/:slug/data', requireAuth, wrap((req, res) => {
    const def = getView(req.params.slug);
    if (!def) return bad(res, 'E_NOT_FOUND', 'Vista inexistente', `No hay una vista ${req.params.slug}.`, 'Revise /views.', 404);
    const { limit, offset, ...params } = req.query;
    res.json(runView(store, def, { params, limit, offset }));
  }));

  // ---------- ABM (solo administrador) ----------
  // Catalogo de tablas consultables + columnas (introspeccion en vivo) para el disenador y Forge.
  r.get('/admin/views/tables', requireAdmin, (_req, res) => res.json({ tables: tableCatalog(store) }));

  // Definiciones COMPLETAS, incluidas las de un subdominio apagado (el admin las administra igual).
  r.get('/admin/views', requireAdmin, (_req, res) => res.json({ views: listViews({ lang, includeHidden: true }) }));

  // PREVIEW sin persistir: valida la definicion EN PROGRESO y la ejecuta contra el store,
  // devolviendo el mismo envelope { columns, data, meta } que la vista guardada, SIN escribir
  // nada. Es lo que el disenador consulta para mostrar la grilla antes de dar "Crear/Guardar".
  // Tambien es ORQUESTABLE: Forge puede previsualizar una def antes de commitearla. Un slug
  // vacio (todavia sin nombre) usa un placeholder para no bloquear el preview temprano.
  r.post('/admin/views/preview', requireAdmin, wrap((req, res) => {
    const body = req.body || {};
    const input = { ...body, slug: (body.slug && String(body.slug).trim()) || 'preview' };
    const def = validateViewDef(store, input);
    res.json(runView(store, def, { params: body.params || {}, limit: body.limit || 10, offset: body.offset || 0 }));
  }));

  r.post('/admin/views', requireAdmin, wrap((req, res) => {
    const def = createView(store, req.body || {});
    audit(req, { entity: 'view', entity_slug: def.slug, action: 'create', summary: `Vista creada: ${def.slug} (base ${def.base})` });
    res.status(201).json(def);
  }));

  r.put('/admin/views/:slug', requireAdmin, wrap((req, res) => {
    const def = updateView(store, req.params.slug, req.body || {});
    audit(req, { entity: 'view', entity_slug: def.slug, action: 'update', summary: `Vista editada: ${def.slug}`, detail: Object.keys(req.body || {}) });
    res.json(def);
  }));

  r.delete('/admin/views/:slug', requireAdmin, wrap((req, res) => {
    const out = deleteView(req.params.slug);
    audit(req, { entity: 'view', entity_slug: req.params.slug, action: 'delete', summary: `Vista eliminada: ${req.params.slug}` });
    res.json(out);
  }));

  return r;
}
