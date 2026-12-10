// Auditoria de cambios de CONFIGURACION (append-only, consultable) + choke-point unico
// del ciclo de vida de la config declarativa.
//
// El sistema se configura permanentemente (crear/editar kawas, sazanamis, acciones,
// tareas, aprobaciones, roles, usuarios, branding, candados, agendas, traza). CADA una
// de esas mutaciones pasa por auditConfig(), que:
//   1) reindexa el corpus RAG (asistente de busqueda) cuando el cambio toca contenido
//      indexado (kawas/sazanamis/acciones/tareas) -> el asistente queda al dia SIN reiniciar.
//   2) asienta UNA fila en config_audit con quien / que / cuando -> traza consultable.
//
// config_audit es DERIVADA (registro de auditoria) pero APPEND-ONLY: la app nunca la pisa
// ni la borra (la retencion de traza NO la toca). Persiste por el mismo write-through que
// el resto del store (engine_rows) -> sobrevive reinicios, igual que run_events.
//
// La aplicacion ON-THE-FLY del cambio en si la hace el writer del catalogo (muta el Map
// vivo que los motores releen en cada dispatch) y la cola (re-deriva el form de la
// definicion viva). auditConfig NO aplica el cambio: lo registra y propaga sus efectos
// laterales (reindex + auditoria). Ver la seccion "Ciclo de vida de configuracion" del manual.
import { reindexRag } from '../domain/rag.js';

// Entidades cuyo cambio altera el corpus del asistente/busqueda -> disparan reindex.
// (Los roles/usuarios/branding/candados/claves/agendas/traza NO estan en el corpus.)
// 'view': una vista generativa se ingesta al corpus (rag.buildRagDocuments) -> al crear/editar/
// borrar una vista el asistente queda al dia sin reiniciar (auto-registro tambien en la RAG).
const CORPUS_ENTITIES = new Set(['pipeline', 'pipeline_structure', 'sazanami', 'action', 'view']);
const MAX_DETAIL_CHARS = 4000;

// Identidad de quien hace el cambio, para la columna actor de la auditoria.
export function actorOf(req) {
  return req?.user?.email || req?.user?.profile || req?.headers?.['x-profile'] || 'desconocido';
}

// Recorta el detalle para no guardar payloads enormes en la traza (la fuente de la
// verdad es la definicion en disco; la auditoria guarda el resumen del cambio).
function clampDetail(detail) {
  if (detail == null) return null;
  try {
    const s = JSON.stringify(detail);
    if (s.length > MAX_DETAIL_CHARS) return { truncated: true, chars: s.length };
    return detail;
  } catch {
    return null;
  }
}

// Asienta una fila de auditoria de configuracion. Append-only.
export function recordConfigChange(store, entry = {}) {
  const row = {
    at: new Date().toISOString(),
    actor: entry.actor || 'desconocido',
    entity: entry.entity || 'config',
    entity_slug: entry.entity_slug != null ? String(entry.entity_slug) : null,
    action: entry.action || 'update',
    summary: String(entry.summary || '').slice(0, 240),
    detail: clampDetail(entry.detail),
    // La config declarativa aplica en caliente (los motores releen el Map vivo). Los
    // plugins de CODIGO (archivos .plugin.js / vistas) se cargan al arrancar: por eso
    // este flag es false cuando el cambio requiere reinicio para tomar efecto.
    applied_on_the_fly: entry.applied_on_the_fly !== false,
    reindexed: !!entry.reindexed,
  };
  return store.insert('config_audit', row);
}

// Choke-point post-mutacion. Llamalo SIEMPRE despues de una mutacion de config exitosa.
// meta: { entity, entity_slug, action, summary, detail, reindex?, applied_on_the_fly? }
// - reindex: fuerza (true) o inhibe (false) el reindex; por defecto se decide por entity.
// Devuelve la fila de auditoria asentada (o null si fallara: es best-effort, nunca
// tumba la mutacion ya aplicada).
export function auditConfig(system, req, meta = {}) {
  const { store } = system;
  let reindexed = false;
  const wantsReindex = meta.reindex ?? CORPUS_ENTITIES.has(meta.entity);
  if (wantsReindex) {
    try {
      reindexRag(system);
      reindexed = true;
    } catch {
      // El corpus es derivado: un fallo de reindex no debe abortar el cambio ni la traza.
    }
  }
  try {
    return recordConfigChange(store, { actor: actorOf(req), reindexed, ...meta });
  } catch {
    return null;
  }
}

// Consulta de la traza de auditoria (consultable con buscador + filtros). Mas nuevo primero.
export function listConfigAudit(store, { entity = null, action = null, q = null, limit = 100 } = {}) {
  let rows = store.all('config_audit');
  if (entity) rows = rows.filter((r) => r.entity === entity);
  if (action) rows = rows.filter((r) => r.action === action);
  if (q) {
    const needle = String(q).toLowerCase();
    rows = rows.filter((r) => `${r.entity} ${r.entity_slug || ''} ${r.action} ${r.summary} ${r.actor}`.toLowerCase().includes(needle));
  }
  rows = rows.slice().sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const total = rows.length;
  const cap = Math.max(1, Math.min(1000, Number(limit) || 100));
  return { total, shown: Math.min(total, cap), items: rows.slice(0, cap) };
}
