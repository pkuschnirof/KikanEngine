// Orquestador: el "reloj" del motor declarativo.
import { logger } from '../observability/logger.js';
//
// Un tick() (lo llama un setInterval en index.js, y tambien a demanda el admin) hace:
//   1) Dispara las AGENDAS (tabla 'schedules') cuyo cron matchea el minuto actual:
//      target_kind 'kawa'      -> inicia una corrida del pipeline (kawa.startRun)
//      target_kind 'sazanami'  -> emite la automatizacion por slug (sazanami.emitBySlug)
//      Dedupe por minuto (last_fired_minute): un mismo cron no dispara dos veces en el
//      mismo minuto aunque el tick corra mas seguido.
//   2) Barrido de avance: reintenta avanzar cada corrida activa. El motor ya avanza al
//      completar una tarea o resolver una aprobacion; este barrido es la red de seguridad
//      para etapas de solo-acciones-automaticas (idempotente: si no hay nada que avanzar,
//      no toca nada). Los guards siguen mandando -- el barrido nunca saltea una tarea humana.
//
// Toda agenda persiste en 'schedules' (engine_rows -> sobrevive reinicio). El seed inicial
// deriva las agendas de los sazanamis schedule_cron del catalogo, para que aparezcan en la
// consola del Administrador sin cargar nada a mano.
import { cronMatches, assertValidCron } from './cron.js';
import { record, purgeTrace, getRetention } from '../observability/logging.js';
import { debugTrace } from '../observability/debug.js';

function isoMinute(d) {
  return d.toISOString().slice(0, 16); // 'YYYY-MM-DDTHH:MM'
}

export class Orchestrator {
  constructor({ store, catalog, kawa, sazanami }) {
    this.store = store;
    this.catalog = catalog;
    this.kawa = kawa;
    this.sazanami = sazanami;
    this._timer = null;
    this._lastPurgeDay = null;
    this._intervalMs = null;
    this._startedAt = null;
  }

  // Estado del reloj para la seccion Sistema (monitoreo).
  running() { return this._timer != null; }
  status() {
    return {
      running: this.running(),
      interval_ms: this._intervalMs,
      started_at: this._startedAt,
      schedules: this.store.all('schedules').length,
      schedules_enabled: this.store.all('schedules').filter((s) => s.enabled !== false).length,
    };
  }

  // Deriva agendas iniciales de los sazanamis schedule_cron del catalogo (idempotente por slug).
  seedFromCatalog() {
    for (const r of this.catalog.sazanami.values()) {
      if (r.trigger_type !== 'schedule_cron') continue;
      const expr = r.trigger_config_json?.cron_expr;
      if (!expr) continue;
      const exists = this.store.findOne('schedules', (s) => s.target_kind === 'sazanami' && s.target_slug === r.slug && s.origin === 'catalog');
      if (exists) continue;
      this.store.insert('schedules', {
        name: r.name_i18n?.es || r.slug,
        cron_expr: expr,
        target_kind: 'sazanami',
        target_slug: r.slug,
        context_json: {},
        enabled: r.active !== false,
        origin: 'catalog',
        run_count: 0,
        created_at: new Date().toISOString(),
      });
    }
    return this.store.all('schedules').length;
  }

  createSchedule(input = {}) {
    const { name, cron_expr, target_kind, target_slug, context, enabled } = input;
    if (!name) throw errValidation('Falta name', 'Una agenda necesita un nombre.', 'Envie name.');
    if (target_kind !== 'kawa' && target_kind !== 'sazanami') {
      throw errValidation('target_kind invalido', "Debe ser 'kawa' o 'sazanami'.", "Envie target_kind: 'kawa' | 'sazanami'.");
    }
    if (!target_slug) throw errValidation('Falta target_slug', 'La agenda apunta a un kawa o sazanami por slug.', 'Envie target_slug.');
    // El objetivo debe existir en el catalogo.
    const known = target_kind === 'kawa' ? this.catalog.pipelines.has(target_slug) : this.catalog.sazanami.has(target_slug);
    if (!known) throw errValidation(`${target_kind} '${target_slug}' inexistente`, 'No hay una definicion con ese slug.', `Revise el catalogo de ${target_kind}.`);
    let expr;
    try {
      expr = assertValidCron(cron_expr);
    } catch (e) {
      throw errValidation('cron invalido', e.message, "Use 5 campos estilo Linux, p.ej. '0 3 * * *' (3am diario).");
    }
    return this.store.insert('schedules', {
      name, cron_expr: expr, target_kind, target_slug,
      context_json: context || {}, enabled: enabled !== false,
      origin: 'user', run_count: 0, created_at: new Date().toISOString(),
    });
  }

  updateSchedule(id, patch = {}) {
    const s = this.store.get('schedules', Number(id));
    if (!s) throw errNotFound(`Agenda ${id} inexistente`);
    const next = {};
    if (patch.name != null) next.name = patch.name;
    if (patch.enabled !== undefined) next.enabled = patch.enabled !== false;
    if (patch.context !== undefined) next.context_json = patch.context || {};
    if (patch.cron_expr != null) {
      try {
        next.cron_expr = assertValidCron(patch.cron_expr);
      } catch (e) {
        throw errValidation('cron invalido', e.message, "Use 5 campos estilo Linux, p.ej. '*/15 * * * *'.");
      }
    }
    return this.store.update('schedules', s.id, next);
  }

