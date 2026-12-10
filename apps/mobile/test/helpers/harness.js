// Harness de tests de la app movil NAC-3. Levanta el backend REAL en proceso (mismo motor
// kawa/sazanami + read-model que produccion), monta la app movil React en jsdom, y dirige
// la UI por atributos NAC-3 (data-nac-id). Cada test asevera DOS cosas: el DOM (lo que ve
// el operario) y el estado del backend (system.store / bandeja) -> simetria productor/consumidor.
import './dom.js'; // PRIMERO: crea el DOM, el stub de canvas y el puente de red antes de React.

import React from 'react';
import { render, cleanup, fireEvent, waitFor, act } from '@testing-library/react';

import { buildSystem } from '../../../api/src/engine/bootstrap.js';
import { createServer } from '../../../api/src/http/server.js';
import { reloadAttentionConfig } from '../../../api/src/config/attention.js';

import App from '../../src/App.jsx';
import { PROFILES } from '../../src/profiles.js';

// Aisla los tests de la politica REAL de la Mesa de un despliegue local (ver
// apps/web/test/helpers/harness.js / apps/api/test/attention.test.js).
process.env.YERP_ATTENTION_CONFIG_FILE = '/__no_such_attention_config__.json';
reloadAttentionConfig();

const PROFILE_KEY = 'yujin.profile';

// Levanta un backend real (Express + motor) en un puerto efimero y lo conecta al puente
// de red de dom.js. Devuelve el sistema (para aseverar backend), su base y helpers HTTP.
export async function boot({ seedDemo = true, lang = 'es' } = {}) {
  const system = buildSystem({ seedDemo });
  // allowHeaderAuth: estos tests fijan el perfil directo en localStorage (setProfile), sin pasar
  // por el login real (AUD-SEC-01) -- mismo bypass explicito que usa la bateria del API.
  const app = createServer(system, { lang, allowHeaderAuth: true });
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${srv.address().port}`;
  globalThis.__API_BASE__ = base;

  // Llamada HTTP directa al backend (para PREPARAR estado: crear corridas, avanzar etapas
  // como si otro perfil las hubiera hecho). No pasa por la UI; solo siembra el escenario.
  const call = async (path, { method = 'GET', profile = null, body = null, idem = null } = {}) => {
    const res = await fetch(base + '/api' + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(profile ? { 'x-profile': profile } : {}),
        ...(idem ? { 'x-idempotency-key': idem } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };

  return { system, base, call, close: () => new Promise((r) => srv.close(r)) };
}

// Fija el perfil activo (equivale a haber pasado por el Login). api.js lo lee de aca.
export function setProfile(slug) {
  if (!slug) {
    localStorage.removeItem(PROFILE_KEY);
    return null;
  }
  const p = PROFILES.find((x) => x.slug === slug);
  if (!p) throw new Error(`Perfil de test desconocido: ${slug}`);
  localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
  return p;
}

// Monta la app movil completa. Igual que en el navegador del celular.
export function renderApp() {
  return render(React.createElement(App));
}

// Corre un test completo: DOM limpio, backend levantado, perfil fijado; garantiza cierre.
// El seed del escenario (crear corridas para que la bandeja tenga items) va en `setup`,
// que recibe {call, system} y corre ANTES de montar la app -> el primer inbox() ya los ve.
export async function withApp(slug, fn, { setup = null, ...opts } = {}) {
  localStorage.clear();
  if (slug) setProfile(slug);
  const ctx = await boot(opts);
  try {
    if (setup) await setup(ctx);
    let view;
    await act(async () => { view = renderApp(); });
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
// El valor va ENTRE COMILLAS en el selector [data-nac-id="..."]; solo escapamos comillas y backslash.
function cssEscape(v) {
  return String(v).replace(/["\\]/g, (c) => '\\' + c);
}

export { React, render, cleanup, fireEvent, waitFor, act };
