// NAC-3 addressability helper (app movil). Espeja apps/web/src/nac.js: convierte
// cualquier elemento en superficie direccionable por agente con los cinco atributos
// NAC-3 (ver doctrine nac3-attrs):
//   data-nac-id      nombre estable "<pantalla>.<elemento>"
//   data-nac-role    action | region | field | value
//   data-nac-action  submit | open | search | navigate | dismiss | toggle
//   data-nac-state   loading | disabled | readonly | selected | error | hidden
//   data-nac-target  ancla secundaria (id del elemento que controla)
//
// Uso: <button {...nac('scan.submit', 'action', 'submit', { state: busy ? 'disabled' : null })}>
// Los tests de apps/mobile/test dirigen la UI por estos ids y ademas aseveran el
// impacto real contra el backend en proceso (simetria productor/consumidor).
export function nac(id, role = 'action', action, opts = {}) {
  const attrs = { 'data-nac-id': id, 'data-nac-role': role };
  if (action) attrs['data-nac-action'] = action;
  if (opts.state) attrs['data-nac-state'] = opts.state;
  if (opts.target) attrs['data-nac-target'] = opts.target;
  return attrs;
}

// Los cinco atributos NAC-3, para que los tests validen el contrato de forma uniforme.
export const NAC_ATTRS = ['data-nac-id', 'data-nac-role', 'data-nac-action', 'data-nac-state', 'data-nac-target'];
export const NAC_ROLES = ['action', 'region', 'field', 'value'];
export const NAC_STATES = ['loading', 'disabled', 'readonly', 'selected', 'error', 'hidden'];
