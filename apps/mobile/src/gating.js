// Gating de VISIBILIDAD en el celular: espejo del que la consola aplica en buildNav/
// visiblePipelines (App.jsx web). Dos ejes complementarios, ambos client-side (el candado
// de EJECUCION sigue en el server: esto solo decide que se OFRECE en la cola del celular):
//   1) VISIBILIDAD de dominio/subdominio (config del admin, global): una operacion cuyo
//      dominio (erp/crm) o subdominio (module) esta apagado no aparece -- para todos.
//   2) MATRIZ de capabilities del perfil (superficie 'mobile'): si el perfil tiene la matriz
//      configurada y NO es admin, solo se ofrece la operacion marcada mobile=true. Mapa vacio
//      o admin => todo habilitado (fail-open a los defaults, retrocompatible).
//
// caps es el payload de GET /me/capabilities: { is_admin, capabilities:{configured,map},
// domains:{domains[],subdomains[]}, catalog:{items[]} }.

// Indexa las operaciones del catalogo de capabilities por slug (op.<slug>) -> { module, domain }.
function opIndex(caps) {
  const idx = new Map();
  for (const it of caps?.catalog?.items || []) {
    if (it.kind === 'operation' && typeof it.key === 'string' && it.key.startsWith('op.')) {
      idx.set(it.key.slice(3), { module: it.module || null, domain: it.domain || 'erp' });
    }
  }
  return idx;
}

// True si el dominio + subdominio (module) de una operacion estan habilitados en la config
// de dominios. Desconocido => visible (no ocultamos algo que no modelamos). Espejo de
// domains.js visibleForDomain en el server.
function domainVisible(caps, domain, module) {
  const dv = caps?.domains;
  if (!dv) return true;
  const dom = (dv.domains || []).find((d) => d.key === domain);
  if (dom && dom.enabled === false) return false;
  if (!module) return true;
  const sd = (dv.subdomains || []).find((s) => s.key === module);
  return sd ? sd.enabled !== false : true;
}

// Construye el predicado de visibilidad para el celular a partir de caps. Si caps es null
// (API caida al pedir /me/capabilities) => TODO visible: no dejamos al operario sin cola por
// un fallo de red (los items ya vienen filtrados por surface=mobile del server).
export function mobileGate(caps) {
  if (!caps) return () => true;
  const admin = !!caps.is_admin;
  const configured = !!caps.capabilities?.configured;
  const map = caps.capabilities?.map || {};
  const ops = opIndex(caps);

  return function visibleForMobile(pipelineSlug) {
    if (!pipelineSlug) return true; // item sin kawa (huerfano): no lo escondemos por gating
    // 1) dominio/subdominio (global, aplica a todos, incluido admin).
    const meta = ops.get(pipelineSlug);
    if (meta && !domainVisible(caps, meta.domain, meta.module)) return false;
    // 2) matriz del perfil (solo si esta configurada y no es admin).
    if (admin || !configured) return true;
    const e = map['op.' + pipelineSlug];
    return !!(e && e.mobile);
  };
}
