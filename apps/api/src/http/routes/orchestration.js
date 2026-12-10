// Rutas de ORQUESTACION + OBSERVABILIDAD (solo administrador).
//   /admin/schedules            -> ABM de agendas cron (dispara kawas/sazanamis)
//   /admin/orchestrator/tick    -> tick manual del reloj (ops / prueba)
//   /admin/config/logging       -> nivel de logging/trazabilidad (get/set en caliente)
//   /admin/config/action-map    -> que ACCION REAL corre cada step de cada kawa
//   /admin/trace/runs/:id       -> traza de ejecucion de una corrida kawa
//   /admin/trace/sazanami[/:id] -> traza de ejecucion de automatizaciones
//
// La regla de acceso vive en el server (requireAdmin), no en la pantalla.
import { Router } from 'express';
import { requireAdmin } from '../middleware/auth.js';
import { i18n } from '../../catalog/loader.js';
import { getLogLevel, setLogLevel, levels, getRetention, setRetention, purgeTrace, traceCounts } from '../../observability/logging.js';
import { debugChannels, setDebugChannel, setDebugChannels } from '../../observability/debug.js';
import { auditConfig } from '../../observability/audit.js';
import { hasAction, getPlugin } from '../../engine/actions/registry.js';

export function buildOrchestrationRouter(system, lang = 'es') {
  const { store, catalog, orchestrator } = system;
  const r = Router();
  r.use(requireAdmin);

  // Auditoria de config de orquestacion/observabilidad (agendas, traza, debug). Sin
  // reindex: no toca el corpus del asistente. Mismo choke-point que el router admin.
  const audit = (req, meta) => auditConfig(system, req, { reindex: false, ...meta });

  const wrap = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      const status = e.httpStatus || 500;
      res.status(status).json({ error: e.toJSON ? e.toJSON() : { code: 'E_INTERNAL', what: e.message } });
    }
  };

  const scheduleView = (s) => ({
    id: s.id, name: s.name, cron_expr: s.cron_expr,
    target_kind: s.target_kind, target_slug: s.target_slug,
    enabled: s.enabled !== false, origin: s.origin || 'user',
    context: s.context_json || {},
    run_count: s.run_count || 0, last_run_at: s.last_run_at || null,
    last_result: s.last_result || null, last_error: s.last_error || null,
  });

  // ---- Agendas (cron) ----
  r.get('/schedules', (_req, res) => {
    res.json(store.all('schedules').map(scheduleView).sort((a, b) => a.id - b.id));
  });

  r.post('/schedules', wrap((req, res) => {
    const s = orchestrator.createSchedule(req.body || {});
    audit(req, { entity: 'schedule', entity_slug: String(s.id), action: 'create', summary: `Agenda creada: ${s.name} (${s.cron_expr} -> ${s.target_kind}:${s.target_slug})` });
    res.status(201).json(scheduleView(s));
  }));

  r.put('/schedules/:id', wrap((req, res) => {
    const s = orchestrator.updateSchedule(req.params.id, req.body || {});
    audit(req, { entity: 'schedule', entity_slug: String(s.id), action: 'update', summary: `Agenda editada: ${s.name}`, detail: Object.keys(req.body || {}) });
    res.json(scheduleView(s));
  }));

  r.delete('/schedules/:id', wrap((req, res) => {
    const out = orchestrator.deleteSchedule(req.params.id);
    audit(req, { entity: 'schedule', entity_slug: String(req.params.id), action: 'delete', summary: `Agenda eliminada: ${req.params.id}` });
    res.json(out);
  }));

  r.post('/schedules/:id/run-now', wrap(async (req, res) => {
    const out = await orchestrator.runScheduleNow(req.params.id);
    res.json({ ok: true, fired: out });
  }));

  // ---- Tick manual del orquestador (ops / prueba) ----
  r.post('/orchestrator/tick', wrap(async (req, res) => {
    // now inyectable para probar disparos sin esperar el reloj real.
    const now = req.body?.now ? new Date(req.body.now) : new Date();
    const out = await orchestrator.tick(now);
    res.json(out);
  }));

  // ---- Nivel de logging / trazabilidad (config PERSISTENTE) ----
  const who = (req) => req.user?.email || req.user?.profile || null;
  const loggingView = () => ({
    level: getLogLevel(), levels: levels(),
    retention: getRetention(), counts: traceCounts(store),
  });

  r.get('/config/logging', (_req, res) => {
    res.json(loggingView());
  });

  r.put('/config/logging', wrap((req, res) => {
    try {
      setLogLevel(req.body?.level, { who: who(req) });
    } catch (e) {
      return res.status(400).json({ error: { code: 'E_VALIDATION', what: 'Nivel invalido', why: e.message, fix: `Use uno de: ${levels().join(', ')}.` } });
    }
    audit(req, { entity: 'logging', entity_slug: 'level', action: 'update', summary: `Nivel de traza -> ${getLogLevel()}` });
    res.json(loggingView());
  }));

  // Retencion de traza: cota de crecimiento (0 = ilimitado). Persiste.
  r.put('/config/trace/retention', wrap((req, res) => {
    setRetention({ max_events: req.body?.max_events, max_days: req.body?.max_days }, { who: who(req) });
    audit(req, { entity: 'trace_retention', entity_slug: null, action: 'update', summary: `Retencion de traza actualizada (max_events=${getRetention().max_events}, max_days=${getRetention().max_days})` });
    res.json(loggingView());
  }));

  // Purga manual: aplica la retencion configurada (o la del body) ahora mismo.
  r.post('/config/trace/purge', wrap((req, res) => {
    const opts = {};
    if (req.body?.max_events !== undefined) opts.max_events = req.body.max_events;
    if (req.body?.max_days !== undefined) opts.max_days = req.body.max_days;
    const result = purgeTrace(store, opts);
    res.json({ ...result, counts: traceCounts(store) });
  }));

  // ---- Depuraciones (canales de debug configurables) ----
  // Cada canal prende traza DEBUG detallada de un subsistema (movimientos, cola, orquestador,
  // sazanami, http) SIN subir el nivel global. Persistente; nace todo OFF (inerte).
  r.get('/config/debug', (_req, res) => {
    res.json(debugChannels());
  });

  // Prende/apaga UN canal. Body { enabled: bool }.
  r.put('/config/debug/:channel', wrap((req, res) => {
    try {
      const view = setDebugChannel(req.params.channel, req.body?.enabled === true, { who: who(req) });
      audit(req, { entity: 'debug_channel', entity_slug: req.params.channel, action: 'toggle', summary: `Depuracion ${req.body?.enabled === true ? 'ON' : 'OFF'}: canal ${req.params.channel}` });
      res.json(view);
    } catch (e) {
      res.status(400).json({ error: { code: 'E_VALIDATION', what: 'Canal invalido', why: e.message, fix: 'Use un canal listado en GET /admin/config/debug.' } });
    }
  }));

  // Patch de varios canales de una. Body { channels: { <canal>: bool, ... } }.
  r.put('/config/debug', wrap((req, res) => {
    const view = setDebugChannels(req.body?.channels || {}, { who: who(req) });
    audit(req, { entity: 'debug_channel', entity_slug: null, action: 'update', summary: `Depuracion: canales actualizados (${Object.keys(req.body?.channels || {}).join(', ') || 'ninguno'})` });
    res.json(view);
  }));

  // ---- Mapa de acciones reales por step de cada kawa ----
  // Muestra, para cada etapa: sus tareas (humano/automatico + verbo mobile) y las
  // workflow_actions que corren (accion real: plugin/condition/aprobacion/notify),
  // marcando si el handler esta REGISTRADO (para cazar un step "muerto").
  r.get('/config/action-map', (_req, res) => {
    const actionInfo = (wa) => {
      const cfg = wa.config_json || {};
      const type = wa.action_type;
      const plugin = type === 'plugin' ? (cfg.plugin || wa.plugin_slug || null) : null;
      let registered = hasAction(type);
      if (type === 'plugin') registered = registered && !!(plugin && getPlugin(plugin));
      return {
        event: wa.event, action_type: type, plugin,
        execution_order: wa.execution_order || 0,
        assign_mode: wa.assign_mode || 'automatic',
        // resumen humano de lo que hace
        does: describeAction(type, plugin, cfg),
        registered,
      };
    };
    const map = [...catalog.pipelines.values()].map((p) => ({
      slug: p.slug,
      name: i18n(p.name_i18n, lang),
      stages: (p.stages || []).sort((a, b) => a.sort_order - b.sort_order).map((st) => ({
        slug: st.slug,
        name: i18n(st.name_i18n, lang),
        tasks: (p.tasks || []).filter((t) => t.stage_slug === st.slug).map((t) => ({
          key: t.key, name: i18n(t.name_i18n, lang),
          assign_mode: t.assign_mode || 'user',
          mobile_action_type: t.mobile_action_type || null,
          guards: t.guards || [],
        })),
        actions: (p.workflow_actions || []).filter((wa) => wa.phase_key === st.slug).map(actionInfo),
      })),
      unregistered: (p.workflow_actions || []).map(actionInfo).filter((a) => !a.registered).length,
    }));
    res.json({ pipelines: map });
  });

  // ---- Seccion Sistema: monitoreo de componentes + control + logs ----
  // Estado REAL de los componentes del sistema. Los que corren EN PROCESO (API,
  // orquestador, motores kawa/sazanami) se monitorean y (el orquestador) se controla
  // de verdad. La base y la consola web se MONITOREAN (health); prender/apagar a nivel
  // sistema operativo es de la capa de despliegue (Docker / Google Cloud), no de un click.
  r.get('/system/status', wrap(async (req, res) => {
    const mem = process.memoryUsage();
    const isMysql = typeof store.query === 'function';
    let dbUp = !isMysql; // en memoria: siempre "up" (no hay base externa)
    let dbDetail = isMysql ? 'MariaDB (write-through)' : 'En memoria (demo)';
    if (isMysql) {
      try { await store.query('SELECT 1'); dbUp = true; }
      catch (e) { dbUp = false; dbDetail = 'MariaDB no responde: ' + e.message; }
    }
    const components = [
      {
        key: 'api', name: 'API (motor)', kind: 'in_process', controllable: false,
        up: true,
        detail: `Node ${process.version} | pid ${process.pid} | uptime ${Math.round(process.uptime())}s | rss ${Math.round(mem.rss / 1048576)}MB`,
      },
      {
        key: 'orchestrator', name: 'Orquestador (reloj)', kind: 'in_process', controllable: true,
        up: orchestrator.running(),
        detail: orchestrator.running()
          ? `Activo | tick cada ${Math.round((orchestrator.status().interval_ms || 0) / 1000)}s | agendas ${orchestrator.status().schedules_enabled}/${orchestrator.status().schedules}`
          : 'Detenido (las agendas no disparan)',
      },
      {
        key: 'database', name: 'Base de datos', kind: 'external', controllable: false,
        up: dbUp, detail: dbDetail + (isMysql ? (store.relationalReady ? ' | read-model relacional listo' : ' | read-model no proyectado') : ''),
      },
      {
        key: 'catalog', name: 'Catalogo declarativo', kind: 'in_process', controllable: false,
        up: catalog.pipelines.size > 0,
        detail: `${catalog.pipelines.size} kawas | ${catalog.sazanami.size} sazanamis | ${catalog.actions.size} acciones`,
      },
    ];
    res.json({ at: new Date().toISOString(), components, log: traceCounts(store) });
  }));

  // Prende/apaga el orquestador (reloj) EN CALIENTE. Es un componente en-proceso, asi
  // que el control es real y seguro: apagarlo detiene las agendas cron; prenderlo las
  // reanuda. No toca corridas ni datos.
  r.post('/system/orchestrator/:cmd', wrap((req, res) => {
    const cmd = req.params.cmd;
    if (cmd === 'start') {
      orchestrator.start(Number(process.env.ORCHESTRATOR_TICK_MS || 60000));
    } else if (cmd === 'stop') {
      orchestrator.stop();
    } else {
      return res.status(400).json({ error: { code: 'E_VALIDATION', what: 'Comando invalido', why: `"${cmd}" no es start ni stop.`, fix: 'Use start o stop.' } });
    }
    res.json({ ok: true, orchestrator: orchestrator.status() });
  }));

  // Logs del sistema: la traza de ejecucion (run_events) con BUSCADOR y TAIL. Filtra por
  // texto (kind/level/run/data) y por nivel; devuelve los mas recientes primero (tail N).
  r.get('/system/logs', (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const levelFilter = String(req.query.level || '').trim().toLowerCase();
    const tail = Math.min(1000, Math.max(1, Number(req.query.tail || 200)));
    let events = store.all('run_events');
    if (levelFilter) events = events.filter((e) => String(e.level || '').toLowerCase() === levelFilter);
    if (q) {
      events = events.filter((e) => {
        const hay = `${e.kind || ''} ${e.level || ''} ${e.run_id ?? ''} ${JSON.stringify(e.data || {})}`.toLowerCase();
        return hay.includes(q);
      });
    }
    const total = events.length;
    const rows = events
      .slice()
      .sort((a, b) => String(b.at).localeCompare(String(a.at)))
      .slice(0, tail)
      .map((e) => ({ id: e.id, at: e.at, level: e.level, kind: e.kind, run_id: e.run_id ?? null, data: e.data || {} }));
    res.json({ total, shown: rows.length, tail, q: req.query.q || '', level: levelFilter || null, rows });
  });

  // ---- Traza de una corrida kawa ----
  r.get('/trace/runs/:id', wrap((req, res) => {
    const id = Number(req.params.id);
    const run = store.get('pipeline_runs', id);
    if (!run) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Corrida inexistente', why: `No hay pipeline_run ${id}.`, fix: 'Revise /runs.' } });
    const events = store.find('run_events', (e) => e.run_id === id)
      .sort((a, b) => String(a.at).localeCompare(String(b.at)));
    const actions = store.find('workflow_execution_log', (e) => e.run_id === id)
      .sort((a, b) => String(a.at).localeCompare(String(b.at)));
    const tasks = store.find('run_tasks', (t) => t.run_id === id)
      .map((t) => ({ task_key: t.task_key, stage_slug: t.stage_slug, status: t.status, completed_by: t.completed_by, completed_at: t.completed_at }));
    res.json({
      run: { id: run.id, pipeline_slug: run.pipeline_slug, current_stage: run.current_stage, run_status: run.run_status },
      log_level: getLogLevel(),
      events, actions, tasks,
    });
  }));

  // ---- Traza de automatizaciones (sazanami) ----
  r.get('/trace/sazanami', (req, res) => {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));
    const runs = store.all('sazanami_runs')
      .sort((a, b) => String(b.triggered_at).localeCompare(String(a.triggered_at)))
      .slice(0, limit)
      .map((s) => ({
        id: s.id, recipe_slug: s.recipe_slug, status: s.status,
        triggered_at: s.triggered_at, duration_ms: s.duration_ms || null,
        steps: Array.isArray(s.steps) ? s.steps.length : 0,
      }));
    res.json({ count: runs.length, runs });
  });

  r.get('/trace/sazanami/:id', wrap((req, res) => {
    const s = store.get('sazanami_runs', Number(req.params.id));
    if (!s) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Corrida sazanami inexistente', why: `No hay sazanami_run ${req.params.id}.`, fix: 'Revise /admin/trace/sazanami.' } });
    res.json(s);
  }));

  return r;
}

