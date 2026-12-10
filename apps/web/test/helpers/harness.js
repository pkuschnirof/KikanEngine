// Harness de tests de frontend NAC-3. Levanta el backend REAL en proceso (mismo motor
// kawa/sazanami + read-model que produccion), monta la consola React en jsdom, y dirige
// la UI por atributos NAC-3 (data-nac-id). Cada test asevera DOS cosas: el DOM (lo que ve
// el usuario) y el estado del backend (system.store) -> simetria productor/consumidor.
import './dom.js'; // PRIMERO: crea el DOM y el puente de red antes de cargar React.

import React from 'react';
import { render, cleanup, fireEvent, waitFor, act } from '@testing-library/react';

import { buildSystem } from '../../../api/src/engine/bootstrap.js';
import { createServer } from '../../../api/src/http/server.js';
import { reloadAttentionConfig } from '../../../api/src/config/attention.js';

import App from '../../src/App.jsx';
import { PROFILES } from '../../src/profiles.js';

// Aisla los tests de la politica REAL de la Mesa de un despliegue local (definitions/
// attention_config.json puede traer brain/auto_* distintos del default si un admin los
// cambio en su maquina) -- mismo patron que apps/api/test/attention.test.js.
process.env.YERP_ATTENTION_CONFIG_FILE = '/__no_such_attention_config__.json';
reloadAttentionConfig();

const PROFILE_KEY = 'yujin.profile';

// Levanta un backend real (Express + motor) en un puerto efimero y lo conecta al puente
// de red de dom.js. Devuelve el sistema (para aseverar backend) y un close().
export async function boot({ seedDemo = true, lang = 'es' } = {}) {
  const system = buildSystem({ seedDemo });
  // allowHeaderAuth: estos tests fijan el perfil directo en localStorage (setProfile), sin pasar
  // por el login real (AUD-SEC-01) -- es el mismo bypass explicito que usa la bateria del API.
  const app = createServer(system, { lang, allowHeaderAuth: true });
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${srv.address().port}`;
  globalThis.__API_BASE__ = base;
  return {
    system,
    base,
    close: () => new Promise((r) => srv.close(r)),
  };
}

// Fija el perfil activo (equivale a haber pasado por el Login). api.js lo lee de aca.
export function setProfile(slug) {
  if (!slug) {
    localStorage.removeItem(PROFILE_KEY);
    return null;
  }
  const p = PROFILES.find((x) => x.slug === slug);
  if (!p) throw new Error(`Perfil de test desconocido: ${slug}`);
  const stored = { ...p, userId: p.userId || null };
  localStorage.setItem(PROFILE_KEY, JSON.stringify(stored));
  return stored;
}

// Monta la app completa (Shell + pantallas). Igual que en el navegador.
export function renderApp() {
  return render(React.createElement(App));
}

// Corre un test completo: DOM limpio, backend levantado, perfil fijado; garantiza cierre.
export async function withApp(slug, fn, opts = {}) {
  localStorage.clear();
  if (slug) setProfile(slug);
  const ctx = await boot(opts);
  try {
    const view = renderApp();
    await fn({ ...ctx, view });
  } finally {
    cleanup();
    await ctx.close();
    localStorage.clear();
    globalThis.__API_BASE__ = undefined;
  }
}

// ---- Selectores NAC-3 (dirigimos la UI por data-nac-id, no por texto fragil) ----
export function nacId(id, root = document) {
  return root.querySelector(`[data-nac-id="${cssEscape(id)}"]`);
}
export function nacAll(root = document) {
  return [...root.querySelectorAll('[data-nac-id]')];
}
export async function findNac(id, root = document, timeout = 3000) {
  return waitFor(() => {
    const el = nacId(id, root);
    if (!el) throw new Error(`NAC-3 id no encontrado aun: ${id}`);
    return el;
  }, { timeout });
}
// El valor va ENTRE COMILLAS en el selector [data-nac-id="..."], asi que los puntos no
// necesitan escape; solo hay que escapar comillas y backslashes.
function cssEscape(v) {
  return String(v).replace(/["\\]/g, (c) => '\\' + c);
}

export { React, render, cleanup, fireEvent, waitFor, act };
