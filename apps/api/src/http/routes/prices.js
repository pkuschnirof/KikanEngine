// Listas de precio MULTIVERSION -- ABM + consulta (datos maestros, no config declarativa).
//   Lectura  (GET)  -> cualquier perfil autenticado (requireAuth).
//   Escritura (ABM) -> perfil con permiso abm.* o administrador (requireAbm).
// La regla vive en el servidor, no en la pantalla. Errores como ForgeError {code,what,why,fix}.
//
// Ciclo de una version: draft (editable) -> published (inmutable, con ventana de vigencia)
// -> archived. Publicar es "en ventana": supersede a la version abierta anterior. Ver
// domain/pricing.js para la resolucion. ASCII puro.
import { Router } from 'express';
import { resolvePrice, validatePublishWindow, publishedVersions, dayKey } from '../../domain/pricing.js';

const CODE_RE = /^[a-z][a-z0-9_]*$/;

export function buildPricesRouter(system) {
  const { store } = system;
  const r = Router();

  const wrap = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      const status = e.httpStatus || 500;
      res.status(status).json({ error: e.toJSON ? e.toJSON() : { code: 'E_INTERNAL', what: e.message } });
    }
  };
  const bad = (res, code, what, why, fix, status = 400) => res.status(status).json({ error: { code, what, why, fix } });

  const requireAuth = (req, res, next) => {
    if (!req.user) return bad(res, 'E_NO_PROFILE', 'Falta el perfil', 'Esta consulta exige identificacion.', 'Ingrese con un perfil.', 401);
    next();
  };
  const requireAbm = (req, res, next) => {
    if (!req.user) return bad(res, 'E_NO_PROFILE', 'Falta el perfil', 'El ABM de listas de precio exige identificacion.', 'Ingrese con un perfil con permiso abm.*.', 401);
    const prof = store.findOne('profiles', (p) => p.slug === req.user.profile);
    const perms = prof?.permissions_json || [];
    const allowed = req.user.is_admin || perms.some((p) => p === 'abm.*' || p === 'config.*' || String(p).startsWith('abm.'));
    if (!allowed) return bad(res, 'E_FORBIDDEN', 'Sin permiso de ABM', 'El perfil no tiene permiso para editar listas de precio.', 'Use un perfil con abm.* o administrador.', 403);
    next();
  };

  // --- Vistas ---
  const versionView = (v) => ({
    id: v.id, price_list_id: v.price_list_id, version: v.version, status: v.status,
    effective_from: v.effective_from || null, effective_to: v.effective_to || null,
    notes: v.notes || null, published_at: v.published_at || null, created_at: v.created_at,
    items_count: store.find('price_list_items', (it) => it.version_id === v.id).length,
  });
  const listView = (pl) => {
    const versions = store.find('price_list_versions', (v) => v.price_list_id === pl.id);
    const active = publishedVersions(store, pl.id).filter((v) => {
      const to = v.effective_to ? dayKey(v.effective_to) : null;
      return to === null || dayKey(new Date().toISOString()) < to;
    });
    return {
      id: pl.id, code: pl.code, name: pl.name, currency: pl.currency || 'ARS', active: pl.active !== 0,
      created_at: pl.created_at, versions: versions.length,
      published: versions.filter((v) => v.status === 'published').length,
      current_version: active.length ? active[active.length - 1].version : null,
    };
  };
  const itemView = (it) => {
    const p = store.get('products', it.product_id);
    const pr = it.presentation_id != null ? store.get('product_presentations', it.presentation_id) : null;
    return {
      id: it.id, product_id: it.product_id, product_code: p?.code || null, product_name: p?.name || null,
      presentation_id: it.presentation_id ?? null, presentation_name: pr?.level_name || null,
      unit_price: Number(it.unit_price),
    };
  };

  // ================= Listas =================
  r.get('/price-lists', requireAuth, (_req, res) => res.json(store.all('price_lists').map(listView)));

  r.post('/price-lists', requireAbm, wrap((req, res) => {
    const b = req.body || {};
    const code = String(b.code || '').trim();
    if (!code || !b.name) return bad(res, 'E_VALIDATION', 'Falta code o name', 'Una lista de precios necesita codigo y nombre.', 'Envie code (slug) y name.');
    if (!CODE_RE.test(code)) return bad(res, 'E_VALIDATION', 'code invalido', 'El codigo debe ser minusculas, numeros y guion bajo, empezando por letra.', 'Use un code como "minorista" o "mayorista".');
    if (store.findOne('price_lists', (x) => x.code === code)) return bad(res, 'E_DUPLICATE', 'La lista ya existe', `Ya hay una lista con code ${code}.`, 'Use otro codigo o edite la existente.', 409);
    const row = store.insert('price_lists', { code, name: b.name, currency: b.currency || 'ARS', active: b.active === false ? 0 : 1, created_at: new Date().toISOString() });
    res.status(201).json(listView(row));
  }));

  r.put('/price-lists/:id', requireAbm, wrap((req, res) => {
    const pl = store.get('price_lists', Number(req.params.id));
    if (!pl) return bad(res, 'E_NOT_FOUND', 'Lista inexistente', `No hay lista id ${req.params.id}.`, 'Revise /price-lists.', 404);
    const b = req.body || {};
    const patch = {};
    if (b.name != null) patch.name = b.name;
    if (b.currency != null) patch.currency = b.currency;
    if (b.active !== undefined) patch.active = b.active ? 1 : 0;
    store.update('price_lists', pl.id, patch);
    res.json(listView(store.get('price_lists', pl.id)));
  }));

  // ================= Versiones =================
  r.get('/price-lists/:id/versions', requireAuth, wrap((req, res) => {
    const pl = store.get('price_lists', Number(req.params.id));
    if (!pl) return bad(res, 'E_NOT_FOUND', 'Lista inexistente', `No hay lista id ${req.params.id}.`, 'Revise /price-lists.', 404);
    const versions = store.find('price_list_versions', (v) => v.price_list_id === pl.id)
      .sort((a, b) => a.version - b.version)
      .map(versionView);
    res.json(versions);
  }));

  // Crea una version DRAFT. items opcional (se puede cargar/editar despues mientras sea draft).
  r.post('/price-lists/:id/versions', requireAbm, wrap((req, res) => {
    const pl = store.get('price_lists', Number(req.params.id));
    if (!pl) return bad(res, 'E_NOT_FOUND', 'Lista inexistente', `No hay lista id ${req.params.id}.`, 'Revise /price-lists.', 404);
    const b = req.body || {};
    const versions = store.find('price_list_versions', (v) => v.price_list_id === pl.id);
    const nextVersion = versions.reduce((m, v) => Math.max(m, v.version), 0) + 1;
    const ver = store.insert('price_list_versions', {
      price_list_id: pl.id, version: nextVersion, status: 'draft',
      effective_from: b.effective_from ? dayKey(b.effective_from) : null,
      effective_to: b.effective_to ? dayKey(b.effective_to) : null,
      notes: b.notes || null, created_by: req.user.id || null, published_at: null, created_at: new Date().toISOString(),
    });
    if (Array.isArray(b.items)) {
      const err = replaceItems(ver.id, b.items);
      if (err) return bad(res, err.code, err.what, err.why, err.fix);
    }
    res.status(201).json({ ...versionView(store.get('price_list_versions', ver.id)), items: store.find('price_list_items', (it) => it.version_id === ver.id).map(itemView) });
  }));

  r.get('/price-list-versions/:vid', requireAuth, wrap((req, res) => {
    const ver = store.get('price_list_versions', Number(req.params.vid));
    if (!ver) return bad(res, 'E_NOT_FOUND', 'Version inexistente', `No hay version id ${req.params.vid}.`, 'Revise /price-lists/:id/versions.', 404);
    res.json({ ...versionView(ver), items: store.find('price_list_items', (it) => it.version_id === ver.id).map(itemView) });
  }));

  // Edita una version DRAFT (metadatos + reemplazo total de items). Una version publicada
  // es INMUTABLE (el precio de una transaccion pasada no debe cambiar): se rechaza la edicion.
  r.put('/price-list-versions/:vid', requireAbm, wrap((req, res) => {
    const ver = store.get('price_list_versions', Number(req.params.vid));
    if (!ver) return bad(res, 'E_NOT_FOUND', 'Version inexistente', `No hay version id ${req.params.vid}.`, 'Revise las versiones.', 404);
    if (ver.status !== 'draft') return bad(res, 'E_PRICE_LOCKED', 'Version no editable', `La version ${ver.version} esta ${ver.status}; una version publicada es inmutable.`, 'Cree una version nueva (draft) para cambiar precios.', 409);
    const b = req.body || {};
    const patch = {};
    if (b.effective_from !== undefined) patch.effective_from = b.effective_from ? dayKey(b.effective_from) : null;
    if (b.effective_to !== undefined) patch.effective_to = b.effective_to ? dayKey(b.effective_to) : null;
    if (b.notes !== undefined) patch.notes = b.notes || null;
    if (Object.keys(patch).length) store.update('price_list_versions', ver.id, patch);
    if (Array.isArray(b.items)) {
      const err = replaceItems(ver.id, b.items);
      if (err) return bad(res, err.code, err.what, err.why, err.fix);
    }
    res.json({ ...versionView(store.get('price_list_versions', ver.id)), items: store.find('price_list_items', (it) => it.version_id === ver.id).map(itemView) });
  }));

  // Publica una version DRAFT: valida ventana, cierra la ventana de la version abierta
  // anterior (supersede) y queda inmutable. La regla de solapamiento vive en el server.
  r.post('/price-list-versions/:vid/publish', requireAbm, wrap((req, res) => {
    const ver = store.get('price_list_versions', Number(req.params.vid));
    if (!ver) return bad(res, 'E_NOT_FOUND', 'Version inexistente', `No hay version id ${req.params.vid}.`, 'Revise las versiones.', 404);
    if (ver.status !== 'draft') return bad(res, 'E_PRICE_LOCKED', 'Version ya no es draft', `La version ${ver.version} esta ${ver.status}.`, 'Solo se publica una version en borrador.', 409);
    const items = store.find('price_list_items', (it) => it.version_id === ver.id);
    if (!items.length) return bad(res, 'E_VALIDATION', 'Version sin precios', 'No se puede publicar una version sin items de precio.', 'Cargue al menos un precio antes de publicar.');
    const from = req.body?.effective_from ? dayKey(req.body.effective_from) : ver.effective_from || dayKey(new Date().toISOString());
    const check = validatePublishWindow(store, ver, from);
    if (!check.ok) return bad(res, check.code, check.what, check.why, check.fix);
    // Supersede: la version abierta anterior (to null) cierra su ventana en `from`.
    for (const prev of publishedVersions(store, ver.price_list_id)) {
      if (prev.id !== ver.id && (prev.effective_to == null) && dayKey(prev.effective_from) < from) {
        store.update('price_list_versions', prev.id, { effective_to: from });
      }
    }
    store.update('price_list_versions', ver.id, { status: 'published', effective_from: from, published_at: new Date().toISOString() });
    res.json(versionView(store.get('price_list_versions', ver.id)));
  }));

  r.post('/price-list-versions/:vid/archive', requireAbm, wrap((req, res) => {
    const ver = store.get('price_list_versions', Number(req.params.vid));
    if (!ver) return bad(res, 'E_NOT_FOUND', 'Version inexistente', `No hay version id ${req.params.vid}.`, 'Revise las versiones.', 404);
    store.update('price_list_versions', ver.id, { status: 'archived' });
    res.json(versionView(store.get('price_list_versions', ver.id)));
  }));

  // ================= Resolucion de precio =================
  // ?list=<code|id>&product=<id>&presentation=<id>&at=<ISO>. Fuente unica para que una
  // transaccion (ERP/CRM) tome el precio de la version vigente.
  r.get('/price/resolve', requireAuth, wrap((req, res) => {
    const product_id = Number(req.query.product);
    if (!product_id) return bad(res, 'E_VALIDATION', 'Falta product', 'Se necesita el id de producto.', 'Envie ?product=<id>.');
    const listRef = req.query.list ? (CODE_RE.test(String(req.query.list)) ? String(req.query.list) : Number(req.query.list)) : null;
    if (listRef == null) return bad(res, 'E_VALIDATION', 'Falta list', 'Se necesita la lista de precios.', 'Envie ?list=<code|id>.');
    const resolved = resolvePrice(store, {
      list: listRef, product_id,
      presentation_id: req.query.presentation ? Number(req.query.presentation) : null,
      at: req.query.at || null,
    });
    if (!resolved) return bad(res, 'E_PRICE_NOT_FOUND', 'Sin precio vigente', 'No hay una version publicada vigente con precio para ese producto en esa lista/fecha.', 'Publique una version con ese precio o revise la fecha.', 404);
    res.json(resolved);
  }));

  // Reemplazo total de items de una version (solo draft). Devuelve un ForgeError-ready o null.
  function replaceItems(versionId, items) {
    const clean = [];
    for (const it of items) {
      const pid = Number(it.product_id);
      if (!store.get('products', pid)) return { code: 'E_VALIDATION', what: 'Producto inexistente', why: `El product_id ${it.product_id} no existe.`, fix: 'Use productos del catalogo.' };
      let presId = null;
      if (it.presentation_id != null && it.presentation_id !== '') {
        presId = Number(it.presentation_id);
        const pr = store.get('product_presentations', presId);
        if (!pr) return { code: 'E_VALIDATION', what: 'Presentacion inexistente', why: `La presentation_id ${it.presentation_id} no existe.`, fix: 'Use una presentacion del producto.' };
        if (pr.product_id !== pid) return { code: 'E_VALIDATION', what: 'Presentacion de otro producto', why: `La presentacion ${presId} no pertenece al producto ${pid}.`, fix: 'Elija una presentacion del mismo producto.' };
      }
      const price = Number(it.unit_price);
      if (!Number.isFinite(price) || price < 0) return { code: 'E_VALIDATION', what: 'Precio invalido', why: 'unit_price debe ser un numero >= 0.', fix: 'Corrija el precio.' };
      clean.push({ product_id: pid, presentation_id: presId, unit_price: price });
    }
    // Unicidad: un solo precio por (producto, presentacion) dentro de la version.
    const seen = new Set();
    for (const c of clean) {
      const k = `${c.product_id}|${c.presentation_id ?? 'base'}`;
      if (seen.has(k)) return { code: 'E_DUPLICATE', what: 'Precio duplicado', why: `Hay dos precios para el mismo producto/presentacion (${k}).`, fix: 'Deje un solo precio por producto y presentacion.' };
      seen.add(k);
    }
    for (const old of store.find('price_list_items', (x) => x.version_id === versionId)) store.remove('price_list_items', old.id);
    for (const c of clean) store.insert('price_list_items', { version_id: versionId, product_id: c.product_id, presentation_id: c.presentation_id, unit_price: c.unit_price });
    return null;
  }

  return r;
}
