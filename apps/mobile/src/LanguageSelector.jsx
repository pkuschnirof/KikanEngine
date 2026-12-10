import React from 'react';
import { LANGS, getLang, setLang } from './i18n/index.js';
import { nac } from './nac.js';

// Selector de idioma NAC-3 del celular. Cambia el idioma activo (global, compartido con la
// consola via localStorage) y re-renderiza la app. Compacto para la barra superior mobile.
export default function LanguageSelector() {
  return (
    <select
      className="lang-select-mobile"
      value={getLang()}
      onChange={(e) => setLang(e.target.value)}
      aria-label="Idioma / Language"
      {...nac('shell.language', 'field', 'navigate')}
    >
      {LANGS.map((l) => (
        <option key={l.code} value={l.code}>{l.label}</option>
      ))}
    </select>
  );
}
