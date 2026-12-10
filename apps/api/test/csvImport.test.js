import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem } from '../src/engine/bootstrap.js';

// Circuito de importacion por CSV (kawa importar_productos_csv): prueba de PUNTA A PUNTA por el
// motor real (no llamando los plugins sueltos). Verifica que las acciones ETL granulares
// (etl_extract -> etl_transform -> etl_load) se encadenan por el contexto de la corrida dentro
// de un kawa y cargan el catalogo, con auto-atributo para las columnas no mapeadas.

test('csv import (kawa): el circuito esta cargado en el catalogo', () => {
  const { catalog } = buildSystem();
  assert.equal(catalog.pipelines.has('importar_productos_csv'), true);
});

test('csv import (kawa e2e): pegar CSV -> corre extract/transform/load -> catalogo cargado', async () => {
  const { kawa, store } = buildSystem();
  const csv = [
    'codigo,nombre,unidad,marca',
    'MP-100,Alcohol etilico 96,L,Quimica SA',
    'MP-101,Esencia lavanda,ml,Aromas SRL',
    'PT-500,Locion 500ml,u,Demo ERP',
  ].join('\n');

  const run = await kawa.startRun('importar_productos_csv', { context: { csv_text: csv }, user: { id: 1 } });

  // el circuito es de una sola corrida automatica: al terminar el ETL queda cerrado
  const closed = store.get('pipeline_runs', run.id);
  assert.equal(closed.run_status, 'completed');
  assert.equal(closed.current_stage, 'importado');

  // impacto REAL en el catalogo (upsert por codigo)
  const mp = store.findOne('products', (p) => p.code === 'MP-100');
  assert.ok(mp, 'MP-100 se cargo');
  assert.equal(mp.name, 'Alcohol etilico 96');
  assert.equal(mp.base_uom, 'L');
  // columna no mapeada -> auto-atributo (campo nuevo como dato, no como columna)
  assert.equal(mp.attributes_json.marca, 'Quimica SA');
  assert.equal(store.find('products', (p) => ['MP-100', 'MP-101', 'PT-500'].includes(p.code)).length, 3);
});

test('csv import (kawa e2e): re-importar el mismo codigo actualiza, no duplica', async () => {
  const { kawa, store } = buildSystem();
  await kawa.startRun('importar_productos_csv', { context: { csv_text: 'codigo,nombre,unidad\nMP-1,Nombre viejo,u' }, user: { id: 1 } });
  await kawa.startRun('importar_productos_csv', { context: { csv_text: 'codigo,nombre,unidad\nMP-1,Nombre nuevo,kg' }, user: { id: 1 } });
  const rows = store.find('products', (p) => p.code === 'MP-1');
  assert.equal(rows.length, 1, 'upsert por codigo: no duplica');
  assert.equal(rows[0].name, 'Nombre nuevo');
  assert.equal(rows[0].base_uom, 'kg');
});
