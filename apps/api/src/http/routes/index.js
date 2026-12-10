// Rutas HTTP que exponen el motor kawa/sazanami. Todas devuelven JSON.
// Los errores de dominio se serializan como { error: {code, what, why, fix} }.
import { Router } from 'express';
import { i18n, moduleView } from '../../catalog/loader.js';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAdminRouter } from './admin.js';
import { buildOrchestrationRouter } from './orchestration.js';
import { buildCatalogRouter } from './catalog.js';
import { buildOperationsRouter } from './operations.js';
import { buildPricesRouter } from './prices.js';
import { buildViewsRouter } from './views.js';
import { buildAttentionRouter, buildAttentionAdminRouter } from './attention.js';
import { buildCampaignsRouter } from './campaigns.js';
import { queryRag, reindexRag } from '../../domain/rag.js';
import { workItemView, surfaceMatches, kawaSurface, actorIdentity, actorMatchesItem, claimState, formDescriptor } from '../../engine/workQueue.js';
import { getApprovalView, resolveApprovalView } from '../../engine/approval_views/index.js';
import { getReviewView, resolveReviewView } from '../../engine/review_views/index.js';
import { buildCapabilityCatalog, domainOf } from '../../config/capabilities.js';
import { visibleForScope, effectiveScope, domainsView } from '../../config/domains.js';
import { instanceDescriptor, instanceCapabilities } from '../../config/instance.js';
import { vocabularyOverrides } from '../../config/vocabulary.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

