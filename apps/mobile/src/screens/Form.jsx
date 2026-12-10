import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';

// Form generico de un step operado desde el celular (misma cola unificada). Rinde el form
// EXACTO del step: si la tarea declara campos TIPADOS (form.fields: text|number|select) los
// renderiza tipados; si no, cae a un input por cada required_field. Al enviar, el motor valida
// (el validator de la tarea) y avanza la corrida. Si el step no pide datos, alcanza con "hecho".

// Etiqueta legible por campo (fallback: el nombre crudo). Espejo del mapa de la consola.
const FIELD_LABEL = {
  code: 'Codigo leido', barcode: 'Codigo de barras', qty: 'Cantidad',
  signer_name: 'Nombre de quien firma', reason: 'Motivo', note: 'Observacion',
};
const fieldLabel = (f) => FIELD_LABEL[f] || f;

export default function Form({ task, busy, onSubmit, onCancel }) {
  // Campos TIPADOS declarados por la tarea (preferidos); si no hay, required_fields simples.
  const typed = (task?.form && Array.isArray(task.form.fields) && task.form.fields.length) ? task.form.fields : null;
  const required = (task?.form && task.form.required_fields) || [];
  const needsProducts = !!typed && typed.some((f) => f.source === 'products');
  const [products, setProducts] = useState([]);
  const [values, setValues] = useState(() => {
    const init = {};
    for (const f of (typed || [])) if (f.default != null) init[f.key] = String(f.default);
    return init;
  });

  useEffect(() => {
    if (!needsProducts) return;
    let alive = true;
    api.products().then((p) => alive && setProducts(Array.isArray(p) ? p : [])).catch(() => {});
    return () => { alive = false; };
  }, [needsProducts]);

  const missing = typed
    ? typed.filter((f) => f.required && String(values[f.key] ?? '').trim() === '').map((f) => f.key)
    : required.filter((f) => !String(values[f] || '').trim());

  function setField(f, v) {
    setValues((s) => ({ ...s, [f]: v }));
  }

  function submit() {
    if (!typed) return onSubmit(values);
    const out = {};
    for (const f of typed) {
      const raw = values[f.key];
      if (raw == null || raw === '') continue;
      out[f.key] = (f.type === 'number' || f.source === 'products') ? Number(raw) : raw;
    }
    onSubmit(out);
  }

  return (
    <div {...nac('view.form', 'region')}>
      <h2>{t('Completar')}</h2>
      <div className="sub">{task?.name}</div>
      <div className="accent-bar" />

      <div className="result">
        <div className="r-title">{t('Circuito')}</div>
        <div className="r-value" {...nac('form.pipeline', 'value')}>{task?.pipeline || '-'}</div>
        <div className="r-title" style={{ marginTop: 8 }}>{t('Etapa')}</div>
        <div className="r-value" {...nac('form.stage', 'value')}>{task?.stage || '-'}</div>
      </div>

      <div className="stack" style={{ marginTop: 16 }}>
        {typed ? (
          typed.map((f) => (
            <label key={f.key} className="field-label" style={{ display: 'block' }}>
              <span style={{ display: 'block', marginBottom: 4 }}>{t(f.label || f.key) + (f.required ? ' *' : '')}</span>
              {f.type === 'select' && f.source === 'products' ? (
                <select className="input" value={values[f.key] || ''} onChange={(e) => setField(f.key, e.target.value)} {...nac('form.field.' + f.key, 'field')}>
                  <option value="">{t('-- elegir --')}</option>
                  {products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.code})</option>)}
                </select>
              ) : f.type === 'select' ? (
                <select className="input" value={values[f.key] || ''} onChange={(e) => setField(f.key, e.target.value)} {...nac('form.field.' + f.key, 'field')}>
                  <option value="">{t('-- elegir --')}</option>
                  {(f.options || []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              ) : (
                <input
                  className="input"
                  type={f.type === 'number' ? 'number' : 'text'}
                  value={values[f.key] || ''}
                  onChange={(e) => setField(f.key, e.target.value)}
                  {...nac('form.field.' + f.key, 'field')}
                />
              )}
            </label>
          ))
        ) : required.length > 0 ? (
          required.map((f) => (
            <label key={f} className="field-label" style={{ display: 'block' }}>
              <span style={{ display: 'block', marginBottom: 4 }}>{t(fieldLabel(f))}</span>
              <input
                className="input"
                value={values[f] || ''}
                onChange={(e) => setField(f, e.target.value)}
                {...nac('form.field.' + f, 'field')}
              />
            </label>
          ))
        ) : (
          <div className="muted" {...nac('form.no_fields', 'value')}>
            {t('Este paso no requiere datos. Marcalo hecho para avanzar.')}
          </div>
        )}
      </div>

      <div className="row2" style={{ marginTop: 16 }}>
        <button className="btn-ghost" type="button" onClick={onCancel} disabled={busy}
          {...nac('form.cancel', 'action', 'dismiss', { state: busy ? 'disabled' : null })}>
          {t('Volver')}
        </button>
        <button className="btn" type="button" disabled={busy || missing.length > 0}
          onClick={submit}
          {...nac('form.submit', 'action', 'submit', { state: (busy || missing.length > 0) ? 'disabled' : null })}>
          {busy ? t('Guardando...') : t('Marcar hecho')}
        </button>
      </div>
    </div>
  );
}
