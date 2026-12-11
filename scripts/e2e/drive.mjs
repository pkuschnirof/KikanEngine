// Driver E2E: conduce cada flujo (kawa) de punta a punta contra el backend REAL
// (http://127.0.0.1:4000) con persistencia MariaDB. Simula la operacion humana:
//  - tareas de escritorio  -> /me/worklist?surface=desktop  + claim + complete
//  - tareas de celular      -> /mobile/inbox                 + complete (resolve)
//  - aprobaciones           -> /approvals/:id/decide (Gerente)
//  - acciones automaticas   -> las avanza el motor (se verifican en la traza)
// Captura un LOG estructurado por flujo + snapshots de saldos en MariaDB (mysql2)
// antes/despues + los movimientos generados + la traza de ejecucion de la corrida.
import mysql from 'mysql2/promise';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const API = 'http://127.0.0.1:4000/api';
const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'e2e', 'data');

const ACTORS = {
  deposito:  { profile: 'encargado_deposito', userId: 2, label: 'Encargado de Deposito' },
  deposito2: { profile: 'encargado_deposito', userId: 6, label: 'Segundo de Deposito' },
  fabrica:   { profile: 'encargado_fabrica',  userId: 3, label: 'Encargado de Fabrica' },
  reparto:   { profile: 'encargado_reparto',  userId: 4, label: 'Encargado de Reparto' },
  gerente:   { profile: 'gerente_planta',     userId: 5, label: 'Gerente de Planta' },
  admin:     { profile: 'administrador',      userId: 1, label: 'Administrador' },
};

let db;
async function q(sql, params = []) { const [rows] = await db.query(sql, params); return rows; }
async function balance(productId, kind) {
  const r = await q('SELECT COALESCE(SUM(qty),0) b FROM stock_movements WHERE product_id=? AND location_kind=?', [productId, kind]);
  return Number(r[0].b);
}
async function movementsFor(runId) {
  // movimientos cuyo lote o razon coincida con la corrida no siempre linkean run_id;
  // devolvemos los ultimos N para el snapshot temporal del flujo.
  return q('SELECT product_id, location_kind, qty, lot_id, reason, created_at FROM stock_movements ORDER BY id DESC LIMIT 12');
}

async function apiCall(path, { method = 'GET', body = null, actor = null, idem = null } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (actor) { headers['x-profile'] = actor.profile; if (actor.userId) headers['x-user-id'] = String(actor.userId); }
  if (idem) headers['x-idempotency-key'] = idem;
  const res = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, ok: res.ok, data };
}

// Encuentra el work_item de una tarea (por task_key) para una corrida, visto por el actor.
async function findWorkItem(runId, taskKey, actor, surface = 'any') {
  const path = surface === 'mobile' ? `/mobile/inbox` : `/me/worklist?surface=${surface}`;
  const r = await apiCall(path, { actor });
  const items = surface === 'mobile' ? (r.data?.intents || []) : (r.data?.items || []);
  const it = items.find((w) => w.run_id === runId && w.task_key === taskKey);
  return it || null;
}

// Completa una tarea manual como el actor: (opcional claim) + complete con result.
async function doTask(log, run, taskKey, actor, result, { surface = 'desktop', mobile = false } = {}) {
  const step = { type: 'manual_task', task_key: taskKey, actor: actor.label, profile: actor.profile, surface, result };
  const wi = await findWorkItem(run.id, taskKey, actor, mobile ? 'mobile' : surface);
  if (!wi) { step.error = `No aparecio en la cola (${mobile ? 'mobile' : surface}) del ${actor.label}`; log.steps.push(step); return null; }
  step.work_item_id = wi.id;
  step.appeared_in_queue = mobile ? 'mobile/inbox' : `me/worklist?surface=${surface}`;
  step.form_descriptor = wi.form || null;
  step.stage_before = run.current_stage;
  // claim (adjudicacion first-come): solo para no-aprobaciones
  const claim = await apiCall(`/worklist/${wi.id}/claim`, { method: 'POST', actor });
  step.claim = { status: claim.status, claimed_by_label: claim.data?.item?.claimed_by_label };
  // complete (el motor valida via validate_task y avanza)
  const idem = mobile ? `${taskKey}-${run.id}-${actor.userId}` : null;
  const comp = await apiCall(`/worklist/${wi.id}/complete`, { method: 'POST', actor, body: { result }, idem });
  step.complete = { status: comp.status, ok: comp.ok, error: comp.data?.error || null };
  const after = await apiCall(`/runs/${run.id}`, { actor });
  step.stage_after = after.data?.current_stage;
  step.run_status_after = after.data?.run_status;
  log.steps.push(step);
  return after.data;
}

