// Cola de trabajo unificada (worklist): la UNICA cola de ejecucion de steps manuales,
// compartida por la consola de escritorio y la app movil. Cada step manual de un kawa se
// encola aca (via el plugin enqueue_task, que corre el orquestador al materializar la
// etapa) dirigido al PERFIL responsable y con su SUPERFICIE (mobile | desktop | any). Al
// dar "Done", el motor valida (plugin validate_task) antes de darlo por hecho.
//
// Este modulo son funciones PURAS de derivacion (surface / perfil / kind / descriptor de
// form / proyeccion de item). No tocan el store: las usan el plugin de encolado y las rutas
// de lectura. Una sola verdad -> simetria productor/consumidor (SQ 7).

// location_kind (del guard de la tarea) -> perfil operativo responsable.
const LOCATION_PROFILE = {
  deposito: 'encargado_deposito',
  fabrica: 'encargado_fabrica',
  reparto: 'encargado_reparto',
};

// action_type mobile -> tipo de pantalla (kind) que abre el item.
const KIND_BY_ACTION = {
  scan_barcode: 'scan', scan_qr: 'scan', inventory_count: 'scan',
  capture_signature: 'sign',
  request_approval: 'approval',
  fill_form: 'form', ask_question: 'form',
};

// Modo de ejecucion de una tarea: 'automatic' (la avanza el motor / orquestador, no una
// persona) vs 'manual' (requiere una tarea humana encolable). Una sola verdad para el motor
// (materializacion), la cola (encolado) y la UI (badges). assign_mode 'automatic' => motor;
// cualquier otro valor ('user'/'profile'/vacio) => manual encolable.
export function taskExecution(taskDef = {}) {
  return (taskDef.assign_mode || 'user') === 'automatic' ? 'automatic' : 'manual';
}

// Superficie donde se opera el step: explicito en la tarea > derivado del verbo mobile > escritorio.
export function taskSurface(taskDef = {}) {
  if (taskDef.surface) return taskDef.surface;        // 'mobile' | 'desktop' | 'any'
  if (taskDef.mobile_action_type) return 'mobile';    // escanear/firmar/contar => celular
  return 'desktop';                                   // trabajo de oficina
}

// Kind de pantalla que abre el item (scan / sign / approval / form).
export function taskKind(taskDef = {}) {
  return KIND_BY_ACTION[taskDef.mobile_action_type] || 'form';
}

// Perfil responsable: explicito en la tarea > por location_kind del guard > primer perfil del kawa.
export function taskProfile(def = {}, taskDef = {}) {
  if (taskDef.assigned_profile) return taskDef.assigned_profile;
  const loc = taskDef.guard_config?.location_kind;
  if (loc && LOCATION_PROFILE[loc]) return LOCATION_PROFILE[loc];
  return (def.profiles && def.profiles[0] && def.profiles[0].slug) || null;
}

// Usuario individual asignado a la tarea (id numerico) o null (= pool por perfil, first-come).
// Cuando esta seteado, la tarea queda RESERVADA a esa persona: solo ella la ve y la puede tomar
// (el candado por oposicion sigue firme via el perfil). El diseñador lo escribe por tarea.
export function taskUser(taskDef = {}) {
  const u = taskDef.assigned_user;
  if (u == null || u === '') return null;
  const n = Number(u);
  return Number.isFinite(n) ? n : null;
}

// Campos requeridos de un step, de una sola fuente: los declarados en validate.required_fields
// UNION los campos tipados (fields) marcados required. Lo usa el motor para validar (validate_task)
// y el descriptor de form para la UI -> productor/consumidor sin doble declaracion (SQ 7).
export function requiredFieldsOf(taskDef = {}) {
  const declared = (taskDef.validate && taskDef.validate.required_fields) || [];
  const fromFields = (taskDef.fields || []).filter((f) => f && f.required && f.key).map((f) => f.key);
  return [...new Set([...declared, ...fromFields])];
}

// i18n por defecto (si el caller no pasa el del catalogo): es > en > null.
const defaultI18n = (m, lang = 'es') => (m && (m[lang] || m.es || m.en)) || null;

// Localiza los campos tipados que una tarea declara (fields) para que la Cola renderice
// la pantalla EXACTA sin que el frontend conozca i18n: cada field -> { key, type, required,
// source, default, label, options[{value,label}] }.
function localizeFields(taskDef = {}, i18n = defaultI18n, lang = 'es') {
  return (taskDef.fields || []).map((f) => ({
    key: f.key,
    type: f.type || 'text',
    required: !!f.required,
    source: f.source || null,
    default: f.default != null ? f.default : null,
    label: f.label_i18n ? i18n(f.label_i18n, lang) : (f.label || f.key),
    options: Array.isArray(f.options)
      ? f.options.map((o) => ({ value: o.value, label: o.label_i18n ? i18n(o.label_i18n, lang) : (o.label || o.value) }))
      : null,
  }));
}

