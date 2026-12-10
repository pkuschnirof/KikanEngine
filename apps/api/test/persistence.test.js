// Persistencia real: una fila escrita sobrevive a rehidratar el store desde
// MariaDB. Solo corre si hay DATABASE_URL (en CI/memoria se saltea). Prueba el
// contrato clave del turno: apagar y prender conserva el estado.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getPool } from '../src/data/db.js';
import { createMysqlStore } from '../src/data/mysqlStore.js';

const hasDb = !!process.env.DATABASE_URL;

test('persistencia: la fila insertada se rehidrata en un store nuevo', { skip: !hasDb }, async () => {
  const pool = getPool();
  const marker = 'persist-test-' + Date.now();

  // Store 1: escribe y vacia la cola.
  const s1 = await createMysqlStore(pool);
  const run = s1.insert('pipeline_runs', {
    pipeline_slug: 'entrada_insumos',
    current_stage: 'ingreso',
    run_status: 'active',
    _marker: marker,
  });
  s1.appendMovement({ product_id: 9999, location_kind: 'deposito', qty: 7, reason: 'test', idem_key: marker });
  await s1.flush();

  // Store 2: rehidrata desde MariaDB (simula reinicio del proceso).
  const s2 = await createMysqlStore(pool);
  const found = s2.get('pipeline_runs', run.id);
  assert.ok(found, 'la corrida deberia rehidratarse desde MariaDB');
  assert.equal(found._marker, marker);
  assert.equal(s2.balance(9999, 'deposito'), 7, 'el saldo del ledger deberia rehidratarse');

  // idempotencia: reponer el mismo movimiento no duplica.
  const again = s2.appendMovement({ product_id: 9999, location_kind: 'deposito', qty: 7, reason: 'test', idem_key: marker });
  assert.equal(again.duplicated, true);
  assert.equal(s2.balance(9999, 'deposito'), 7);

  // limpieza.
  s2.remove('pipeline_runs', run.id);
  s2.remove('stock_movements', found ? s2.findOne('stock_movements', (m) => m.idem_key === marker)?.id : null);
  await s2.flush();
  await pool.end();
});
