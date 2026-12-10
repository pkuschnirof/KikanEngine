// Cliente HTTP contra el motor kawa/sazanami. Todas las llamadas pegan a /api
// (proxeado por Vite en dev). AUD-SEC-01: la identidad viaja como token de sesion firmado
// (Authorization: Bearer, emitido por POST /api/auth/login) -- ya no como header libre.
// Degrada con gracia: si la API esta caida lanza un Error con .offline = true.
const BASE = '/api';

function currentProfile() {
  try {
    const raw = localStorage.getItem('yujin.profile');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

async function request(path, options = {}) {
  const profile = currentProfile();
  let res;
  try {
    res = await fetch(BASE + path, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(profile?.token ? { Authorization: `Bearer ${profile.token}` } : {}),
        ...(options.headers || {}),
      },
    });
  } catch (e) {
    const err = new Error('API no disponible');
    err.offline = true;
    err.cause = e;
    throw err;
  }
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const err = new Error(data?.error?.what || 'Error de la API');
    err.status = res.status;
    err.body = data;
    // La sesion expiro o el token es invalido: forzar re-login (no dejar al usuario
    // pegado contra 401 sin salida).
    if (res.status === 401 && data?.error?.code !== 'E_LOGIN_FAILED') {
      err.sessionExpired = true;
    }
    throw err;
  }
  return data;
}

const qs = (obj) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(obj || {})) if (v !== undefined && v !== null && v !== '') p.set(k, v);
  const s = p.toString();
  return s ? '?' + s : '';
};

