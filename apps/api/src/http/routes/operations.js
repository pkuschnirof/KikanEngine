// Rutas de OPERACION para la consola de oficina: exponen como lectura HTTP las
// funciones de dominio que hasta ahora solo vivian como logica pura o dentro del
// motor kawa (planificacion de compras, impacto de cambio de receta), mas vistas
// enriquecidas de la bandeja de aprobaciones y de las tomas de inventario fisico.
//
// Todo es LECTURA autenticada (requireAuth). Las ACCIONES (aprobar, avanzar un
// pipeline, iniciar una toma) reusan los endpoints ya existentes del motor
// (/approvals/:id/decide, /runs) para no duplicar reglas de negocio.
//
// Simetria productor/consumidor (SQ 7): estas rutas leen EXACTAMENTE las mismas
// tablas y usan los mismos helpers de dominio (projectSeasonalDemand,
// suggestPurchases, whereUsed) que ya estan cubiertos por tests => una sola verdad.
import { Router } from 'express';
import { i18n } from '../../catalog/loader.js';
import { projectSeasonalDemand, suggestPurchases } from '../../domain/purchasePlanning.js';
import { whereUsed } from '../../domain/bomImpact.js';

export function buildOperationsRouter(system) {
  const { store, catalog } = system;
  const r = Router();

  const wrap = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      const status = e.httpStatus || 500;
      res.status(status).json({ error: e.toJSON ? e.toJSON() : { code: 'E_INTERNAL', what: e.message } });
    }
  };

  const requireAuth = (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: { code: 'E_NO_PROFILE', what: 'Falta el perfil', why: 'Esta consulta de operacion exige identificacion.', fix: 'Ingrese con un perfil.' } });
    next();
  };

  const productLite = (p) => (p ? { id: p.id, code: p.code, name: p.name, base_uom: p.base_uom } : null);

  // Metadatos de una corrida para dar contexto humano a aprobaciones/tomas.
  const runMeta = (runId) => {
    const run = store.get('pipeline_runs', runId);
    if (!run) return { run_id: runId };
    const def = catalog.pipelines.get(run.pipeline_slug);
    const stage = def?.stages.find((s) => s.slug === run.current_stage) || null;
    return {
      run_id: run.id,
      run_status: run.run_status,
      pipeline_slug: run.pipeline_slug,
      pipeline_name: def ? i18n(def.name_i18n, 'es') : run.pipeline_slug,
      stage_slug: run.current_stage,
      stage_name: stage ? i18n(stage.name_i18n, 'es') : run.current_stage,
      context: run.context || {},
      created_at: run.created_at || null,
    };
  };

  // ================= Planificacion de compras (estacional + tendencia) =================
  // Reusa las funciones puras testeadas. onHand = saldo de deposito (ledger).
  // Parametros configurables por query (cero hardcode; el default preserva neutralidad).
  r.get('/purchase-planning', requireAuth, wrap((req, res) => {
    const now = new Date();
    const targetMonth = req.query.month != null && req.query.month !== '' ? Number(req.query.month) : now.getMonth() + 1;
    const seasonalWeight = req.query.seasonalWeight != null && req.query.seasonalWeight !== '' ? Number(req.query.seasonalWeight) : 0.6;
    const movingWindow = req.query.movingWindow != null && req.query.movingWindow !== '' ? Number(req.query.movingWindow) : 3;
    const safetyStockPct = req.query.safetyBuffer != null && req.query.safetyBuffer !== '' ? Number(req.query.safetyBuffer) : 0.1;

    // Historial: consumption_history -> [{ productId, period:'YYYY-MM', qty }]
    const history = store.all('consumption_history').map((h) => ({
      productId: h.product_id,
      period: `${h.year}-${String(h.month).padStart(2, '0')}`,
      qty: Number(h.qty || 0),
    }));

    const projected = projectSeasonalDemand(history, { targetMonth, movingWindow, seasonalWeight });

    // onHand solo de insumos (materiales); la compra aplica a materias primas.
    const onHand = new Map();
    const materials = store.find('products', (p) => p.is_material);
    for (const p of materials) onHand.set(p.id, store.balance(p.id, 'deposito'));

    // Limitar la proyeccion a materiales (no proyectar terminados).
    const materialProjected = new Map();
    for (const p of materials) if (projected.has(p.id)) materialProjected.set(p.id, projected.get(p.id));

    const suggestions = suggestPurchases(materialProjected, onHand, { safetyStockPct }).map((s) => {
      const p = store.get('products', s.productId);
      return {
        product_id: s.productId,
        code: p?.code || null,
        name: p?.name || null,
        base_uom: p?.base_uom || null,
        reorder_point: Number(p?.reorder_point || 0),
        seasonal: s.seasonal,
        trend: s.trend,
        projected: s.projected,
        on_hand: s.onHand,
        need_with_safety: s.needWithSafety,
        suggested_purchase: s.suggestedPurchase,
      };
    });

    res.json({
      params: { month: targetMonth, seasonal_weight: seasonalWeight, moving_window: movingWindow, safety_buffer: safetyStockPct },
      count: suggestions.length,
      suggestions,
    });
  }));

  // ================= Impacto de cambio de receta =================
  // Dado un producto de salida, que semielaborados/terminados dependen de el en
  // cadena (whereUsed, cycle-safe) y que lotes abiertos lo usan. Es la vista previa
  // que el Encargado de Fabrica ve antes de proponer un cambio.
  r.get('/products/:id/impact', requireAuth, wrap((req, res) => {
    const pid = Number(req.params.id);
    const product = store.get('products', pid);
    if (!product) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Producto inexistente', why: `No hay producto id ${pid}.`, fix: 'Revise /products.' } });

    // edges: productId (salida de una receta) USA componentProductId (cada item).
    const edges = [];
    for (const rec of store.all('recipes')) {
      for (const it of store.find('recipe_items', (x) => x.recipe_id === rec.id)) {
        edges.push({ productId: rec.output_product_id, componentProductId: it.component_product_id });
      }
    }
    const affectedIds = whereUsed(pid, edges);
    const affected = [...affectedIds].map((id) => productLite(store.get('products', id))).filter(Boolean);

    // Lotes abiertos que usan el producto o alguno de los afectados aguas arriba.
    const universe = new Set([pid, ...affectedIds]);
    const openLots = store
      .find('production_lots', (l) => l.status === 'open' && universe.has(l.product_id))
      .map((l) => ({ id: l.id, product: productLite(store.get('products', l.product_id)), status: l.status }));

    const recipe = store.findOne('recipes', (x) => x.output_product_id === pid) || null;
    res.json({
      product: productLite(product),
      recipe: recipe ? { id: recipe.id, version: recipe.version, active_version: recipe.active_version, name: recipe.name } : null,
      affected_count: affected.length,
      affected,
      open_lots: openLots,
    });
  }));

  // ================= Bandeja de aprobaciones (Gerente), enriquecida =================
  // Toma approval_requests + el contexto de su corrida para que el Gerente entienda
  // que esta aprobando (merma, cambio de receta, ajuste de inventario) sin adivinar.
  r.get('/operations/approvals', requireAuth, wrap((req, res) => {
    const status = req.query.status || 'pending';
    const list = store
      .find('approval_requests', (a) => (status === 'all' ? true : a.status === status))
      .map((a) => ({
        id: a.id,
        status: a.status,
        template_slug: a.template_slug || null,
        approvers_profile: a.approvers_profile || 'gerente_planta',
        task_key: a.task_key || null,
        reason: a.reason || null,
        decided_at: a.decided_at || null,
        ...runMeta(a.run_id),
      }))
      .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    res.json({ status, count: list.length, approvals: list });
  }));

  // ================= Tomas de inventario fisico =================
  // Estado de freeze del deposito + corridas del pipeline toma_inventario_fisico con
  // sus tareas y aprobacion pendiente. La accion (iniciar/avanzar/aprobar) va por los
  // endpoints del motor; aca es la vista de gestion de oficina.
  r.get('/operations/inventory', requireAuth, wrap((req, res) => {
    const freeze = store.findOne('warehouse_freezes', (f) => f.location_kind === 'deposito' && f.status === 'frozen') || null;
    const runs = store
      .find('pipeline_runs', (rn) => rn.pipeline_slug === 'toma_inventario_fisico')
      .map((rn) => {
        const tasks = store.find('run_tasks', (t) => t.run_id === rn.id).map((t) => ({ task_key: t.task_key, title: t.title, stage_slug: t.stage_slug, status: t.status }));
        const approval = store.findOne('approval_requests', (a) => a.run_id === rn.id && a.status === 'pending') || null;
        return { ...runMeta(rn.id), tasks, pending_approval: approval ? { id: approval.id, template_slug: approval.template_slug } : null };
      })
      .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    res.json({
      deposito_frozen: !!freeze,
      frozen_since: freeze?.at || null,
      frozen_by_run: freeze?.run_id || null,
      sessions: runs,
      count: runs.length,
    });
  }));

  return r;
}
