// Consola de configuracion (solo administrador). Expone TODO el sistema declarativo
// para configurar: kawas (pipelines), sazanamis (automatizaciones), acciones (paleta),
// roles (perfiles) y usuarios, mas el branding por tenant. La regla de acceso vive en
// el server (requireAdmin), no en la pantalla. Errores como ForgeError {code,what,why,fix}.
import { Router } from 'express';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { i18n } from '../../catalog/loader.js';
import {
  createSazanami, updateSazanami, deleteSazanami,
  createAction, updateAction, deleteAction,
  updatePipelineMeta, updatePipelineStructure, createPipeline, deletePipeline,
} from '../../catalog/writer.js';
import { guardLocksView, disableLock, enableLock } from '../../catalog/guardLocks.js';
import { auditConfig, listConfigAudit } from '../../observability/audit.js';
import { isImplemented, resolveBinding } from '../../engine/actions/capabilities.js';
import { loadedPlugins } from '../../engine/plugins/index.js';
import { listApprovalViews } from '../../engine/approval_views/index.js';
import { listReviewViews } from '../../engine/review_views/index.js';
import { requireAdmin } from '../middleware/auth.js';
import { generateApiKey } from '../middleware/apiKey.js';
import { hashPassword } from '../../domain/auth.js';
import { randomBytes } from 'node:crypto';
import { buildBundle, diffBundles, validateBundle } from '../../domain/configBundle.js';
import { listConnectors } from '../../engine/connectors/registry.js';
import { SOURCES as ETL_SOURCES, SINKS as ETL_SINKS } from '../../engine/connectors/catalog.js';
import { runConfigDoctor } from '../../domain/configDoctor.js';
import { buildCapabilityCatalog, normalizeCapabilities, domainOf } from '../../config/capabilities.js';
import {
  domainsView, setDomainVisibility, DOMAINS, SUBDOMAINS, ASSIGNABLE_TYPES,
  allModules, effectiveScope, addModule, removeModule, setAssignment, assignmentsView,
} from '../../config/domains.js';
import { vocabularyView, setVocabularyOverrides } from '../../config/vocabulary.js';
import { kawaSurface } from '../../engine/workQueue.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BRANDING_FILE = join(__dirname, '..', '..', '..', '..', '..', 'packages', 'branding', 'tokens.json');

// Un flujo (kawa o sazanami) es "de integracion" si alguna de sus acciones usa el
// substrato ETL: un plugin etl_* (extract/transform/load/sync) o un conector fuente/
// destino. Se usa para AGRUPAR el selector del Orquestador (Circuitos / Integraciones /
// Automatizaciones) sin inventar un tipo de entidad nuevo -- la integracion es una
// FACETA de un flujo, no una entidad aparte. Consumer: /config/pipelines + sazanamiView.
function randomPassword() {
  return randomBytes(9).toString('base64url'); // 12 chars, legible para copiar/pegar
}

function flowIsIntegration(def) {
  const actions = def?.workflow_actions || (Array.isArray(def?.chain_json) ? def.chain_json : []);
  return actions.some((a) => {
    const cfg = a?.config_json || a?.config || {};
    const plugin = String(cfg.plugin || a?.plugin || '');
    if (/^etl_/.test(plugin)) return true;
    return Boolean(cfg.source?.connector || cfg.target?.connector || cfg.connector);
  });
}

