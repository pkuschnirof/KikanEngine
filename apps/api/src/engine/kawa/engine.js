// KawaEngine: runtime de los pipelines declarativos (kawa).
// Una "corrida" = una fila pipeline_runs + sus run_tasks. No hay stepper autonomo:
// el avance ocurre al completar tareas o cuando una accion `condition` ramifica.
// Portado de la semantica de WorkflowEngine::dispatch (on_enter / on_complete).
import { getAction, getPlugin } from '../actions/registry.js';
import { runGuards } from '../guards/index.js';
import { taskSurface, taskKind, taskProfile, taskUser, formDescriptor, taskExecution, requiredFieldsOf } from '../workQueue.js';
import { i18n } from '../../catalog/loader.js';
import { DomainError } from '../../domain/errors.js';
import { levelEnabled } from '../../observability/logging.js';
import { effectiveScope, domainVisible, subdomainVisible } from '../../config/domains.js';

const TERMINAL = new Set(['won', 'lost', 'completed', 'cancelled']);

// Nivel de traza por tipo de evento (ver observability/logging.js).
const EVENT_LEVEL = {
  run_started: 'info', stage_enter: 'info', stage_complete: 'info',
  task_completed: 'info', approval_decided: 'info',
  action_error: 'error',
};

export class KawaEngine {
  constructor({ store, catalog, sazanami = null, lang = 'es' }) {
    this.store = store;
    this.catalog = catalog;
    this.sazanami = sazanami;
    this.lang = lang;
  }

  def(slug) {
    const d = this.catalog.pipelines.get(slug);
    if (!d) throw new DomainError('E_NO_PIPELINE', `No existe el pipeline '${slug}'.`, 'La definicion kawa no esta cargada en el catalogo.', 'Verifique definitions/pipelines.', 404);
    return d;
  }
  _stages(def) {
    return [...def.stages].sort((a, b) => a.sort_order - b.sort_order);
  }
  _firstStage(def) {
    return this._stages(def)[0];
  }
  _stage(def, slug) {
    return def.stages.find((s) => s.slug === slug) || null;
  }
  _nextStage(def, slug) {
    const ordered = this._stages(def);
    const i = ordered.findIndex((s) => s.slug === slug);
    return i >= 0 && i + 1 < ordered.length ? ordered[i + 1] : null;
  }
  _tasks(def, stageSlug) {
    return (def.tasks || [])
      .filter((t) => t.stage_slug === stageSlug)
      .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  }
  _actions(def, phaseKey, event) {
    return (def.workflow_actions || [])
      .filter((a) => (a.phase_key === phaseKey || a.phase_key == null) && a.event === event)
      .sort((a, b) => (a.execution_order || 0) - (b.execution_order || 0));
  }

  _buildCtx(run, extra = {}) {
    return { run: { id: run.id, current_stage: run.current_stage, ...(run.context || {}) }, ...extra };
  }
  _event(run, kind, data) {
    const level = EVENT_LEVEL[kind] || 'info';
    if (!levelEnabled(level)) return;
    this.store.insert('run_events', { run_id: run.id, level, kind, data, at: new Date().toISOString() });
  }

  // AUD-FALT-08 (cerrado): hasta ahora, apagar un dominio/subdominio solo ocultaba la pantalla
  // -- el server igual dejaba arrancar el kawa si se lo invocaba directo (por API, por la Mesa,
  // por una agenda). Este candado hace que la VISIBILIDAD y la EJECUCION sean la misma regla:
  // si el admin lo apago, tampoco arranca, venga de donde venga la orden.
  _assertDomainEnabled(def, pipelineSlug) {
    const scope = effectiveScope('kawa', pipelineSlug, def.domain, def.module);
    if (!domainVisible(scope.domain) || (scope.module && !subdomainVisible(scope.module))) {
      throw new DomainError(
        'E_DOMAIN_DISABLED',
        `El circuito '${pipelineSlug}' esta en un dominio/modulo apagado`,
        `El dominio '${scope.domain}'${scope.module ? ` / modulo '${scope.module}'` : ''} esta deshabilitado en Sistema > Dominios y subdominios.`,
        'Habilite el dominio/modulo antes de iniciar este circuito, o revise la asignacion en Capacidades del sistema.',
        409,
      );
    }
  }