  deleteSchedule(id) {
    const s = this.store.get('schedules', Number(id));
    if (!s) throw errNotFound(`Agenda ${id} inexistente`);
    this.store.remove('schedules', s.id);
    return { deleted: true, id: s.id };
  }

  // Dispara una agenda ahora mismo (usado por run-now y por el tick).
  async fire(schedule, now = new Date()) {
    record(this.store, 'info', null, 'schedule_fired', {
      schedule_id: schedule.id, name: schedule.name, target: `${schedule.target_kind}:${schedule.target_slug}`,
    });
    if (schedule.target_kind === 'kawa') {
      const run = await this.kawa.startRun(schedule.target_slug, { context: schedule.context_json || {}, user: null });
      return { kind: 'kawa', target: schedule.target_slug, run_id: run.id };
    }
    const res = await this.sazanami.emitBySlug(schedule.target_slug, {
      ...(schedule.context_json || {}), fired_at: now.toISOString(), schedule_id: schedule.id,
    });
    return { kind: 'sazanami', target: schedule.target_slug, run_ids: res.run_ids };
  }

  async runScheduleNow(id) {
    const s = this.store.get('schedules', Number(id));
    if (!s) throw errNotFound(`Agenda ${id} inexistente`);
    const now = new Date();
    const res = await this.fire(s, now);
    this.store.update('schedules', s.id, { last_run_at: now.toISOString(), last_result: res, run_count: (s.run_count || 0) + 1 });
    return res;
  }

  // Tick del orquestador. now inyectable para tests (sin esperar el reloj real).
  async tick(now = new Date()) {
    const out = { at: now.toISOString(), fired: [], errors: [], advanced: 0 };
    const minute = isoMinute(now);
    for (const s of this.store.all('schedules')) {
      if (s.enabled === false) continue;
      if (!s.cron_expr || !cronMatches(s.cron_expr, now)) continue;
      if (s.last_fired_minute === minute) continue; // ya disparo este minuto
      try {
        const res = await this.fire(s, now);
        this.store.update('schedules', s.id, {
          last_fired_minute: minute, last_run_at: now.toISOString(), last_result: res, run_count: (s.run_count || 0) + 1,
        });
        out.fired.push({ id: s.id, ...res });
      } catch (e) {
        this.store.update('schedules', s.id, { last_fired_minute: minute, last_error: e.message, last_error_at: now.toISOString() });
        out.errors.push({ id: s.id, error: e.message });
        record(this.store, 'error', null, 'schedule_error', { schedule_id: s.id, error: e.message });
      }
    }
    out.advanced = await this.advanceSweep();
    this._maybePurgeTrace(now);
    // Depuracion (canal 'orchestrator'): traza cada tick cuando el canal esta ON.
    debugTrace(this.store, 'orchestrator', 'tick', {
      at: out.at, fired: out.fired.length, errors: out.errors.length, advanced: out.advanced,
    });
    return out;
  }

  // Auto-purga de traza: una vez por dia como maximo, aplicando la retencion configurada.
  // Con retencion 0/0 (default) es un no-op. La purga nunca frena el reloj ni la operacion.
  _maybePurgeTrace(now) {
    const day = now.toISOString().slice(0, 10);
    if (this._lastPurgeDay === day) return;
    this._lastPurgeDay = day;
    const ret = getRetention();
    if (ret.max_events === 0 && ret.max_days === 0) return; // inerte sin config
    try {
      const res = purgeTrace(this.store, { now });
      if (res.removed) record(this.store, 'info', null, 'trace_purged', res);
    } catch {
      // una purga que falla no debe tumbar el tick
    }
  }

  // Reintenta avanzar cada corrida activa. Idempotente: solo avanza etapas sin tareas
  // humanas pendientes ni aprobaciones abiertas (los guards del motor siguen aplicando).
  async advanceSweep() {
    let advanced = 0;
    for (const run of this.store.find('pipeline_runs', (r) => r.run_status === 'active')) {
      const before = run.current_stage;
      try {
        await this.kawa._maybeAdvanceStage(this.store.get('pipeline_runs', run.id), { user: null });
      } catch {
        // una corrida que no puede avanzar sola no frena al resto
      }
      const after = this.store.get('pipeline_runs', run.id)?.current_stage;
      if (after && after !== before) advanced++;
    }
    return advanced;
  }

  // Arranca el reloj (setInterval). No usar en tests (se llama tick() directo).
  start(intervalMs = 60000) {
    if (this._timer) return;
    this._intervalMs = intervalMs;
    this._startedAt = new Date().toISOString();
    this._timer = setInterval(() => {
      this.tick().catch((e) => logger.error('orchestrator', 'tick fallo', { message: e.message, stack: e.stack }));
    }, intervalMs);
    if (this._timer.unref) this._timer.unref();
  }

  stop() {
    if (this._timer) { clearInterval(this._timer); this._timer = null; this._startedAt = null; }
  }
}

function errValidation(what, why, fix) {
  const e = new Error(what);
  e.httpStatus = 400;
  e.toJSON = () => ({ code: 'E_VALIDATION', what, why, fix });
  return e;
}
function errNotFound(what) {
  const e = new Error(what);
  e.httpStatus = 404;
  e.toJSON = () => ({ code: 'E_NOT_FOUND', what, why: 'No existe el recurso pedido.', fix: 'Revise el id en /admin/schedules.' });
  return e;
}
