import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';

// Catalogo unico de productos (con roles). Click en un producto -> detalle con el
// arbol de presentaciones (Caja -> Paquete -> Frasco, con codigo de barras por nivel)
// y la receta/BOM (que insumos consume, incluidos semielaborados).
function roleChips(p) {
  const chips = [];
  if (p.is_material) chips.push('insumo');
  if (p.is_semifinished) chips.push('semielaborado');
  if (p.is_finished) chips.push('terminado');
  return chips;
}

// Ordena las presentaciones como arbol (raiz sin parent -> hijos), devuelve [{node, depth}].
function asTree(presentations) {
  const byParent = new Map();
  for (const pr of presentations) {
    const k = pr.parent_id || 0;
    if (!byParent.has(k)) byParent.set(k, []);
    byParent.get(k).push(pr);
  }
  const out = [];
  const walk = (parentId, depth) => {
    for (const node of byParent.get(parentId || 0) || []) {
      out.push({ node, depth });
      walk(node.id, depth + 1);
    }
  };
  walk(0, 0);
  // Si quedaron nodos con parent fuera del set, agregarlos planos al final.
  const seen = new Set(out.map((o) => o.node.id));
  for (const pr of presentations) if (!seen.has(pr.id)) out.push({ node: pr, depth: 0 });
  return out;
}

export default function Catalog() {
  const [q, setQ] = useState('');
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  const [truncated, setTruncated] = useState(false);
  const [detail, setDetail] = useState(null);
  const [detailErr, setDetailErr] = useState(null);

  useEffect(() => {
    let alive = true;
    setError(null);
    // El catalogo se sirve desde el MOTOR DE VISTAS (vista declarativa 'catalogo'): los MISMOS
    // datos y el MISMO filtro (q sobre nombre O codigo) que /products, pero como funcionalidad
    // orquestable del subdominio (Forge/humano redefine columnas y filtros sin tocar React). La
    // grilla y el drill-down (arbol de presentaciones + BOM, abajo) se conservan 1:1.
    api
      .viewData('catalogo', { q, limit: 500 })
      .then((res) => {
        if (!alive) return;
        setList(Array.isArray(res?.data) ? res.data : []);
        setTruncated(!!res?.meta?.has_more);
      })
      .catch((e) => alive && setError(e.message || t('No se pudo cargar el catalogo')));
    return () => { alive = false; };
  }, [q]);

  function open(id) {
    setDetail(null);
    setDetailErr(null);
    api
      .product(id)
      .then(setDetail)
      .catch((e) => setDetailErr(e.message || t('No se pudo cargar el producto')));
  }

  return (
    <div {...nac('view.catalog', 'region')}>
      <div className="page-head">
        <h2>{t('Catalogo')}</h2>
        <div className="sub">{t('Un unico catalogo de productos con roles. El alta y edicion vive en Datos maestros.')}</div>
      </div>

      <input
        className="input"
        style={{ maxWidth: 320, marginBottom: 16 }}
        placeholder={t('Buscar por nombre o codigo...')}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        {...nac('catalog.search', 'field', 'search')}
      />

      {error && <div className="err-note">{error}</div>}
      {list === null && !error ? (
        <div className="muted">{t('Cargando catalogo...')}</div>
      ) : list && list.length === 0 ? (
        <div className="muted">{t('No hay productos que coincidan.')}</div>
      ) : (
        <table className="table">
          <thead>
            <tr><th>{t('Producto')}</th><th>{t('Codigo')}</th><th>{t('Unidad')}</th><th>{t('Roles')}</th><th>{t('Punto de repos.')}</th></tr>
          </thead>
          <tbody>
            {(list || []).map((p) => (
              <tr key={p.id} style={{ cursor: 'pointer' }} onClick={() => open(p.id)} {...nac('catalog.row.' + p.code, 'action', 'open')}>
                <td style={{ fontWeight: 500 }}>{p.name}</td>
                <td><span className="chip muted-chip">{p.code}</span></td>
                <td>{p.base_uom}</td>
                <td>{roleChips(p).map((c) => <span key={c} className="chip">{t(c)}</span>)}</td>
                <td>{p.reorder_point || '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {truncated && <div className="muted" style={{ marginTop: 8 }}>{t('Mostrando los primeros 500. Afina la busqueda para ver el resto.')}</div>}

      {detailErr && <div className="err-note" style={{ marginTop: 18 }}>{detailErr}</div>}
      {detail && (
        <div style={{ marginTop: 24 }}>
          <div className="kanban-head">
            <div className="section-title" style={{ margin: 0 }}>{detail.name} <span className="muted">({detail.code})</span></div>
            <button className="logout" onClick={() => setDetail(null)}>{t('Cerrar')}</button>
          </div>

          <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', alignItems: 'flex-start' }}>
            {detail.photo_url && (
              <img src={detail.photo_url} alt={detail.name} style={{ width: 120, height: 120, objectFit: 'cover', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)' }} />
            )}
            <div style={{ flex: 1, minWidth: 280 }}>
              <div className="notice" style={{ marginBottom: 14 }}>
                {roleChips(detail).map((c) => <span key={c} className="chip">{t(c)}</span>)}
                <span style={{ marginLeft: 8 }} className="muted">{t('unidad base:')} {detail.base_uom}</span>
              </div>

              <div className="section-title">{t('Arbol de presentaciones')}</div>
              {detail.presentations.length === 0 ? (
                <div className="muted" style={{ marginBottom: 16 }}>{t('Este producto no tiene presentaciones cargadas.')}</div>
              ) : (
                <table className="table" style={{ marginBottom: 18 }}>
                  <thead><tr><th>{t('Nivel')}</th><th>{t('Contiene')}</th><th>{t('Codigo de barras')}</th></tr></thead>
                  <tbody>
                    {asTree(detail.presentations).map(({ node, depth }) => (
                      <tr key={node.id}>
                        <td style={{ paddingLeft: 14 + depth * 22 }}>
                          <span className="petal" style={{ display: 'inline-block', marginRight: 8 }} />{node.level_name}
                        </td>
                        <td className="muted">x{node.qty_per_parent}</td>
                        <td>{node.barcode ? <span className="chip muted-chip">{node.barcode}</span> : <span className="muted">{t('sin codigo')}</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              <div className="section-title">{t('Receta / BOM')}</div>
              {!detail.recipe ? (
                <div className="muted">{t('Este producto no se fabrica (sin receta).')}</div>
              ) : (
                <table className="table">
                  <thead><tr><th>{t('Insumo')}</th><th style={{ textAlign: 'right' }}>{t('Cantidad')}</th><th>{t('Unidad')}</th></tr></thead>
                  <tbody>
                    {detail.recipe.items.map((it) => (
                      <tr key={it.id}>
                        <td>{it.component_name} <span className="chip muted-chip">{it.component_code}</span></td>
                        <td style={{ textAlign: 'right' }}>{it.qty}</td>
                        <td>{it.uom}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
