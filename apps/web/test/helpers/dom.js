// Entorno DOM para los tests de frontend (jsdom) + puente de red al backend real.
// Se importa PRIMERO (efecto de lado) por el harness, antes de que se cargue React,
// para que document/window/localStorage existan cuando React DOM se evalua.
import globalJsdom from 'global-jsdom';

globalJsdom('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
});

// React 18 en modo test: habilita act() sin warnings de entorno.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// profiles.js usa `localStorage` global (bare). jsdom lo expone en window; lo reflejamos.
if (!globalThis.localStorage && globalThis.window?.localStorage) {
  globalThis.localStorage = globalThis.window.localStorage;
}

// Puente de red: el cliente (api.js) pega a rutas relativas '/api/...'. En el navegador
// las resuelve Vite; en los tests las reescribimos al backend en proceso levantado por el
// harness (globalThis.__API_BASE__). Asi cada accion del frontend impacta el backend REAL.
//
// AUD-SEC-01: api.js ya NO manda x-profile/x-user-id (manda el token real de /auth/login).
// La mayoria de estos tests fijan el perfil directo en localStorage via setProfile() (atajo
// de test que salta el formulario de login) y ese perfil no tiene token. Para que sigan
// funcionando sin reescribir cada test, el puente inyecta x-profile/x-user-id derivados de
// localStorage SOLO cuando el pedido no trae ya un Authorization (login.test.js, que SI pasa
// por el formulario real, sigue mandando su propio token sin que esto lo pise). El server solo
// acepta ese header porque el harness levanta allowHeaderAuth:true -- el mismo bypass explicito
// que usa la bateria del API; el build real (Vite) nunca incluye este archivo.
function currentTestProfile() {
  try {
    const raw = globalThis.localStorage.getItem('yujin.profile');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = (input, init = {}) => {
  if (typeof input === 'string' && input.startsWith('/')) {
    input = (globalThis.__API_BASE__ || '') + input;
    const headers = new Headers(init.headers || {});
    // Solo completa lo que el llamante NO especifico -- varios tests fuerzan a proposito un
    // x-profile distinto (o ninguno) para probar el candado del server; no hay que pisarlo.
    if (!headers.has('Authorization') && !headers.has('x-profile')) {
      const profile = currentTestProfile();
      if (profile?.slug) headers.set('x-profile', profile.slug);
      if (profile?.userId != null && !headers.has('x-user-id')) headers.set('x-user-id', String(profile.userId));
    }
    init = { ...init, headers };
  }
  return realFetch(input, init);
};
