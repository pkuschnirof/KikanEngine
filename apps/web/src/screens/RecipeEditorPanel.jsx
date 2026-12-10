import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';

// RecipeEditorPanel: el EDITOR de la formula que la Cola instancia como exec_view del step
// "editar_receta" (kawa cambio_receta). No es un visor: se agrega/quita componentes, se
// cambia cantidad/unidad, rinde y nombre. Al dar "Marcar hecho" NO guarda la receta vigente:
// entrega la formula editada al motor via completeWorkItem (proposed_name/yield/items). El
// motor la mezcla en el contexto de la corrida, la valida (validate_recipe_edit) y avanza el
// flujo -- la version nueva la aplica el Gerente al aprobar (activate_recipe_version).
//
// Carga la receta del producto de la corrida (runDetail -> context.output_product_id), asi la
// Cola abre la pantalla EXACTA con los datos correctos sin que el usuario elija nada de nuevo.

let ROW_SEQ = 1;
function toRows(rec) {
  return (rec?.items || []).map((it) => ({
    _key: ROW_SEQ++,
    component_product_id: it.component_product_id != null ? String(it.component_product_id) : '',
    qty: it.qty != null ? it.qty : 0,
    uom: it.uom || 'u',
  }));
}

export default function RecipeEditorPanel({ runId, busy = false, onSubmit }) {
  const [recipe, setRecipe] = useState(null);
  const [products, setProducts] = useState([]);
  const [name, setName] = useState('');
  const [yieldQty, setYieldQty] = useState(1);
  const [changeReason, setChangeReason] = useState('');
  const [rows, setRows] = useState([]);
  const [impact, setImpact] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;
    setLoading(true); setError(null);
    (async () => {
      try {
        const run = await api.runDetail(runId);
        const outId = run?.context?.output_product_id ?? run?.context?.recipe?.output_product_id ?? null;
        if (outId == null) throw new Error(t('La corrida no indica el producto a editar.'));
        const [recs, prods] = await Promise.all([api.recipes(outId), api.products()]);
        if (!alive) return;
        const rec = (Array.isArray(recs) ? recs : []).find((r) => r.output_product_id === Number(outId)) || (recs && recs[0]) || null;
        setProducts(Array.isArray(prods) ? prods : []);
        setRecipe(rec ? { ...rec, output_product_id: Number(outId) } : { output_product_id: Number(outId), name: '', yield_qty: 1, items: [] });
        setName(rec?.name || '');
        setYieldQty(rec?.yield_qty != null ? rec.yield_qty : 1);
        setRows(toRows(rec));
        try {
          const imp = await api.productImpact(Number(outId));
          if (alive) setImpact(imp);
        } catch { /* impacto es informativo; su falla no bloquea la edicion */ }
      } catch (e) {
        if (alive) setError(e.body?.error?.why || e.message || t('No se pudo cargar la receta de esta corrida.'));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [runId]);

  const componentOptions = useMemo(
    () => products.filter((p) => !recipe || p.id !== recipe.output_product_id),
    [products, recipe],
  );

  function patchRow(key, field, value) {
    setRows((rs) => rs.map((r) => (r._key === key ? { ...r, [field]: value } : r)));
  }
  function addRow() {
    setRows((rs) => [...rs, { _key: ROW_SEQ++, component_product_id: '', qty: 1, uom: 'u' }]);
  }
  function removeRow(key) {
    setRows((rs) => rs.filter((r) => r._key !== key));
  }

  const emptyRows = rows.some((r) => !r.component_product_id);
  const canDone = rows.length > 0 && !emptyRows && Number(yieldQty) > 0 && !busy;

  function done() {
    const proposed_items = rows
      .filter((r) => r.component_product_id)
      .map((r) => ({ component_product_id: Number(r.component_product_id), qty: Number(r.qty || 0), uom: r.uom || 'u' }));
    onSubmit({ proposed_name: name, proposed_yield: Number(yieldQty || 0), proposed_items, proposed_reason: changeReason.trim() || null });
  }

  if (loading) return <div className="muted" {...nac('worklist.recipe.loading', 'region')}>{t('Cargando la receta de la corrida...')}</div>;
  if (error) return <div className="err-note" {...nac('worklist.recipe.err', 'region')}>{error}</div>;

  return (
    <div {...nac('worklist.recipe.editor', 'region')}>
      <div className="muted" style={{ marginBottom: 10 }}>
        {t('Edita la formula de')} <strong>{recipe?.output_name || t('este producto')}</strong>{t('. Al marcar hecho, la version nueva queda propuesta y espera la aprobacion del Gerente; la vigente sigue mandando hasta entonces.')}
      </div>

      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 12 }}>
        <label style={{ flex: '1 1 240px' }}>
          <div className="muted" style={{ marginBottom: 4 }}>{t('Nombre de la receta')}</div>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} {...nac('worklist.recipe.name', 'field')} />
        </label>
        <label style={{ flex: '0 0 160px' }}>
          <div className="muted" style={{ marginBottom: 4 }}>{t('Rinde (unidades)')}</div>
          <input className="input" type="number" min="0" step="0.01" value={yieldQty} onChange={(e) => setYieldQty(e.target.value)} {...nac('worklist.recipe.yield', 'field')} />
        </label>
        <label style={{ flex: '1 1 100%' }}>
          <div className="muted" style={{ marginBottom: 4 }}>{t('Motivo del cambio (lo vera el Gerente al aprobar)')}</div>
          <input className="input" value={changeReason} onChange={(e) => setChangeReason(e.target.value)} placeholder={t('Por que cambia la receta')} {...nac('worklist.recipe.reason', 'field')} />
        </label>
      </div>

      <table className="table" {...nac('worklist.recipe.items', 'region')}>
        <thead><tr><th>{t('Componente')}</th><th style={{ width: 140, textAlign: 'right' }}>{t('Cantidad')}</th><th style={{ width: 110 }}>{t('Unidad')}</th><th style={{ width: 40 }} /></tr></thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row._key}>
              <td>
                <select
                  className="input"
                  value={row.component_product_id}
                  onChange={(e) => patchRow(row._key, 'component_product_id', e.target.value)}
                  {...nac('worklist.recipe.component.' + row._key, 'field', undefined, { state: !row.component_product_id ? 'error' : null })}
                >
                  <option value="">{t('-- elegir componente --')}</option>
                  {componentOptions.map((p) => (
                    <option key={p.id} value={p.id}>{p.name} ({p.code})</option>
                  ))}
                </select>
              </td>
              <td style={{ textAlign: 'right' }}>
                <input className="input" type="number" min="0" step="0.01" value={row.qty} onChange={(e) => patchRow(row._key, 'qty', e.target.value)} style={{ textAlign: 'right' }} {...nac('worklist.recipe.qty.' + row._key, 'field')} />
              </td>
              <td>
                <input className="input" value={row.uom} onChange={(e) => patchRow(row._key, 'uom', e.target.value)} {...nac('worklist.recipe.uom.' + row._key, 'field')} />
              </td>
              <td style={{ textAlign: 'center' }}>
                <button className="chip-x danger" title={t('Quitar componente')} onClick={() => removeRow(row._key)} {...nac('worklist.recipe.remove.' + row._key, 'action', 'dismiss')}>&times;</button>
              </td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={4} className="muted">{t('Receta sin componentes. Agrega al menos uno.')}</td></tr>}
        </tbody>
      </table>

      <div style={{ marginTop: 8, display: 'flex', gap: 10, alignItems: 'center' }}>
        <button className="btn-ghost" onClick={addRow} {...nac('worklist.recipe.add', 'action', 'open')}>{t('+ Agregar componente')}</button>
        {emptyRows && <span className="muted" style={{ color: 'var(--warn, #D4950A)' }}>{t('Elegi el componente en las filas marcadas.')}</span>}
      </div>

      {impact && (
        <div className="notice" style={{ marginTop: 12 }} {...nac('worklist.recipe.impact', 'region')}>
          {impact.affected_count === 0 ? (
            <div>{t('Ningun otro producto depende de este: el cambio no arrastra a terceros.')}</div>
          ) : (
            <div>{t('Cambiar esta receta impacta')} <strong>{impact.affected_count}</strong> {t('producto(s) en cadena:')} {impact.affected.map((a) => <span key={a.id} className="chip">{a.name}</span>)}</div>
          )}
          {impact.open_lots && impact.open_lots.length > 0 && (
            <div style={{ marginTop: 8 }}><span className="pill off">{impact.open_lots.length} {t('lote(s) abierto(s)')}</span> {t('usan este producto: el cambio no los pisa (crea version nueva en espera).')}</div>
          )}
        </div>
      )}

      <div style={{ marginTop: 14, display: 'flex', gap: 8 }}>
        <button className="btn-primary" disabled={!canDone} onClick={done} {...nac('worklist.recipe.done', 'action', 'submit', { state: !canDone ? 'disabled' : null })}>
          {busy ? t('Guardando...') : t('Marcar hecho')}
        </button>
      </div>
    </div>
  );
}