  // --- Arranque de una corrida ---
  async startRun(pipelineSlug, { context = {}, user = null } = {}) {
    const def = this.def(pipelineSlug);
    this._assertDomainEnabled(def, pipelineSlug);
    const first = this._firstStage(def);
    const run = this.store.insert('pipeline_runs', {
      pipeline_slug: pipelineSlug,
      current_stage: first.slug,
      run_status: 'active',
      context,
      created_by: user?.id || null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    this._event(run, 'run_started', { pipeline: pipelineSlug });
    await this._enterStage(run, first.slug, { user });
    return this.store.get('pipeline_runs', run.id);
  }

  // --- Entrar a una etapa: materializa tareas + corre acciones on_enter ---
  async _enterStage(run, stageSlug, { user = null, _depth = 0 } = {}) {
    if (_depth > 100) throw new DomainError('E_STAGE_LOOP', 'Bucle de etapas detectado.', 'Las condiciones ramifican en ciclo.', 'Revise then_advance_to/else_advance_to.', 500);
    const def = this.def(run.pipeline_slug);
    const stage = this._stage(def, stageSlug);
    if (!stage) throw new DomainError('E_NO_STAGE', `Etapa '${stageSlug}' inexistente.`, 'La accion apunta a una etapa que no existe.', 'Corrija la definicion.', 500);

    this.store.update('pipeline_runs', run.id, { current_stage: stageSlug, updated_at: new Date().toISOString() });
    run = this.store.get('pipeline_runs', run.id);
    this._event(run, 'stage_enter', { stage: stageSlug });

    // etapa terminal: cerrar corrida
    if (TERMINAL.has(stage.stage_type)) {
      const status = stage.stage_type === 'lost' || stage.stage_type === 'cancelled' ? stage.stage_type : 'completed';
      this.store.update('pipeline_runs', run.id, { run_status: status, closed_at: new Date().toISOString() });
      await this._runActions(run, stageSlug, 'on_enter', { user });
      return;
    }

    // materializar tareas de la etapa
    for (const t of this._tasks(def, stageSlug)) {
      const existing = this.store.findOne('run_tasks', (rt) => rt.run_id === run.id && rt.stage_slug === stageSlug && rt.task_key === (t.key || `${stageSlug}_${t.sort_order}`));
      if (existing) continue;
      const isAuto = taskExecution(t) === 'automatic';
      const rt = this.store.insert('run_tasks', {
        run_id: run.id,
        stage_slug: stageSlug,
        task_key: t.key || `${stageSlug}_${t.sort_order}`,
        title: i18n(t.name_i18n, this.lang),
        assign_mode: t.assign_mode || 'user',
        mobile_action_type: t.mobile_action_type || null,
        required: t.required !== false,
        // Las tareas 'automatic' representan trabajo que hacen las acciones, no una
        // persona; se dan por hechas al materializarse (el trabajo real corre en on_complete).
        status: isAuto ? 'done' : 'pending',
        completed_by: isAuto ? 'system' : null,
        completed_at: isAuto ? new Date().toISOString() : null,
        result: null,
      });
      // step MANUAL (mobile o escritorio): se encola en la cola de trabajo del perfil
      // responsable via el plugin enqueue_task -> lo hace el orquestador, no codigo a mano.
      // Una sola cola compartida por celular y consola; la SUPERFICIE decide donde se opera.
      if (!isAuto) {
        const enqueue = getPlugin('enqueue_task');
        if (enqueue) {
          await enqueue({
            run_id: run.id,
            kawa_slug: def.slug,
            task_key: rt.task_key,
            title: rt.title,
            kind: taskKind(t),
            surface: taskSurface(t),
            assigned_profile: taskProfile(def, t),
            assigned_user: taskUser(t),
            action_type: t.mobile_action_type || null,
            form: formDescriptor(t, { i18n, lang: this.lang }),
          }, { run, store: this.store, user });
        }
      }
    }

    // correr acciones on_enter (pueden ramificar etapa)
    const advance = await this._runActions(run, stageSlug, 'on_enter', { user });
    if (advance) return this._enterStage(this.store.get('pipeline_runs', run.id), advance, { user, _depth: _depth + 1 });

    // evaluar avance: cubre etapas de solo-automaticas y desbloqueo si no quedan tareas humanas.
    await this._maybeAdvanceStage(this.store.get('pipeline_runs', run.id), { user, _depth: _depth + 1 });
  }

  // --- Correr las acciones de un evento; devuelve slug de etapa a avanzar si una condition lo pide ---
  async _runActions(run, phaseKey, event, { user = null } = {}) {
    const def = this.def(run.pipeline_slug);
    let advanceTo = null;
    for (const a of this._actions(def, phaseKey, event)) {
      const handler = getAction(a.action_type);
      const x = { run, ctx: this._buildCtx(run), user, store: this.store, engine: this, idempotencyKey: null };
      let out;
      if (!handler) {
        out = { ok: false, note: 'action_type_no_registrado', action_type: a.action_type };
      } else {
        try {
          out = await handler(a, x);
        } catch (e) {
          this._event(run, 'action_error', { action_type: a.action_type, error: e.message });
          if (!a.continue_on_error) throw e;
          out = { ok: false, error: e.message };
        }
      }
      const execStatus = out?.ok === false ? 'error' : 'ok';
      if (levelEnabled(execStatus === 'error' ? 'error' : 'info')) {
        this.store.insert('workflow_execution_log', { run_id: run.id, action_type: a.action_type, event, status: execStatus, out, at: new Date().toISOString() });
      }
      if (out?.advance_to) advanceTo = out.advance_to;
    }
    return advanceTo;
  }

  // --- Completar una tarea ---
  async completeTask(runId, taskKey, { user = null, result = {}, idempotencyKey = null } = {}) {
    const run = this.store.get('pipeline_runs', runId);
    if (!run) throw new DomainError('E_NO_RUN', `Corrida ${runId} inexistente.`, 'No hay pipeline_run con ese id.', 'Verifique el id.', 404);
    if (run.run_status !== 'active') throw new DomainError('E_RUN_CLOSED', 'La corrida no esta activa.', `Estado actual: ${run.run_status}.`, 'No se pueden completar tareas de una corrida cerrada.', 409);
    const rt = this.store.findOne('run_tasks', (t) => t.run_id === runId && t.task_key === taskKey);
    if (!rt) throw new DomainError('E_NO_TASK', `Tarea '${taskKey}' inexistente en la corrida.`, 'No hay run_task con esa clave.', 'Verifique el task_key.', 404);
    if (rt.status === 'done') return { run, task: rt, alreadyDone: true };

    const def = this.def(run.pipeline_slug);
    const tdef = (def.tasks || []).find((t) => (t.key || `${t.stage_slug}_${t.sort_order}`) === taskKey);

    // guards declarados en la tarea (control por oposicion, etc.)
    await runGuards(tdef?.guards, { user, run, config: { ...(tdef?.guard_config || {}), ...result }, idempotencyKey });

    // validacion de INTEGRIDAD del step al dar "Done": plugin VALIDADOR configurable POR
    // TAREA (tdef.validator; default 'validate_task'). Corre en el motor, es orquestable por
    // config y puede hacer chequeos de dominio (anti-ciclo, cantidades > 0, coherencia)
    // ademas de los required_fields. El motor rechaza el complete si valid === false.
    const validatorSlug = tdef?.validator || 'validate_task';
    const validate = getPlugin(validatorSlug);
    if (validate) {
      const vr = await validate(
        { result, required_fields: requiredFieldsOf(tdef || {}), task: tdef || null },
        { run, store: this.store, user },
      );
      if (vr && vr.valid === false) {
        const detail = vr.reason || `Faltan datos requeridos: ${(vr.missing || []).join(', ')}.`;
        throw new DomainError('E_TASK_INVALID', 'El step no paso la validacion.', detail, 'Corrija los datos del formulario y reintente.', 422);
      }
    }

    this.store.update('run_tasks', rt.id, { status: 'done', result, completed_by: user?.id || null, completed_at: new Date().toISOString() });
    this._event(run, 'task_completed', { task_key: taskKey });

    // Mezclar el resultado del step en el CONTEXTO de la corrida: asi lo que produjo la
    // pantalla de ejecucion (ej: la formula editada del cambio de receta -> proposed_items,
    // proposed_yield, new_version) queda visible para las acciones siguientes via {run.<campo>}
    // (bom_impact, activate_recipe_version, ...). Sin esto, la edicion hecha al ejecutar la
    // tarea se perdia: el motor guardaba el result en la tarea pero nunca en el contexto.
    // Solo claves planas de un result objeto; un result vacio no pisa el contexto.
    if (result && typeof result === 'object' && !Array.isArray(result) && Object.keys(result).length) {
      this.store.update('pipeline_runs', run.id, { context: { ...(run.context || {}), ...result }, updated_at: new Date().toISOString() });
    }

    // cerrar el item de la cola de trabajo de este step (mobile o escritorio).
    for (const w of this.store.find('work_queue', (m) => m.run_id === runId && m.task_key === taskKey && m.origin === 'task' && m.status === 'pending')) {
      this.store.update('work_queue', w.id, { status: 'done', result, completed_by: user?.id || null, completed_at: new Date().toISOString() });
    }

    await this._maybeAdvanceStage(this.store.get('pipeline_runs', runId), { user });
    return { run: this.store.get('pipeline_runs', runId), task: this.store.get('run_tasks', rt.id) };
  }

  // Si todas las tareas requeridas de la etapa estan hechas -> on_complete + avanzar
  async _maybeAdvanceStage(run, { user = null, _depth = 0 } = {}) {
    if (run.run_status !== 'active') return;
    const def = this.def(run.pipeline_slug);
    const stageSlug = run.current_stage;
    const stageTasks = this.store.find('run_tasks', (t) => t.run_id === run.id && t.stage_slug === stageSlug);
    const pendingRequired = stageTasks.filter((t) => t.required && t.status !== 'done' && t.status !== 'skipped');
    if (pendingRequired.length > 0) return; // la etapa sigue abierta

    // bloqueada por aprobaciones pendientes?
    const pendingApprovals = this.store.find('approval_requests', (r) => r.run_id === run.id && r.status === 'pending');
    if (pendingApprovals.length > 0) return;

    const advance = await this._runActions(run, stageSlug, 'on_complete', { user });
    this._event(run, 'stage_complete', { stage: stageSlug });
    const target = advance || this._nextStage(def, stageSlug)?.slug;
    if (target) await this._enterStage(this.store.get('pipeline_runs', run.id), target, { user, _depth: (_depth || 0) + 1 });
  }

  // --- Resolver una aprobacion (Gerente) ---
  async decideApproval(approvalRequestId, { decision, user = null, reason = null } = {}) {
    const req = this.store.get('approval_requests', approvalRequestId);
    if (!req || req.status !== 'pending') throw new DomainError('E_NO_APPROVAL', 'Solicitud de aprobacion inexistente o ya resuelta.', 'No hay approval_request pendiente con ese id.', 'Verifique el id.', 404);
    this.store.update('approval_requests', approvalRequestId, { status: decision === 'approve' ? 'approved' : 'rejected', decided_by: user?.id || null, reason, decided_at: new Date().toISOString() });
    const run = this.store.get('pipeline_runs', req.run_id);
    this._event(run, 'approval_decided', { approval_id: approvalRequestId, decision });
    if (decision === 'approve') {
      await this._maybeAdvanceStage(run, { user });
    } else {
      this.store.update('pipeline_runs', run.id, { run_status: 'on_hold', updated_at: new Date().toISOString() });
    }
    return this.store.get('pipeline_runs', req.run_id);
  }
}
