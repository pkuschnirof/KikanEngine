import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot, renderApp, nacId, findNac, fireEvent, cleanup, withApp, waitFor } from './helpers/harness.js';
import { PROFILES } from '../src/profiles.js';

// El selector "quien sos" arranca vacio y se puebla async desde /auth/users -- hay que esperar
// a que la opcion exista antes de elegirla (un <select> ignora un value sin <option> igual).
async function pickUser(username) {
  await waitFor(() => {
    const opt = nacId('login.user')?.querySelector(`option[value="${username}"]`);
    if (!opt) throw new Error(`opcion de usuario aun no disponible: ${username}`);
  });
  fireEvent.change(nacId('login.user'), { target: { value: username } });
}

// AUD-SEC-01: el login ya no es "elegir un perfil de una lista" -- es usuario + clave real
// contra el server, que devuelve un token de sesion. Validamos el DOM (aparece el tablero) y el
// efecto (token persistido + catalogo servido por el motor con ese token).
test('Login: usuario + clave real entra y monta la consola con datos del backend', async () => {
  localStorage.clear();
  const ctx = await boot();
  try {
    renderApp();
    // Sin perfil -> pantalla de ingreso NAC-3.
    const screen = await findNac('login.screen');
    assert.ok(screen, 'se muestra la pantalla de login');
    await findNac('login.user'); // el selector "quien sos" tarda en poblarse desde /auth/users

    await pickUser('admin');
    fireEvent.change(nacId('login.password'), { target: { value: 'admin' } });
    fireEvent.submit(nacId('login.form'));

    // Efecto cliente: el token de sesion quedo guardado (no un perfil "declarado" sin prueba).
    await findNac('shell.nav');
    const saved = JSON.parse(localStorage.getItem('yujin.profile'));
    assert.equal(saved.slug, 'administrador');
    assert.ok(saved.token, 'se guarda el token de sesion emitido por el server');

    // Efecto backend: la consola cargo el catalogo (con ese token) y muestra el tablero.
    await findNac('view.dashboard');
    await findNac('dashboard.card.entrada_insumos_deposito'); // el catalogo llega async tras el login
    assert.ok(document.body.textContent.includes('pipelines'), 'el dashboard lista pipelines del motor');
  } finally {
    cleanup();
    await ctx.close();
    localStorage.clear();
  }
});

test('Login: clave incorrecta muestra el error y no entra', async () => {
  localStorage.clear();
  const ctx = await boot();
  try {
    renderApp();
    await findNac('login.user');
    await pickUser('admin');
    fireEvent.change(nacId('login.password'), { target: { value: 'clave-mala' } });
    fireEvent.submit(nacId('login.form'));

    await findNac('login.form'); // sigue en el login
    assert.equal(localStorage.getItem('yujin.profile'), null, 'no se guarda ningun perfil con clave incorrecta');
  } finally {
    cleanup();
    await ctx.close();
    localStorage.clear();
  }
});

// Sin perfil, la consola NO deja pasar (no hay Shell ni navegacion).
test('Login: sin perfil no se monta la navegacion de la consola', async () => {
  await withApp(null, async () => {
    await findNac('login.screen');
    assert.equal(nacId('shell.nav'), null, 'no hay navegacion antes de elegir perfil');
  });
});

// Simetria productor/consumidor (SQ 7): el login ofrece los perfiles comerciales del CRM
// (venta/postventa + Mesa). Sin esto, la Mesa solo se opera como Administrador.
test('Login: la lista de perfiles incluye los comerciales del CRM', () => {
  const slugs = PROFILES.map((p) => p.slug);
  for (const s of ['vendedor', 'coordinador_comercial', 'gerente_comercial']) {
    assert.ok(slugs.includes(s), `el login ofrece el perfil ${s}`);
  }
});

// Punta a punta: un perfil comercial entra (usuario+clave reales) y ve la Mesa en el menu.
test('Login: entrar como Gerente Comercial (usuario real) monta la consola y ofrece la Mesa', async () => {
  localStorage.clear();
  const ctx = await boot();
  try {
    renderApp();
    await findNac('login.user');
    await pickUser('gcomercial');
    fireEvent.change(nacId('login.password'), { target: { value: 'gcomercial' } });
    fireEvent.submit(nacId('login.form'));

    await findNac('shell.nav');
    const saved = JSON.parse(localStorage.getItem('yujin.profile'));
    assert.equal(saved.slug, 'gerente_comercial');

    assert.ok(nacId('nav.mesa'), 'la Mesa de Atencion aparece en el menu del perfil comercial');
  } finally {
    cleanup();
    await ctx.close();
    localStorage.clear();
  }
});
