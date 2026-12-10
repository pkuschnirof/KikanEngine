// Auditoria de flujos: enumera cada kawa/sazanami, sus tareas y acciones, y verifica contra
// el MOTOR REAL (no de memoria) que cada pieza esta cableada:
//  - tarea manual  -> exec_view declarado + validador (plugin) REGISTRADO en el motor.
//  - accion plugin -> el plugin referenciado esta REGISTRADO (getPlugin).
//  - accion generica (condition/approval/notify/...) -> el action_type esta REGISTRADO.
// Salida: JSON con la matriz completa + lista de huecos. Uso: node scripts/audit_flows.mjs
import { buildSystem } from '../apps/api/src/engine/bootstrap.js';
import { getPlugin, hasAction } from '../apps/api/src/engine/actions/registry.js';
import { taskExecution, formDescriptor } from '../apps/api/src/engine/workQueue.js';
import { i18n } from '../apps/api/src/catalog/loader.js';

const system = buildSystem({ seedDemo: true });
const { catalog } = system;
const gaps = [];
const flows = [];

for (const [slug, def] of catalog.pipelines) {
  const tasks = (def.tasks || []).map((t) => {
    const exec = taskExecution(t);
    const fd = formDescriptor(t, { i18n, lang: 'es' });
    const row = {
      key: t.key, stage: t.stage_slug, exec,
      exec_view: exec === 'manual' ? fd.exec_view : null,
      validator: exec === 'manual' ? fd.validator : null,
      validator_ok: exec === 'manual' ? (typeof getPlugin(fd.validator) === 'function') : true,
      fields: (fd.fields || []).map((f) => f.key),
    };
    if (exec === 'manual' && !row.validator_ok) gaps.push(`${slug}.${t.key}: validador '${fd.validator}' NO registrado`);
    return row;
  });
  const actions = (def.workflow_actions || []).map((a) => {
    const type = a.action_type;
    let ok = true, detail = type;
    if (type === 'plugin') {
      const p = (a.config_json || {}).plugin;
      detail = `plugin:${p}`;
      ok = typeof getPlugin(p) === 'function';
      if (!ok) gaps.push(`${slug}@${a.phase_key}/${a.event}: plugin '${p}' NO registrado`);
    } else {
      ok = hasAction(type);
      if (!ok) gaps.push(`${slug}@${a.phase_key}/${a.event}: action_type '${type}' NO registrado`);
    }
    return { phase: a.phase_key, event: a.event, type: detail, assign_mode: a.assign_mode, ok };
  });
  flows.push({ slug, module: def.module || null, surface: def.surface || null, name: i18n(def.name_i18n, 'es'), tasks, actions });
}

const sazanamis = [];
for (const [slug, def] of (catalog.sazanamis || new Map())) {
  const steps = (def.actions || def.steps || []).map((s) => {
    const type = s.action_type || s.type;
    let ok = true, detail = type;
    if (type === 'plugin') { const p = (s.config_json || {}).plugin; detail = `plugin:${p}`; ok = typeof getPlugin(p) === 'function'; if (!ok) gaps.push(`sazanami ${slug}: plugin '${p}' NO registrado`); }
    else { ok = hasAction(type); if (!ok) gaps.push(`sazanami ${slug}: action_type '${type}' NO registrado`); }
    return { type: detail, ok };
  });
  sazanamis.push({ slug, name: i18n(def.name_i18n, 'es'), trigger: def.trigger_type || def.trigger || null, steps });
}

console.log(JSON.stringify({
  summary: {
    pipelines: flows.length,
    sazanamis: sazanamis.length,
    tasks_total: flows.reduce((n, f) => n + f.tasks.length, 0),
    tasks_manual: flows.reduce((n, f) => n + f.tasks.filter((t) => t.exec === 'manual').length, 0),
    actions_total: flows.reduce((n, f) => n + f.actions.length, 0),
    gaps: gaps.length,
  },
  gaps,
  flows,
  sazanamis,
}, null, 2));
