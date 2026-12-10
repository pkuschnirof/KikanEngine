import React from 'react';

// Motivo sumi-e del CRM Yujin (rama con flores) recoloreado a la paleta Demo ERP:
// tinta calida + petalos dorados/bronce con acentos indigo/coral. Decorativo (aria-hidden).
// Se usa de fondo tenue en el login; los colores salen de los tokens de marca.
export default function BrandBranch({ className = '' }) {
  return (
    <svg
      className={className}
      viewBox="0 0 400 320"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      preserveAspectRatio="xMidYMid slice"
    >
      <g transform="scale(0.85) translate(18,14)">
        <path d="M 60 240 Q 110 200,155 168 Q 195 138,235 112 Q 268 88,300 68 Q 325 52,348 40" fill="none" stroke="#c8a24a" strokeWidth="5.5" strokeLinecap="round" opacity="0.55" />
        <path d="M 155 168 Q 138 148,126 130 Q 115 114,108 98" fill="none" stroke="#a5843a" strokeWidth="3" strokeLinecap="round" opacity="0.42" />
        <path d="M 268 88 Q 276 68,274 50 Q 272 36,266 24" fill="none" stroke="#a5843a" strokeWidth="2.5" strokeLinecap="round" opacity="0.38" />
        <path d="M 300 68 Q 316 56,326 42" fill="none" stroke="#a5843a" strokeWidth="2" strokeLinecap="round" opacity="0.34" />
        {/* Flor ambar grande */}
        <g transform="translate(108,98) rotate(-18)">
          <ellipse cx="0" cy="-13" rx="6.5" ry="12" fill="#d4993a" opacity="0.8" />
          <ellipse cx="0" cy="-13" rx="6.5" ry="12" fill="#c8a24a" opacity="0.75" transform="rotate(72)" />
          <ellipse cx="0" cy="-13" rx="6.5" ry="12" fill="#d4993a" opacity="0.7" transform="rotate(144)" />
          <ellipse cx="0" cy="-13" rx="6.5" ry="12" fill="#c8a24a" opacity="0.72" transform="rotate(216)" />
          <ellipse cx="0" cy="-13" rx="6.5" ry="12" fill="#f0e0b8" opacity="0.6" transform="rotate(288)" />
          <circle cx="0" cy="0" r="3.8" fill="#f3ead6" opacity="0.9" />
          <circle cx="0" cy="0" r="1.9" fill="#b34030" opacity="0.8" />
        </g>
        {/* Flor coral (acento sumi) */}
        <g transform="translate(168,155) rotate(14)">
          <ellipse cx="0" cy="-11" rx="5.8" ry="10.5" fill="#b34030" opacity="0.7" />
          <ellipse cx="0" cy="-11" rx="5.8" ry="10.5" fill="#c8a24a" opacity="0.62" transform="rotate(96)" />
          <ellipse cx="0" cy="-11" rx="5.8" ry="10.5" fill="#b34030" opacity="0.66" transform="rotate(192)" />
          <ellipse cx="0" cy="-11" rx="5.8" ry="10.5" fill="#c8a24a" opacity="0.6" transform="rotate(288)" />
          <circle cx="0" cy="0" r="3.3" fill="#f3ead6" opacity="0.9" />
          <circle cx="0" cy="0" r="1.7" fill="#5a66e8" opacity="0.7" />
        </g>
        {/* Flor dorada punta */}
        <g transform="translate(266,24) rotate(8)">
          <ellipse cx="0" cy="-12" rx="6" ry="11" fill="#c8a24a" opacity="0.78" />
          <ellipse cx="0" cy="-12" rx="6" ry="11" fill="#f0e0b8" opacity="0.66" transform="rotate(72)" />
          <ellipse cx="0" cy="-12" rx="6" ry="11" fill="#c8a24a" opacity="0.72" transform="rotate(144)" />
          <ellipse cx="0" cy="-12" rx="6" ry="11" fill="#d4993a" opacity="0.68" transform="rotate(216)" />
          <ellipse cx="0" cy="-12" rx="6" ry="11" fill="#c8a24a" opacity="0.7" transform="rotate(288)" />
          <circle cx="0" cy="0" r="3.6" fill="#f3ead6" opacity="0.9" />
          <circle cx="0" cy="0" r="1.8" fill="#b34030" opacity="0.7" />
        </g>
        {/* Petalos caidos */}
        <ellipse cx="90" cy="222" rx="4.5" ry="8.5" fill="#c8a24a" opacity="0.18" transform="rotate(-28 90 222)" />
        <ellipse cx="128" cy="236" rx="3.8" ry="7.5" fill="#b34030" opacity="0.14" transform="rotate(16 128 236)" />
      </g>
    </svg>
  );
}
