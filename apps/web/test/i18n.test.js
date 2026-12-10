import { test } from 'node:test';
import assert from 'node:assert/strict';
import { t, getLang, setLang, setVocabulary, LANGS } from '../src/i18n/index.js';
import en from '../src/i18n/catalogs/en.json';

// i18n NAC-3: modelo Spanish-como-key con fallback, 10 idiomas, interpolacion {x}.
test('i18n: 10 idiomas soportados con codigos NAC-3', () => {
  assert.equal(LANGS.length, 10, 'son 10 idiomas');
  const codes = LANGS.map((l) => l.code).sort();
  assert.deepEqual(codes, ['ar', 'de', 'en', 'es', 'fr', 'hi', 'it', 'ja', 'pt', 'zh']);
});

test('i18n: fallback a la clave (espanol) cuando falta la traduccion', () => {
  assert.equal(getLang(), 'es', 'idioma por defecto es espanol');
  assert.equal(t('__clave_inexistente__'), '__clave_inexistente__', 'clave desconocida -> devuelve la clave');
});

test('i18n: interpola placeholders {x}', () => {
  assert.equal(t('{n} de {total}', { n: 2, total: 5 }), '2 de 5');
  assert.equal(t('Funcionalidades de {name}', { name: 'Deposito' }), 'Funcionalidades de Deposito');
});

test('i18n: cambiar de idioma resuelve la traduccion del catalogo', () => {
  const keys = Object.keys(en);
  assert.ok(keys.length > 100, 'el catalogo en tiene traducciones cargadas');
  const sample = keys[0];
  try {
    setLang('en');
    assert.equal(getLang(), 'en');
    assert.equal(t(sample), en[sample], 'con idioma en, t() devuelve el valor del catalogo en');
  } finally {
    setLang('es'); // restaurar el idioma global para no contaminar otros asserts
  }
});

// Vocabulario customizable por rubro (ej "Cliente" -> "Afiliado"/"Paciente", config/vocabulary.js
// del server): el override GANA sobre el catalogo de idioma cuando aplica al idioma activo, y NO
// se aplica a un idioma sin override (nunca mezcla espanol suelto en una UI en otro idioma).
test('i18n: el override de vocabulario gana sobre el catalogo, solo para el idioma que lo tiene', () => {
  try {
    setVocabulary({ Cliente: { es: 'Afiliado', en: 'Affiliate' } });
    assert.equal(t('Cliente'), 'Afiliado', 'es: usa el override');
    setLang('en');
    assert.equal(t('Cliente'), 'Affiliate', 'en: usa el override propio de ese idioma');
    setVocabulary({ Cliente: { es: 'Afiliado' } }); // sin entrada 'en'
    assert.equal(t('Cliente'), en['Cliente'], 'en sin override -> cae al catalogo normal, no al override es');
  } finally {
    setLang('es');
    setVocabulary({});
  }
});
