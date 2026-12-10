import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';

// Recetas: VISOR (solo lectura) de la formula (BOM) de cada producto y su impacto en cadena.
// La EDICION no se hace desde el menu: es una tarea del kawa cambio_receta que se ejecuta
// EXCLUSIVAMENTE desde la Cola de trabajo (exec_view=recipe_editor). Modelo del sistema: los
// menus visualizan; los kawas/sazanamis se operan desde la Cola. Para cambiar una receta,
// inicia "Cambio de receta" en Operaciones -> elegi el producto -> el step queda en tu Cola.
function fmt(n) {
  const v = Number(n || 0);
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}

export default function Recipes() {
  const [recipes, setRecipes] = useState(null);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(null); // receta abierta (solo lectura)
  const [detailErr, setDetailErr] = useState(null);
  const [impact, setImpact] = useState(null);
  const [impactLoading, setImpactLoading] = useState(false);

  useEffect(() => {
    let alive = true;
    // La lista se sirve desde el MOTOR DE VISTAS (vista declarativa 'recetas'): los MISMOS datos
    // que /recipes -- producto de salida (nombre/codigo via join), rinde, cantidad de componentes
    // (count del join) y version -- pero como funcionalidad orquestable del subdominio Fabricacion
    // (Forge/humano redefine columnas y filtros sin tocar React). El visor de detalle (BOM + impacto
    // en cadena, abajo) se conserva 1:1 y refetchea la receta completa al abrir un producto.
    api.viewData('recetas', { limit: 500 })
      .then((res) => alive && setRecipes(Array.isArray(res?.data) ? res.data : []))
      .catch((e) => alive && setError(e.message || t('No se pudieron cargar las recetas')));
    return () => { alive = false; };
  }, []);

  // Abre el visor: la fila de la vista trae el id del producto de salida; traemos la receta
  // completa (con sus items) por /recipes?product=<id>, igual que Catalogo trae /products/:id.
  function open(row) {
    setSelected(null);
    setDetailErr(null);
    api.recipes(row['output_product_id'])
      .then((list) => {
        const rec = Array.isArray(list) ? list[0] : null;
        if (rec) setSelected(rec);
        else setDetailErr(t('No se pudo cargar la receta'));
      })
      .catch((e) => setDetailErr(e.message || t('No se pudo cargar la receta')));
  }

  useEffect(() => {
    if (!selected) { setImpact(null); return; }
    let alive = true;
    setImpactLoading(true);
    api.productImpact(selected.output_product_id)
      .then((d) => alive && setImpact(d))
      .catch(() => alive && setImpact(null))
      .finally(() => alive && setImpactLoading(false));
    return () => { alive = false; };
  }, [selected]);

  return (
    <div {...nac('view.recipes', 'region')}>
      <div className="page-head">
        <h2>{t('Recetas')}</h2>
        <div className="sub">{t('Visor de la formula (BOM) de cada producto y su impacto en cadena. Para cambiar una receta, inicia')} <strong>{t('Cambio de receta')}</strong> {t('en Operaciones; la edicion se ejecuta desde tu Cola de trabajo.')}</div>
      </div>

      {error && <div className="err-note">{error}</div>}
      {recipes === null && !error ? (
        <div className="muted">{t('Cargando recetas...')}</div>
      ) : recipes && recipes.length === 0 ? (
        <div className="muted">{t('No hay recetas cargadas. Se cargan con las planillas del cliente.')}</div>
      ) : (
        <table className="table">
          <thead><tr><th>{t('Producto de salida')}</th><th style={{ textAlign: 'right' }}>{t('Rinde')}</th><th style={{ textAlign: 'right' }}>{t('Componentes')}</th><th>{t('Version')}</th></tr></thead>
          <tbody>
            {(recipes || []).map((rec) => (
              <tr key={rec.id} style={{ cursor: 'pointer' }} onClick={() => open(rec)} {...nac('recipes.row.' + rec['out.code'], 'action', 'open')}>
                <td>
                  <div style={{ fontWeight: 500 }}>{rec['out.name']}</div>
                  <div className="muted"><span className="chip muted-chip">{rec['out.code']}</span> {rec.name}</div>
                </td>
                <td style={{ textAlign: 'right' }}>{fmt(rec.yield_qty)}</td>
                <td style={{ textAlign: 'right' }}>{rec['comp.count'] || 0}</td>
                <td><span className="chip">v{rec.active_version || rec.version || 1}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {detailErr && <div className="err-note" style={{ marginTop: 18 }}>{detailErr}</div>}

      {selected && (
        <div style={{ marginTop: 24 }} {...nac('recipes.viewer', 'region')}>
          <div className="kanban-head">
            <div className="section-title" style={{ margin: 0 }}>
              {t('Receta de')} {selected.output_name} <span className="muted">({selected.output_code})</span> <span className="chip">v{selected.active_version || selected.version || 1}</span>
            </div>
            <button className="logout" onClick={() => setSelected(null)} {...nac('recipes.viewer.close', 'action', 'dismiss')}>{t('Cerrar')}</button>
          </div>

          <div className="muted" style={{ marginBottom: 8 }}>{t('Rinde:')} <strong>{fmt(selected.yield_qty)}</strong> {t('unidad(es)')}</div>

          <table className="table" {...nac('recipes.items', 'region')}>
            <thead><tr><th>{t('Componente')}</th><th style={{ textAlign: 'right' }}>{t('Cantidad')}</th><th>{t('Unidad')}</th></tr></thead>
            <tbody>
              {(selected.items || []).map((it, i) => (
                <tr key={i}>
                  <td>{it.component_name || ('#' + it.component_product_id)}</td>
                  <td style={{ textAlign: 'right' }}>{fmt(it.qty)}</td>
                  <td>{it.uom || 'u'}</td>
                </tr>
              ))}
              {(selected.items || []).length === 0 && <tr><td colSpan={3} className="muted">{t('Receta sin componentes cargados.')}</td></tr>}
            </tbody>
          </table>

          <div className="section-title">{t('Impacto de un cambio (en cadena)')}</div>
          {impactLoading ? (
            <div className="muted">{t('Analizando impacto en cadena...')}</div>
          ) : impact ? (
            <div className="notice">
              {impact.affected_count === 0 ? (
                <div>{t('Ningun otro producto depende de')} <strong>{selected.output_name}</strong>{t(': cambiar su receta no arrastra a terceros.')}</div>
              ) : (
                <div>
                  <div style={{ marginBottom: 8 }}>{t('Cambiar esta receta impacta')} <strong>{impact.affected_count}</strong> {t('producto(s) en cadena:')}</div>
                  <div>{impact.affected.map((a) => <span key={a.id} className="chip">{a.name}</span>)}</div>
                </div>
              )}
              {impact.open_lots && impact.open_lots.length > 0 && (
                <div style={{ marginTop: 10 }}>
                  <span className="pill off">{impact.open_lots.length} {t('lote(s) abierto(s)')}</span> {t('usan este producto: un cambio no los pisa (crea version nueva en espera).')}
                </div>
              )}
            </div>
          ) : (
            <div className="muted">{t('Sin datos de impacto.')}</div>
          )}

          <div className="notice" style={{ marginTop: 16, borderColor: 'var(--accent)' }} {...nac('recipes.change_hint', 'region')}>
            {t('Para proponer un cambio de esta receta, inicia')} <strong>{t('Cambio de receta')}</strong> {t('en Operaciones y elegi este producto. El step de edicion queda en la Cola del Encargado de Fabrica; al completarlo, el Gerente aprueba la version nueva.')}
          </div>
        </div>
      )}
    </div>
  );
}
