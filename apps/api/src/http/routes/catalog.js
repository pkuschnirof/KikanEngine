// Rutas de datos maestros + stock para la consola de oficina.
//   Lectura  (GET)  -> cualquier perfil autenticado (requireAuth).
//   Escritura (ABM) -> perfil con permiso abm.* o administrador (requireAbm).
// La regla vive en el servidor, no en la pantalla. Errores como ForgeError {code,what,why,fix}.
// Stock consolidado = suma del ledger append-only (stock_movements); nunca un numero que se pisa.
import { Router } from 'express';
import { singularize } from '../../domain/rag.js';

// Tipos de ubicacion "de fabrica" (siempre presentes como columnas de stock, incluso sin
// movimientos). El sistema admite tipos NUEVOS (p.ej. "cuarentena", "transito"): crear una
// ubicacion de un tipo nuevo agrega su columna en la vista de Stock. Slug-safe para que el
// tipo sea una clave estable del ledger (location_kind).
const KNOWN_LOCATION_KINDS = ['deposito', 'fabrica', 'reparto'];
const KIND_LABELS = { deposito: 'Deposito', fabrica: 'Fabrica', reparto: 'Reparto' };
const KIND_RE = /^[a-z][a-z0-9_]*$/;
const kindLabel = (k) => KIND_LABELS[k] || (k ? k.charAt(0).toUpperCase() + k.slice(1).replace(/_/g, ' ') : k);

