import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';

// Compras sugeridas: proyeccion estacional (mismo mes de anios anteriores) + tendencia
// reciente, neto del stock de deposito, ordenado por urgencia. Todo configurable
// (mes, peso estacional, colchon de seguridad, ventana de tendencia). Es una consulta
// del Gerente de Planta; con los 2 anios de lotes reales trabaja con numeros del cliente.
const MONTHS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

function fmt(n) {
  const v = Number(n || 0);
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}

export default function Purchases() {
  const now = new Date();
  const [params, setParams] = useState({ month: now.getMonth() + 1, seasonalWeight: 0.6, safetyBuffer: 0.1, movingWindow: 3 });
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    api
      .purchasePlanning(params)
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(e.message || t('No se pudo calcular la planificacion')))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [params]);

  const set = (k, v) => setParams((p) => ({ ...p, [k]: v }));

  return (
    <div {...nac('view.purchases', 'region')}>
      <div className="page-head">
        <h2>{t('Compras sugeridas')}</h2>
        <div className="sub">{t('Proyeccion de la demanda por estacionalidad y tendencia, neta del stock en deposito. Ordenado por lo mas urgente.')}</div>
      </div>

      <div className="notice">
        {t('La proyeccion mezcla el consumo del')} <strong>{t('mismo mes en anios anteriores')}</strong> {t('(estacional) con el promedio de los ultimos meses (tendencia). Con los dos anios de lotes reales del cliente, trabaja con numeros de la fabrica sin tocar nada.')}
      </div>

      <form className="form-row" onSubmit={(e) => e.preventDefault()}>
        <div className="field">
          <label className="field-label">{t('Mes objetivo')}</label>
          <select className="select" value={params.month} onChange={(e) => set('month', Number(e.target.value))} {...nac('purchases.month', 'field', 'search')}>
            {MONTHS.map((m, i) => <option key={m} value={i + 1}>{t(m)}</option>)}
          </select>
        </div>
        <div className="field">
          <label className="field-label">{t('Peso estacional ({pct}%)', { pct: Math.round(params.seasonalWeight * 100) })}</label>
          <input className="input" type="range" min="0" max="1" step="0.05" value={params.seasonalWeight} onChange={(e) => set('seasonalWeight', Number(e.target.value))} />
        </div>
        <div className="field">
          <label className="field-label">{t('Colchon de seguridad ({pct}%)', { pct: Math.round(params.safetyBuffer * 100) })}</label>
          <input className="input" type="range" min="0" max="0.5" step="0.05" value={params.safetyBuffer} onChange={(e) => set('safetyBuffer', Number(e.target.value))} />
        </div>
        <div className="field">
          <label className="field-label">{t('Ventana de tendencia (meses)')}</label>
          <input className="input" type="number" min="1" max="12" value={params.movingWindow} onChange={(e) => set('movingWindow', Number(e.target.value))} style={{ maxWidth: 100 }} />
        </div>
      </form>

      {error && <div className="err-note">{error}</div>}
      {loading ? (
        <div className="muted">{t('Calculando la proyeccion...')}</div>
      ) : data && data.suggestions.length === 0 ? (
        <div className="muted">{t('No hay insumos que requieran compra este mes: el stock en deposito cubre la demanda proyectada.')}</div>
      ) : data ? (
        <>
          <div className="muted" style={{ margin: '10px 0' }}>
            {data.count} {t('insumos analizados para')} {t(MONTHS[data.params.month - 1])} · {data.suggestions.filter((s) => s.suggested_purchase > 0).length} {t('requieren compra.')}
          </div>
          <table className="table">
            <thead>
              <tr>
                <th>{t('Insumo')}</th>
                <th style={{ textAlign: 'right' }}>{t('Estacional')}</th>
                <th style={{ textAlign: 'right' }}>{t('Tendencia')}</th>
                <th style={{ textAlign: 'right' }}>{t('Proyectado')}</th>
                <th style={{ textAlign: 'right' }}>{t('En deposito')}</th>
                <th style={{ textAlign: 'right' }}>{t('Comprar')}</th>
              </tr>
            </thead>
            <tbody>
              {data.suggestions.map((s) => (
                <tr key={s.product_id}>
                  <td>
                    <div style={{ fontWeight: 500 }}>{s.name}</div>
                    <div className="muted"><span className="chip muted-chip">{s.code}</span> {s.base_uom}</div>
                  </td>
                  <td style={{ textAlign: 'right' }} className="muted">{s.seasonal != null ? fmt(s.seasonal) : '-'}</td>
                  <td style={{ textAlign: 'right' }} className="muted">{s.trend != null ? fmt(s.trend) : '-'}</td>
                  <td style={{ textAlign: 'right' }}>{fmt(s.projected)}</td>
                  <td style={{ textAlign: 'right' }}>{fmt(s.on_hand)}</td>
                  <td style={{ textAlign: 'right', fontWeight: 600, color: 'var(--accent)' }}>{fmt(s.suggested_purchase)} {s.base_uom}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}
    </div>
  );
}
