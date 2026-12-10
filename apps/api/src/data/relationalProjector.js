// Proyector relacional 3NF (read-model derivado).
//
// engine_rows (JSON por fila) es y sigue siendo la FUENTE DE LA VERDAD, fiel al 100%.
// Este modulo PROYECTA cada fila del motor a las tablas relacionales del esquema 0001/0003
// para habilitar SQL externo (API con acceso por consulta) + busqueda FULLTEXT. La proyeccion
// es BEST-EFFORT y DERIVADA: si una fila no encaja en su tabla (FK huerfana, overflow), se
// LOGUEA y se sigue -- nunca se pierde el dato, porque engine_rows lo conserva y el backfill
// al arrancar reproyecta todo desde la fuente. Esto respeta SQ 0.3 (cero dano silencioso):
// el read-model puede quedar incompleto y auto-sanarse, la fuente jamas.
//
// Reconciliacion de asimetrias productor/consumidor (SQ 7), detectadas leyendo los writers:
//   pipeline_runs.context          -> context_json
//   run_tasks.result               -> result_json
//   mobile_intents.result          -> result_json   (config_json ya coincide)
//   run_events.data                -> data_json
//   workflow_execution_log.out     -> out_json
//   warehouse_freezes.at           -> frozen_at
//   snapshot_corrections.from/to/at-> from_qty/to_qty/corrected_at
//   sazanami_runs.trigger_payload/steps/step_outputs -> *_json
//   sazanami_dlq.trigger_payload   -> trigger_payload_json
//   user_profiles / stock_snapshots: PK compuesta natural (se descarta el id sintetico del store)
// ASCII puro.
import { logger } from '../observability/logger.js';

const ISO_DT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;

