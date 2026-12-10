// Entorno DOM para los tests de la app movil (jsdom) + puente de red al backend real.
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

// La pantalla de Firma usa <canvas> 2D (getContext) + toDataURL. jsdom no implementa el
// contexto 2D sin el paquete nativo `canvas`. En vez de arrastrar esa dependencia nativa,
// stubeamos un contexto no-op: la firma no se dibuja de verdad en los tests (eso se prueba
// en un navegador con HTTPS), pero la pantalla MONTA sin romper y es NAC-3 direccionable.
if (typeof globalThis.HTMLCanvasElement !== 'undefined') {
  const noop = () => {};
  const ctx2d = {
    scale: noop, beginPath: noop, moveTo: noop, lineTo: noop, stroke: noop,
    clearRect: noop, fillRect: noop, closePath: noop, save: noop, restore: noop,
    lineWidth: 0, lineCap: '', lineJoin: '', strokeStyle: '', fillStyle: '',
  };
  HTMLCanvasElement.prototype.getContext = function getContext() { return ctx2d; };
  HTMLCanvasElement.prototype.toDataURL = function toDataURL() { return 'data:image/png;base64,TEST'; };
  if (!HTMLElement.prototype.setPointerCapture) HTMLElement.prototype.setPointerCapture = noop;
  if (!HTMLElement.prototype.releasePointerCapture) HTMLElement.prototype.releasePointerCapture = noop;
}

// Puente de red: el cliente (api.js) pega a rutas relativas '/api/...'. En el navegador
// las resuelve Vite; en los tests las reescribimos al backend en proceso levantado por el
// harness (globalThis.__API_BASE__). Asi cada accion del frontend impacta el backend REAL.
//
// AUD-SEC-01: api.js ya no manda x-profile/x-user-id (manda el token real de /auth/login).
// Estos tests fijan el perfil via setProfile() (atajo que salta el login real) sin token, asi
// que el puente inyecta x-profile/x-user-id desde localStorage SOLO cuando el pedido no trae ya
// una identidad propia (Authorization o x-profile explicito -- varios tests fuerzan a proposito
// un perfil distinto o ninguno para probar el candado del server). El build real (app movil
// empaquetada) nunca incluye este archivo.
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
    if (!headers.has('Authorization') && !headers.has('x-profile')) {
      const profile = currentTestProfile();
      if (profile?.slug) headers.set('x-profile', profile.slug);
      if (profile?.userId != null && !headers.has('x-user-id')) headers.set('x-user-id', String(profile.userId));
    }
    init = { ...init, headers };
  }
  return realFetch(input, init);
};