async function decide(log, run, actor, decision = 'approve', reason = null) {
  const appr = await apiCall(`/approvals?status=pending`, { actor });
  const mine = (Array.isArray(appr.data) ? appr.data : []).find((a) => a.run_id === run.id);
  const step = { type: 'approval', actor: actor.label, profile: actor.profile, decision };
  if (!mine) { step.error = 'No hay aprobacion pendiente para la corrida'; log.steps.push(step); return null; }
  step.approval_id = mine.id; step.template_slug = mine.template_slug; step.stage_before = run.current_stage;
  const r = await apiCall(`/approvals/${mine.id}/decide`, { method: 'POST', actor, body: { decision, reason } });
  step.result = { status: r.status, ok: r.ok, run_status: r.data?.run_status, current_stage: r.data?.current_stage };
  step.stage_after = r.data?.current_stage;
  log.steps.push(step);
  return r.data;
}

async function trace(runId) {
  const r = await apiCall(`/admin/trace/runs/${runId}`, { actor: ACTORS.admin });
  return r.data;
}

// ---------------- Definicion de los flujos ----------------
async function flowEntrada() {
  const log = { slug: 'entrada_insumos_deposito', title: 'Entrada de insumos a deposito', steps: [], probes: {} };
  log.probes.balance_before = { agua_deposito: await balance(1, 'deposito') };
  const start = await apiCall('/runs', { method: 'POST', actor: ACTORS.deposito, body: { pipeline_slug: 'entrada_insumos_deposito', context: { product_id: 1, qty: 500 } } });
  log.start = { status: start.status, run_id: start.data?.id, current_stage: start.data?.current_stage };
  let run = start.data;
  run = await doTask(log, run, 'escanear_bulto', ACTORS.deposito, { code: 'AGUA-DEST', qty: 500 }, { mobile: true }) || run;
  run = await doTask(log, run, 'firmar_recepcion', ACTORS.deposito, { signature: 'sig:deposito:base64...' }, { mobile: true }) || run;
  log.probes.balance_after = { agua_deposito: await balance(1, 'deposito') };
  log.trace = await trace(start.data.id);
  return log;
}

async function flowLote() {
  const log = { slug: 'lote_fabricacion', title: 'Lote de fabricacion', steps: [], probes: {} };
  log.probes.balance_before = { frasco_deposito: await balance(4, 'deposito'), frasco_fabrica: await balance(4, 'fabrica'), locion_fabrica: await balance(8, 'fabrica') };
  const ctx = { product_id: 4, qty_insumo: 100, lot_id: 1, merma_qty: 6, merma_causa: 'diferencia_peso', merma_pct: 6, tolerancia_pct: 2, pt_product_id: 8, pt_qty: 94 };
  const start = await apiCall('/runs', { method: 'POST', actor: ACTORS.fabrica, body: { pipeline_slug: 'lote_fabricacion', context: ctx } });
  log.start = { status: start.status, run_id: start.data?.id, current_stage: start.data?.current_stage, context: ctx };
  let run = start.data;
  run = await doTask(log, run, 'planificar_lote', ACTORS.fabrica, { recipe_id: 2, qty: 100 }) || run;
  run = await doTask(log, run, 'pedir_insumos', ACTORS.fabrica, { note: 'pide 100 frascos' }) || run;
  // entregar_insumos lo hace DEPOSITO (control por oposicion) desde el celular
  run = await doTask(log, run, 'entregar_insumos', ACTORS.deposito, { code: 'FRASCO-500', qty: 100 }, { mobile: true }) || run;
  run = await doTask(log, run, 'iniciar_lote', ACTORS.fabrica, { started: true }) || run;
  run = await doTask(log, run, 'asentar_desperdicio', ACTORS.fabrica, { merma_qty: 6, merma_causa: 'diferencia_peso' }, { mobile: true }) || run;
  // merma 6% > tolerancia 2% => aprobacion del Gerente
  run = await decide(log, run, ACTORS.gerente, 'approve', 'Merma dentro de lo esperable para el lote') || run;
  run = await doTask(log, run, 'ingresar_pt', ACTORS.fabrica, { code: 'LOCION-LAV-500', qty: 94 }, { mobile: true }) || run;
  log.probes.balance_after = { frasco_deposito: await balance(4, 'deposito'), frasco_fabrica: await balance(4, 'fabrica'), locion_fabrica: await balance(8, 'fabrica') };
  log.trace = await trace(start.data.id);
  return log;
}