// spec por tabla del MOTOR: { target, pk:[cols], rename:{campoMotor:columna}, json:Set<columna>, columns:[columnas relacionales] }
// columns es la lista blanca: cualquier campo del motor fuera de ella se descarta (la fuente ya lo guarda).
export const SPECS = {
  users: { target: 'users', pk: ['id'], columns: ['id', 'username', 'password_hash', 'full_name', 'email', 'phone_number', 'active', 'created_at'] },
  profiles: { target: 'profiles', pk: ['id'], json: ['permissions_json'], columns: ['id', 'slug', 'name', 'location_scope', 'permissions_json', 'created_at'] },
  user_profiles: { target: 'user_profiles', pk: ['user_id', 'profile_id'], columns: ['user_id', 'profile_id'] },
  locations: { target: 'locations', pk: ['id'], columns: ['id', 'kind', 'name'] },
  products: { target: 'products', pk: ['id'], json: ['attributes_json'], columns: ['id', 'code', 'name', 'is_material', 'is_finished', 'is_semifinished', 'base_uom', 'reorder_point', 'photo_url', 'attributes_json', 'active', 'created_at'] },
  product_presentations: { target: 'product_presentations', pk: ['id'], columns: ['id', 'product_id', 'parent_id', 'level_name', 'barcode', 'qty_per_parent', 'created_at'] },
  price_lists: { target: 'price_lists', pk: ['id'], columns: ['id', 'code', 'name', 'currency', 'active', 'created_at'] },
  price_list_versions: { target: 'price_list_versions', pk: ['id'], columns: ['id', 'price_list_id', 'version', 'status', 'effective_from', 'effective_to', 'notes', 'created_by', 'published_at', 'created_at'] },
  price_list_items: { target: 'price_list_items', pk: ['id'], columns: ['id', 'version_id', 'product_id', 'presentation_id', 'unit_price'] },
  recipes: { target: 'recipes', pk: ['id'], columns: ['id', 'output_product_id', 'version', 'active_version', 'name', 'yield_qty', 'status', 'created_at'] },
  recipe_items: { target: 'recipe_items', pk: ['id'], columns: ['id', 'recipe_id', 'component_product_id', 'qty', 'uom'] },
  production_lots: { target: 'production_lots', pk: ['id'], columns: ['id', 'code', 'product_id', 'recipe_id', 'planned_qty', 'status', 'created_by', 'created_at', 'closed_at'] },
  stock_movements: { target: 'stock_movements', pk: ['id'], columns: ['id', 'product_id', 'location_kind', 'qty', 'lot_id', 'reason', 'actor_id', 'idem_key', 'signed_at'] },
  stock_snapshots: { target: 'stock_snapshots', pk: ['product_id', 'location_kind'], columns: ['product_id', 'location_kind', 'qty', 'recomputed_at'] },
  snapshot_corrections: { target: 'snapshot_corrections', pk: ['id'], rename: { from: 'from_qty', to: 'to_qty', at: 'corrected_at' }, columns: ['id', 'product_id', 'location_kind', 'from_qty', 'to_qty', 'corrected_at'] },
  consumption_history: { target: 'consumption_history', pk: ['id'], columns: ['id', 'product_id', 'year', 'month', 'qty'] },
  mrp_alerts: { target: 'mrp_alerts', pk: ['id'], columns: ['id', 'product_id', 'at'] },
  pipeline_runs: { target: 'pipeline_runs', pk: ['id'], rename: { context: 'context_json' }, json: ['context_json'], columns: ['id', 'pipeline_slug', 'current_stage', 'run_status', 'context_json', 'created_by', 'created_at', 'updated_at', 'closed_at'] },
  run_tasks: { target: 'run_tasks', pk: ['id'], rename: { result: 'result_json' }, json: ['result_json'], columns: ['id', 'run_id', 'stage_slug', 'task_key', 'title', 'assign_mode', 'mobile_action_type', 'required', 'status', 'result_json', 'completed_by', 'completed_at'] },
  mobile_intents: { target: 'mobile_intents', pk: ['id'], rename: { result: 'result_json' }, json: ['config_json', 'result_json'], columns: ['id', 'run_id', 'task_key', 'workflow_action_id', 'action_type', 'assign_mode', 'assigned_profile', 'config_json', 'status', 'result_json', 'created_at', 'completed_at'] },
  approval_requests: { target: 'approval_requests', pk: ['id'], columns: ['id', 'run_id', 'task_key', 'approvers_profile', 'template_slug', 'status', 'decided_by', 'reason', 'created_at', 'decided_at'] },
  run_events: { target: 'run_events', pk: ['id'], rename: { data: 'data_json' }, json: ['data_json'], columns: ['id', 'run_id', 'kind', 'data_json', 'at'] },
  workflow_execution_log: { target: 'workflow_execution_log', pk: ['id'], rename: { out: 'out_json' }, json: ['out_json'], columns: ['id', 'run_id', 'action_type', 'event', 'status', 'out_json', 'at'] },
  warehouse_freezes: { target: 'warehouse_freezes', pk: ['id'], rename: { at: 'frozen_at' }, columns: ['id', 'location_kind', 'run_id', 'status', 'frozen_at', 'released_at'] },
  notifications: { target: 'notifications', pk: ['id'], columns: ['id', 'run_id', 'channel', 'template_slug', 'body', 'created_at'] },
  sazanami_runs: { target: 'sazanami_runs', pk: ['id'], rename: { trigger_payload: 'trigger_payload_json', steps: 'steps_json', step_outputs: 'step_outputs_json' }, json: ['trigger_payload_json', 'steps_json', 'step_outputs_json'], columns: ['id', 'recipe_slug', 'recipe_version', 'trigger_payload_json', 'status', 'steps_json', 'step_outputs_json', 'triggered_at', 'started_at', 'completed_at', 'duration_ms'] },
  sazanami_dlq: { target: 'sazanami_dlq', pk: ['id'], rename: { trigger_payload: 'trigger_payload_json' }, json: ['trigger_payload_json'], columns: ['id', 'recipe_slug', 'source_run_id', 'trigger_payload_json', 'error', 'status', 'failed_at'] },
  tenant_branding: { target: 'tenant_branding', pk: ['id'], json: ['tokens_json'], columns: ['id', 'company_name', 'logo_url', 'accent_hex', 'bg_hex', 'surface_hex', 'text_hex', 'tokens_json', 'updated_at'] },
  rag_documents: { target: 'rag_documents', pk: ['id'], columns: ['id', 'ref', 'kind', 'title', 'text', 'tokens', 'indexed_at'] },
};

// Orden FK-seguro para el backfill completo (padres antes que hijos).
export const PROJECTION_ORDER = [
  'users', 'profiles', 'user_profiles', 'locations', 'products', 'product_presentations',
  'price_lists', 'price_list_versions', 'price_list_items',
  'recipes', 'recipe_items', 'production_lots', 'stock_movements', 'stock_snapshots',
  'snapshot_corrections', 'consumption_history', 'mrp_alerts', 'pipeline_runs', 'run_tasks',
  'mobile_intents', 'approval_requests', 'run_events', 'workflow_execution_log',
  'warehouse_freezes', 'notifications', 'sazanami_runs', 'sazanami_dlq', 'tenant_branding',
  'rag_documents',
];

