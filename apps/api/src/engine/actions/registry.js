// Registro de acciones por action_type (equivalente al switch de WorkflowEngine::runActionInner).
// Cada handler recibe (a) el action normalizado, (b) un contexto de ejecucion con
// { run, ctx, user, store, engine, idempotencyKey }. Devuelve un output (persistido por el motor).
// Los verbos "mobile" crean un mobile_intent (pantalla que completa una persona) y devuelven
// { pending:true }. Los verbos server ejecutan logica de dominio en el acto.
import { interpolate, evalCondition } from '../context.js';

const handlers = new Map();
export function registerAction(type, fn) {
  handlers.set(type, fn);
}
export function getAction(type) {
  return handlers.get(type);
}
export function hasAction(type) {
  return handlers.has(type);
}

const MOBILE = new Set([
  'request_approval', 'ask_question', 'scan_barcode', 'scan_qr', 'navigate_to',
  'assign_destination', 'upload_photo', 'upload_video', 'fill_form',
  'capture_signature', 'voice_note', 'inventory_count', 'mobile_print_label',
]);

// --- Verbos mobile: crean un intent pendiente en el celular ---
for (const type of MOBILE) {
  registerAction(type, (a, x) => {
    const cfg = interpolate(a.config_json || {}, x.ctx);
    const intent = x.store.insert('mobile_intents', {
      run_id: x.run.id,
      task_key: a.task_key || null,
      workflow_action_id: a.id || null,
      action_type: type,
      assign_mode: a.assign_mode || 'user',
      assigned_profile: cfg.approvers_profile || cfg.profile || null,
      config_json: cfg,
      status: 'pending',
      created_at: new Date().toISOString(),
    });
    return { pending: true, mobile_intent_id: intent.id, action_type: type };
  });
}

// --- condition: evalua y decide a que etapa avanzar ---
registerAction('condition', (a, x) => {
  const cfg = a.config_json || {};
  const ok = evalCondition(cfg.if, x.ctx);
  const advance_to = ok ? cfg.then_advance_to : cfg.else_advance_to;
  return { condition: cfg.if, result: ok, advance_to: advance_to || null };
});

// --- advance_stage / mark_complete ---
registerAction('advance_stage', (a) => ({ advance_to: (a.config_json || {}).to || null }));
registerAction('mark_complete', () => ({ mark_complete: true }));

// --- notify (slack_notify / email_send / notify): en Node se registra una notificacion ---
function notify(a, x) {
  const cfg = interpolate(a.config_json || {}, x.ctx);
  const n = x.store.insert('notifications', {
    run_id: x.run.id,
    channel: cfg.channel || cfg.to || 'inbox',
    template_slug: cfg.template_slug || null,
    body: cfg.body || null,
    created_at: new Date().toISOString(),
  });
  return { notified: true, notification_id: n.id };
}
registerAction('slack_notify', notify);
registerAction('email_send', notify);
registerAction('notify', notify);
registerAction('send_mobile_push_notification', notify);

// --- slack_approval / request_approval_with_escalation: crea una solicitud de aprobacion ---
registerAction('slack_approval', (a, x) => {
  const cfg = interpolate(a.config_json || {}, x.ctx);
  const req = x.store.insert('approval_requests', {
    run_id: x.run.id,
    task_key: a.task_key || null,
    approvers_profile: cfg.approvers_profile || cfg.profile || 'gerente_planta',
    template_slug: cfg.template_slug || null,
    // approval_view = plugin de vista que arma la info del modal de decision (configurable por
    // la tarea/accion; drop-in en engine/approval_views). Null -> el endpoint cae por template.
    approval_view: cfg.approval_view || null,
    status: 'pending',
    created_at: new Date().toISOString(),
  });
  return { pending: true, approval_request_id: req.id };
});

// --- invoke_sazanami: dispara una automatizacion ---
registerAction('invoke_sazanami', async (a, x) => {
  const cfg = interpolate(a.config_json || {}, x.ctx);
  if (x.engine?.sazanami && cfg.slug) {
    await x.engine.sazanami.emitBySlug(cfg.slug, cfg.payload || x.ctx);
  }
  return { invoked_sazanami: cfg.slug || null };
});

// --- plugin: verbos de dominio server-side (inventario / produccion / calidad) ---
// Se resuelve por config_json.plugin o por el slug de la accion.
registerAction('plugin', async (a, x) => {
  const cfg = interpolate(a.config_json || {}, x.ctx);
  const plugin = cfg.plugin || a.plugin_slug || a.slug;
  const fn = pluginHandlers.get(plugin);
  if (!fn) return { plugin, ok: false, note: 'plugin_no_registrado' };
  return await fn(cfg, x);
});

// Handlers de plugins de dominio. Los CUERPOS viven en archivos individuales bajo
// engine/plugins/*.plugin.js y los levanta el cargador (engine/plugins/index.js) en
// cada arranque via registerPlugin. Aca queda solo la infraestructura de registro:
// el Map, el alta y la resolucion que usan el dispatcher "plugin" y capabilities.js.
const pluginHandlers = new Map();
export function registerPlugin(slug, fn) {
  pluginHandlers.set(slug, fn);
}
export function getPlugin(slug) {
  return pluginHandlers.get(slug);
}

export { handlers as actionHandlers, pluginHandlers };