async function flowSalida() {
  const log = { slug: 'salida_reparto', title: 'Salida de producto terminado a reparto', steps: [], probes: {} };
  log.probes.balance_before = { locion_fabrica: await balance(8, 'fabrica'), locion_reparto: await balance(8, 'reparto') };
  const start = await apiCall('/runs', { method: 'POST', actor: ACTORS.reparto, body: { pipeline_slug: 'salida_reparto', context: { product_id: 8, qty: 24, lot_id: 1 } } });
  log.start = { status: start.status, run_id: start.data?.id, current_stage: start.data?.current_stage };
  let run = start.data;
  run = await doTask(log, run, 'escanear_pt', ACTORS.reparto, { code: 'LOCION-LAV-500', qty: 24 }, { mobile: true }) || run;
  run = await doTask(log, run, 'firmar_remito', ACTORS.reparto, { signature: 'sig:reparto:base64...' }, { mobile: true }) || run;
  log.probes.balance_after = { locion_fabrica: await balance(8, 'fabrica'), locion_reparto: await balance(8, 'reparto') };
  log.trace = await trace(start.data.id);
  return log;
}

async function flowInventario() {
  const log = { slug: 'toma_inventario_fisico', title: 'Toma de inventario fisico', steps: [], probes: {} };
  const sys = await balance(1, 'deposito');
  log.probes.balance_before = { agua_deposito_sistema: sys };
  const counted = sys - 15; // se cuenta 15 L menos (merma)
  const ctx = { product_id: 1, delta: -15, tiene_diferencias: 1 };
  const start = await apiCall('/runs', { method: 'POST', actor: ACTORS.deposito, body: { pipeline_slug: 'toma_inventario_fisico', context: ctx } });
  log.start = { status: start.status, run_id: start.data?.id, current_stage: start.data?.current_stage, context: ctx };
  let run = start.data;
  // freeze corre on_enter del stage congelado; verificamos:
  const frz = await apiCall('/operations/inventory', { actor: ACTORS.deposito });
  log.probes.deposito_frozen_during = frz.data?.deposito_frozen;
  run = await doTask(log, run, 'congelar', ACTORS.deposito, { confirm: true }) || run;
  run = await doTask(log, run, 'contar', ACTORS.deposito, { code: 'AGUA-DEST', counted_qty: counted }, { mobile: true }) || run;
  // calcular_varianza es automatica; condition ramifica a 'causa'
  run = await doTask(log, run, 'documentar_causa', ACTORS.deposito, { product_code: 'AGUA-DEST', counted_qty: counted, system_qty: sys, cause: 'diferencia_peso' }, { mobile: true }) || run;
  run = await decide(log, run, ACTORS.gerente, 'approve', 'Ajuste por diferencia de peso aprobado') || run;
  const frz2 = await apiCall('/operations/inventory', { actor: ACTORS.deposito });
  log.probes.deposito_frozen_after = frz2.data?.deposito_frozen;
  log.probes.balance_after = { agua_deposito: await balance(1, 'deposito') };
  log.trace = await trace(start.data.id);
  return log;
}

