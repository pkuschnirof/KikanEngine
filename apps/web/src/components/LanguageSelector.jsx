import React from 'react';
import { LANGS, getLang, setLang } from '../i18n/index.js';
import { nac } from '../nac.js';

// Selector de idioma NAC-3. Cambia el idioma activo (global) y re-renderiza la app.
// Se usa en el Login y en el pie de la barra lateral. El valor persiste en localStorage.
export default function LanguageSelector({ className }) {
  return (
    <select
      className={'select lang-select' + (className ? ' ' + className : '')}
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