function coerce(value, isJson) {
  if (value === undefined) return undefined;
  if (isJson) return value == null ? null : JSON.stringify(value);
  if (value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  // Fechas ISO del motor ('...T...Z') -> DATETIME de MySQL 'YYYY-MM-DD HH:MM:SS' (UTC; pool en tz Z).
  if (typeof value === 'string' && ISO_DT.test(value)) return value.slice(0, 19).replace('T', ' ');
  return value;
}

// Mapea una fila del motor a { target, columns:[], values:[], pk:[] } lista para un upsert parametrico.
// Devuelve null si la tabla no se proyecta o no quedan columnas mapeables.
export function projectRow(engineTable, row) {
  const spec = SPECS[engineTable];
  if (!spec || row == null) return null;
  const allowed = new Set(spec.columns);
  const jsonCols = new Set(spec.json || []);
  const rename = spec.rename || {};
  const columns = [];
  const values = [];
  for (const [k, v] of Object.entries(row)) {
    const col = rename[k] || k;
    if (!allowed.has(col)) continue; // fuera de la lista blanca (p.ej. id sintetico en PK compuesta)
    const cv = coerce(v, jsonCols.has(col));
    if (cv === undefined) continue;
    columns.push(col);
    values.push(cv);
  }
  if (!columns.length) return null;
  return { target: spec.target, columns, values, pk: spec.pk };
}

// SQL de upsert idempotente para una fila proyectada.
export function upsertSql(p) {
  const cols = p.columns.map((c) => `\`${c}\``).join(', ');
  const placeholders = p.columns.map(() => '?').join(', ');
  const pkSet = new Set(p.pk);
  const updates = p.columns.filter((c) => !pkSet.has(c)).map((c) => `\`${c}\` = VALUES(\`${c}\`)`);
  // Si todas las columnas son PK (ej. user_profiles), el upsert no cambia nada: no-op idempotente.
  const tail = updates.length ? ` ON DUPLICATE KEY UPDATE ${updates.join(', ')}` : ` ON DUPLICATE KEY UPDATE \`${p.pk[0]}\` = VALUES(\`${p.pk[0]}\`)`;
  return `INSERT INTO \`${p.target}\` (${cols}) VALUES (${placeholders})${tail}`;
}

// SQL + valores para borrar la proyeccion de una fila (por su PK, tomada de la fila del motor).
export function deleteSql(engineTable, row) {
  const spec = SPECS[engineTable];
  if (!spec || row == null) return null;
  const rename = spec.rename || {};
  const inv = {}; // columna -> campoMotor
  for (const [k, col] of Object.entries(rename)) inv[col] = k;
  const where = [];
  const values = [];
  for (const col of spec.pk) {
    const field = inv[col] || col;
    const v = row[field];
    if (v === undefined || v === null) return null; // sin PK completa no borramos (evita borrado masivo)
    where.push(`\`${col}\` = ?`);
    values.push(v);
  }
  return { sql: `DELETE FROM \`${spec.target}\` WHERE ${where.join(' AND ')}`, values };
}

// Proyeccion write-through de UNA fila (best-effort). No lanza: loguea y sigue.
export async function projectOne(pool, engineTable, row) {
  const p = projectRow(engineTable, row);
  if (!p) return false;
  try {
    await pool.query(upsertSql(p), p.values);
    return true;
  } catch (e) {
    logger.error('projector', 'fila no proyectada', { table: engineTable, code: e.code, message: e.message });
    return false;
  }
}

// Borrado write-through de UNA fila (best-effort).
export async function deleteOne(pool, engineTable, row) {
  const d = deleteSql(engineTable, row);
  if (!d) return false;
  try {
    await pool.query(d.sql, d.values);
    return true;
  } catch (e) {
    logger.error('projector', 'fila no borrada de la proyeccion', { table: engineTable, code: e.code, message: e.message });
    return false;
  }
}

// Backfill completo desde el working set del motor (mapa tabla->Map(id,row)).
// Idempotente (upsert). Reproyecta en orden FK-seguro. Devuelve conteo por tabla.
export async function projectAll(pool, tables) {
  const counts = {};
  for (const engineTable of PROJECTION_ORDER) {
    const map = tables.get(engineTable);
    if (!map || map.size === 0) continue;
    let ok = 0;
    for (const row of map.values()) {
      if (await projectOne(pool, engineTable, row)) ok++;
    }
    counts[engineTable] = ok;
  }
  return counts;
}