export function buildAdminRouter(system, lang = 'es') {
  const { catalog, store } = system;
  const r = Router();

  // Toda la consola de configuracion exige perfil administrador.
  r.use(requireAdmin);

  const wrap = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      const status = e.httpStatus || 500;
      res.status(status).json({ error: e.toJSON ? e.toJSON() : { code: 'E_INTERNAL', what: e.message } });
    }
  };

  // Choke-point del ciclo de vida de la config: TODA mutacion (kawa/sazanami/accion/
  // tarea/rol/usuario/branding/candado/clave) lo llama tras aplicar el cambio. Asienta
  // la auditoria (config_audit) y reindexa el corpus RAG del asistente cuando el cambio
  // toca contenido indexado. La aplicacion en caliente ya la hizo el writer (muta el Map
  // vivo); esto solo propaga los efectos laterales.
  const audit = (req, meta) => auditConfig(system, req, meta);

  // ---- Resumen de la configuracion ----
  r.get('/config/summary', (_req, res) => {
    res.json({
      pipelines: catalog.pipelines.size,
      sazanami: catalog.sazanami.size,
      actions: catalog.actions.size,
      roles: store.all('profiles').length,
      users: store.all('users').length,
    });
  });

  // ---- Funcionalidades (capabilities) para la matriz del editor de perfiles ----
  // Pantallas (fijas) + operaciones (kawas del catalogo vivo), cada una con las superficies
  // que soporta (escritorio / celular). El editor de Roles lo usa para dibujar la matriz de
  // checkboxes por perfil. Ver config/capabilities.js.
  r.get('/config/capabilities', (_req, res) => {
    res.json(buildCapabilityCatalog(catalog, kawaSurface, lang));
  });

  // ---- Visibilidad de dominios (erp/crm) y subdominios (modulos) ----
  // Config MUTABLE del administrador: que areas se ven. Complementa el perfil de instancia
  // (inmutable por despliegue). Ver config/domains.js. DEFAULT: todo habilitado.
  r.get('/config/domains', (_req, res) => {
    res.json(domainsView());
  });
  r.put('/config/domains', wrap((req, res) => {
    const who = req.headers['x-profile'] || null;
    const view = setDomainVisibility(req.body || {}, { who });
    audit(req, { entity: 'domain_visibility', entity_slug: null, action: 'update', summary: 'Visibilidad de dominios / subdominios actualizada', reindex: false });
    res.json(view);
  }));

  // ---- Vocabulario de negocio (terminologia customizable por rubro, ej Cliente->Afiliado) ----
  // Whitelist de terminos + overrides por idioma. Ver config/vocabulary.js.
  r.get('/config/vocabulary', (_req, res) => {
    res.json(vocabularyView());
  });
  r.put('/config/vocabulary', wrap((req, res) => {
    const who = req.headers['x-profile'] || null;
    const view = setVocabularyOverrides((req.body || {}).overrides || req.body || {}, { who });
    audit(req, { entity: 'vocabulary', entity_slug: null, action: 'update', summary: 'Vocabulario de negocio (terminologia) actualizado', reindex: false });
    res.json(view);
  }));

  // ---- Capacidades del sistema: modulos dinamicos + asignacion dominio/modulo por item ----
  // Devuelve los dominios, los modulos (semilla + custom) y TODOS los items asignables
  // (kawas, sazanamis, acciones) con su dominio/modulo EFECTIVO (assignment o estatico).
  // Es la matriz de "a que area pertenece cada cosa" que edita Sistema > Capacidades. Ver
  // config/domains.js. Solo administrador (todo /admin exige requireAdmin).
  r.get('/config/capabilities-map', (_req, res) => {
    const item = (type, slug, name, staticDomain, staticModule, extra = {}) => {
      const sc = effectiveScope(type, slug, staticDomain, staticModule);
      return { type, slug, name, static_domain: staticDomain, static_module: staticModule || null,
        domain: sc.domain, module: sc.module, assigned: sc.assigned, ...extra };
    };
    const items = [
      ...[...catalog.pipelines.values()].map((p) => item('kawa', p.slug, i18n(p.name_i18n, lang), domainOf(p), p.module || null)),
      ...[...catalog.sazanami.values()].map((s) => item('sazanami', s.slug, i18n(s.name_i18n, lang), domainOf(s), s.module || null, { active: s.active !== false })),
      ...[...catalog.actions.values()].map((a) => item('action', a.slug, i18n(a.name_i18n, lang), domainOf(a), a.module || null)),
    ];
    res.json({
      domains: DOMAINS,
      modules: allModules(),
      types: ASSIGNABLE_TYPES,
      items,
      ...assignmentsView(),
    });
  });

  // Agrega un modulo dinamico. Aparece al instante en toggles, asignacion y matriz de perfiles.
  r.post('/config/modules', wrap((req, res) => {
    const who = req.headers['x-profile'] || null;
    try {
      const view = addModule(req.body || {}, { who });
      audit(req, { entity: 'domain_visibility', entity_slug: String(req.body?.key || ''), action: 'create', summary: 'Modulo agregado: ' + (req.body?.label || req.body?.key), reindex: false });
      res.json(view);
    } catch (e) {
      res.status(400).json({ error: { code: e.code || 'E_MODULE', what: 'No se pudo agregar el modulo', why: e.message, fix: 'La clave debe ser minusculas/cifras/guion bajo y no puede existir ya.' } });
    }
  }));

  // Quita un modulo dinamico (no los del sistema). Limpia sus asignaciones.
  r.delete('/config/modules/:key', wrap((req, res) => {
    const who = req.headers['x-profile'] || null;
    try {
      const view = removeModule(req.params.key, { who });
      audit(req, { entity: 'domain_visibility', entity_slug: req.params.key, action: 'delete', summary: 'Modulo quitado: ' + req.params.key, reindex: false });
      res.json(view);
    } catch (e) {
      res.status(400).json({ error: { code: e.code || 'E_MODULE', what: 'No se pudo quitar el modulo', why: e.message, fix: 'Solo se quitan modulos agregados por el admin, no los del sistema.' } });
    }
  }));

  // Asigna (o resetea) el dominio/modulo de un item. body: { type, slug, domain, module, reset }.
  r.put('/config/capability-assignment', wrap((req, res) => {
    const who = req.headers['x-profile'] || null;
    try {
      const view = setAssignment(req.body || {}, { who });
      const { type, slug, reset } = req.body || {};
      audit(req, { entity: 'domain_visibility', entity_slug: `${type}:${slug}`, action: 'update', summary: (reset ? 'Asignacion restablecida: ' : 'Asignacion de capacidad: ') + `${type}:${slug}`, reindex: false });
      res.json(view);
    } catch (e) {
      res.status(400).json({ error: { code: e.code || 'E_ASSIGN', what: 'No se pudo asignar', why: e.message, fix: 'type debe ser kawa/sazanami/action y el slug debe existir.' } });
    }
  }));

  // ---- Kawas (pipelines) ----
  r.get('/config/pipelines', (_req, res) => {
    res.json([...catalog.pipelines.values()].map((p) => {
      // Las tareas viven en un arreglo top-level (def.tasks) con stage_slug; se agrupan por etapa.
      const tasksByStage = {};
      for (const t of p.tasks || []) {
        (tasksByStage[t.stage_slug] = tasksByStage[t.stage_slug] || []).push({
          key: t.key || t.slug,
          name: i18n(t.name_i18n, lang),
          assign_mode: t.assign_mode,
          mobile_action_type: t.mobile_action_type || null,
          required: t.required !== false,
        });
      }
      return {
        slug: p.slug,
        name: i18n(p.name_i18n, lang),
        description: i18n(p.description_i18n, lang),
        icon: p.icon, kanji: p.kanji, module: p.module || null, domain: domainOf(p),
        is_integration: flowIsIntegration(p),
        task_count: (p.tasks || []).length,
        stages: (p.stages || []).map((s) => ({
          slug: s.slug, name: i18n(s.name_i18n, lang), type: s.stage_type,
          color: s.color, order: s.sort_order,
          tasks: tasksByStage[s.slug] || [],
        })),
      };
    }));
  });

  // Alta de un kawa NUEVO desde cero (boton "Crear Kawa"). Nace con estructura minima
  // valida (una etapa activa + una terminal) y sin guardas; el diseñador hace el resto.
  r.post('/config/pipelines', wrap((req, res) => {
    const def = createPipeline(catalog, req.body || {});
    audit(req, { entity: 'pipeline', entity_slug: def.slug, action: 'create', summary: `Kawa creado: ${def.slug}` });
    res.status(201).json(def);
  }));

  r.get('/config/pipelines/:slug', wrap((req, res) => {
    const p = catalog.pipelines.get(req.params.slug);
    if (!p) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Kawa inexistente', why: `No hay pipeline con slug ${req.params.slug}.`, fix: 'Revise la lista en /admin/config/pipelines.' } });
    res.json(p);
  }));

  // Baja de un kawa. Rechaza si tiene una regla dura con candado puesto (aflojar en Danger Zone).
  r.delete('/config/pipelines/:slug', wrap((req, res) => {
    const out = deletePipeline(catalog, req.params.slug);
    audit(req, { entity: 'pipeline', entity_slug: req.params.slug, action: 'delete', summary: `Kawa eliminado: ${req.params.slug}` });
    res.json(out);
  }));

  // Edicion de metadatos del kawa (nombre, descripcion, icono, kanji + presentacion
  // de etapas). NO altera la estructura ni los guards: eso es un slice aparte.
  r.put('/config/pipelines/:slug', wrap((req, res) => {
    const def = updatePipelineMeta(catalog, req.params.slug, req.body || {});
    audit(req, { entity: 'pipeline', entity_slug: def.slug, action: 'update', summary: `Kawa editado (metadatos): ${def.slug}`, detail: Object.keys(req.body || {}) });
    res.json({ slug: def.slug, name: i18n(def.name_i18n, lang), description: i18n(def.description_i18n, lang), icon: def.icon, kanji: def.kanji });
  }));

  // Edicion de ESTRUCTURA del kawa desde el diseñador visual (stages/tasks/workflow_actions).
  // Valida integridad y hace cumplir los candados de guardas sensibles (E_GUARD_LOCKED).
  r.put('/config/pipelines/:slug/structure', wrap((req, res) => {
    const def = updatePipelineStructure(catalog, req.params.slug, req.body || {});
    audit(req, { entity: 'pipeline_structure', entity_slug: def.slug, action: 'update', summary: `Estructura del kawa editada: ${def.slug} (${(def.stages || []).length} etapas, ${(def.tasks || []).length} tareas)` });
    res.json(def);
  }));

  // ---- Guardas sensibles + Danger Zone (candados) ----
  // El diseñador consulta esto para pintar el candado en cada nodo y saber que puede tocar.
  r.get('/config/guard-locks', (_req, res) => {
    res.json({ guards: guardLocksView(lang) });
  });

  // Deshabilitar un candado (Danger Zone). Requiere { confirm: true } en el body.
  r.post('/config/guard-locks/:name/disable', wrap((req, res) => {
    const who = req.headers['x-profile'] || null;
    const state = disableLock(req.params.name, { who, confirm: req.body?.confirm === true });
    audit(req, { entity: 'guard_lock', entity_slug: req.params.name, action: 'disable', summary: `Candado deshabilitado (Danger Zone): ${req.params.name}` });
    res.json({ ...state, guards: guardLocksView(lang) });
  }));

  // Reponer el candado (revertir la Danger Zone). Reforzar una regla dura siempre es seguro.
  r.post('/config/guard-locks/:name/enable', wrap((req, res) => {
    const who = req.headers['x-profile'] || null;
    const state = enableLock(req.params.name, { who });
    audit(req, { entity: 'guard_lock', entity_slug: req.params.name, action: 'enable', summary: `Candado repuesto: ${req.params.name}` });
    res.json({ ...state, guards: guardLocksView(lang) });
  }));

  // ---- Sazanamis (automatizaciones) ----
  const sazanamiView = (s) => ({
    slug: s.slug, name: i18n(s.name_i18n, lang), trigger_type: s.trigger_type,
    active: s.active !== false, version: s.version || 1,
    module: s.module || null, domain: domainOf(s),
    is_integration: flowIsIntegration(s),
    steps: Array.isArray(s.chain_json) ? s.chain_json.length : 0,
  });

  r.get('/config/sazanami', (_req, res) => {
    res.json([...catalog.sazanami.values()].map(sazanamiView));
  });

  r.get('/config/sazanami/:slug', wrap((req, res) => {
    const s = catalog.sazanami.get(req.params.slug);
    if (!s) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Sazanami inexistente', why: `No hay automatizacion ${req.params.slug}.`, fix: 'Revise /admin/config/sazanami.' } });
    res.json(s);
  }));

  // Crear una automatizacion nueva (se persiste como definitions/sazanami/<slug>.json).
  r.post('/config/sazanami', wrap((req, res) => {
    const def = createSazanami(catalog, req.body || {});
    audit(req, { entity: 'sazanami', entity_slug: def.slug, action: 'create', summary: `Automatizacion creada: ${def.slug}` });
    res.status(201).json(sazanamiView(def));
  }));

  // Editar (incluye activar/desactivar). El motor lee el Map en cada dispatch, asi
  // que el cambio aplica en caliente ademas de persistir en disco.
  r.put('/config/sazanami/:slug', wrap((req, res) => {
    const def = updateSazanami(catalog, req.params.slug, req.body || {});
    audit(req, { entity: 'sazanami', entity_slug: def.slug, action: 'update', summary: `Automatizacion editada: ${def.slug} (v${def.version})`, detail: Object.keys(req.body || {}) });
    res.json(sazanamiView(def));
  }));

  // Toggle rapido de activo (atajo para el boton de la consola).
  r.post('/config/sazanami/:slug/toggle', wrap((req, res) => {
    const cur = catalog.sazanami.get(req.params.slug);
    if (!cur) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Sazanami inexistente', why: `No hay automatizacion ${req.params.slug}.`, fix: 'Revise /admin/config/sazanami.' } });
    const def = updateSazanami(catalog, req.params.slug, { active: !(cur.active !== false) });
    audit(req, { entity: 'sazanami', entity_slug: def.slug, action: 'toggle', summary: `Automatizacion ${def.active ? 'activada' : 'desactivada'}: ${def.slug}` });
    res.json(sazanamiView(def));
  }));

  r.delete('/config/sazanami/:slug', wrap((req, res) => {
    const out = deleteSazanami(catalog, req.params.slug);
    audit(req, { entity: 'sazanami', entity_slug: req.params.slug, action: 'delete', summary: `Automatizacion eliminada: ${req.params.slug}` });
    res.json(out);
  }));

  // ---- Acciones (paleta reutilizable) ----
  const actionView = (a) => ({
    slug: a.slug, name: i18n(a.name_i18n, lang), action_type: a.action_type,
    active: a.active !== false, default_event: a.default_event, assign_mode: a.assign_mode_default,
    module: a.module || null, domain: domainOf(a),
    // Honestidad en la paleta: implemented=false => la accion es un cascaron (no hace nada aun).
    implemented: isImplemented(a), binding: resolveBinding(a),
  });

  r.get('/config/actions', (_req, res) => {
    res.json([...catalog.actions.values()].map(actionView));
  });

  // Def completa de una accion (para el editor: contrato de entrada config_schema_json
  // + implementacion config_template_json con la direccion del plugin y sus variables).
  r.get('/config/actions/:slug', wrap((req, res) => {
    const a = catalog.actions.get(req.params.slug);
    if (!a) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Accion inexistente', why: `No hay accion ${req.params.slug}.`, fix: 'Revise /admin/config/actions.' } });
    res.json({
      slug: a.slug, name_i18n: a.name_i18n, description_i18n: a.description_i18n || {},
      action_type: a.action_type, default_event: a.default_event, assign_mode_default: a.assign_mode_default,
      config_schema_json: a.config_schema_json || {}, config_template_json: a.config_template_json || {},
      active: a.active !== false,
      implemented: isImplemented(a), binding: resolveBinding(a),
    });
  }));

  r.post('/config/actions', wrap((req, res) => {
    const def = createAction(catalog, req.body || {});
    audit(req, { entity: 'action', entity_slug: def.slug, action: 'create', summary: `Accion creada: ${def.slug} (${def.action_type})` });
    res.status(201).json(actionView(def));
  }));

  r.put('/config/actions/:slug', wrap((req, res) => {
    const def = updateAction(catalog, req.params.slug, req.body || {});
    audit(req, { entity: 'action', entity_slug: def.slug, action: 'update', summary: `Accion editada: ${def.slug}`, detail: Object.keys(req.body || {}) });
    res.json(actionView(def));
  }));

  r.post('/config/actions/:slug/toggle', wrap((req, res) => {
    const cur = catalog.actions.get(req.params.slug);
    if (!cur) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Accion inexistente', why: `No hay accion ${req.params.slug}.`, fix: 'Revise /admin/config/actions.' } });
    const def = updateAction(catalog, req.params.slug, { active: !(cur.active !== false) });
    audit(req, { entity: 'action', entity_slug: def.slug, action: 'toggle', summary: `Accion ${def.active !== false ? 'activada' : 'desactivada'}: ${def.slug}` });
    res.json(actionView(def));
  }));

  r.delete('/config/actions/:slug', wrap((req, res) => {
    const out = deleteAction(catalog, req.params.slug);
    audit(req, { entity: 'action', entity_slug: req.params.slug, action: 'delete', summary: `Accion eliminada: ${req.params.slug}` });
    res.json(out);
  }));

  // ---- Plugins configurables por TAREA (para los selectores del diseñador) ----
  // exec_view = pantalla que la tarea instancia al ejecutarse en la Cola (registro del
  // frontend). validator = plugin VALIDADOR que corre al dar "Done" (drop-in del motor:
  // enumeramos los plugins cargados cuyo slug empieza con 'validate_'). Asi el desplegable
  // muestra la lista REAL de plugins disponibles, no un texto libre.
  const VALIDATOR_LABELS = {
    validate_task: 'Generico (campos requeridos)',
    validate_recipe_edit: 'Receta: anti-ciclo + cantidades > 0',
    validate_lote_plan: 'Plan de lote: producto terminado + cantidad',
    validate_scrap: 'Merma: causa obligatoria',
    validate_stocktake_count: 'Conteo de inventario: producto + cantidad',
  };
  r.get('/config/task-plugins', (_req, res) => {
    const validators = (loadedPlugins || [])
      .filter((s) => s.startsWith('validate_'))
      .sort()
      .map((slug) => ({ slug, label: VALIDATOR_LABELS[slug] || slug }));
    // Garantiza que el default 'validate_task' siempre este en la lista aunque el orden cambie.
    if (!validators.some((v) => v.slug === 'validate_task')) {
      validators.unshift({ slug: 'validate_task', label: VALIDATOR_LABELS.validate_task });
    }
    res.json({
      exec_views: [
        { value: 'form', label: 'Formulario generico', desc: 'Campos tipados / requeridos declarados en la tarea' },
        { value: 'recipe_editor', label: 'Editor de recetas', desc: 'Editar la formula (cambio de receta)' },
        { value: 'inventory_count', label: 'Conteo de inventario', desc: 'Toma fisica por escaneo' },
        { value: 'scan', label: 'Escaneo de codigo', desc: 'Lectura de codigo de barras (celular)' },
        { value: 'sign', label: 'Captura de firma', desc: 'Firma con el dedo (celular)' },
        { value: 'approval', label: 'Aprobacion', desc: 'Aprobar / rechazar' },
        { value: 'review', label: 'Revision (solo lectura)', desc: 'Muestra info para revisar y confirmar; vista configurable (review_view)' },
      ],
      validators,
      // approval_views = plugins de VISTA que arman la info del modal de una aprobacion
      // (drop-in en engine/approval_views). Selector del disenador para el nodo de aprobacion.
      approval_views: listApprovalViews(),
      // review_views = plugins de VISTA de solo lectura para los steps exec_view 'review'
      // (drop-in en engine/review_views). Selector del disenador para el nodo de revision.
      review_views: listReviewViews(),
    });
  });

  // ---- Auditoria de configuracion (consultable: buscador + filtros) ----
  // Traza append-only de TODO cambio de config (quien / que / cuando). Es el registro
  // de auditoria del pedido: cada mutacion que pasa por audit() deja aca su asiento.
  r.get('/config/audit', (req, res) => {
    res.json(listConfigAudit(store, {
      entity: req.query.entity || null,
      action: req.query.action || null,
      q: req.query.q || null,
      limit: Number(req.query.limit || 100),
    }));
  });

  // ---- Bundle de configuracion (ciclo UAT -> PRD) ----
  // Exporta la config declarativa (kawas/sazanamis/acciones) con hash de contenido, para
  // "exportar a PRD en ventana". Read-only: no toca disco ni datos. El APPLY sobre la
  // instancia PRD es un paso posterior (corre en el entorno destino). Ver domain/configBundle.js.
  r.get('/config/bundle', (_req, res) => {
    res.json(buildBundle(system));
  });

  // Previsualiza la promocion: compara un bundle ENTRANTE (origen/UAT) contra la config
  // ACTUAL (destino) y devuelve el diff por seccion. No aplica nada -- es la ventana de
  // revision antes de promover.
  r.post('/config/bundle/preview', wrap((req, res) => {
    const incoming = req.body || {};
    const v = validateBundle(incoming);
    if (!v.ok) return res.status(400).json({ error: { code: v.code, what: v.what, why: v.why, fix: v.fix } });
    const current = buildBundle(system);
    const diff = diffBundles(current, incoming);
    res.json({
      source: incoming.meta || null,
      target: current.meta,
      // identical se deriva del CONTENIDO (diff), no del meta.hash entrante (puede venir
      // desactualizado o manipulado): la ventana de promocion no debe mentir.
      identical: diff.total === 0,
      diff,
    });
  }));

  // ---- Config doctor (integridad de la config antes de promover UAT -> PRD) ----
  // Detecta nodos que quedarian sin resolver en ejecucion (etapa/plugin/validador/vista
  // inexistente) ANTES de que rompan una corrida. Es la validacion previa a la ventana de
  // promocion. Read-only. Solo reporta lo verificable (cero falsos positivos).
  r.get('/config/doctor', (_req, res) => {
    res.json(runConfigDoctor(system));
  });

  // ---- ETL / conectores de integracion (descubrimiento) ----
  // Que conectores hay REGISTRADOS (drop-in, con read/write) + las dos listas de referencia
  // (fuentes / destinos razonables de un ERP/CRM). Alimenta el "menu de configuracion agil"
  // del ETL. Los externos figuran credencial-gated hasta tener credenciales (honesto).
  r.get('/etl/connectors', (_req, res) => {
    res.json({ registered: listConnectors(), sources: ETL_SOURCES, sinks: ETL_SINKS });
  });

  // ---- Roles (perfiles) ----
  r.get('/roles', (_req, res) => {
    res.json(store.all('profiles').map((p) => ({
      id: p.id, slug: p.slug, name: p.name, location_scope: p.location_scope,
      permissions: p.permissions_json || [],
      // capabilities_json: matriz de funcionalidades habilitadas por superficie (escritorio/celular).
      // Un mapa vacio => el perfil usa los defaults del sistema (retrocompatible). Ver capabilities.js.
      capabilities: p.capabilities_json || {},
    })));
  });

  r.post('/roles', wrap((req, res) => {
    const { slug, name, location_scope, permissions } = req.body || {};
    if (!slug || !name) return res.status(400).json({ error: { code: 'E_VALIDATION', what: 'Falta slug o name', why: 'Un rol necesita identificador y nombre.', fix: 'Envie slug y name.' } });
    if (store.findOne('profiles', (p) => p.slug === slug)) {
      return res.status(409).json({ error: { code: 'E_DUPLICATE', what: 'El rol ya existe', why: `Ya hay un perfil con slug ${slug}.`, fix: 'Use otro slug o edite el existente.' } });
    }
    const row = store.insert('profiles', {
      slug, name, location_scope: location_scope || null, permissions_json: permissions || [],
      capabilities_json: normalizeCapabilities(req.body?.capabilities || {}),
    });
    audit(req, { entity: 'role', entity_slug: row.slug, action: 'create', summary: `Rol creado: ${row.slug} (${row.name})`, reindex: false });
    res.status(201).json({ id: row.id, slug: row.slug, name: row.name, location_scope: row.location_scope, permissions: row.permissions_json, capabilities: row.capabilities_json });
  }));

  r.put('/roles/:slug', wrap((req, res) => {
    const p = store.findOne('profiles', (x) => x.slug === req.params.slug);
    if (!p) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Rol inexistente', why: `No hay perfil ${req.params.slug}.`, fix: 'Revise /admin/roles.' } });
    const patch = {};
    if (req.body?.name != null) patch.name = req.body.name;
    if (req.body?.location_scope !== undefined) patch.location_scope = req.body.location_scope;
    if (req.body?.permissions !== undefined) patch.permissions_json = req.body.permissions;
    if (req.body?.capabilities !== undefined) patch.capabilities_json = normalizeCapabilities(req.body.capabilities);
    const row = store.update('profiles', p.id, patch);
    audit(req, { entity: 'role', entity_slug: row.slug, action: 'update', summary: `Rol editado: ${row.slug}`, detail: Object.keys(patch), reindex: false });
    res.json({ id: row.id, slug: row.slug, name: row.name, location_scope: row.location_scope, permissions: row.permissions_json, capabilities: row.capabilities_json });
  }));

  // ---- Usuarios ----
  const userView = (u) => {
    const links = store.find('user_profiles', (l) => l.user_id === u.id);
    const roles = links.map((l) => store.get('profiles', l.profile_id)).filter(Boolean).map((p) => p.slug);
    return { id: u.id, username: u.username, full_name: u.full_name, email: u.email, phone_number: u.phone_number || null, active: u.active !== 0, roles };
  };

  r.get('/users', (_req, res) => {
    res.json(store.all('users').map(userView));
  });

  r.post('/users', wrap((req, res) => {
    const { username, full_name, email, phone_number, profile_slug, active, password } = req.body || {};
    if (!username) return res.status(400).json({ error: { code: 'E_VALIDATION', what: 'Falta username', why: 'Un usuario necesita identificador.', fix: 'Envie username.' } });
    if (store.findOne('users', (u) => u.username === username)) {
      return res.status(409).json({ error: { code: 'E_DUPLICATE', what: 'El usuario ya existe', why: `Ya hay un usuario ${username}.`, fix: 'Use otro username o edite el existente.' } });
    }
    // AUD-SEC-01: un usuario nuevo SIEMPRE nace con clave (propia o autogenerada). La
    // autogenerada se devuelve UNA sola vez en texto plano (mismo patron que las api_key de
    // integracion) -- el admin se la entrega a la persona; no queda guardada en ningun lado.
    const temp = password ? null : randomPassword();
    const user = store.insert('users', { username, full_name: full_name || username, email: email || null, phone_number: phone_number || null, active: active === false ? 0 : 1, password_hash: hashPassword(password || temp), created_at: new Date().toISOString() });
    if (profile_slug) {
      const p = store.findOne('profiles', (x) => x.slug === profile_slug);
      if (p) store.insert('user_profiles', { user_id: user.id, profile_id: p.id });
    }
    audit(req, { entity: 'user', entity_slug: user.username, action: 'create', summary: `Usuario creado: ${user.username}${profile_slug ? ` (rol ${profile_slug})` : ''}`, reindex: false });
    res.status(201).json({ ...userView(store.get('users', user.id)), ...(temp ? { temp_password: temp } : {}) });
  }));

  r.put('/users/:id/password', wrap((req, res) => {
    const u = store.get('users', Number(req.params.id));
    if (!u) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Usuario inexistente', why: `No hay usuario id ${req.params.id}.`, fix: 'Revise /admin/users.' } });
    const { password } = req.body || {};
    if (!password || String(password).length < 4) {
      return res.status(400).json({ error: { code: 'E_VALIDATION', what: 'Clave invalida', why: 'La clave debe tener al menos 4 caracteres.', fix: 'Envie una clave mas larga.' } });
    }
    store.update('users', u.id, { password_hash: hashPassword(password) });
    audit(req, { entity: 'user', entity_slug: u.username, action: 'update', summary: `Clave reseteada: ${u.username}`, reindex: false });
    res.json({ ok: true });
  }));

  r.put('/users/:id', wrap((req, res) => {
    const u = store.get('users', Number(req.params.id));
    if (!u) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Usuario inexistente', why: `No hay usuario id ${req.params.id}.`, fix: 'Revise /admin/users.' } });
    const patch = {};
    if (req.body?.full_name != null) patch.full_name = req.body.full_name;
    if (req.body?.email !== undefined) patch.email = req.body.email;
    if (req.body?.phone_number !== undefined) patch.phone_number = req.body.phone_number || null;
    if (req.body?.active !== undefined) patch.active = req.body.active ? 1 : 0;
    store.update('users', u.id, patch);
    // Reasignar rol si viene profile_slug: reemplaza el vinculo existente.
    if (req.body?.profile_slug) {
      const p = store.findOne('profiles', (x) => x.slug === req.body.profile_slug);
      if (p) {
        for (const l of store.find('user_profiles', (l) => l.user_id === u.id)) store.remove('user_profiles', l.id ?? `${l.user_id}:${l.profile_id}`);
        store.insert('user_profiles', { user_id: u.id, profile_id: p.id });
      }
    }
    audit(req, { entity: 'user', entity_slug: u.username, action: 'update', summary: `Usuario editado: ${u.username}`, detail: Object.keys(patch), reindex: false });
    res.json(userView(store.get('users', u.id)));
  }));

  // ---- Branding (colorimetria + logo por tenant) ----
  const brandingDefault = () => {
    const override = store.findOne('tenant_branding', () => true);
    if (override) return override.tokens_json || override;
    try {
      return JSON.parse(readFileSync(BRANDING_FILE, 'utf8'));
    } catch {
      return { description: 'branding no disponible' };
    }
  };

  r.get('/branding', (_req, res) => res.json(brandingDefault()));

  r.put('/branding', wrap((req, res) => {
    const tokens = req.body || {};
    const existing = store.findOne('tenant_branding', () => true);
    if (existing) store.update('tenant_branding', existing.id, { tokens_json: tokens, updated_at: new Date().toISOString() });
    else store.insert('tenant_branding', { company_name: 'Demo ERP', tokens_json: tokens, updated_at: new Date().toISOString() });
    audit(req, { entity: 'branding', entity_slug: null, action: 'update', summary: 'Branding (colorimetria / logo) actualizado', reindex: false });
    res.json(tokens);
  }));

  // ---- Proyeccion relacional 3NF (read-model para SQL externo + FULLTEXT) ----
  // Reproyecta a demanda el working set del motor a las tablas relacionales. La fuente
  // de la verdad sigue siendo engine_rows; esto solo refresca el read-model derivado.
  r.post('/reproject', wrap(async (req, res) => {
    if (typeof store.projectRelational !== 'function') {
      return res.status(400).json({ error: { code: 'E_NO_RELATIONAL', what: 'Proyeccion no disponible', why: 'El sistema corre con store en memoria (sin MariaDB).', fix: 'Levante el backend con DATABASE_URL apuntando a MariaDB con las migraciones 0001-0003 aplicadas.' } });
    }
    const out = await store.projectRelational();
    if (!out.ok) return res.status(409).json({ error: { code: 'E_NO_RELATIONAL', what: 'Read-model no listo', why: out.reason, fix: 'Aplique las migraciones 0001-0003 sobre la base.' } });
    const total = Object.values(out.counts).reduce((a, b) => a + b, 0);
    res.json({ ok: true, projected: total, by_table: out.counts });
  }));

  // ---- Busqueda de productos (FULLTEXT MariaDB sobre el read-model; fallback en memoria) ----
  r.get('/search/products', wrap(async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json({ q, mode: 'empty', results: [] });
    // Con read-model relacional: indice FULLTEXT real (MATCH ... AGAINST en modo booleano).
    if (store.relationalReady && typeof store.query === 'function') {
      const rows = await store.query(
        'SELECT id, code, name, base_uom, active, ' +
          'MATCH(name) AGAINST (? IN NATURAL LANGUAGE MODE) AS score ' +
          'FROM products WHERE MATCH(name) AGAINST (? IN NATURAL LANGUAGE MODE) ' +
          'OR name LIKE ? OR code LIKE ? ORDER BY score DESC LIMIT 50',
        [q, q, `%${q}%`, `%${q}%`],
      );
      return res.json({ q, mode: 'fulltext', results: rows });
    }
    // Modo demo (memoria): filtro simple por inclusion en nombre/codigo.
    const needle = q.toLowerCase();
    const results = store
      .find('products', (p) => String(p.name || '').toLowerCase().includes(needle) || String(p.code || '').toLowerCase().includes(needle))
      .slice(0, 50)
      .map((p) => ({ id: p.id, code: p.code, name: p.name, base_uom: p.base_uom, active: p.active }));
    res.json({ q, mode: 'memory', results });
  }));

  // ---- API keys (acceso externo) ----
  // Las claves habilitan la API externa /api/v1 (integraciones/BI, read-only). Se guardan
  // HASHEADAS: el texto plano se devuelve UNA sola vez al crear y no vuelve a existir.
  const keyView = (k) => ({
    id: k.id, label: k.label, prefix: k.key_prefix, scope_profile: k.scope_profile || null,
    active: k.active !== 0, created_at: k.created_at, last_used_at: k.last_used_at || null,
  });

  r.get('/api-keys', (_req, res) => {
    // Nunca expone el hash ni el texto plano; solo el prefijo para reconocerla.
    res.json(store.all('api_keys').map(keyView));
  });

  r.post('/api-keys', wrap((req, res) => {
    const { label, scope_profile } = req.body || {};
    if (!label) return res.status(400).json({ error: { code: 'E_VALIDATION', what: 'Falta label', why: 'La clave necesita una etiqueta para reconocerla.', fix: 'Envie label (p.ej. "Integracion compras").' } });
    if (scope_profile && !store.findOne('profiles', (p) => p.slug === scope_profile)) {
      return res.status(400).json({ error: { code: 'E_VALIDATION', what: 'scope_profile inexistente', why: `No hay perfil ${scope_profile}.`, fix: 'Use un slug de /admin/roles o omita scope_profile.' } });
    }
    const { raw, prefix, hash } = generateApiKey();
    const row = store.insert('api_keys', {
      label, key_prefix: prefix, key_hash: hash, scope_profile: scope_profile || null,
      active: 1, created_at: new Date().toISOString(), last_used_at: null,
    });
    // El texto plano viaja SOLO en esta respuesta. Reponerla = generar una nueva.
    audit(req, { entity: 'api_key', entity_slug: prefix, action: 'create', summary: `Clave API creada: ${label} (prefijo ${prefix})`, reindex: false });
    res.status(201).json({ ...keyView(row), key: raw, notice: 'Guarde esta clave ahora: no se vuelve a mostrar.' });
  }));

  r.post('/api-keys/:id/revoke', wrap((req, res) => {
    const k = store.get('api_keys', Number(req.params.id));
    if (!k) return res.status(404).json({ error: { code: 'E_NOT_FOUND', what: 'Clave inexistente', why: `No hay api_key id ${req.params.id}.`, fix: 'Revise /admin/api-keys.' } });
    store.update('api_keys', k.id, { active: 0, revoked_at: new Date().toISOString() });
    audit(req, { entity: 'api_key', entity_slug: k.key_prefix, action: 'revoke', summary: `Clave API revocada: ${k.label} (prefijo ${k.key_prefix})`, reindex: false });
    res.json({ ...keyView(store.get('api_keys', k.id)), revoked: true });
  }));

  return r;
}
