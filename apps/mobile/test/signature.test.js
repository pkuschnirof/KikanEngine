import { test } from 'node:test';
import assert from 'node:assert/strict';
import { React, render, cleanup, fireEvent, nacId, nacAll } from './helpers/harness.js';
import Signature from '../src/screens/Signature.jsx';
import { NAC_ROLES, NAC_STATES } from '../src/nac.js';

// La pantalla de Firma captura la evidencia del movimiento. El dibujo real necesita un
// canvas de navegador (se prueba con HTTPS en el celular); aca validamos que MONTA, que es
// NAC-3 direccionable/bien formada, que "Guardar" nace deshabilitada (sin trazo no hay firma)
// y que "Cancelar" vuelve sin registrar nada.
test('firma movil: pantalla NAC-3 bien formada, guardar inhabilitado sin trazo, cancelar vuelve', () => {
  let cancelled = false;
  let saved = null;
  try {
    render(React.createElement(Signature, {
      task: { name: 'Firmar entrega' },
      onResult: (r) => { saved = r; },
      onCancel: () => { cancelled = true; },
    }));

    // Contrato NAC-3: todo elemento direccionable esta bien formado.
    for (const el of nacAll()) {
      const id = el.getAttribute('data-nac-id');
      const role = el.getAttribute('data-nac-role');
      assert.ok(id && id.length, 'todo elemento NAC-3 tiene id');
      assert.ok(NAC_ROLES.includes(role), `rol valido en ${id} (fue: ${role})`);
      if (role === 'action') assert.ok(el.getAttribute('data-nac-action'), `accion declarada en ${id}`);
      const state = el.getAttribute('data-nac-state');
      if (state != null) assert.ok(NAC_STATES.includes(state), `estado valido en ${id} (fue: ${state})`);
    }

    // Sin trazo, Guardar esta deshabilitado (no se puede firmar en blanco).
    const save = nacId('sign.save');
    assert.ok(save, 'existe el boton Guardar firma');
    assert.equal(save.getAttribute('data-nac-state'), 'disabled');
    assert.equal(saved, null);

    // Cancelar vuelve sin registrar.
    fireEvent.click(nacId('sign.cancel'));
    assert.equal(cancelled, true);
    assert.equal(saved, null, 'cancelar no produce una firma');
  } finally {
    cleanup();
  }
});
