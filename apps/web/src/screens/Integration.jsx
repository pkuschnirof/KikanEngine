import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';

// Integracion: ETL + conectores (descubrimiento), en 3 pestañas: Conectores (drop-in),
// Fuentes de Datos (obtener) y Destinos de Datos (depositar). Muestra que conectores
// drop-in hay REGISTRADOS (con read/write) y las dos listas de referencia (fuentes /
// destinos razonables de un ERP/CRM). Los externos figuran credencial-gated: no fingen --
// avisan que faltan credenciales hasta configurarlas. El menu de mapeo VISUAL del ETL se
// cablea en el disenador (la accion etl_transform ya declara mapping.fields); aca esta el
// catalogo de conectores.

const STATUS_LABEL = { builtin: 'listo', stub: 'falta credencial', planned: 'planeado' };
const STATUS_CLASS = { builtin: '', stub: 'muted-chip', planned: 'muted-chip' };

function StatusChip({ status }) {
  return <span className={'chip ' + (STATUS_CLASS[status] || 'muted-chip')}>{STATUS_LABEL[status] ? t(STATUS_LABEL[status]) : status}</span>;
}

function RefTable({ rows, idPrefix, empty }) {
  return (
    <table className="table" style={{ marginTop: 4 }}>
      <thead><tr><th>{t('Plataforma')}</th><th>{t('Categoria')}</th><th>{t('Estado')}</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.slug} {...nac(idPrefix + '.' + r.slug, 'value')}>
            <td>{r.name}</td>
            <td className="muted">{r.category}</td>
            <td><StatusChip status={r.status} /></td>
          </tr>
        ))}
        {!rows.length && <tr><td colSpan={3} className="muted">{empty}</td></tr>}
      </tbody>
    </table>
  );
}

const TABS = [
  { key: 'conectores', label: t('Conectores') },
  { key: 'fuentes', label: t('Fuentes de datos (obtener)') },
  { key: 'destinos', label: t('Destinos de datos (depositar)') },
];

export default function Integration() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [tab, setTab] = useState('conectores');

  useEffect(() => {
    let alive = true;
    api.admin.etlConnectors().then((d) => alive && setData(d)).catch((e) => alive && setErr(e.message));
    return () => { alive = false; };
  }, []);

  if (err) return <div className="err-note" {...nac('view.integracion', 'region')}>{t('No se pudo cargar:')} {err}</div>;
  if (!data) return <div className="muted" {...nac('view.integracion', 'region')}>{t('Cargando...')}</div>;

  return (
    <div {...nac('view.integracion', 'region')}>
      <div className="notice">{t('Substrato de integracion agnostico: cada plataforma es un conector drop-in (read/write). El ETL (extraer / transformar / cargar) se encadena en kawas y sazanamis. Los conectores externos figuran credencial-gated: fallan con un aviso claro hasta cargar credenciales -- no fingen un envio.')}</div>

      <div className="tabs">
        {TABS.map((it) => (
          <button key={it.key} className={'tab' + (it.key === tab ? ' active' : '')} onClick={() => setTab(it.key)} {...nac('integracion.tab.' + it.key, 'action', 'navigate', { state: it.key === tab ? 'selected' : null })}>
            {it.label}
          </button>
        ))}
      </div>

      {tab === 'conectores' && (
        <div {...nac('integracion.conectores', 'region')}>
          <div className="muted" style={{ fontSize: 12, margin: '8px 0' }}>{t('Conectores registrados (drop-in)')}</div>
          <table className="table">
            <thead><tr><th>{t('Conector')}</th><th>{t('Grupo')}</th><th>{t('Direccion')}</th><th>{t('Lee')}</th><th>{t('Escribe')}</th><th>{t('Estado')}</th></tr></thead>
            <tbody>
              {(data.registered || []).map((c) => (
                <tr key={c.slug} {...nac('integracion.connector.' + c.slug, 'value')}>
                  <td>{c.title} <span className="muted">({c.slug})</span></td>
                  <td className="muted">{c.group}</td>
                  <td>{c.direction}</td>
                  <td>{c.can_read ? t('si') : '-'}</td>
                  <td>{c.can_write ? t('si') : '-'}</td>
                  <td>{c.implemented ? <span className="chip">{t('operativo')}</span> : <span className="chip muted-chip">{c.requires_credentials ? t('falta credencial') : t('sin implementar')}</span>}</td>
                </tr>
              ))}
              {!(data.registered || []).length && <tr><td colSpan={6} className="muted">{t('Sin conectores registrados.')}</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'fuentes' && (
        <div {...nac('integracion.fuentes', 'region')}>
          <div className="muted" style={{ fontSize: 12, margin: '8px 0' }}>{t('Plataformas de las que el ERP/CRM OBTIENE datos (extract). Los externos requieren credenciales.')}</div>
          <RefTable rows={data.sources || []} idPrefix="integracion.source" empty={t('Sin fuentes de datos.')} />
        </div>
      )}

      {tab === 'destinos' && (
        <div {...nac('integracion.destinos', 'region')}>
          <div className="muted" style={{ fontSize: 12, margin: '8px 0' }}>{t('Plataformas en las que el ERP/CRM DEPOSITA datos (load). Los externos requieren credenciales.')}</div>
          <RefTable rows={data.sinks || []} idPrefix="integracion.sink" empty={t('Sin destinos de datos.')} />
        </div>
      )}
    </div>
  );
}
