import React from 'react';

// Mini-iconos FUNCIONALES (line-icons de trazo fino, NO sumi-e). Son pistas visuales de
// USO para cada tarjeta de accion / tarea / sazanami / item de paleta del diseñador.
// Se dibujan con currentColor y heredan el color del contexto (dorado/atenuado segun estado).
// Deliberadamente neutros: el sumi-e es la identidad de marca; estos son utilitarios.

const P = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' };

// Cada glifo es el contenido de un <svg viewBox="0 0 24 24">.
const GLYPHS = {
  box: <><path {...P} d="M3 7l9-4 9 4-9 4-9-4z" /><path {...P} d="M3 7v10l9 4 9-4V7" /><path {...P} d="M12 11v10" /></>,
  truck: <><path {...P} d="M3 6h11v9H3z" /><path {...P} d="M14 9h4l3 3v3h-7z" /><circle {...P} cx="7" cy="18" r="1.6" /><circle {...P} cx="17" cy="18" r="1.6" /></>,
  scan: <><path {...P} d="M4 7V4h3M20 7V4h-3M4 17v3h3M20 17v3h-3" /><path {...P} d="M7 8v8M10 8v8M13 8v8M16 8v8" /></>,
  pen: <><path {...P} d="M4 20h16" /><path {...P} d="M14 4l6 6-9 9-6 1 1-6 8-8z" /></>,
  check: <><circle {...P} cx="12" cy="12" r="9" /><path {...P} d="M8 12l3 3 5-6" /></>,
  gear: <><circle {...P} cx="12" cy="12" r="3" /><path {...P} d="M12 2v3M12 19v3M5 5l2 2M17 17l2 2M2 12h3M19 12h3M5 19l2-2M17 7l2-2" /></>,
  flask: <><path {...P} d="M9 3h6M10 3v6l-5 8a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-8V3" /><path {...P} d="M7.5 15h9" /></>,
  snow: <><path {...P} d="M12 2v20M2 12h20M5 5l14 14M19 5L5 19" /></>,
  cart: <><circle {...P} cx="9" cy="20" r="1.4" /><circle {...P} cx="18" cy="20" r="1.4" /><path {...P} d="M2 3h3l2.5 12h11l2-8H6" /></>,
  zap: <><path {...P} d="M13 2L4 14h6l-1 8 9-12h-6l1-8z" /></>,
  flag: <><path {...P} d="M5 21V4M5 4h11l-2 4 2 4H5" /></>,
  list: <><path {...P} d="M8 6h12M8 12h12M8 18h12" /><circle {...P} cx="4" cy="6" r="1" /><circle {...P} cx="4" cy="12" r="1" /><circle {...P} cx="4" cy="18" r="1" /></>,
  branch: <><circle {...P} cx="6" cy="6" r="2" /><circle {...P} cx="6" cy="18" r="2" /><circle {...P} cx="18" cy="12" r="2" /><path {...P} d="M6 8v8M8 6h4a4 4 0 0 1 4 4M8 18h4a4 4 0 0 0 4-4" /></>,
  bell: <><path {...P} d="M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6z" /><path {...P} d="M10 20a2 2 0 0 0 4 0" /></>,
  calendar: <><rect {...P} x="3" y="5" width="18" height="16" rx="2" /><path {...P} d="M3 9h18M8 3v4M16 3v4" /></>,
  arrows: <><path {...P} d="M4 8h13l-3-3M20 16H7l3 3" /></>,
  shuffle: <><path {...P} d="M3 7h4l10 10h4M17 7h4M3 17h4l3-3" /><path {...P} d="M18 4l3 3-3 3M18 14l3 3-3 3" /></>,
  dot: <><circle {...P} cx="12" cy="12" r="3.5" /></>,
};

// Icono para un action_type / plugin de dominio (o slug de accion).
export function iconForAction(actionType, binding) {
  const t = actionType || '';
  if (t === 'plugin') {
    const b = binding || '';
    if (/receive|goods|entrada/.test(b)) return 'box';
    if (/transfer|move|w2w/.test(b)) return 'arrows';
    if (/adjust|snapshot|inventory/.test(b)) return 'list';
    if (/scrap|merma|waste/.test(b)) return 'flask';
    if (/freeze|unfreeze/.test(b)) return 'snow';
    if (/recipe|bom|version/.test(b)) return 'flask';
    if (/purchase|reorder|compra/.test(b)) return 'cart';
    if (/reparto|delivery|dispatch/.test(b)) return 'truck';
    return 'gear';
  }
  if (t === 'condition') return 'branch';
  if (/approval/.test(t)) return 'check';
  if (/notify|email|slack/.test(t)) return 'bell';
  if (/scan|barcode/.test(t)) return 'scan';
  if (/sign/.test(t)) return 'pen';
  if (t === 'invoke_sazanami') return 'zap';
  if (/schedule|cron/.test(t)) return 'calendar';
  if (/advance|stage/.test(t)) return 'flag';
  return 'gear';
}

// Icono para un nodo del lienzo por su tipo (stage/task/action/trigger).
export function iconForKind(kind) {
  if (kind === 'stage') return 'flag';
  if (kind === 'task') return 'list';
  if (kind === 'trigger') return 'zap';
  return 'gear';
}

// <FnIcon name="box" /> — 1em cuadrado, alineado al texto. size opcional (px).
export default function FnIcon({ name, size, title }) {
  const glyph = GLYPHS[name] || GLYPHS.dot;
  const s = size ? { width: size, height: size } : { width: '1em', height: '1em' };
  return (
    <svg className="fn-icon" viewBox="0 0 24 24" style={{ ...s, flex: 'none', verticalAlign: '-0.14em' }} aria-hidden={title ? undefined : 'true'} role={title ? 'img' : undefined} focusable="false">
      {title ? <title>{title}</title> : null}
      {glyph}
    </svg>
  );
}
