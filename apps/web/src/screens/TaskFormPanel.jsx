import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';

// TaskFormPanel: la pantalla de ejecucion GENERICA que la Cola instancia para un step cuyo
// exec_view es 'form', 'scan' o 'count'. Renderiza el form EXACTO a partir de los campos
// TIPADOS que la tarea declara (form.fields: text | number | select). Es agnostico: no sabe
// de negocio -- los campos y sus etiquetas vienen de la definicion del kawa (declarativo).
// Al dar "Marcar hecho" entrega el payload al motor via onSubmit; el motor lo valida (el
// validator que la tarea declara), lo mezcla al contexto de la corrida y avanza el flujo.
//
// exec_view 'count' (toma de inventario): ademas deriva delta = contado - sistema y
// tiene_diferencias, que el motor usa para asentar el ajuste y ramificar. La derivacion vive
// en la vista de ejecucion, no en el motor (que se mantiene agnostico).
export default function TaskFormPanel({ item, busy = false, onSubmit, onRelease }) {
  const fields = (item?.form && Array.isArray(item.form.fields) ? item.form.fields : []);
  const needsProducts = fields.some((f) => f.source === 'products');
  const [products, setProducts] = useState([]);
  const [values, setValues] = useState(() => {
    const init = {};
    for (const f of fields) if (f.default != null) init[f.key] = String(f.default);
    return init;
  });

  useEffect(() => {
    if (!needsProducts) return;
    let alive = true;
    api.products().then((p) => alive && setProducts(Array.isArray(p) ? p : [])).catch(() => {});
    return () => { alive = false; };
  }, [needsProducts]);

  function setField(key, v) {
    setValues((s) => ({ ...s, [key]: v }));
  }

  const missing = fields.filter((f) => f.required && String(values[f.key] ?? '').trim() === '');
  const canDone = missing.length === 0 && !busy;

  // Acepta ambos nombres de la vista de conteo: 'count' (usado por el seed toma_inventario) y
  // 'inventory_count' (el que ofrece el selector del disenador). Asi, elijas cual elijas en el
  // lienzo, la toma deriva la diferencia igual -- se acabo la inconsistencia count/inventory_count.
  const isCount = item?.form?.exec_view === 'count' || item?.form?.exec_view === 'inventory_count';
  const delta = useMemo(() => {
    if (!isCount) return null;
    const c = Number(values.counted_qty); const s = Number(values.system_qty);
    if (!Number.isFinite(c) || !Number.isFinite(s)) return null;
    return c - s;
  }, [isCount, values.counted_qty, values.system_qty]);

  function buildPayload() {
    const out = {};
    for (const f of fields) {
      const raw = values[f.key];
      if (raw == null || raw === '') continue;
      out[f.key] = f.type === 'number' || f.source === 'products' ? Number(raw) : raw;
    }
    // Derivaciones de la toma de inventario (la vista las calcula; el motor las consume).
    if (isCount && delta != null) {
      out.delta = delta;
      out.tiene_diferencias = delta !== 0 ? 1 : 0;
    }
    return out;
  }

  return (
    <div {...nac('worklist.taskform.' + item.id, 'region')}>
      {fields.length === 0 ? (
        <div className="muted" style={{ marginBottom: 8 }}>{t('Este step no requiere datos. Marcalo hecho para avanzar.')}</div>
      ) : (
        fields.map((f) => (
          <label key={f.key} style={{ display: 'block', marginBottom: 8 }}>
            <span className="muted" style={{ fontSize: 'var(--fs-xs)', display: 'block', marginBottom: 2 }}>
              {f.label || f.key}{f.required ? ' *' : ''}
            </span>
            {f.type === 'select' && f.source === 'products' ? (
              <select className="input" value={values[f.key] || ''} onChange={(e) => setField(f.key, e.target.value)} {...nac('worklist.field.' + item.id + '.' + f.key, 'field')}>
                <option value="">{t('-- elegir --')}</option>
                {products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.code})</option>)}
              </select>
            ) : f.type === 'select' ? (
              <select className="input" value={values[f.key] || ''} onChange={(e) => setField(f.key, e.target.value)} {...nac('worklist.field.' + item.id + '.' + f.key, 'field')}>
                <option value="">{t('-- elegir --')}</option>
                {(f.options || []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            ) : (
              <input
                className="input"
                type={f.type === 'number' ? 'number' : 'text'}
                step={f.type === 'number' ? 'any' : undefined}
                value={values[f.key] || ''}
                onChange={(e) => setField(f.key, e.target.value)}
                {...nac('worklist.field.' + item.id + '.' + f.key, 'field')}
              />
            )}
          </label>
        ))
      )}

      {isCount && delta != null && (
        <div className="muted" style={{ marginBottom: 8 }} {...nac('worklist.taskform.delta.' + item.id, 'value')}>
          {t('Diferencia calculada:')} <strong>{delta > 0 ? '+' : ''}{delta}</strong> {delta === 0 ? t('(sin diferencia)') : t('(se asentara un ajuste firmado)')}
        </div>
      )}

      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn-primary" disabled={!canDone} onClick={() => onSubmit(buildPayload())} {...nac('worklist.complete.' + item.id, 'action', 'submit', { state: !canDone ? 'disabled' : null })}>
          {busy ? t('Guardando...') : t('Marcar hecho')}
        </button>
        {onRelease && (
          <button className="btn-ghost" disabled={busy} onClick={onRelease} {...nac('worklist.release.' + item.id, 'action', 'dismiss', { state: busy ? 'disabled' : null })}>
            {t('Liberar')}
          </button>
        )}
      </div>
    </div>
  );
}
