// SazanamiEngine: automatizaciones cortas disparadas por evento (escaneo, cron, etc.).
// evento -> matchea recetas por trigger_type -> filtros -> gating (concurrencia/intervalo)
// -> crea sazanami_run -> ejecuta la cadena de acciones. Portado de SazanamiEngine.
import { getAction } from '../actions/registry.js';
import { interpolate, resolvePath } from '../context.js';
import { cronMatches } from '../cron.js';
import { record } from '../../observability/logging.js';
import { debugTrace } from '../../observability/debug.js';
import { effectiveScope, domainVisible, subdomainVisible } from '../../config/domains.js';
import { DomainError } from '../../domain/errors.js';

// AUD-FALT-08 (cerrado): mismo candado que en KawaEngine -- un sazanami de un dominio/modulo
// apagado no arranca, ni por evento (se saltea en el fan-out) ni por invocacion directa.
function isRecipeDomainEnabled(recipe) {
  const scope = effectiveScope('sazanami', recipe.slug, recipe.domain, recipe.module);
  return domainVisible(scope.domain) && (!scope.module || subdomainVisible(scope.module));
}

export class SazanamiEngine {
  constructor({ store, catalog, kawa = null, executeInline = true, slowMs = 30000 }) {
    this.store = store;
    this.catalog = catalog;
    this.kawa = kawa;
    this.executeInline = executeInline;
    this.slowMs = slowMs;
  }

  _recipes(triggerType) {
    return [...this.catalog.sazanami.values()].filter((r) => r.active && r.trigger_type === triggerType);
  }

  // --- Filtros (subset de _payloadMatches) ---
  _matches(cfg = {}, payload = {}) {
    if (cfg.filter_regex) {
      const rx = new RegExp(cfg.filter_regex, 'i');
      if (!rx.test(String(payload.body ?? payload.message ?? ''))) return false;
    }
    if (cfg.subject_regex) {
      const rx = new RegExp(cfg.subject_regex, 'i');
      if (!rx.test(String(payload.subject ?? ''))) return false;
    }
    if (Array.isArray(cfg.sender_allowlist)) {
      if (!cfg.sender_allowlist.includes(payload.sender ?? payload.from)) return false;
    }
    if (cfg.has_attachment && !(Array.isArray(payload.attachments) && payload.attachments.length)) return false;
    if (cfg.min_confidence != null && Number(payload.confidence || 0) < Number(cfg.min_confidence)) return false;
    if (cfg.min_value != null || cfg.max_value != null) {
      const v = Number(payload.value);
      if (Number.isNaN(v)) return false;
      if (cfg.min_value != null && v < Number(cfg.min_value)) return false;
      if (cfg.max_value != null && v > Number(cfg.max_value)) return false;
    }
    if (Array.isArray(cfg.entity_filter)) {
      for (const c of cfg.entity_filter) {
        if (!this._clause(c, resolvePath({ entity: payload.entity || {} }, `entity.${c.field}`))) return false;
      }
    }
    return true;
  }
  _clause(c, left) {
    const v = c.value;
    switch (c.op) {
      case 'eq': return left == v;
      case 'ne': return left != v;
      case 'gt': return Number(left) > Number(v);
      case 'gte': return Number(left) >= Number(v);
      case 'lt': return Number(left) < Number(v);
      case 'lte': return Number(left) <= Number(v);
      case 'contains': return String(left ?? '').includes(String(v));
      case 'in': return Array.isArray(v) && v.map(String).includes(String(left));
      default: return false;
    }
  }

  // --- Gating: concurrencia + intervalo minimo ---
  _gated(recipe, cfg) {
    if (cfg.max_concurrent_runs) {
      const active = this.store.find('sazanami_runs', (r) => r.recipe_slug === recipe.slug && (r.status === 'queued' || r.status === 'running')).length;
      if (active >= cfg.max_concurrent_runs) return 'concurrency_full';
    }
    if (cfg.min_interval_ms) {
      const runs = this.store.find('sazanami_runs', (r) => r.recipe_slug === recipe.slug);
      const last = runs.map((r) => new Date(r.triggered_at).getTime()).sort((a, b) => b - a)[0];
      if (last && Date.now() - last < cfg.min_interval_ms) return 'rate_limited';
    }
    return null;
  }

  // --- Entrada de evento ---
  async emit(triggerType, payload = {}) {
    const result = { matched: 0, run_ids: [], errors: [], rate_limited: 0, concurrency_full: 0, domain_disabled: 0 };
    for (const recipe of this._recipes(triggerType)) {
      if (!isRecipeDomainEnabled(recipe)) { result.domain_disabled++; continue; }
      const cfg = recipe.trigger_config_json || {};
      if (!this._matches(cfg, payload)) continue;
      const gate = this._gated(recipe, cfg);
      if (gate === 'concurrency_full') { result.concurrency_full++; continue; }
      if (gate === 'rate_limited') { result.rate_limited++; continue; }
      const run = this.store.insert('sazanami_runs', {
        recipe_slug: recipe.slug, recipe_version: recipe.version,
        triggered_at: new Date().toISOString(), trigger_payload: payload,
        status: 'queued', steps: recipe.chain_json || [],
      });
      result.matched++;
      result.run_ids.push(run.id);
      if (this.executeInline) await this.executeChain(run.id).catch((e) => result.errors.push(e.message));
    }
    return result;
  }

