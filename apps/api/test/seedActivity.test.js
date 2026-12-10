import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';
import { seedActivity } from '../src/data/seedActivity.js';
import { computeAttentionMetrics } from '../src/domain/attentionMetrics.js';

// Poblado de ACTIVIDAD demo: verifica que con seedActivity el runtime queda con datos vivos en
// todos los modulos (CRM ventas/postventa, precios, campanas) y sobre todo que la Mesa de Atencion
// tiene conversaciones con timestamps esparcidos que el tablero de Metricas convierte en funnel,
// serie por dia, rankings y anormalidades reales. Tambien que es idempotente y que NO se activa
// sin el flag (aislamiento de los fixtures de los tests del motor).

test('seedActivity puebla la operacion de todos los modulos', () => {
  const system = buildSystem({ seedDemo: true, seedActivity: true });
  const { store } = system;

  // CRM: cartera ampliada + pedidos + casos.
  assert.ok(store.all('crm_customers').length >= 10, 'cartera CRM ampliada');
  assert.equal(store.find('crm_orders', (o) => o.seed_activity).length, 10);
  assert.equal(store.find('crm_cases', (c) => c.seed_activity).length, 6);
  assert.ok(store.find('crm_orders', (o) => o.status === 'delivered').length > 0);
  assert.ok(store.find('crm_cases', (c) => c.status === 'open').length > 0);

  // Precios: dos listas con una version publicada + items.
  assert.equal(store.all('price_lists').length, 2);
  assert.ok(store.find('price_list_versions', (v) => v.status === 'published').length >= 2);
  assert.ok(store.all('price_list_items').length >= 2);

  // Mesa: conversaciones + mensajes.
  const convs = store.find('att_conversations', (c) => c.seed_activity);
  assert.equal(convs.length, 28);
  assert.ok(store.all('att_messages').length > 28, 'mensajes de las llamadas');
});

test('las estadisticas de la Mesa se llenan (funnel, serie, rankings, anormalidades)', () => {
  const system = buildSystem({ seedDemo: true, seedActivity: true });
  const m = computeAttentionMetrics(system.store);

  assert.ok(m.overview.total >= 28, 'total de conversaciones');
  assert.ok(m.overview.auto_resolved > 0, 'auto-resueltas');
  assert.ok(m.overview.closed >= 6, 'cerradas');
  assert.ok(m.overview.automation_rate > 0, 'tasa de automatizacion');

  // Funnel paso a paso con conteos.
  const recibida = m.funnel.find((s) => s.key === 'recibida');
  assert.ok(recibida && recibida.count >= 28);

  // Serie temporal esparcida en varios dias.
  assert.ok(m.series.length >= 5, 'serie por dia con varios puntos');

  // Rankings: los dos REPs con conversaciones asignadas.
  assert.equal(m.rankings.reps.length, 2);
  assert.ok(m.rankings.areas.length >= 2, 'carteras con volumen');

  // Anormalidades reales (backlog envejecido, SLA de agente, outlier de resolucion).
  assert.ok(m.anomalies.length >= 3, 'al menos tres anormalidades');
  const types = new Set(m.anomalies.map((a) => a.type));
  assert.ok(types.has('resolution_outlier'), 'outlier de resolucion detectado');
  assert.ok(types.has('backlog_unassigned') || types.has('sla_agent_pending'), 'backlog derivado sin atender');
});

test('seedActivity es idempotente (no duplica en un segundo arranque)', () => {
  const system = buildSystem({ seedDemo: true, seedActivity: true });
  const before = system.store.all('att_conversations').length;
  const r = seedActivity(system);
  assert.equal(r.skipped, true);
  assert.equal(system.store.all('att_conversations').length, before);
});

test('sin el flag seedActivity NO se puebla actividad (aislamiento de fixtures)', () => {
  const system = buildSystem({ seedDemo: true });
  assert.equal(system.store.find('att_conversations', (c) => c.seed_activity).length, 0);
  assert.equal(system.store.find('crm_orders', (o) => o.seed_activity).length, 0);
});
