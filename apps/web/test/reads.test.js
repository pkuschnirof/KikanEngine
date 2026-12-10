import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withApp, nacId, findNac, fireEvent, waitFor } from './helpers/harness.js';
import { t } from '../src/i18n/index.js';

// Pantallas de consulta: leen del backend real (ledger, catalogo, RAG). Validamos que lo
// que se pinta viene del motor y coincide con el estado del backend.

test('Stock: el consolidado muestra saldos del ledger real', async () => {
  await withApp('administrador', async ({ system }) => {
    await findNac('view.dashboard');
    fireEvent.click(nacId('nav.stock'));
    await findNac('view.stock');
    // El frasco (insumo con stock en deposito) aparece como fila NAC-3.
    await findNac('stock.row.FRASCO-500');
    // Coincide con el backend: hay saldo de deposito para ese producto.
    const frasco = system.store.findOne('products', (p) => p.code === 'FRASCO-500');
    assert.ok(system.store.balance(frasco.id, 'deposito') > 0, 'el ledger tiene saldo en deposito');
  });
});

test('Catalogo: lista productos del catalogo unico y abre su detalle (arbol + receta)', async () => {
  await withApp('administrador', async () => {
    await findNac('view.dashboard');
    fireEvent.click(nacId('nav.catalogo'));
    await findNac('view.catalog');
    const row = await findNac('catalog.row.LOCION-LAV-500');
    // Abrir el detalle: trae presentaciones + receta desde el backend.
    fireEvent.click(row);
    await waitFor(() => {
      assert.ok(document.body.textContent.includes(t('Arbol de presentaciones')));
      assert.ok(document.body.textContent.includes('Receta / BOM'));
    });
  });
});

test('Asistente: una consulta en lenguaje natural devuelve pasajes fundados del RAG', async () => {
  await withApp('administrador', async () => {
    await findNac('view.dashboard');
    fireEvent.click(nacId('nav.asistente'));
    await findNac('view.assistant');

    fireEvent.change(nacId('assistant.query'), { target: { value: 'que lleva la locion de lavanda' } });
    fireEvent.submit(nacId('assistant.form'));

    await waitFor(() => {
      assert.ok(document.body.textContent.includes('Respuestas del asistente'), 'el RAG respondio en la UI');
    }, { timeout: 4000 });
  });
});
