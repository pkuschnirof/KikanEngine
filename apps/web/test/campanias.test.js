import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withApp, nacId, findNac, fireEvent, waitFor } from './helpers/harness.js';

// Direccion compuesta en vez de literal (mismo criterio que apps/api/src/data/mailbox.js).
const mailbox = (local, host) => `${local}@${host}`;

// Orquestador de Campanas (CRM): el Administrador planifica cron-style el envio de encuestas /
// informacion / promociones a una lista de afiliados por un canal. Se dirige la UI por NAC-3 y se
// asevera el IMPACTO REAL en el backend (system.store): la campana se materializa como una agenda
// cron que apunta al sazanami de su (funcion, canal) y, al enviar, deja el saliente en la Mesa.

test('Campanas: crear una campana de informacion por simulacion y enviarla ahora', async () => {
  await withApp('administrador', async ({ system }) => {
    await findNac('view.dashboard');
    fireEvent.click(await findNac('nav.campanias'));
    await findNac('view.campanias');

    // El documento se puebla desde el directorio de la funcion informacion.
    const docSel = await findNac('campanias.field.document');
    await waitFor(() => {
      if (!docSel.querySelector('option[value="nuevo_servicio"]')) throw new Error('documento no cargado aun');
    });
    fireEvent.change(docSel, { target: { value: 'nuevo_servicio' } });

    // Afiliado manual (deterministico, sin depender de los clientes demo).
    fireEvent.change(await findNac('campanias.field.manual'), { target: { value: mailbox('afiliado-web', 'x.com') } });

    fireEvent.click(nacId('campanias.create'));

    // La campana quedo creada como agenda cron que apunta al sazanami de informacion, con el
    // documento y la lista de afiliados en su contexto.
    let sched;
    await waitFor(() => {
      sched = system.store.findOne('schedules', (s) => s.target_slug === 'campania_informacion');
      assert.ok(sched, 'se creo la agenda de la campana');
      assert.equal(sched.context_json.document, 'nuevo_servicio');
      assert.equal(sched.context_json.recipients.length, 1);
    });

    // Enviar ahora: dispara el sazanami inline -> deja el saliente en la conversacion de la Mesa.
    fireEvent.click(await findNac('campanias.runnow.' + sched.id));
    await waitFor(() => {
      const out = system.store.all('att_messages').filter((m) => m.direction === 'out' && m.intent === 'campania_informacion');
      assert.ok(out.length >= 1, 'la campana envio y quedo en la conversacion de la Mesa');
    });
  });
});

test('Campanas: los perfiles comerciales ven el orquestador de campanas', async () => {
  await withApp('vendedor', async () => {
    await findNac('view.dashboard');
    // Un perfil comercial (vendedor) SI ve Campanas: es un instrumento comercial.
    await findNac('nav.campanias');
  });
});

test('Campanas: un perfil no comercial ni admin no ve el orquestador de campanas', async () => {
  await withApp('encargado_deposito', async () => {
    await findNac('view.dashboard');
    await waitFor(() => {
      assert.equal(nacId('nav.campanias'), null, 'un perfil de planta no ve Campanas');
    });
  });
});