export const api = {
  health: () => request('/health'),
  me: () => request('/me'),
  // Perfil de instancia del despliegue (cliente/vertical/entorno/modulos). Read-only:
  // el perfil es inmutable por despliegue (se cambia por env/config, no desde la pantalla).
  instance: () => request('/instance'),

  // ---- Listas de precio multiversion (datos maestros: ABM + consulta) ----
  // Lectura autenticada; ABM con permiso abm.* / administrador (la regla vive en el server).
  priceLists: () => request('/price-lists'),
  createPriceList: (body) => request('/price-lists', { method: 'POST', body: JSON.stringify(body) }),
  updatePriceList: (id, body) => request('/price-lists/' + id, { method: 'PUT', body: JSON.stringify(body) }),
  priceVersions: (listId) => request('/price-lists/' + listId + '/versions'),
  priceVersion: (vid) => request('/price-list-versions/' + vid),
  createPriceVersion: (listId, body) => request('/price-lists/' + listId + '/versions', { method: 'POST', body: JSON.stringify(body) }),
  updatePriceVersion: (vid, body) => request('/price-list-versions/' + vid, { method: 'PUT', body: JSON.stringify(body) }),
  publishPriceVersion: (vid, body = {}) => request('/price-list-versions/' + vid + '/publish', { method: 'POST', body: JSON.stringify(body) }),
  archivePriceVersion: (vid) => request('/price-list-versions/' + vid + '/archive', { method: 'POST' }),
  resolvePrice: (params) => request('/price/resolve' + qs(params)),

  // ---- Vistas generativas (grillas declarativas que juntan 1+ tablas) ----
  // Lectura autenticada (grilla / ETL / RAG); ABM y catalogo de tablas exigen administrador.
  // Ejecuta una vista guardada: envelope { columns, data, meta } paginado del lado server.
  viewData: (slug, params = {}) => request('/views/' + encodeURIComponent(slug) + '/data' + qs(params)),
  viewDef: (slug) => request('/views/' + encodeURIComponent(slug)),

  // ---- Mesa de Atencion omnicanal (bandeja HITL) ----
  // El chat lo maneja la Mesa (artefacto ad-hoc); un kawa (Venta/Postventa) se dispara solo
  // ante intencion transaccional. La bandeja es la cola de atencion (su propia superficie, NO
  // el work_queue de los kawas). Autenticada por perfil; salida SIEMPRE por el canal de origen.
  attentionConversations: (status, account) => request('/attention/conversations' + qs({ status, account })),
  // Cuentas de atencion activas (multi-cuenta por canal): alimenta el filtro por cuenta del inbox.
  attentionAccountsList: () => request('/attention/accounts'),
  // Total de no leidos visibles para el perfil: alimenta el badge del menu (aviso tipo WhatsApp).
  attentionUnread: () => request('/attention/unread'),
  attentionConversation: (id) => request('/attention/conversations/' + id),
  // Detalle de campana para una conversacion (documento enviado + respuesta parseada de la encuesta).
  attentionConversationCampaign: (id) => request('/attention/conversations/' + id + '/campaign'),
  attentionReply: (id, text) => request('/attention/conversations/' + id + '/reply', { method: 'POST', body: JSON.stringify({ text }) }),
  attentionClose: (id) => request('/attention/conversations/' + id + '/close', { method: 'POST' }),
  // Ruteo manual de una conversacion a un REP (lo usa el Coordinador de Atencion).
  attentionAssign: (id, userId) => request('/attention/conversations/' + id + '/assign', { method: 'POST', body: JSON.stringify({ user_id: userId }) }),
  // Carteras (pools) + REPs disponibles: ruteo por cliente y reasignacion.
  attentionPools: () => request('/attention/pools'),
  // Afiliados (contactos) + historial completo de un afiliado (incluye lo respondido por la IA).
  attentionContacts: (q) => request('/attention/contacts' + qs({ q })),
  attentionContactHistory: (id) => request('/attention/contacts/' + id + '/history'),
  // Metricas de la Mesa (paso a paso + filtros + rankings + anormalidades). Solo supervisores
  // (el server aplica el candado). params: {from,to,channel,intent,status,rep,pool,customer_id,...}.
  attentionMetrics: (params = {}) => request('/attention/metrics' + qs(params)),
  // Ingesta de un mensaje entrante (simulacion / test; el webhook real de Meta/email es un
  // enganche posterior credencial-gated). Deja probar la Mesa de punta a punta sin credenciales.
  attentionInbound: (body) => request('/attention/inbound', { method: 'POST', body: JSON.stringify(body) }),

  // Capabilities + visibilidad de dominios del perfil actual: gatea el menu y las operaciones.
  myCapabilities: () => request('/me/capabilities'),
  catalog: () => request('/catalog'),
  runs: (pipelineSlug) =>
    request('/runs' + (pipelineSlug ? '?pipeline=' + encodeURIComponent(pipelineSlug) : '')),
  // Detalle de una corrida CON sus tareas (run_tasks): lo usa el Tablero para saber
  // que tarea pendiente completar y poder avanzar de etapa.
  runDetail: (id) => request('/runs/' + id),
  createRun: (pipelineSlug, context = {}) =>
    request('/runs', { method: 'POST', body: JSON.stringify({ pipeline_slug: pipelineSlug, context }) }),
  // Arranque MANUAL de una automatizacion (sazanami) por slug, igual que "Iniciar" un kawa.
  // Devuelve el resultado real de la corrida ({ status, run_id, duration_ms }).
  runSazanami: (slug, payload = {}) =>
    request('/sazanami/' + encodeURIComponent(slug) + '/run', { method: 'POST', body: JSON.stringify({ payload }) }),
  completeTask: (runId, key, result = {}) =>
    request('/runs/' + runId + '/tasks/' + key + '/complete', { method: 'POST', body: JSON.stringify({ result }) }),
  decideApproval: (id, decision, reason = null) =>
    request('/approvals/' + id + '/decide', { method: 'POST', body: JSON.stringify({ decision, reason }) }),
  // Contexto de decision de una aprobacion (bloques estructurados que arma el plugin de vista
  // approval_view). Lo consume el renderer generico del modal para mostrar la info necesaria.
  approvalContext: (id) => request('/approvals/' + id + '/context'),

  // ---- Datos maestros + stock (consola de oficina) ----
  // Lectura: cualquier perfil autenticado. ABM (create/update): permiso abm.* (Administrador).
  products: (q) => request('/products' + qs({ q })),
  product: (id) => request('/products/' + id),
  createProduct: (body) => request('/products', { method: 'POST', body: JSON.stringify(body) }),
  updateProduct: (id, body) => request('/products/' + id, { method: 'PUT', body: JSON.stringify(body) }),

  locations: () => request('/locations'),
  createLocation: (body) => request('/locations', { method: 'POST', body: JSON.stringify(body) }),
  updateLocation: (id, body) => request('/locations/' + id, { method: 'PUT', body: JSON.stringify(body) }),

  presentations: (productId) => request('/presentations' + qs({ product: productId })),
  createPresentation: (body) => request('/presentations', { method: 'POST', body: JSON.stringify(body) }),
  updatePresentation: (id, body) => request('/presentations/' + id, { method: 'PUT', body: JSON.stringify(body) }),
  deletePresentation: (id) => request('/presentations/' + id, { method: 'DELETE' }),

  // ---- Clientes (CRM): ABM de datos maestros (lectura autenticada; escritura abm.* / admin) ----
  crmCustomers: (q) => request('/crm/customers' + qs({ q })),
  createCustomer: (body) => request('/crm/customers', { method: 'POST', body: JSON.stringify(body) }),
  updateCustomer: (id, body) => request('/crm/customers/' + id, { method: 'PUT', body: JSON.stringify(body) }),

  recipes: (productId) => request('/recipes' + qs({ product: productId })),
  // ABM de recetas (requiere permiso abm.* / Administrador). createRecipe para un producto
  // sin receta; updateRecipe reemplaza nombre/rinde y (si se manda items) toda la formula.
  createRecipe: (body) => request('/recipes', { method: 'POST', body: JSON.stringify(body) }),
  updateRecipe: (id, body) => request('/recipes/' + id, { method: 'PUT', body: JSON.stringify(body) }),

  stock: (q) => request('/stock' + qs({ q })),
  stockMovements: (productId) => request('/stock/' + productId + '/movements'),

  // ---- Busqueda textual + asistente RAG ----
  // /search: FULLTEXT sobre el read-model (fallback en memoria). /rag/query: recuperacion
  // BM25-lite sobre el corpus del ERP (productos, recetas, circuitos) con pasajes fundados.
  search: (q) => request('/search' + qs({ q })),
  ragQuery: (q, k) => request('/rag/query' + qs({ q, k })),
  ragReindex: () => request('/rag/reindex', { method: 'POST' }),
  // Resolucion codigo de barras -> producto (barrido codigo->producto).
  resolveBarcode: (code) => request('/resolve' + qs({ barcode: code })),

  // ---- Pantallas de operacion (consola de oficina) ----
  // Planificacion de compras estacional. params: {month, seasonalWeight, movingWindow, safetyBuffer}.
  purchasePlanning: (params) => request('/purchase-planning' + qs(params)),
  // Impacto en cadena de cambiar la receta de un producto (whereUsed + lotes abiertos).
  productImpact: (productId) => request('/products/' + productId + '/impact'),

  // ---- Cola de trabajo unificada (worklist) ----
  // La UNICA cola de steps manuales del perfil, compartida por escritorio y celular.
  // surface = 'desktop' | 'mobile' | 'any' filtra por dispositivo. La consola de oficina
  // pide 'desktop' por defecto (steps de escritorio + aprobaciones) y ofrece ver 'any'.
  worklist: (surface = 'any') => request('/me/worklist' + qs({ surface })),
  // Cola GLOBAL de todos los grupos/usuarios (solo administrador). Agrupa por perfil.
  worklistAll: (surface = 'any') => request('/me/worklist' + qs({ surface, scope: 'all' })),
  // Tomar (adjudicar) un item: la tarea se ofrece a todos los usuarios del perfil resolutor;
  // el primero que la toma manda. 409 E_ALREADY_CLAIMED si la tomo otro.
  claimWorkItem: (id) => request('/worklist/' + id + '/claim', { method: 'POST' }),
  // Liberar una tarea tomada (devolverla al pool). Solo quien la tomo (o admin).
  releaseWorkItem: (id) => request('/worklist/' + id + '/release', { method: 'POST' }),
  // Cierra un item de la cola (steps origin='task'). El motor valida (validate_task) y
  // avanza la corrida. Las aprobaciones van por decideApproval, no por aca.
  completeWorkItem: (id, result = {}) =>
    request('/worklist/' + id + '/complete', { method: 'POST', body: JSON.stringify({ result }) }),
  // Detalle de solo lectura de un step de revision (exec_view 'review'): corre el review_view
  // que la tarea declara y devuelve bloques estructurados para revisar antes de confirmar.
  reviewContext: (id) => request('/worklist/' + id + '/review'),
  // Usuarios de un perfil (selector "quien sos" del login): identidad individual sin secretos.
  identityUsers: (profileSlug) => request('/identity/users' + qs({ profile: profileSlug })),
  // AUD-SEC-01: login real. authUsers lista las cuentas activas (sin password) para el
  // selector "quien sos"; login verifica la clave contra el hash y devuelve el token de sesion.
  authUsers: () => request('/auth/users'),
  login: (username, password) => request('/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) }),
  // Estado del freeze de deposito + tomas de inventario fisico y su avance.
  inventorySessions: () => request('/operations/inventory'),

  // ---- Consola de configuracion (solo administrador) ----
  admin: {
    summary: () => request('/admin/config/summary'),
    pipelines: () => request('/admin/config/pipelines'),
    // Alta de un kawa nuevo desde cero (boton "Crear Kawa").
    createPipeline: (body) => request('/admin/config/pipelines', { method: 'POST', body: JSON.stringify(body) }),
    deletePipeline: (slug) => request('/admin/config/pipelines/' + encodeURIComponent(slug), { method: 'DELETE' }),
    // Def completa de un kawa (para el diseñador visual): stages/tasks/workflow_actions.
    pipelineFull: (slug) => request('/admin/config/pipelines/' + encodeURIComponent(slug)),
    updatePipelineMeta: (slug, body) => request('/admin/config/pipelines/' + encodeURIComponent(slug), { method: 'PUT', body: JSON.stringify(body) }),
    // Guarda la ESTRUCTURA del kawa desde el lienzo. Puede fallar con E_GUARD_LOCKED si
    // el diseño intenta quitar/mover una guarda con el candado puesto.
    savePipelineStructure: (slug, body) => request('/admin/config/pipelines/' + encodeURIComponent(slug) + '/structure', { method: 'PUT', body: JSON.stringify(body) }),
    sazanami: () => request('/admin/config/sazanami'),
    sazanamiFull: (slug) => request('/admin/config/sazanami/' + encodeURIComponent(slug)),
    createSazanami: (body) => request('/admin/config/sazanami', { method: 'POST', body: JSON.stringify(body) }),
    updateSazanami: (slug, body) => request('/admin/config/sazanami/' + encodeURIComponent(slug), { method: 'PUT', body: JSON.stringify(body) }),
    toggleSazanami: (slug) => request('/admin/config/sazanami/' + encodeURIComponent(slug) + '/toggle', { method: 'POST' }),
    deleteSazanami: (slug) => request('/admin/config/sazanami/' + encodeURIComponent(slug), { method: 'DELETE' }),
    actions: () => request('/admin/config/actions'),
    actionFull: (slug) => request('/admin/config/actions/' + encodeURIComponent(slug)),
    // Plugins configurables por tarea: exec_views (pantallas) + validators (drop-in del motor),
    // para los selectores del diseñador (no texto libre).
    taskPlugins: () => request('/admin/config/task-plugins'),
    createAction: (body) => request('/admin/config/actions', { method: 'POST', body: JSON.stringify(body) }),
    updateAction: (slug, body) => request('/admin/config/actions/' + encodeURIComponent(slug), { method: 'PUT', body: JSON.stringify(body) }),
    toggleAction: (slug) => request('/admin/config/actions/' + encodeURIComponent(slug) + '/toggle', { method: 'POST' }),
    deleteAction: (slug) => request('/admin/config/actions/' + encodeURIComponent(slug), { method: 'DELETE' }),
    // Danger Zone: candados de guardas sensibles.
    guardLocks: () => request('/admin/config/guard-locks'),
    disableLock: (name) => request('/admin/config/guard-locks/' + encodeURIComponent(name) + '/disable', { method: 'POST', body: JSON.stringify({ confirm: true }) }),
    enableLock: (name) => request('/admin/config/guard-locks/' + encodeURIComponent(name) + '/enable', { method: 'POST' }),
    roles: () => request('/admin/roles'),
    createRole: (body) => request('/admin/roles', { method: 'POST', body: JSON.stringify(body) }),
    updateRole: (slug, body) => request('/admin/roles/' + encodeURIComponent(slug), { method: 'PUT', body: JSON.stringify(body) }),
    // Catalogo de funcionalidades (pantallas + operaciones) para la matriz del editor de perfiles.
    capabilities: () => request('/admin/config/capabilities'),
    // Visibilidad de dominios (erp/crm) + subdominios (modulos). Config del administrador.
    domains: () => request('/admin/config/domains'),
    setDomains: (patch) => request('/admin/config/domains', { method: 'PUT', body: JSON.stringify(patch) }),
    // Capacidades del sistema: modulos dinamicos + asignacion dominio/modulo por item.
    capabilitiesMap: () => request('/admin/config/capabilities-map'),
    addModule: (mod) => request('/admin/config/modules', { method: 'POST', body: JSON.stringify(mod) }),
    removeModule: (key) => request('/admin/config/modules/' + encodeURIComponent(key), { method: 'DELETE' }),
    setCapabilityAssignment: (body) => request('/admin/config/capability-assignment', { method: 'PUT', body: JSON.stringify(body) }),
    // Terminologia customizable por rubro (ej Cliente->Afiliado/Paciente). Config del administrador.
    vocabulary: () => request('/admin/config/vocabulary'),
    setVocabulary: (overrides) => request('/admin/config/vocabulary', { method: 'PUT', body: JSON.stringify({ overrides }) }),
    users: () => request('/admin/users'),
    createUser: (body) => request('/admin/users', { method: 'POST', body: JSON.stringify(body) }),
    updateUser: (id, body) => request('/admin/users/' + id, { method: 'PUT', body: JSON.stringify(body) }),
    resetUserPassword: (id, password) => request('/admin/users/' + id + '/password', { method: 'PUT', body: JSON.stringify({ password }) }),
    branding: () => request('/admin/branding'),
    saveBranding: (tokens) => request('/admin/branding', { method: 'PUT', body: JSON.stringify(tokens) }),
    apiKeys: () => request('/admin/api-keys'),
    createApiKey: (body) => request('/admin/api-keys', { method: 'POST', body: JSON.stringify(body) }),
    revokeApiKey: (id) => request('/admin/api-keys/' + id + '/revoke', { method: 'POST' }),

    // ---- Orquestacion: agendas cron (dispara kawas/sazanamis) ----
    schedules: () => request('/admin/schedules'),
    createSchedule: (body) => request('/admin/schedules', { method: 'POST', body: JSON.stringify(body) }),
    updateSchedule: (id, body) => request('/admin/schedules/' + id, { method: 'PUT', body: JSON.stringify(body) }),
    deleteSchedule: (id) => request('/admin/schedules/' + id, { method: 'DELETE' }),
    runScheduleNow: (id) => request('/admin/schedules/' + id + '/run-now', { method: 'POST' }),
    orchestratorTick: (now = null) => request('/admin/orchestrator/tick', { method: 'POST', body: JSON.stringify(now ? { now } : {}) }),

    // ---- Observabilidad: nivel de logging + traza + mapa de acciones ----
    logging: () => request('/admin/config/logging'),
    setLogging: (level) => request('/admin/config/logging', { method: 'PUT', body: JSON.stringify({ level }) }),
    setTraceRetention: (max_events, max_days) => request('/admin/config/trace/retention', { method: 'PUT', body: JSON.stringify({ max_events, max_days }) }),
    purgeTrace: (opts = {}) => request('/admin/config/trace/purge', { method: 'POST', body: JSON.stringify(opts) }),
    actionMap: () => request('/admin/config/action-map'),

    // ---- Depuraciones: canales de debug configurables (Sistema) ----
    debugConfig: () => request('/admin/config/debug'),
    setDebugChannel: (channel, enabled) => request('/admin/config/debug/' + channel, { method: 'PUT', body: JSON.stringify({ enabled }) }),

    // ---- Auditoria de configuracion (consultable: buscador + filtros) ----
    // Traza append-only de todo cambio de config (quien / que / cuando). Es de solo lectura.
    configAudit: (params = {}) => request('/admin/config/audit' + qs(params)),

    // ---- Seccion Sistema: componentes + control + logs ----
    systemStatus: () => request('/admin/system/status'),
    systemOrchestrator: (cmd) => request('/admin/system/orchestrator/' + cmd, { method: 'POST' }),
    systemLogs: (params = {}) => request('/admin/system/logs' + qs(params)),

    traceRun: (id) => request('/admin/trace/runs/' + id),
    traceSazanami: (limit = 50) => request('/admin/trace/sazanami' + qs({ limit })),
    traceSazanamiOne: (id) => request('/admin/trace/sazanami/' + id),

    // ---- Integracion: ETL / conectores (descubrimiento) ----
    // { registered, sources, sinks }: que conectores drop-in hay + las listas de referencia
    // (fuentes/destinos razonables). Alimenta el menu de configuracion del ETL.
    etlConnectors: () => request('/admin/etl/connectors'),

    // ---- Mesa de Atencion: estado (multibrain + canales) + politica de alcance ----
    // La politica nace prudente (auto_info on; cuenta/transaccion segun config). Fail-closed.
    attentionStatus: () => request('/admin/attention/status'),
    attentionConfig: () => request('/admin/attention/config'),
    setAttentionConfig: (patch) => request('/admin/attention/config', { method: 'PUT', body: JSON.stringify(patch) }),
    // ---- Mesa: cuentas por canal (multi-cuenta) + motor de reglas de derivacion ----
    // Cuentas: cada una es una linea/casilla de un canal (dos numeros WABA, dos casillas, ...).
    attentionAccounts: () => request('/admin/attention/accounts'),
    saveAttentionAccount: (body) => request('/admin/attention/accounts', { method: 'POST', body: JSON.stringify(body) }),
    deleteAttentionAccount: (slug) => request('/admin/attention/accounts/' + encodeURIComponent(slug), { method: 'DELETE' }),
    // Reglas: lista ordenada cuando[condiciones]->derivar a[REP/cartera/perfil]. La primera activa
    // que matchea manda; si ninguna, cae al ruteo por pool. Trae options (fields/ops/reps/pools).
    attentionRules: () => request('/admin/attention/rules'),
    setAttentionRules: (rules) => request('/admin/attention/rules', { method: 'PUT', body: JSON.stringify({ rules }) }),
    // Carteras (pools) de la Mesa: ABM (upsert por slug) + REP asignado. La lectura enriquecida
    // (con REP y cantidad de clientes) es api.attentionPools(); esta crea/edita una cartera.
    savePool: (body) => request('/admin/attention/pools', { method: 'POST', body: JSON.stringify(body) }),

    // ---- Promocion UAT -> PRD (bundle de config declarativa) ----
    // Exporta el bundle del entorno actual (kawas + sazanamis + acciones + hash).
    configBundle: () => request('/admin/config/bundle'),
    // Compara un bundle ENTRANTE contra la config actual: diff por seccion + identical.
    previewBundle: (bundle) => request('/admin/config/bundle/preview', { method: 'POST', body: JSON.stringify(bundle) }),
    // Doctor: valida integridad de la config antes de promover (tareas/acciones sin resolver).
    configDoctor: () => request('/admin/config/doctor'),

    // ---- Vistas generativas: ABM + catalogo de tablas + preview sin persistir ----
    // Mismo backend ORQUESTABLE que Forge usa por HTTP; el humano lo maneja por el disenador.
    views: () => request('/admin/views'),
    viewTables: () => request('/admin/views/tables'),
    // Previsualiza una definicion EN PROGRESO (valida + ejecuta) sin escribir nada.
    previewView: (def) => request('/admin/views/preview', { method: 'POST', body: JSON.stringify(def) }),
    createView: (def) => request('/admin/views', { method: 'POST', body: JSON.stringify(def) }),
    updateView: (slug, def) => request('/admin/views/' + encodeURIComponent(slug), { method: 'PUT', body: JSON.stringify(def) }),
    deleteView: (slug) => request('/admin/views/' + encodeURIComponent(slug), { method: 'DELETE' }),

    // ---- Orquestador de Campanas (CRM): cron de envio por canal (encuestas/info/promos) ----
    // Una campana es una agenda cron que apunta al sazanami de su (funcion, canal) y lleva el
    // documento + la lista de afiliados. Las respuestas entran a la Mesa de Atencion.
    campaigns: () => request('/admin/campaigns'),
    campaign: (id) => request('/admin/campaigns/' + id),
    createCampaign: (body) => request('/admin/campaigns', { method: 'POST', body: JSON.stringify(body) }),
    updateCampaign: (id, body) => request('/admin/campaigns/' + id, { method: 'PUT', body: JSON.stringify(body) }),
    deleteCampaign: (id) => request('/admin/campaigns/' + id, { method: 'DELETE' }),
    runCampaignNow: (id) => request('/admin/campaigns/' + id + '/run-now', { method: 'POST' }),
    previewCampaign: (body) => request('/admin/campaigns/preview', { method: 'POST', body: JSON.stringify(body) }),
    // Catalogo de funciones + sus documentos (para los selectores de la pantalla Campanas).
    campaignFunctions: () => request('/admin/campaigns/functions'),
    // Candidatos a afiliados desde los clientes CRM, con la clave de contacto segun el canal.
    campaignAffiliates: (params = {}) => request('/admin/campaigns/affiliates' + qs(params)),
    // ABM de documentos por funcion (la documentacion a enviar).
    campaignDocuments: (fn) => request('/admin/campaigns/documents' + qs({ function: fn })),
    saveCampaignDocument: (body) => request('/admin/campaigns/documents', { method: 'POST', body: JSON.stringify(body) }),
    deleteCampaignDocument: (fn, slug) => request('/admin/campaigns/documents/' + encodeURIComponent(fn) + '/' + encodeURIComponent(slug), { method: 'DELETE' }),
    // Analitica: respuesta por campana (liviano) y drill-down de UNA campana (desglose de
    // encuesta por punto + lista de afiliados con su respuesta individual).
    campaignResults: () => request('/admin/campaigns/results'),
    campaignResult: (id) => request('/admin/campaigns/' + id + '/results'),
  },
};
