import React, { useEffect, useState } from 'react';
import { t } from '../i18n/index.js';

// Helpers compartidos por las consolas de configuracion (Workflows / Componentes).
// Se extraen aca para que las pestañas de acceso (Roles/Usuarios/Claves/Marca), que se
// mudaron a Componentes, y las de kawas/sazanamis/acciones (Workflows) usen la MISMA
// implementacion sin duplicar (una sola fuente de verdad del patron de carga async).

export function useAsync(fn, deps = []) {
  const [state, setState] = useState({ loading: true, data: null, error: null });
  useEffect(() => {
    let alive = true;
    setState({ loading: true, data: null, error: null });
    fn()
      .then((data) => alive && setState({ loading: false, data, error: null }))
      .catch((e) => alive && setState({ loading: false, data: null, error: e.message || 'Error' }));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return [state, setState];
}

export function Loading({ s }) {
  if (s.loading) return <div className="muted">{t('Cargando...')}</div>;
  if (s.error) return <div className="err-note">{t('No se pudo cargar:')} {s.error}</div>;
  return null;
}

// Deriva un slug valido (minusculas, numeros, guion bajo) a partir de un nombre libre.
export function slugify(name) {
  return String(name || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '') // saca acentos
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^([0-9])/, 'k_$1'); // no puede empezar con numero
}
