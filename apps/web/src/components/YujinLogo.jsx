import React from 'react';
import { SPLASH_HTML } from '../branding/yujinSplashHtml.js';

// Logo animado Yujin -- la apertura de todos los sistemas Yujin: la rama sumi-e que se
// dibuja, los sakura que florecen en la paleta de marca y "Yujin" + el kanji fade-up.
// Es el MISMO asset que el splash del panel Forge y el login del CRM. Se rinde en un
// iframe aislado (sandbox, sin scripts: la animacion es CSS keyframes sobre SVG) para
// que no choque con el CSS de la app. Decorativo (aria-hidden).
export default function YujinLogo({ className = '' }) {
  return (
    <iframe
      className={className}
      title="Yujin"
      srcDoc={SPLASH_HTML}
      sandbox=""
      scrolling="no"
      aria-hidden="true"
    />
  );
}