async function flowCambioReceta() {
  const log = { slug: 'cambio_receta', title: 'Cambio de receta', steps: [], probes: {} };
  const before = await q('SELECT id,output_product_id,version,active_version,name FROM recipes WHERE id=1');
  const itemsBefore = await q('SELECT component_product_id,qty,uom FROM recipe_items WHERE recipe_id=1 ORDER BY id');
  log.probes.recipe_before = before[0]; log.probes.items_before = itemsBefore;
  const proposed = [ { component_product_id: 1, qty: 58, uom: 'L' }, { component_product_id: 2, qty: 37, uom: 'L' }, { component_product_id: 3, qty: 5000, uom: 'ml' } ];
  const ctx = { recipe_id: 1, new_version: 2, proposed_yield: 100, proposed_name: 'Base locion lavanda (lote 100 L) v2', proposed_items: proposed };
  const start = await apiCall('/runs', { method: 'POST', actor: ACTORS.fabrica, body: { pipeline_slug: 'cambio_receta', context: ctx } });
  log.start = { status: start.status, run_id: start.data?.id, current_stage: start.data?.current_stage, context: ctx };
  let run = start.data;
  run = await doTask(log, run, 'editar_receta', ACTORS.fabrica, { proposed_items: proposed }) || run;
  run = await doTask(log, run, 'revisar_impacto', ACTORS.fabrica, { reviewed: true }) || run;
  run = await decide(log, run, ACTORS.gerente, 'approve', 'Cambio de formula aprobado') || run;
  log.probes.recipe_after = (await q('SELECT id,output_product_id,version,active_version,name FROM recipes WHERE id=1'))[0];
  log.probes.items_after = await q('SELECT component_product_id,qty,uom FROM recipe_items WHERE recipe_id=1 ORDER BY id');
  log.trace = await trace(start.data.id);
  // impacto detectado (whereUsed) para la narrativa
  const impact = await apiCall('/products/7/impact', { actor: ACTORS.fabrica });
  log.probes.impact = impact.data;
  return log;
}

async function flowCompras() {
  const log = { slug: 'planificacion_compras', title: 'Planificacion de compras', steps: [], probes: {} };
  const ctx = { target_month: 8, seasonal_weight: 0.6, safety_buffer: 0.1 };
  const start = await apiCall('/runs', { method: 'POST', actor: ACTORS.gerente, body: { pipeline_slug: 'planificacion_compras', context: ctx } });
  log.start = { status: start.status, run_id: start.data?.id, current_stage: start.data?.current_stage, context: ctx };
  let run = start.data;
  run = await doTask(log, run, 'revisar_sugerencia', ACTORS.gerente, { reviewed: true }) || run;
  const plan = await apiCall('/purchase-planning?month=8&seasonalWeight=0.6&safetyBuffer=0.1', { actor: ACTORS.gerente });
  log.probes.purchase_plan = plan.data;
  log.trace = await trace(start.data.id);
  return log;
}

async function main() {
  // Compuesta de partes, no literal (ver start-mariadb.mjs).
  db = await mysql.createPool({
    host: process.env.E2E_DB_HOST || '127.0.0.1',
    port: Number(process.env.E2E_DB_PORT || 3307),
    user: process.env.E2E_DB_USER || 'erp',
    password: process.env.E2E_DB_PASSWORD || 'erp',
    database: process.env.E2E_DB_NAME || 'yujin_erp',
  });
  // Trazabilidad al maximo detalle + canales de depuracion, como los configura el Admin.
  await apiCall('/admin/config/logging', { method: 'PUT', actor: ACTORS.admin, body: { level: 'debug' } });
  await apiCall('/admin/config/debug', { method: 'PUT', actor: ACTORS.admin, body: { channels: { movements: true, queue: true, orchestrator: true } } });

  const flows = [
    ['entrada_insumos_deposito', flowEntrada],
    ['lote_fabricacion', flowLote],
    ['salida_reparto', flowSalida],
    ['toma_inventario_fisico', flowInventario],
    ['cambio_receta', flowCambioReceta],
    ['planificacion_compras', flowCompras],
  ];
  const summary = [];
  for (const [slug, fn] of flows) {
    process.stdout.write(`\n=== ${slug} ===\n`);
    try {
      const log = await fn();
      log.generated_at = new Date().toISOString();
      writeFileSync(join(DATA_DIR, `${slug}.json`), JSON.stringify(log, null, 2));
      const final = log.trace?.run?.run_status || '?';
      const stage = log.trace?.run?.current_stage || '?';
      summary.push({ slug, final_status: final, final_stage: stage, steps: log.steps.length });
      process.stdout.write(`  -> ${final} @ ${stage} | ${log.steps.length} pasos\n`);
    } catch (e) {
      summary.push({ slug, error: e.message });
      process.stdout.write(`  !! ERROR ${e.message}\n`);
    }
  }
  writeFileSync(join(DATA_DIR, `_summary.json`), JSON.stringify({ generated_at: new Date().toISOString(), flows: summary }, null, 2));
  process.stdout.write(`\nRESUMEN:\n${JSON.stringify(summary, null, 2)}\n`);
  await db.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