// Descriptor del form que abre el item: para que el click abra la pantalla EXACTA.
// exec_view = VISTA que la tarea declara para instanciar su pantalla de ejecucion
// (recipe_editor, inventory_count, scan, sign, approval, form, count...). Si la tarea no la
// declara, cae al kind derivado -- una sola verdad para la Cola y el frontend (SQ 7).
// validator = slug del plugin VALIDADOR de integridad que corre al dar "Done"
// (default 'validate_task'); viaja en el item para trazabilidad, el motor es quien lo aplica.
// fields = descriptor de campos TIPADOS que la Cola renderiza (typed form por tarea).
export function formDescriptor(taskDef = {}, opts = {}) {
  const i18n = opts.i18n || defaultI18n;
  const lang = opts.lang || 'es';
  return {
    kind: taskKind(taskDef),
    exec_view: taskDef.exec_view || taskKind(taskDef),
    validator: taskDef.validator || 'validate_task',
    // review_view = plugin de vista de solo lectura para los steps exec_view 'review' (drop-in en
    // engine/review_views). Viaja en el item para que la Cola sepa que detalle pedir; el backend
    // lo resuelve en /worklist/:id/review. Null en steps que no son de revision.
    review_view: taskDef.review_view || null,
    action_type: taskDef.mobile_action_type || null,
    required_fields: requiredFieldsOf(taskDef),
    fields: localizeFields(taskDef, i18n, lang),
  };
}

// Superficie del KAWA (hint para la UI: que app "abre" el circuito). explicit > derivada de
// sus tareas (si tiene mobile y desktop -> mixed; solo mobile -> mobile; resto -> desktop).
export function kawaSurface(def = {}) {
  if (def.surface) return def.surface;
  const surfaces = new Set((def.tasks || [])
    .filter((t) => taskExecution(t) === 'manual')
    .map((t) => taskSurface(t)));
  if (surfaces.size === 0) return 'desktop';
  if (surfaces.size === 1) return [...surfaces][0];
  return 'mixed';
}

// True si un item de superficie itemSurface debe verse cuando se pide 'wanted'.
export function surfaceMatches(itemSurface, wanted) {
  if (!wanted || wanted === 'any' || wanted === 'all') return true;
  if (itemSurface === 'any') return true;
  return itemSurface === wanted;
}

// Proyecta una fila work_queue a la forma que consumen los frontends (con meta de la corrida).
// Incluye el estado de CLAIM (adjudicacion): la tarea se ofrece a todos los usuarios del perfil
// resolutor, y el primero que la toma queda como claimed_by -> los demas la ven tomada.
export function workItemView(w, runMeta) {
  return {
    id: w.id,
    origin: w.origin,
    task_key: w.task_key,
    kind: w.kind,
    surface: w.surface,
    action_type: w.action_type || null,
    title: w.title,
    assigned_profile: w.assigned_profile || null,
    assigned_user: w.assigned_user ?? null,          // usuario reservado (id) o null (pool)
    assigned_user_label: w.assigned_user_label || null, // nombre humano del usuario reservado
    form: w.form || {},
    status: w.status,
    created_at: w.created_at || null,
    // --- Claim (adjudicacion first-come-first-served) ---
    claimed_by: w.claimed_by ?? null,          // identidad (user id numerico o slug de perfil)
    claimed_by_label: w.claimed_by_label || null, // nombre humano de quien la tomo
    claimed_at: w.claimed_at || null,
    ...(runMeta ? runMeta(w.run_id) : { run_id: w.run_id }),
  };
}

// Identidad del actor para el claim. Prefiere el usuario individual (x-user-id) para que
// "el primero que la toma manda" distinga personas dentro de un mismo perfil; si no hay
// usuario individual, cae al perfil (granularidad de grupo, igual es un claim real). Devuelve
// { key, id, label }: key es lo que se guarda en claimed_by (numero o string), label el nombre.
export function actorIdentity(user, store) {
  if (!user) return null;
  if (user.id != null) {
    const u = store.get('users', Number(user.id));
    return { key: Number(user.id), id: Number(user.id), label: (u && (u.full_name || u.username)) || `Usuario ${user.id}` };
  }
  const prof = store.findOne('profiles', (p) => p.slug === user.profile);
  return { key: user.profile, id: null, label: (prof && prof.name) || user.profile };
}

// True si el actor puede ver/operar (tomar/completar) un item. Dos modos de asignacion:
//  - RESERVADA a un usuario (assigned_user): solo esa persona -- la ve solo ella y solo ella
//    la puede tomar/completar (aunque otros compartan su perfil).
//  - POOL por perfil (assigned_user null): la ve todo el grupo del perfil (o cualquiera si el
//    item no tiene perfil), y manda el primero que la toma (control por oposicion via perfil).
// Es la misma regla que filtra la cola y que gobierna el claim: una sola verdad (SQ 7).
export function actorMatchesItem(user, item) {
  if (item.assigned_user != null) {
    return user?.id != null && Number(user.id) === Number(item.assigned_user);
  }
  if (!item.assigned_profile) return true;
  return user?.profile === item.assigned_profile;
}

// Estado de claim de un item frente a un actor: 'free' | 'mine' | 'other'.
export function claimState(item, actor) {
  if (item.claimed_by == null) return 'free';
  return String(item.claimed_by) === String(actor?.key) ? 'mine' : 'other';
}
