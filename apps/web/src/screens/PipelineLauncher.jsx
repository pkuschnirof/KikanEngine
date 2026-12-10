import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';

// Launcher de una corrida que exige elegir contexto ANTES de instanciarse. Hoy lo usa
// "cambio de receta" (launch.requires === 'product'): en vez de arrancar una corrida vacia,
// pregunta el PRODUCTO -- elegir de existente (lista de recetas) o nuevo. Al elegir existente
// se abre el editor de recetas de ese producto (ahi se propone el cambio, que arranca el
// kawa con el recipe_id/version correctos). "Nuevo" lleva a Datos maestros a crear el producto.
export default function PipelineLauncher({ pipeline, onPickExisting, onPickNew, onClose }) {
  const [recipes, setRecipes] = useState(null);
  const [error, setError] = useState(null);
  const [q, setQ] = useState('');
  const allowNew = pipeline?.launch?.allow_new !== false;

  useEffect(() => {
    let alive = true;
    api
      .recipes()
      .then((d) => alive && setRecipes(Array.isArray(d) ? d : []))
      .catch((e) => alive && setError(e.body?.error?.why || e.message || t('No se pudieron cargar los productos')));
    return () => { alive = false; };
  }, []);

  const term = q.trim().toLowerCase();
  const filtered = (recipes || []).filter((r) =>
    !term
    || String(r.output_name || '').toLowerCase().includes(term)
    || String(r.output_code || '').toLowerCase().includes(term)
    || String(r.name || '').toLowerCase().includes(term));

  return (
    <div className="modal-backdrop" onClick={onClose} {...nac('launcher.backdrop', 'region')}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560 }} {...nac('launcher.dialog', 'region')}>
        <div className="kanban-head" style={{ marginBottom: 12 }}>
          <div className="section-title" style={{ margin: 0 }}>{t('Iniciar')} {pipeline?.name || t('circuito')}</div>
          <button className="logout" onClick={onClose} {...nac('launcher.close', 'action', 'navigate')}>{t('Cerrar')}</button>
        </div>

        <div className="sub" style={{ marginBottom: 12 }}>
          {t('Elegi el producto sobre el que vas a trabajar: de la lista de existentes, o arranca uno nuevo.')}
        </div>

        {error && <div className="err-note" style={{ marginBottom: 10 }}>{error}</div>}

        <input
          className="input"
          placeholder={t('Buscar producto por nombre o codigo...')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          style={{ marginBottom: 10 }}
          {...nac('launcher.search', 'field')}
        />

        <div style={{ maxHeight: 320, overflowY: 'auto', border: '1px solid var(--line, #333)', borderRadius: 8 }}>
          {recipes === null && !error ? (
            <div className="muted" style={{ padding: 12 }}>{t('Cargando productos...')}</div>
          ) : filtered.length === 0 ? (
            <div className="muted" style={{ padding: 12 }} {...nac('launcher.empty', 'region')}>
              {t('No hay productos con receta')}{term ? t(' para esa busqueda') : ''}. {allowNew ? t('Podes crear uno nuevo abajo.') : ''}
            </div>
          ) : (
            <table className="table" style={{ margin: 0 }}>
              <tbody>
                {filtered.map((r) => (
                  <tr
                    key={r.id}
                    style={{ cursor: 'pointer' }}
                    onClick={() => onPickExisting(r)}
                    {...nac('launcher.product.' + (r.output_code || r.id), 'action', 'open')}
                  >
                    <td>
                      <div style={{ fontWeight: 500 }}>{r.output_name}</div>
                      <div className="muted"><span className="chip muted-chip">{r.output_code}</span> {r.name}</div>
                    </td>
                    <td style={{ textAlign: 'right' }}><span className="chip">v{r.active_version || r.version || 1}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {allowNew && (
          <div style={{ marginTop: 14, display: 'flex', justifyContent: 'flex-end' }}>
            <button className="btn-ghost" onClick={onPickNew} {...nac('launcher.new_product', 'action', 'open')}>
              {t('Producto nuevo')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