export function buildRouter(system, lang = 'es') {
  const { catalog, kawa, sazanami, store } = system;
  const r = Router();

  // Quien soy (perfil + si es administrador). La consola usa esto para armar el menu.
  r.get('/me', (req, res) => res.json(req.user || { profile: null, is_admin: false }));

  // Perfil de instancia (descriptor PUBLICO, sin secretos) para la consola INTERNA. Es la
  // misma info que /api/v1/instance (api_key), aca accesible al perfil autenticado para que
  // Sistema muestre cliente/vertical/entorno/modulos del despliegue. Read-only (el perfil es
  // inmutable por despliegue: se cambia por env/config, no desde la pantalla).
  r.get('/instance', (req, res) => {
    if (!system.instance) return res.status(503).json({ error: { code: 'E_NO_INSTANCE', what: 'Instancia sin perfil', why: 'El servicio no resolvio un perfil de instancia.', fix: 'Configure INSTANCE_PROFILE o INSTANCE_PROFILE_PATH y reinicie.' } });
    res.json({ ...instanceDescriptor(system.instance), capabilities: instanceCapabilities(system.instance) });
  });

  // Capabilities + visibilidad de dominios del perfil ACTUAL: lo consume la consola (y el
  // celular) para GATEAR el menu y las operaciones. Devuelve:
  //  - capabilities.configured/map: la matriz del perfil (mapa vacio => usar defaults).
  //  - domains: que dominios/subdominios estan visibles (config del admin, global).
  //  - catalog: definicion de la matriz (para que el cliente sepa las superficies de cada item).
  //  - vocabulary: overrides de terminologia (ej Cliente->Afiliado) que el i18n del cliente
  //    aplica sobre el catalogo de idioma. Ver config/vocabulary.js.
  // Accesible a cualquier perfil autenticado (no exige admin: cada uno arma SU menu).
  r.get('/me/capabilities', (req, res) => {
    const slug = req.user?.profile || null;
    const prof = slug ? store.findOne('profiles', (p) => p.slug === slug) : null;
    const map = (prof && prof.capabilities_json) || {};
    res.json({
      profile: slug,
      is_admin: !!req.user?.is_admin,
      capabilities: { configured: Object.keys(map).length > 0, map },
      domains: domainsView(),
      catalog: buildCapabilityCatalog(catalog, kawaSurface, lang),
      vocabulary: vocabularyOverrides(),
    });
  });

  // Orquestador de Campanas (CRM): ABM de campanas cron + documentos por funcion. Acceso admin O
  // perfiles COMERCIALES (su guard se acota a /campaigns). Se monta ANTES del router de config
  // porque este ultimo aplica requireAdmin a TODO /admin: si campanas quedara detras, un perfil
  // comercial recibiria 403 (E_NOT_ADMIN) antes de alcanzar su propia ruta.
  r.use('/admin', buildCampaignsRouter(system));
  // Consola de configuracion (solo administrador; el guard vive dentro del router).
  r.use('/admin', buildAdminRouter(system, lang));
  // Orquestacion + observabilidad (agendas cron, tick, traza, nivel de logging, mapa de acciones).
  r.use('/admin', buildOrchestrationRouter(system, lang));
  // Mesa de Atencion: config + estado (solo admin). La bandeja HITL + inbound van sin /admin.
  r.use('/admin', buildAttentionAdminRouter(system));

  // Mesa de Atencion omnicanal: inbound (ingesta) + bandeja HITL de agente (perfil autenticado).
  r.use('/', buildAttentionRouter(system));

  // Datos maestros + stock para la consola de oficina (lectura autenticada; ABM con permiso).
  r.use('/', buildCatalogRouter(system));

  // Pantallas de operacion (compras, impacto de receta, aprobaciones, inventario fisico).
  r.use('/', buildOperationsRouter(system));

  // Listas de precio multiversion (datos maestros: ABM + resolucion por producto/presentacion).
  r.use('/', buildPricesRouter(system));

  // Vistas generativas (ERP/CRM): juntan 1+ tablas en una grilla consultable; se auto-registran
  // como funcionalidad de subdominio. ABM admin + lectura/ejecucion autenticada. Orquestable.
  r.use('/', buildViewsRouter(system, lang));

  const wrap = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      const status = e.httpStatus || 500;
      res.status(status).json({ error: e.toJSON ? e.toJSON() : { code: 'E_INTERNAL', what: e.message } });
    }
  };

  r.get('/health', (_req, res) => res.json({ ok: true, service: 'yujin-erp-api', pipelines: catalog.pipelines.size, sazanami: catalog.sazanami.size, actions: catalog.actions.size }));

  r.get('/catalog', (_req, res) => {
    // Filtro por VISIBILIDAD de dominio/subdominio (config del admin). Un kawa/sazanami cuyo
    // dominio (erp/crm) o subdominio (module) esta deshabilitado NO se ofrece en Operaciones
    // ni en el Tablero. Default: todo visible (no oculta nada sin configurar). Ver config/domains.js.
    res.json({
      pipelines: [...catalog.pipelines.values()]
        .filter((p) => visibleForScope('kawa', p.slug, domainOf(p), p.module))
        .map((p) => {
          // Dominio/modulo EFECTIVOS: la asignacion del admin overridea el estatico del def.
          const sc = effectiveScope('kawa', p.slug, domainOf(p), p.module || null);
          return {
          slug: p.slug, name: i18n(p.name_i18n, lang), description: i18n(p.description_i18n, lang),
          icon: p.icon, kanji: p.kanji, surface: kawaSurface(p),
          // module: area funcional del kawa (Stock / Fabricacion / Sistema). Alimenta el
          // filtro por burbujas de Operaciones y las secciones del arbol de navegacion.
          module: sc.module, module_view: moduleView(sc.module, lang), domain: sc.domain,
          // launch: metadata de arranque (que hay que elegir ANTES de instanciar la corrida).
          // Ej: cambio_receta requiere elegir el producto y abre el editor de recetas.
          launch: p.launch || null,
          stages: p.stages.map((s) => ({ slug: s.slug, name: i18n(s.name_i18n, lang), color: s.color, type: s.stage_type, order: s.sort_order })),
          };
        }),
      sazanami: [...catalog.sazanami.values()]
        .filter((s) => visibleForScope('sazanami', s.slug, domainOf(s), s.module))
        .map((s) => {
          const sc = effectiveScope('sazanami', s.slug, domainOf(s), s.module || null);
          return { slug: s.slug, name: i18n(s.name_i18n, lang), trigger: s.trigger_type, surface: s.surface || 'server', module: sc.module, domain: sc.domain };
        }),
      actions_count: catalog.actions.size,
    });
  });

  r.get('/pipelines/:slug', wrap((req, res) => {
    const p = catalog.pipelines.get(req.params.slug);
    if (!p) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Pipeline inexistente' } });
    res.json(p);
  }));

  r.post('/runs', wrap(async (req, res) => {
    const { pipeline_slug, context } = req.body || {};
    const run = await kawa.startRun(pipeline_slug, { context: context || {}, user: req.user });
    res.status(201).json(run);
  }));

  r.get('/runs', (req, res) => {
    const runs = store.all('pipeline_runs').filter((rn) => !req.query.pipeline || rn.pipeline_slug === req.query.pipeline);
    res.json(runs);
  });

  r.get('/runs/:id', wrap((req, res) => {
    const run = store.get('pipeline_runs', Number(req.params.id));
    if (!run) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Corrida inexistente' } });
    const tasks = store.find('run_tasks', (t) => t.run_id === run.id);
    // Errores de ejecucion de la corrida, para el drilldown del Tablero ("stuck con error" ->
    // detalle real, no solo el chip). Dos canales del motor: una accion que LANZA con
    // continue_on_error=false deja un run_events kind 'action_error'; una accion que devuelve
    // out.ok===false (plugin no registrado, continue_on_error=true) deja un workflow_execution_log
    // status 'error'. Unimos ambos y ordenamos por tiempo. Vacio = la corrida no tuvo errores.
    const errors = [
      ...store.find('run_events', (e) => e.run_id === run.id && e.kind === 'action_error')
        .map((e) => ({ source: 'event', action_type: e.data?.action_type || null, error: e.data?.error || 'error', at: e.at || null })),
      ...store.find('workflow_execution_log', (l) => l.run_id === run.id && l.status === 'error')
        .map((l) => ({ source: 'exec', action_type: l.action_type || null, event: l.event || null, error: (l.out && (l.out.error || l.out.note)) || 'error', at: l.at || null })),
    ].sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));
    res.json({ ...run, tasks, errors });
  }));

  r.post('/runs/:id/tasks/:key/complete', wrap(async (req, res) => {
    const out = await kawa.completeTask(Number(req.params.id), req.params.key, {
      user: req.user, result: req.body?.result || {}, idempotencyKey: req.header('x-idempotency-key') || null,
    });
    res.json(out);
  }));

  r.post('/approvals/:id/decide', wrap(async (req, res) => {
    const run = await kawa.decideApproval(Number(req.params.id), { decision: req.body?.decision, user: req.user, reason: req.body?.reason || null });
    res.json(run);
  }));

  r.get('/approvals', (req, res) => {
    res.json(store.find('approval_requests', (a) => (req.query.status ? a.status === req.query.status : true)));
  });

  // Contexto de decision de una aprobacion: corre el plugin de VISTA que la tarea declara
  // (approval_view; drop-in en engine/approval_views) y devuelve BLOQUES estructurados que el
  // modal renderiza. Asi el que aprueba ve la info necesaria (ej receta: vigente vs propuesta +
  // motivo + impacto) sin salir del modal. Configurable y agnostico: la vista es un plugin.
  r.get('/approvals/:id/context', wrap((req, res) => {
    const a = store.get('approval_requests', Number(req.params.id));
    if (!a) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Aprobacion inexistente', why: `No hay approval_request ${req.params.id}.`, fix: 'Refresque la bandeja.' } });
    const run = store.get('pipeline_runs', a.run_id) || null;
    const viewSlug = resolveApprovalView(a);
    const view = getApprovalView(viewSlug) || getApprovalView('default');
    let data;
    try {
      data = view.build(a, { store, run, catalog });
    } catch (e) {
      // Una vista que falla no debe romper la decision: caemos a la generica.
      const fb = getApprovalView('default');
      data = fb ? fb.build(a, { store, run, catalog }) : { title: 'Aprobacion', summary: '', blocks: [{ type: 'note', text: 'No se pudo armar el detalle: ' + e.message }] };
    }
    res.json({ approval_id: a.id, approval_view: view ? view.slug : 'default', ...runMeta(a.run_id), ...data });
  }));

  // --- Cola de trabajo: lo que UNA persona (por perfil) tiene pendiente. ---
  // La cola es UNICA y compartida por celular y consola. Lee la work_queue que el motor
  // llena via el plugin enqueue_task, mas las aprobaciones que le tocan. No inventa estado.
  const runMeta = (runId) => {
    const run = store.get('pipeline_runs', runId);
    if (!run) return { run_id: runId };
    const p = catalog.pipelines.get(run.pipeline_slug);
    const stage = p?.stages.find((s) => s.slug === run.current_stage);
    return {
      run_id: run.id,
      pipeline_slug: run.pipeline_slug,
      pipeline_name: p ? i18n(p.name_i18n, lang) : run.pipeline_slug,
      stage_slug: run.current_stage,
      stage_name: stage ? i18n(stage.name_i18n, lang) : run.current_stage,
    };
  };

  // Re-deriva el descriptor de form de un item desde la definicion VIVA de su kawa. Un item
  // ya encolado refleja asi la CONFIG ACTUAL de su tarea (exec_view / validator / fields /
  // required_fields), no la que tenia al materializarse. Dos efectos, ambos buscados:
  //  - AUTO-SANA items viejos: un step materializado por una version anterior (form sin
  //    exec_view) abre igual la pantalla EXACTA que la tarea declara hoy -> se acabo el
  //    "modal generico para avanzar" sobre corridas viejas (bug de la corrida 11).
  //  - VIVO Y CONFIGURABLE: cambiar exec_view/validator/campos de una tarea en el disenador
  //    impacta al instante a las corridas en curso, sin re-materializar.
  // El form persistido queda como cache/traza; la verdad es la definicion. Si el kawa o la
  // tarea ya no existen (borrados), cae al form guardado (no rompe items huerfanos).
  const freshForm = (w) => {
    const def = w.kawa_slug ? catalog.pipelines.get(w.kawa_slug) : null;
    if (!def) return w.form || {};
    const tdef = (def.tasks || []).find((t) => (t.key || `${t.stage_slug}_${t.sort_order}`) === w.task_key);
    if (!tdef) return w.form || {};
    return formDescriptor(tdef, { i18n, lang });
  };
  // Proyecta una fila work_queue a la forma que consume el frontend, con el form re-derivado
  // de la definicion viva (self-healing). Fuente unica para /me/worklist, la cola global y el
  // claim/complete -> simetria productor/consumidor (SQ 7).
  const projectItem = (w) => {
    const v = workItemView(w, runMeta);
    v.form = freshForm(w);
    if (v.form && v.form.kind) v.kind = v.form.kind;
    return v;
  };

  // Detalle de REVISION de un step (exec_view 'review'): corre el plugin de vista que la tarea
  // declara (review_view; drop-in en engine/review_views) y devuelve BLOQUES estructurados que la
  // Cola renderiza de solo lectura. Mismo contrato que /approvals/:id/context, pero para un step
  // manual de revision. Configurable y agnostico: la vista es un plugin.
  r.get('/worklist/:id/review', wrap((req, res) => {
    const w = store.get('work_queue', Number(req.params.id));
    if (!w) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Item de cola inexistente', why: `No hay work_queue ${req.params.id}.`, fix: 'Refresque la cola.' } });
    const def = w.kawa_slug ? catalog.pipelines.get(w.kawa_slug) : null;
    const tdef = def ? (def.tasks || []).find((t) => (t.key || `${t.stage_slug}_${t.sort_order}`) === w.task_key) : null;
    const run = store.get('pipeline_runs', w.run_id) || null;
    const viewSlug = resolveReviewView(tdef || {});
    const view = getReviewView(viewSlug) || getReviewView('default');
    let data;
    try {
      data = view.build(tdef || {}, { store, run, catalog });
    } catch (e) {
      const fb = getReviewView('default');
      data = fb ? fb.build(tdef || {}, { store, run, catalog }) : { title: 'Revisar', summary: '', blocks: [{ type: 'note', text: 'No se pudo armar el detalle: ' + e.message }] };
    }
    res.json({ work_id: w.id, review_view: view ? view.slug : 'default', ...runMeta(w.run_id), ...data });
  }));

  // Steps manuales visibles para el ACTOR (usuario + perfil), filtrados a una superficie.
  // origin='task'. Un item RESERVADO a un usuario individual solo lo ve esa persona; los de
  // POOL los ve todo el grupo del perfil. Misma regla que gobierna el claim (actorMatchesItem)
  // -> una sola verdad: no hay forma de ver en la cola algo que no podrias tomar.
  const tasksForActor = (actor, surface) =>
    store.find('work_queue', (w) => w.origin === 'task' && w.status === 'pending'
      && surfaceMatches(w.surface, surface)
      && actorMatchesItem(actor, w));

  // Aprobaciones pendientes que decide el perfil (superficie 'any': escritorio y celular).
  const approvalsForProfile = (profile) =>
    store.find('approval_requests', (a) => a.status === 'pending' && (a.approvers_profile || 'gerente_planta') === profile);

  // Bandeja mobile: la misma cola, filtrada a la superficie del celular. Shape estable
  // { profile, intents, approvals } para la app movil.
  r.get('/mobile/inbox', (req, res) => {
    const profile = req.user?.profile || req.query.profile || null;
    if (!profile) return res.status(401).json({ error: { code: 'E_NO_PROFILE', what: 'Falta el perfil', why: 'La bandeja mobile es por perfil.', fix: 'Envie x-profile.' } });
    const intents = tasksForActor(req.user || { profile }, 'mobile')
      .map((w) => { const form = freshForm(w); return { id: w.id, task_key: w.task_key, action_type: form.action_type || w.action_type, config: form, assigned_user: w.assigned_user ?? null, assigned_user_label: w.assigned_user_label || null, claimed_by: w.claimed_by ?? null, claimed_by_label: w.claimed_by_label || null, ...runMeta(w.run_id) }; });
    const approvals = approvalsForProfile(profile)
      .map((a) => ({ id: a.id, task_key: a.task_key, template_slug: a.template_slug, ...runMeta(a.run_id) }));
    res.json({ profile, intents, approvals });
  });

  // Cola de trabajo UNIFICADA del perfil (compartida por escritorio y celular).
  // ?surface=mobile|desktop|any filtra por dispositivo. Une steps manuales (work_queue) +
  // aprobaciones que le tocan, en una sola lista ordenada por creacion.
  // Item de aprobacion proyectado a la forma de la cola (para reusar en mine y all).
  const approvalItem = (a, ownerProfile) => ({
    id: a.id, origin: 'approval', kind: 'approval', surface: 'any',
    task_key: a.task_key || null, action_type: 'request_approval',
    title: `Aprobar: ${a.template_slug || 'solicitud'}`, template_slug: a.template_slug || null,
    approval_view: resolveApprovalView(a),
    assigned_profile: ownerProfile, status: 'pending', created_at: a.created_at || null, ...runMeta(a.run_id),
  });

  // Cola GLOBAL (todos los grupos/perfiles y sus usuarios). Solo administrador: le da la
  // vista transversal que un operativo no tiene. Agrupa por perfil responsable; para cada
  // grupo lista sus usuarios (via user_profiles) y los items pendientes (steps + aprobaciones).
  const globalWorklist = (surface) => {
    const allTasks = store.find('work_queue', (w) => w.origin === 'task' && w.status === 'pending' && surfaceMatches(w.surface, surface));
    const allApprovals = surfaceMatches('any', surface)
      ? store.find('approval_requests', (a) => a.status === 'pending')
      : [];
    // Perfiles del sistema + cualquier perfil que aparezca en un item pero no este en la tabla.
    const profileRows = store.all('profiles');
    const known = new Map(profileRows.map((p) => [p.slug, p.name || p.slug]));
    const slugs = new Set(profileRows.map((p) => p.slug));
    for (const w of allTasks) if (w.assigned_profile) slugs.add(w.assigned_profile);
    for (const a of allApprovals) slugs.add(a.approvers_profile || 'gerente_planta');

    const usersOf = (slug) => {
      const prof = profileRows.find((p) => p.slug === slug);
      if (!prof) return [];
      return store
        .find('user_profiles', (up) => up.profile_id === prof.id)
        .map((up) => store.get('users', up.user_id))
        .filter(Boolean)
        .map((u) => ({ id: u.id, username: u.username, full_name: u.full_name || null }));
    };

    const groups = [...slugs].sort().map((slug) => {
      const tasks = allTasks
        .filter((w) => (w.assigned_profile || null) === slug)
        .map(projectItem);
      const approvals = allApprovals
        .filter((a) => (a.approvers_profile || 'gerente_planta') === slug)
        .map((a) => approvalItem(a, slug));
      const items = [...tasks, ...approvals].sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
      return { profile: slug, profile_name: known.get(slug) || slug, users: usersOf(slug), count: items.length, items };
    });

    // Items huerfanos: steps sin perfil asignado (assigned_profile null) -> grupo "sin asignar".
    const orphanTasks = allTasks.filter((w) => !w.assigned_profile).map(projectItem);
    if (orphanTasks.length) {
      groups.push({ profile: null, profile_name: 'Sin asignar', users: [], count: orphanTasks.length, items: orphanTasks });
    }
    const total = groups.reduce((n, g) => n + g.count, 0);
    return { scope: 'all', surface, total, groups: groups.filter((g) => g.count > 0 || slugs.has(g.profile)) };
  };

  r.get('/me/worklist', (req, res) => {
    const profile = req.user?.profile || req.query.profile || null;
    if (!profile) return res.status(401).json({ error: { code: 'E_NO_PROFILE', what: 'Falta el perfil', why: 'La cola de trabajo es por perfil.', fix: 'Ingrese con un perfil.' } });
    const surface = req.query.surface || 'any';

    // scope=all: cola de TODOS los grupos y usuarios (solo administrador).
    if (req.query.scope === 'all') {
      if (!req.user?.is_admin) {
        return res.status(403).json({ error: { code: 'E_NOT_ADMIN', what: 'Sin permiso', why: 'Ver la cola de todos los grupos exige administrador.', fix: 'Ingrese con el perfil Administrador.' } });
      }
      return res.json(globalWorklist(surface));
    }

    const tasks = tasksForActor(req.user || { profile }, surface).map(projectItem);
    const approvals = surfaceMatches('any', surface)
      ? approvalsForProfile(profile).map((a) => approvalItem(a, profile))
      : [];
    const items = [...tasks, ...approvals].sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    res.json({ profile, surface, count: items.length, items });
  });

  // ForgeError 403 cuando el actor no es resolutor del item: distingue POOL por perfil
  // vs tarea RESERVADA a un usuario, para que el mensaje sea accionable en cada caso.
  const notResolver = (item) => ({
    error: item.assigned_user != null
      ? { code: 'E_NOT_RESOLVER', what: 'Tarea reservada a otra persona', why: `Esta tarea esta asignada a ${item.assigned_user_label || 'otro usuario'}.`, fix: 'Solo la persona asignada puede tomarla o completarla.' }
      : { code: 'E_NOT_RESOLVER', what: 'No sos resolutor de esta tarea', why: `La tarea es del perfil ${item.assigned_profile}, no del tuyo.`, fix: 'Solo los usuarios del perfil resolutor pueden tomarla.' },
  });

  // --- Adjudicacion (claim) first-come-first-served ---
  // La tarea manual se ofrece a TODOS los usuarios del perfil resolutor (la cola filtra por
  // perfil). El primero que la TOMA queda como claimed_by y la lockea: los demas la ven
  // tomada y no la pueden completar. El check-and-set es atomico: Node corre el handler sin
  // ceder el hilo entre el read y el write, asi que no hay carrera aunque dos toquen a la vez.
  const claimWorkItem = (req, res) => {
    if (!req.user) return res.status(401).json({ error: { code: 'E_NO_PROFILE', what: 'Falta el perfil', why: 'Tomar una tarea exige identificacion.', fix: 'Ingrese con un perfil.' } });
    const item = store.get('work_queue', Number(req.params.id));
    if (!item) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Item de cola inexistente', why: `No hay work_queue ${req.params.id}.`, fix: 'Refresque la cola.' } });
    if (item.origin === 'approval') return res.status(400).json({ error: { code: 'E_VALIDATION', what: 'Es una aprobacion', why: 'Las aprobaciones no se toman: se deciden en /approvals/:id/decide.', fix: 'Use el endpoint de aprobacion.' } });
    if (item.status !== 'pending') return res.status(409).json({ error: { code: 'E_TASK_CLOSED', what: 'La tarea ya no esta pendiente', why: `Estado actual: ${item.status}.`, fix: 'Refresque la cola.' } });
    // El administrador es transversal (super-rol): puede tomar/ejecutar cualquier tarea de
    // cualquier perfil desde "Todas las colas". Un operativo sigue limitado a lo suyo (oposicion).
    if (!actorMatchesItem(req.user, item) && !req.user.is_admin) return res.status(403).json(notResolver(item));
    const actor = actorIdentity(req.user, store);
    const state = claimState(item, actor);
    if (state === 'other') {
      return res.status(409).json({ error: { code: 'E_ALREADY_CLAIMED', what: 'Otro ya tomo la tarea', why: `La tomo ${item.claimed_by_label || 'otro usuario'}. El primero que la toma manda.`, fix: 'Elegi otra tarea de la cola.' }, claimed_by: item.claimed_by, claimed_by_label: item.claimed_by_label });
    }
    if (state === 'free') {
      store.update('work_queue', item.id, { claimed_by: actor.key, claimed_by_label: actor.label, claimed_at: new Date().toISOString() });
    }
    res.json({ ok: true, claimed: true, mine: true, item: projectItem(store.get('work_queue', item.id)) });
  };
  r.post('/worklist/:id/claim', claimWorkItem);

  // Liberar una tarea tomada (devolverla al pool). Solo la puede liberar quien la tomo o un
  // administrador; asi otro usuario del perfil la puede agarrar si el primero no la termina.
  const releaseWorkItem = (req, res) => {
    if (!req.user) return res.status(401).json({ error: { code: 'E_NO_PROFILE', what: 'Falta el perfil', why: 'Liberar una tarea exige identificacion.', fix: 'Ingrese con un perfil.' } });
    const item = store.get('work_queue', Number(req.params.id));
    if (!item) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Item de cola inexistente', why: `No hay work_queue ${req.params.id}.`, fix: 'Refresque la cola.' } });
    if (item.claimed_by == null) return res.json({ ok: true, released: true, item: projectItem(item) });
    const actor = actorIdentity(req.user, store);
    if (claimState(item, actor) !== 'mine' && !req.user.is_admin) {
      return res.status(403).json({ error: { code: 'E_NOT_CLAIMER', what: 'No podes liberar esta tarea', why: `La tomo ${item.claimed_by_label || 'otro usuario'}.`, fix: 'Solo quien la tomo (o un administrador) puede liberarla.' } });
    }
    store.update('work_queue', item.id, { claimed_by: null, claimed_by_label: null, claimed_at: null });
    res.json({ ok: true, released: true, item: projectItem(store.get('work_queue', item.id)) });
  };
  r.post('/worklist/:id/release', releaseWorkItem);

  // Completar un item de la cola (escritorio o celular): cierra el step en el motor.
  // El motor valida (validate_task) y avanza la corrida. Las aprobaciones NO van por aca
  // (se deciden en /approvals/:id/decide). Legacy: /mobile/intents/:id/resolve = alias.
  // Adjudicacion: si la tarea la tomo OTRO usuario, se rechaza (409). Si esta libre, se
  // auto-adjudica al que completa (tomar+hacer es un claim valido) -> el primero manda igual.
  const completeWorkItem = async (req, res) => {
    const item = store.get('work_queue', Number(req.params.id));
    if (!item) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Item de cola inexistente', why: `No hay work_queue ${req.params.id}.`, fix: 'Refresque la cola.' } });
    if (item.origin === 'approval') return res.status(400).json({ error: { code: 'E_VALIDATION', what: 'Es una aprobacion', why: 'Se decide por /approvals/:id/decide.', fix: 'Use el endpoint de aprobacion.' } });
    if (item.status !== 'pending') return res.json({ ok: true, alreadyDone: true, item });
    // Reservada a otro / de otro perfil: no se puede completar (el candado vive en el server,
    // no en la pantalla). Sin esto, un item reservado (claimed_by null) lo cerraria cualquiera.
    // Excepcion: el administrador (super-rol transversal) puede completar cualquier tarea.
    if (!actorMatchesItem(req.user, item) && !req.user?.is_admin) return res.status(403).json(notResolver(item));
    const actor = actorIdentity(req.user, store);
    const state = claimState(item, actor);
    if (state === 'other') {
      return res.status(409).json({ error: { code: 'E_ALREADY_CLAIMED', what: 'La tarea la tomo otro', why: `${item.claimed_by_label || 'Otro usuario'} la tomo primero. No podes completar lo que tomo otro.`, fix: 'Refresque la cola y elegi otra tarea.' }, claimed_by: item.claimed_by, claimed_by_label: item.claimed_by_label });
    }
    if (state === 'free' && actor) {
      // auto-claim al completar (idempotente): deja huella de quien la resolvio.
      store.update('work_queue', item.id, { claimed_by: actor.key, claimed_by_label: actor.label, claimed_at: new Date().toISOString() });
    }
    const result = req.body?.result || {};
    let out = null;
    if (item.task_key) {
      out = await kawa.completeTask(item.run_id, item.task_key, { user: req.user, result, idempotencyKey: req.header('x-idempotency-key') || null });
    } else {
      store.update('work_queue', item.id, { status: 'done', result, completed_at: new Date().toISOString() });
    }
    res.json({ ok: true, run: out?.run || store.get('pipeline_runs', item.run_id), item: store.get('work_queue', item.id) });
  };
  r.post('/worklist/:id/complete', wrap(completeWorkItem));
  r.post('/mobile/intents/:id/resolve', wrap(completeWorkItem));

  // Usuarios de un perfil (para el selector "quien sos" del login): identidad individual
  // sin secretos, para que "el primero que la toma manda" distinga personas del mismo perfil.
  r.get('/identity/users', (req, res) => {
    const slug = req.query.profile || null;
    if (!slug) return res.json({ profile: null, users: [] });
    const prof = store.findOne('profiles', (p) => p.slug === slug);
    if (!prof) return res.json({ profile: slug, users: [] });
    const users = store.find('user_profiles', (up) => up.profile_id === prof.id)
      .map((up) => store.get('users', up.user_id))
      .filter((u) => u && u.active !== 0)
      .map((u) => ({ id: u.id, username: u.username, full_name: u.full_name || u.username }));
    res.json({ profile: slug, users });
  });

  // --- BD RAG: consulta en lenguaje natural sobre el estado del ERP ---
  // Recuperacion lexica (BM25-lite) sobre el corpus ingestado. Autenticada por perfil.
  // La generacion en lenguaje natural es una capa BYOK encima; esto entrega los pasajes
  // fundados + su fuente para citar (sin clave, ya es util como buscador semantico).
  r.get('/rag/query', (req, res) => {
    if (!req.user) return res.status(401).json({ error: { code: 'E_NO_PROFILE', what: 'Falta el perfil', why: 'La consulta RAG exige identificacion.', fix: 'Ingrese con un perfil.' } });
    const q = String(req.query.q || '').trim();
    const k = Math.min(20, Math.max(1, Number(req.query.k || 5)));
    const kind = req.query.kind ? String(req.query.kind) : null;
    if (!q) return res.status(400).json({ error: { code: 'E_VALIDATION', what: 'Falta la consulta', why: 'La consulta RAG necesita texto.', fix: 'Envie ?q=...' } });
    res.json(queryRag(system, q, { k, kind }));
  });

  // Reindexado del corpus RAG (administrador). Idempotente: re-ingesta desde el estado.
  r.post('/rag/reindex', (req, res) => {
    if (!req.user?.is_admin) {
      const prof = store.findOne('profiles', (p) => p.slug === req.user?.profile);
      const perms = prof?.permissions_json || [];
      if (!(req.user?.is_admin || perms.some((p) => p === 'config.*'))) {
        return res.status(403).json({ error: { code: 'E_NOT_ALLOWED', what: 'Sin permiso', why: 'Reindexar el corpus RAG exige administrador.', fix: 'Ingrese como administrador.' } });
      }
    }
    res.json(reindexRag(system));
  });

  r.post('/sazanami/emit', wrap(async (req, res) => {
    const { trigger_type, payload } = req.body || {};
    const out = await sazanami.emit(trigger_type, payload || {});
    res.json(out);
  }));

  // Arranque MANUAL de una automatizacion (sazanami) por slug: al click, desde Operaciones
  // o el Tablero, igual que un kawa. Complementa los otros dos disparos ya existentes: por
  // EVENTO (/sazanami/emit) y por AGENDA cron (orquestador -> emitBySlug). Exige perfil
  // (es una operacion autenticada). El motor la corre inline y devolvemos el resultado REAL
  // de la corrida (status/duracion), no un "ok" enunciativo.
  r.post('/sazanami/:slug/run', wrap(async (req, res) => {
    if (!req.user) return res.status(401).json({ error: { code: 'E_NO_PROFILE', what: 'Falta el perfil', why: 'Iniciar una automatizacion exige identificacion.', fix: 'Ingrese con un perfil.' } });
    const slug = req.params.slug;
    const recipe = catalog.sazanami.get(slug);
    if (!recipe) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Automatizacion inexistente', why: `No hay un sazanami con slug '${slug}'.`, fix: 'Revise /catalog (lista sazanami).' } });
    if (recipe.active === false) return res.status(409).json({ error: { code: 'E_SAZANAMI_DISABLED', what: 'Automatizacion desactivada', why: `El sazanami '${slug}' esta desactivado y no se puede iniciar a mano.`, fix: 'Habilite el sazanami en Configuracion -> Sazanamis.' } });
    const payload = req.body?.payload || {};
    const out = await sazanami.emitBySlug(slug, { ...payload, started_manually: true, started_by: req.user.email || req.user.profile || null });
    const runId = out.run_ids?.[0] || null;
    const run = runId ? store.get('sazanami_runs', runId) : null;
    res.status(201).json({
      ok: true,
      slug,
      run_id: runId,
      status: run?.status || 'queued',
      duration_ms: run?.duration_ms ?? null,
      steps: Array.isArray(run?.steps) ? run.steps.length : 0,
    });
  }));

  r.get('/branding', (_req, res) => {
    try {
      const tokens = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', '..', '..', 'packages', 'branding', 'tokens.json'), 'utf8'));
      res.json(tokens);
    } catch {
      res.json({ description: 'branding no disponible' });
    }
  });

  return r;
}