// Resumen humano de lo que hace una accion (para la consola).
function describeAction(type, plugin, cfg) {
  if (type === 'plugin') {
    const map = {
      transfer_stock_w2w: 'Transfiere stock entre ubicaciones',
      receive_goods: 'Ingresa mercaderia (asiento firmado)',
      adjust_stock: 'Ajusta stock por conteo/merma (asiento firmado)',
      scrap_record: 'Asienta desperdicio/merma contra el lote',
      warehouse_freeze: 'Congela ingresos/egresos de una ubicacion',
      warehouse_unfreeze: 'Descongela la ubicacion',
      activate_recipe_version: 'Activa la version nueva de la receta',
      bom_impact: 'Calcula impacto en cadena del cambio de receta',
      purchase_planning: 'Proyecta compras (estacional + tendencia)',
      inventory_snapshot: 'Recalcula la foto de inventario',
      reorder_check: 'Detecta productos bajo el punto de reorden',
    };
    return map[plugin] || `Plugin de dominio: ${plugin || 'desconocido'}`;
  }
  if (type === 'condition') return `Ramifica: si (${cfg.if || '?'}) avanza a ${cfg.then_advance_to || '?'}`;
  if (type === 'slack_approval') return `Pide aprobacion a ${cfg.approvers_profile || 'gerente_planta'}`;
  if (type === 'slack_notify' || type === 'notify' || type === 'email_send') return 'Registra una notificacion';
  if (type === 'invoke_sazanami') return `Dispara la automatizacion ${cfg.slug || '?'}`;
  return type;
}
