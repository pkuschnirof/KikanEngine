// AUD-COD-01: primer linter del repo. Alcance deliberadamente chico -- atrapar errores REALES
// (variables sin declarar, hooks de React mal usados, imports rotos), no imponer un estilo
// nuevo sobre 100+ archivos existentes de una sola vez. La mayoria de las reglas quedan en
// "warn" para no bloquear el trabajo en curso; solo lo que es un bug de verdad es "error".
import js from '@eslint/js';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default [
  { ignores: ['**/node_modules/**', '**/dist/**', '**/build/**', 'apps/api/definitions/**', 'db/**', 'backups/**', 'logs/**'] },
  js.configs.recommended,
  {
    files: ['apps/api/**/*.js', 'apps/api/**/*.mjs', 'scripts/**/*.js', 'scripts/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-undef': 'error',
      'no-empty': 'warn',
    },
  },
  {
    files: ['apps/web/**/*.jsx', 'apps/web/**/*.js', 'apps/mobile/**/*.jsx', 'apps/mobile/**/*.js'],
    plugins: { react, 'react-hooks': reactHooks },
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser, ...globals.node },
    },
    settings: { react: { version: '18.3' } },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react/jsx-uses-vars': 'error',
      'react/jsx-uses-react': 'error',
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-undef': 'error',
      'no-empty': 'warn',
    },
  },
];