  // Disparo directo por slug (usado por invoke_sazanami desde un kawa).
  async emitBySlug(slug, payload = {}) {
    const recipe = this.catalog.sazanami.get(slug);
    if (!recipe || !recipe.active) return { matched: 0, run_ids: [] };
    if (!isRecipeDomainEnabled(recipe)) {
      throw new DomainError(
        'E_DOMAIN_DISABLED',
        `La automatizacion '${slug}' esta en un dominio/modulo apagado`,
        'El dominio o subdominio de esta automatizacion esta deshabilitado en Sistema > Dominios y subdominios.',
        'Habilite el dominio/modulo antes de dispararla, o revise la asignacion en Capacidades del sistema.',
        409,
      );
    }
    const run = this.store.insert('sazanami_runs', {
      recipe_slug: slug, recipe_version: recipe.version, triggered_at: new Date().toISOString(),
      trigger_payload: payload, status: 'queued', steps: recipe.chain_json || [],
    });
    if (this.executeInline) await this.executeChain(run.id);
    return { matched: 1, run_ids: [run.id] };
  }

  // --- Ejecutar la cadena de acciones ---
  async executeChain(runId) {
    const run = this.store.get('sazanami_runs', runId);
    if (!run || ['succeeded', 'failed', 'aborted'].includes(run.status)) return; // guard re-entrada
    this.store.update('sazanami_runs', runId, { status: 'running', started_at: new Date().toISOString() });
    const t0 = Date.now();
    const stepOutputs = [];
    let failed = false;

    for (let i = 0; i < (run.steps || []).length; i++) {
      const step = run.steps[i];
      const ctx = { trigger: run.trigger_payload, steps: stepOutputs };
      const cfg = interpolate(step.config_template || {}, ctx);
      const retry = step.retry_policy || {};
      const maxAttempts = retry.max_attempts || 1;
      let attempt = 0;
      let ok = false;
      let lastErr = null;
      while (attempt < maxAttempts && !ok) {
        attempt++;
        try {
          const handler = getAction(step.action_type);
          const stub = { id: 0, action_type: step.action_type, config_json: cfg, event: 'sazanami_step', assign_mode: 'automatic' };
          const x = { run: { id: 0, context: run.trigger_payload }, ctx, user: null, store: this.store, engine: { sazanami: this, kawa: this.kawa }, idempotencyKey: null };
          const out = handler ? await handler(stub, x) : { ok: false, note: 'no_handler' };
          stepOutputs[i] = { output: out };
          ok = true;
        } catch (e) {
          lastErr = e;
        }
      }
      record(this.store, 'debug', null, 'sazanami_step', {
        recipe_slug: run.recipe_slug, run_id: runId, step: i, action_type: step.action_type, ok, attempts: attempt,
      });
      // Depuracion (canal 'sazanami'): traza el paso aunque el nivel global no este en debug.
      debugTrace(this.store, 'sazanami', 'step', {
        recipe_slug: run.recipe_slug, run_id: runId, step: i, action_type: step.action_type, ok, attempts: attempt,
      });
      if (!ok) {
        if ((step.on_failure || 'abort') === 'continue') {
          stepOutputs[i] = { error: lastErr?.message || 'error' };
        } else {
          failed = true;
          this.store.insert('sazanami_dlq', { recipe_slug: run.recipe_slug, source_run_id: runId, trigger_payload: run.trigger_payload, error: lastErr?.message, failed_at: new Date().toISOString(), status: 'pending' });
          break;
        }
      }
    }

    const duration = Date.now() - t0;
    this.store.update('sazanami_runs', runId, { status: failed ? 'failed' : 'succeeded', completed_at: new Date().toISOString(), duration_ms: duration, step_outputs: stepOutputs });
    return { status: failed ? 'failed' : 'succeeded', duration_ms: duration };
  }

  // --- Cron matcher estilo Linux (delegado a engine/cron.js: listas, rangos, pasos) ---
  static cronMatches(expr, date = new Date()) {
    return cronMatches(expr, date);
  }

  // Tick de cron: dispara recetas schedule_cron cuyo cron_expr matchea ahora.
  async scheduledTick(now = new Date()) {
    const out = { fired: 0, matched: 0 };
    for (const r of this._recipes('schedule_cron')) {
      const expr = r.trigger_config_json?.cron_expr;
      if (expr && SazanamiEngine.cronMatches(expr, now)) {
        out.fired++;
        const res = await this.emitBySlug(r.slug, { fired_at: now.toISOString(), recipe_slug: r.slug });
        out.matched += res.matched;
      }
    }
    return out;
  }
}
