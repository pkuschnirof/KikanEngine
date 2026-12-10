import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withApp, nacId, findNac, fireEvent, waitFor } from './helpers/harness.js';

// AUD-SEC-01: el login movil real es usuario + clave contra el server (ya no "elegir perfil de
// una lista"). Entra a "Mis operaciones" (la bandeja real del motor) con el token de sesion.
test('login movil: usuario + clave entra a Mis operaciones y persiste el token', async () => {
  await withApp(null, async () => {
    await findNac('view.login');
    await waitFor(() => {
      const opt = nacId('login.user')?.querySelector('option[value="deposito"]');
      if (!opt) throw new Error('opcion de usuario aun no disponible');
    });
    fireEvent.change(nacId('login.user'), { target: { value: 'deposito' } });
    fireEvent.change(nacId('login.password'), { target: { value: 'deposito' } });
    fireEvent.click(nacId('login.submit'));

    // Efecto DOM: entra a la bandeja de operaciones.
    await findNac('view.tasks');

    // Efecto persistencia: el perfil resuelto por el server + su token quedan guardados.
    const stored = JSON.parse(localStorage.getItem('yujin.profile'));
    assert.equal(stored.slug, 'encargado_deposito');
    assert.ok(stored.token, 'se guarda el token de sesion emitido por el server');
  });
});