export function buildCatalogRouter(system) {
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

  // --- Guardas locales (con acceso al store para leer permisos del perfil) ---
  const requireAuth = (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: { code: 'E_NO_PROFILE', what: 'Falta el perfil', why: 'Esta consulta exige identificacion.', fix: 'Ingrese con un perfil.' } });
    next();
  };
  const requireAbm = (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: { code: 'E_NO_PROFILE', what: 'Falta el perfil', why: 'El ABM de datos maestros exige identificacion.', fix: 'Ingrese con un perfil con permiso abm.*.' } });
    const prof = store.findOne('profiles', (p) => p.slug === req.user.profile);
    const perms = prof?.permissions_json || [];
    const allowed = req.user.is_admin || perms.some((p) => p === 'abm.*' || p === 'config.*' || String(p).startsWith('abm.'));
    if (!allowed) return res.status(403).json({ error: { code: 'E_NOT_ALLOWED', what: 'Sin permiso para ABM', why: 'El perfil actual no tiene permiso de alta/baja/modificacion de datos maestros.', fix: 'Ingrese con un perfil con permiso abm.* (Administrador).' } });
    next();
  };

  const productView = (p) => ({
    id: p.id, code: p.code, name: p.name, base_uom: p.base_uom,
    is_material: !!p.is_material, is_finished: !!p.is_finished, is_semifinished: !!p.is_semifinished,
    reorder_point: Number(p.reorder_point || 0), photo_url: p.photo_url || null,
    attributes: p.attributes_json || {}, active: p.active !== 0,
  });

  const recipeItems = (recipeId) =>
    store.find('recipe_items', (it) => it.recipe_id === recipeId).map((it) => {
      const c = store.get('products', it.component_product_id);
      return { ...it, component_code: c?.code || null, component_name: c?.name || null };
    });

  // ================= Productos =================
  r.get('/products', requireAuth, (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    let list = store.all('products');
    if (q) list = list.filter((p) => String(p.name || '').toLowerCase().includes(q) || String(p.code || '').toLowerCase().includes(q));
    res.json(list.map(productView));
  });

  r.get('/products/:id', requireAuth, wrap((req, res) => {
    const p = store.get('products', Number(req.params.id));
    if (!p) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Producto inexistente', why: `No hay producto id ${req.params.id}.`, fix: 'Revise /products.' } });
    const presentations = store.find('product_presentations', (x) => x.product_id === p.id);
    const recipe = store.findOne('recipes', (x) => x.output_product_id === p.id);
    res.json({ ...productView(p), presentations, recipe: recipe ? { ...recipe, items: recipeItems(recipe.id) } : null });
  }));

  r.post('/products', requireAbm, wrap((req, res) => {
    const b = req.body || {};
    if (!b.code || !b.name) return res.status(400).json({ error: { code: 'E_VALIDATION', what: 'Falta code o name', why: 'Un producto necesita codigo y nombre.', fix: 'Envie code y name.' } });
    if (store.findOne('products', (p) => p.code === b.code)) return res.status(409).json({ error: { code: 'E_DUPLICATE', what: 'El producto ya existe', why: `Ya hay un producto con code ${b.code}.`, fix: 'Use otro codigo o edite el existente.' } });
    const row = store.insert('products', {
      code: b.code, name: b.name, base_uom: b.base_uom || 'u',
      is_material: b.is_material ? 1 : 0, is_finished: b.is_finished ? 1 : 0, is_semifinished: b.is_semifinished ? 1 : 0,
      reorder_point: Number(b.reorder_point || 0), photo_url: b.photo_url || null,
      attributes_json: b.attributes || {}, active: b.active === false ? 0 : 1, created_at: new Date().toISOString(),
    });
    res.status(201).json(productView(row));
  }));

  r.put('/products/:id', requireAbm, wrap((req, res) => {
    const p = store.get('products', Number(req.params.id));
    if (!p) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Producto inexistente', why: `No hay producto id ${req.params.id}.`, fix: 'Revise /products.' } });
    const b = req.body || {};
    const patch = {};
    for (const k of ['name', 'base_uom', 'photo_url']) if (b[k] !== undefined) patch[k] = b[k];
    for (const k of ['is_material', 'is_finished', 'is_semifinished']) if (b[k] !== undefined) patch[k] = b[k] ? 1 : 0;
    if (b.reorder_point !== undefined) patch.reorder_point = Number(b.reorder_point);
    if (b.active !== undefined) patch.active = b.active ? 1 : 0;
    if (b.attributes !== undefined) patch.attributes_json = b.attributes;
    store.update('products', p.id, patch);
    res.json(productView(store.get('products', p.id)));
  }));

  // ================= Ubicaciones =================
  r.get('/locations', requireAuth, (_req, res) => res.json(store.all('locations')));

  r.post('/locations', requireAbm, wrap((req, res) => {
    const b = req.body || {};
    if (!b.kind || !b.name) return res.status(400).json({ error: { code: 'E_VALIDATION', what: 'Falta kind o name', why: 'Una ubicacion necesita tipo y nombre.', fix: 'Envie kind (deposito|fabrica|reparto u otro tipo nuevo) y name.' } });
    // Se admiten tipos nuevos (crean columna en Stock), pero el tipo debe ser slug-safe:
    // es la clave del ledger (location_kind) y una etiqueta enorme o con simbolos ensuciaria
    // la vista y las agregaciones.
    if (!KIND_RE.test(String(b.kind))) return res.status(400).json({ error: { code: 'E_VALIDATION', what: 'kind invalido', why: 'El tipo debe ser minusculas, numeros y guion bajo, empezando por letra (p.ej. deposito, cuarentena, transito).', fix: 'Use un tipo con ese formato.' } });
    if (store.findOne('locations', (l) => l.kind === b.kind && l.name === b.name)) return res.status(409).json({ error: { code: 'E_DUPLICATE', what: 'La ubicacion ya existe', why: 'Ya hay una ubicacion con ese tipo y nombre.', fix: 'Use otro nombre.' } });
    res.status(201).json(store.insert('locations', { kind: b.kind, name: b.name }));
  }));

  r.put('/locations/:id', requireAbm, wrap((req, res) => {
    const l = store.get('locations', Number(req.params.id));
    if (!l) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Ubicacion inexistente', why: `No hay ubicacion id ${req.params.id}.`, fix: 'Revise /locations.' } });
    const patch = {};
    if (req.body?.name != null) patch.name = req.body.name;
    store.update('locations', l.id, patch);
    res.json(store.get('locations', l.id));
  }));

  // ================= Presentaciones =================
  r.get('/presentations', requireAuth, (req, res) => {
    const pid = req.query.product ? Number(req.query.product) : null;
    let list = store.all('product_presentations');
    if (pid) list = list.filter((x) => x.product_id === pid);
    res.json(list);
  });

  r.post('/presentations', requireAbm, wrap((req, res) => {
    const b = req.body || {};
    if (!b.product_id || !b.level_name) return res.status(400).json({ error: { code: 'E_VALIDATION', what: 'Falta product_id o level_name', why: 'Una presentacion necesita producto y nombre de nivel.', fix: 'Envie product_id y level_name.' } });
    if (!store.get('products', Number(b.product_id))) return res.status(400).json({ error: { code: 'E_VALIDATION', what: 'Producto inexistente', why: 'El product_id no existe.', fix: 'Cree el producto primero.' } });
    if (b.barcode && store.findOne('product_presentations', (x) => x.barcode === b.barcode)) return res.status(409).json({ error: { code: 'E_DUPLICATE', what: 'Codigo de barras duplicado', why: `Ya hay una presentacion con barcode ${b.barcode}.`, fix: 'Use otro codigo de barras.' } });
    const row = store.insert('product_presentations', {
      product_id: Number(b.product_id), parent_id: b.parent_id ? Number(b.parent_id) : null,
      level_name: b.level_name, barcode: b.barcode || null, qty_per_parent: Number(b.qty_per_parent || 1),
      created_at: new Date().toISOString(),
    });
    res.status(201).json(row);
  }));

  r.put('/presentations/:id', requireAbm, wrap((req, res) => {
    const pr = store.get('product_presentations', Number(req.params.id));
    if (!pr) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Presentacion inexistente', why: `No hay presentacion id ${req.params.id}.`, fix: 'Revise /presentations.' } });
    const b = req.body || {};
    const patch = {};
    if (b.level_name != null) patch.level_name = b.level_name;
    if (b.barcode !== undefined) patch.barcode = b.barcode || null;
    if (b.qty_per_parent !== undefined) patch.qty_per_parent = Number(b.qty_per_parent);
    if (b.parent_id !== undefined) patch.parent_id = b.parent_id ? Number(b.parent_id) : null;
    store.update('product_presentations', pr.id, patch);
    res.json(store.get('product_presentations', pr.id));
  }));

  r.delete('/presentations/:id', requireAbm, wrap((req, res) => {
    const pr = store.get('product_presentations', Number(req.params.id));
    if (!pr) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Presentacion inexistente', why: `No hay presentacion id ${req.params.id}.`, fix: 'Revise /presentations.' } });
    store.remove('product_presentations', pr.id);
    res.json({ ok: true, deleted: pr.id });
  }));

  // ================= Clientes (CRM) =================
  // Datos maestros del CRM: la cartera de clientes. Lectura autenticada; ABM con abm.* / admin
  // (mismo candado que productos/ubicaciones). La asignacion a una CARTERA (pool) va por su
  // propia ruta (PUT /admin/attention/customers/:id/pool); aca se administran los datos del
  // cliente. code es la clave unica (como en products).
  const customerView = (c) => ({
    id: c.id, code: c.code, name: c.name, tax_id: c.tax_id || null,
    email: c.email || null, phone: c.phone || null,
    credit_limit: Number(c.credit_limit || 0), channel: c.channel || null,
    pool: c.pool || null, active: c.active !== 0, attributes: c.attributes_json || {},
  });

  r.get('/crm/customers', requireAuth, (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    let list = store.all('crm_customers');
    if (q) list = list.filter((c) => [c.name, c.code, c.email, c.tax_id].some((v) => String(v || '').toLowerCase().includes(q)));
    res.json(list.map(customerView));
  });

  r.post('/crm/customers', requireAbm, wrap((req, res) => {
    const b = req.body || {};
    if (!b.code || !b.name) return res.status(400).json({ error: { code: 'E_VALIDATION', what: 'Falta code o name', why: 'Un cliente necesita codigo y nombre.', fix: 'Envie code y name.' } });
    if (store.findOne('crm_customers', (c) => c.code === b.code)) return res.status(409).json({ error: { code: 'E_DUPLICATE', what: 'El cliente ya existe', why: `Ya hay un cliente con code ${b.code}.`, fix: 'Use otro codigo o edite el existente.' } });
    const row = store.insert('crm_customers', {
      code: b.code, name: b.name, tax_id: b.tax_id || null, email: b.email || null, phone: b.phone || null,
      credit_limit: Number(b.credit_limit || 0), channel: b.channel || null, pool: b.pool || null,
      active: b.active === false ? 0 : 1, attributes_json: b.attributes || {}, created_at: new Date().toISOString(),
    });
    res.status(201).json(customerView(row));
  }));

  r.put('/crm/customers/:id', requireAbm, wrap((req, res) => {
    const c = store.get('crm_customers', Number(req.params.id));
    if (!c) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Cliente inexistente', why: `No hay cliente id ${req.params.id}.`, fix: 'Revise /crm/customers.' } });
    const b = req.body || {};
    const patch = {};
    for (const k of ['name', 'tax_id', 'email', 'phone', 'channel', 'pool']) if (b[k] !== undefined) patch[k] = b[k] || null;
    if (b.credit_limit !== undefined) patch.credit_limit = Number(b.credit_limit);
    if (b.active !== undefined) patch.active = b.active ? 1 : 0;
    if (b.attributes !== undefined) patch.attributes_json = b.attributes;
    store.update('crm_customers', c.id, patch);
    res.json(customerView(store.get('crm_customers', c.id)));
  }));

  // ================= Recetas / BOM =================
  r.get('/recipes', requireAuth, (req, res) => {
    const pid = req.query.product ? Number(req.query.product) : null;
    let recipes = store.all('recipes');
    if (pid) recipes = recipes.filter((x) => x.output_product_id === pid);
    res.json(recipes.map((rec) => {
      const out = store.get('products', rec.output_product_id);
      return { ...rec, output_code: out?.code || null, output_name: out?.name || null, items: recipeItems(rec.id) };
    }));
  });

  r.post('/recipes', requireAbm, wrap((req, res) => {
    const b = req.body || {};
    const out = store.get('products', Number(b.output_product_id));
    if (!out) return res.status(400).json({ error: { code: 'E_VALIDATION', what: 'Producto de salida inexistente', why: 'output_product_id no corresponde a un producto.', fix: 'Cree el producto de salida primero.' } });
    if (store.findOne('recipes', (x) => x.output_product_id === out.id)) return res.status(409).json({ error: { code: 'E_DUPLICATE', what: 'La receta ya existe', why: `El producto ${out.code} ya tiene receta; editela.`, fix: 'Use PUT /recipes/:id.' } });
    const items = Array.isArray(b.items) ? b.items : [];
    for (const it of items) {
      if (!store.get('products', Number(it.component_product_id))) return res.status(400).json({ error: { code: 'E_VALIDATION', what: 'Componente inexistente', why: `El componente id ${it.component_product_id} no existe.`, fix: 'Use componentes del catalogo.' } });
      if (Number(it.component_product_id) === out.id) return res.status(400).json({ error: { code: 'E_RECIPE_CYCLE', what: 'Receta recursiva', why: 'Un producto no puede ser su propio componente.', fix: 'Quite ese componente.' } });
    }
    const recipe = store.insert('recipes', {
      output_product_id: out.id, version: 1, active_version: 1, name: b.name || `Receta ${out.code}`,
      yield_qty: Number(b.yield_qty || 1), status: 'active', created_at: new Date().toISOString(),
    });
    for (const it of items) store.insert('recipe_items', { recipe_id: recipe.id, component_product_id: Number(it.component_product_id), qty: Number(it.qty || 0), uom: it.uom || 'u' });
    res.status(201).json({ ...recipe, items: recipeItems(recipe.id) });
  }));

  r.put('/recipes/:id', requireAbm, wrap((req, res) => {
    const recipe = store.get('recipes', Number(req.params.id));
    if (!recipe) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Receta inexistente', why: `No hay receta id ${req.params.id}.`, fix: 'Revise /recipes.' } });
    const b = req.body || {};
    const patch = {};
    if (b.name != null) patch.name = b.name;
    if (b.yield_qty !== undefined) patch.yield_qty = Number(b.yield_qty);
    if (Object.keys(patch).length) store.update('recipes', recipe.id, patch);
    // Reemplazo total de items cuando se envia el array (edicion de la formula).
    if (Array.isArray(b.items)) {
      for (const it of b.items) {
        if (!store.get('products', Number(it.component_product_id))) return res.status(400).json({ error: { code: 'E_VALIDATION', what: 'Componente inexistente', why: `El componente id ${it.component_product_id} no existe.`, fix: 'Use componentes del catalogo.' } });
        if (Number(it.component_product_id) === recipe.output_product_id) return res.status(400).json({ error: { code: 'E_RECIPE_CYCLE', what: 'Receta recursiva', why: 'Un producto no puede ser su propio componente.', fix: 'Quite ese componente.' } });
      }
      for (const old of store.find('recipe_items', (x) => x.recipe_id === recipe.id)) store.remove('recipe_items', old.id);
      for (const it of b.items) store.insert('recipe_items', { recipe_id: recipe.id, component_product_id: Number(it.component_product_id), qty: Number(it.qty || 0), uom: it.uom || 'u' });
    }
    res.json({ ...store.get('recipes', recipe.id), items: recipeItems(recipe.id) });
  }));

  r.delete('/recipes/:id', requireAbm, wrap((req, res) => {
    const recipe = store.get('recipes', Number(req.params.id));
    if (!recipe) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Receta inexistente', why: `No hay receta id ${req.params.id}.`, fix: 'Revise /recipes.' } });
    for (const it of store.find('recipe_items', (x) => x.recipe_id === recipe.id)) store.remove('recipe_items', it.id);
    store.remove('recipes', recipe.id);
    res.json({ ok: true, deleted: recipe.id });
  }));

  // ================= Resolucion codigo de barras -> producto =================
  // El escaner mobile captura un codigo; esto lo traduce al producto + presentacion +
  // cuantas unidades base representa una lectura de ese nivel (Caja=100, Paquete=10,
  // Frasco=1). Fuente unica para el barrido codigo->producto. Sin match -> 404 claro.
  const baseUnitsFor = (node) => {
    // Unidades base contenidas en UNA unidad de este nivel (multiplica hacia las hojas).
    let factor = 1;
    let cursor = node;
    // La estructura es una cadena lineal (cada nivel tiene un unico hijo); si hubiera
    // ramas, se toma la de mayor contenido para no subestimar el descuento de stock.
    // Guarda anti-ciclo por si un parent_id quedara mal cargado.
    const seen = new Set([cursor.id]);
    for (;;) {
      const kids = store.find('product_presentations', (x) => x.parent_id === cursor.id);
      if (!kids.length) break;
      const child = kids.reduce((a, c) => (Number(c.qty_per_parent || 1) > Number(a.qty_per_parent || 1) ? c : a));
      if (seen.has(child.id)) break;
      seen.add(child.id);
      factor *= Number(child.qty_per_parent || 1);
      cursor = child;
    }
    return factor;
  };

  r.get('/resolve', requireAuth, wrap((req, res) => {
    const barcode = String(req.query.barcode || req.query.code || '').trim();
    if (!barcode) return res.status(400).json({ error: { code: 'E_VALIDATION', what: 'Falta el codigo', why: 'La resolucion necesita un codigo de barras.', fix: 'Envie ?barcode=...' } });
    const pres = store.findOne('product_presentations', (x) => String(x.barcode || '') === barcode);
    if (pres) {
      const p = store.get('products', pres.product_id);
      return res.json({
        barcode, matched: 'presentation',
        product: p ? productView(p) : null,
        presentation: { id: pres.id, level_name: pres.level_name, qty_per_parent: Number(pres.qty_per_parent || 1) },
        base_units_per_scan: baseUnitsFor(pres),
      });
    }
    // Segunda via: algunos insumos se etiquetan por code de producto directamente.
    const byCode = store.findOne('products', (p) => String(p.code || '') === barcode);
    if (byCode) return res.json({ barcode, matched: 'product', product: productView(byCode), presentation: null, base_units_per_scan: 1 });
    return res.status(404).json({ error: { code: 'E_BARCODE_UNKNOWN', what: 'Codigo no reconocido', why: `Ningun producto ni presentacion tiene el codigo ${barcode}.`, fix: 'Cargue el codigo en la presentacion (ABM) o verifique la etiqueta.' } });
  }));

  // ================= Busqueda textual para la consola =================
  // FULLTEXT MariaDB sobre el read-model relacional si esta listo; fallback en memoria.
  // Misma semantica que /api/v1/search pero autenticada por perfil (no por api_key).
  r.get('/search', requireAuth, wrap(async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json({ q, mode: 'empty', results: [] });
    // Pliega el plural del termino (frascos->frasco) para no perder coincidencias: ni el
    // substring en memoria ni FULLTEXT/LIKE de MariaDB stemean el plural ES por si mismos.
    const sing = singularize(q.toLowerCase());
    if (store.relationalReady && typeof store.query === 'function') {
      const rows = await store.query(
        'SELECT id, code, name, base_uom, active, ' +
          'MATCH(name) AGAINST (? IN NATURAL LANGUAGE MODE) AS score ' +
          'FROM products WHERE MATCH(name) AGAINST (? IN NATURAL LANGUAGE MODE) ' +
          'OR name LIKE ? OR code LIKE ? OR name LIKE ? ORDER BY score DESC LIMIT 50',
        [q, q, `%${q}%`, `%${q}%`, `%${sing}%`],
      );
      return res.json({ q, mode: 'fulltext', results: rows });
    }
    const needle = q.toLowerCase();
    const match = (s) => { const v = String(s || '').toLowerCase(); return v.includes(needle) || v.includes(sing); };
    const results = store
      .find('products', (p) => match(p.name) || match(p.code))
      .slice(0, 50)
      .map(productView);
    res.json({ q, mode: 'memory', results });
  }));

  // ================= Stock consolidado (suma del ledger) =================
  // Las COLUMNAS son dinamicas: se derivan de los tipos de ubicacion registrados en la
  // tabla 'locations' (union con los 3 de fabrica y cualquier tipo presente en el ledger).
  // Asi, crear una Ubicacion de un tipo nuevo agrega su columna aca sin tocar codigo.
  // Se conservan los campos deposito/fabrica/reparto por compatibilidad con consumidores
  // previos; los nuevos consumidores leen columns[] + cells{}.
  r.get('/stock', requireAuth, (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const byProdLoc = new Map();
    for (const m of store.all('stock_movements')) {
      const k = `${m.product_id}|${m.location_kind}`;
      byProdLoc.set(k, (byProdLoc.get(k) || 0) + Number(m.qty || 0));
    }
    // Conjunto ordenado de tipos-columna: los 3 de fabrica primero (orden fijo), luego los
    // tipos extra (de locations o del ledger) en orden alfabetico.
    const extra = new Set();
    for (const l of store.all('locations')) if (l.kind && !KNOWN_LOCATION_KINDS.includes(l.kind)) extra.add(l.kind);
    for (const m of store.all('stock_movements')) if (m.location_kind && !KNOWN_LOCATION_KINDS.includes(m.location_kind)) extra.add(m.location_kind);
    const kinds = [...KNOWN_LOCATION_KINDS, ...[...extra].sort()];
    const columns = kinds.map((k) => ({ key: k, label: kindLabel(k) }));

    let products = store.all('products');
    if (q) products = products.filter((p) => String(p.name || '').toLowerCase().includes(q) || String(p.code || '').toLowerCase().includes(q));
    const rows = products.map((p) => {
      const cells = {};
      let total = 0;
      for (const k of kinds) {
        const v = byProdLoc.get(`${p.id}|${k}`) || 0;
        cells[k] = v;
        total += v;
      }
      return {
        product_id: p.id, code: p.code, name: p.name, base_uom: p.base_uom,
        cells,
        // Compatibilidad: campos planos de las 3 ubicaciones de fabrica.
        deposito: cells.deposito || 0, fabrica: cells.fabrica || 0, reparto: cells.reparto || 0,
        total,
        reorder_point: Number(p.reorder_point || 0), below_reorder: total < Number(p.reorder_point || 0),
      };
    });
    res.json({ columns, rows });
  });

  r.get('/stock/:productId/movements', requireAuth, wrap((req, res) => {
    const pid = Number(req.params.productId);
    const p = store.get('products', pid);
    if (!p) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Producto inexistente', why: `No hay producto id ${pid}.`, fix: 'Revise /products.' } });
    const movements = store
      .find('stock_movements', (m) => m.product_id === pid)
      .slice()
      .sort((a, b) => String(b.signed_at || '').localeCompare(String(a.signed_at || '')));
    res.json({ product: { id: p.id, code: p.code, name: p.name, base_uom: p.base_uom }, movements });
  }));

  return r;
}
