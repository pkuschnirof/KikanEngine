// enqueue_task: encola un step MANUAL en la cola de trabajo del perfil responsable.
// Lo dispara el ORQUESTADOR (KawaEngine, al materializar una etapa) por cada tarea no
// automatica -- mobile (escanear/firmar) o de escritorio (planificar/revisar/aprobar).
// Una sola cola compartida por celular y consola; la SUPERFICIE decide donde se opera.
// Idempotente: no re-encola un step de la misma corrida que ya esta pendiente.
import { debugTrace } from '../../observability/debug.js';

export const slug = 'enqueue_task';
export const meta = { group: 'orquestacion', title: 'Encolar step manual en la cola del responsable', guarded: false };

export async function handler(cfg, x) {
  const store = x.store;
  const dup = store.findOne('work_queue', (w) =>
    w.run_id === cfg.run_id && w.task_key === cfg.task_key && w.origin === 'task' && w.status === 'pending');
  if (dup) return { queued: false, work_item_id: dup.id, duplicated: true };
  // Usuario reservado (opcional): la tarea queda dirigida a esa persona. Resolvemos su
  // nombre humano aca (unico lugar con el store) para pintarlo sin re-consultar.
  const assignedUser = cfg.assigned_user != null ? Number(cfg.assigned_user) : null;
  let assignedUserLabel = null;
  if (assignedUser != null) {
    const u = store.get('users', assignedUser);
    assignedUserLabel = u ? (u.full_name || u.username) : `Usuario ${assignedUser}`;
  }
  const item = store.insert('work_queue', {
    run_id: cfg.run_id,
    kawa_slug: cfg.kawa_slug || null,
    task_key: cfg.task_key,
    origin: 'task',
    kind: cfg.kind || 'form',
    surface: cfg.surface || 'desktop',
    action_type: cfg.action_type || null,
    title: cfg.title || cfg.task_key,
    assigned_profile: cfg.assigned_profile || null,
    assigned_user: assignedUser,
    assigned_user_label: assignedUserLabel,
    form: cfg.form || {},
    status: 'pending',
    created_at: new Date().toISOString(),
  });
  // Depuracion (canal 'queue'): traza el encolado cuando el canal esta ON.
  debugTrace(store, 'queue', 'enqueue', {
    run_id: item.run_id, work_item_id: item.id, task_key: item.task_key,
    surface: item.surface, kind: item.kind, assigned_profile: item.assigned_profile,
    assigned_user: item.assigned_user ?? null,
  });
  return { queued: true, work_item_id: item.id, surface: item.surface, assigned_profile: item.assigned_profile, assigned_user: item.assigned_user };
}
