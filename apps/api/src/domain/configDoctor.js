// Config doctor: chequeo de integridad de la config declarativa (kawas + sus tareas y
// acciones). Es la herramienta de "probar en UAT antes de promover a PRD": detecta nodos
// que quedarian sin resolver en ejecucion ANTES de que rompan una corrida. Solo reporta lo
// que se puede afirmar con certeza (cero falsos positivos, SQ 1): referencias a etapas
// inexistentes, exec_view fuera del set valido, validador/vista de aprobacion no registrados,
// y bindings de accion que el motor no puede ejecutar (cascaron). ASCII puro.
import { getPlugin, hasAction } from '../engine/actions/registry.js';
import { listApprovalViews } from '../engine/approval_views/index.js';
import { listReviewViews } from '../engine/review_views/index.js';

// exec_views que el sistema RESUELVE de verdad: los del selector /admin/config/task-plugins
// (form/recipe_editor/inventory_count/scan/sign/approval/review) MAS 'count'. El nombre 'count'
// lo usa el seed toma_inventario; 'inventory_count' lo ofrece el selector del disenador. Ya NO
// hay divergencia funcional: el TaskFormPanel del web trata AMBOS como la vista de conteo (deriva
// la diferencia igual), asi que se aceptan los dos aca (elijas cual elijas, la toma funciona).
const VALID_EXEC_VIEWS = new Set(['form', 'recipe_editor', 'inventory_count', 'count', 'scan', 'sign', 'approval', 'review']);

export function runConfigDoctor(system) {
  const { catalog } = system;
  const findings = [];
  const add = (level, code, where, message) => findings.push({ level, code, where, message });
  const approvalViews = new Set(listApprovalViews().map((v) => v.slug));
  const reviewViews = new Set(listReviewViews().map((v) => v.slug));
  let pipelines = 0, tasks = 0, actions = 0;

  for (const [slug, def] of catalog.pipelines) {
    pipelines += 1;
    const stages = new Set((def.stages || []).map((s) => s.slug));
    if (!stages.size) add('error', 'E_NO_STAGES', slug, 'el kawa no tiene etapas');

    for (const t of def.tasks || []) {
      tasks += 1;
      const tk = t.key || t.slug || '?';
      const where = `${slug}.tasks.${tk}`;
      if (t.stage_slug && !stages.has(t.stage_slug)) add('error', 'E_STAGE_REF', where, `apunta a la etapa inexistente "${t.stage_slug}"`);
      if (t.exec_view && !VALID_EXEC_VIEWS.has(t.exec_view)) add('error', 'E_EXEC_VIEW', where, `exec_view "${t.exec_view}" no es una vista valida`);
      if (t.validator && !getPlugin(t.validator)) add('warn', 'W_VALIDATOR', where, `el validador "${t.validator}" no esta registrado (la tarea caeria al default validate_task)`);
      if (t.review_view && !reviewViews.has(t.review_view)) add('warn', 'W_REVIEW_VIEW', where, `la vista de revision "${t.review_view}" no esta registrada (caeria a la generica)`);
    }

    for (const wa of def.workflow_actions || []) {
      actions += 1;
      const cfg = wa.config_json || {};
      const label = wa.action_type === 'plugin' ? (cfg.plugin || '(sin plugin)') : (wa.action_type || '?');
      const where = `${slug}.actions.${wa.phase_key || ''}:${label}`;
      if (wa.phase_key && !stages.has(wa.phase_key)) add('error', 'E_PHASE_REF', where, `apunta a la etapa inexistente "${wa.phase_key}"`);
      if (wa.action_type === 'plugin') {
        if (!cfg.plugin) add('error', 'E_NO_BINDING', where, 'accion de tipo plugin sin config_json.plugin (nodo sin cuerpo)');
        else if (!getPlugin(cfg.plugin)) add('error', 'E_PLUGIN_MISSING', where, `el plugin "${cfg.plugin}" no esta registrado en el motor`);
      } else if (wa.action_type && !hasAction(wa.action_type)) {
        add('error', 'E_ACTION_TYPE', where, `el action_type "${wa.action_type}" no lo conoce el motor`);
      }
      if (cfg.approval_view && !approvalViews.has(cfg.approval_view)) add('warn', 'W_APPROVAL_VIEW', where, `la vista de aprobacion "${cfg.approval_view}" no esta registrada (caeria a la generica)`);
    }
  }

  const errors = findings.filter((f) => f.level === 'error').length;
  const warnings = findings.filter((f) => f.level === 'warn').length;
  return {
    ok: errors === 0,
    summary: { pipelines, tasks, actions, errors, warnings },
    findings,
  };
}
