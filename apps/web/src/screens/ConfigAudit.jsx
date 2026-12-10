import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';

// Auditoria de configuracion (solo administrador). Traza APPEND-ONLY de todo cambio
// de config del sistema: quien lo hizo, que entidad toco, que accion, cuando, y si
// aplico en caliente / reindexo el asistente. Es de solo lectura y consultable
// (buscador + filtros por entidad y accion). El registro lo asienta el backend en
// cada mutacion (choke-point auditConfig); esta pantalla solo lo muestra.
const ENTITY_LABELS = {
  pipeline: 'Kawa',
  pipeline_structure: 'Kawa (estructura)',
  sazanami: 'Automatizacion',
  action: 'Accion',
  role: 'Rol',
  user: 'Usuario',
  branding: 'Branding',
  guard_lock: 'Candado',
  api_key: 'Clave API',
  schedule: 'Agenda',
  logging: 'Nivel de traza',
  trace_retention: 'Retencion de traza',
  debug_channel: 'Depuracion',
};
const ACTION_LABELS = {
  create: 'creo', update: 'edito', delete: 'elimino',
  toggle: 'activo/desactivo', disable: 'deshabilito', enable: 'repuso', revoke: 'revoco',
};

export default function ConfigAudit() {
  const [data, setData] = useState(null);
  const [q, setQ] = useState('');
  const [entity, setEntity] = useState('');
  const [err, setErr] = useState(null);

  async function load() {
    setErr(null);
    try {
      setData(await api.admin.configAudit({ q: q.trim() || undefined, entity: entity || undefined, limit: 300 }));
    } catch (e) {
      setErr(e.body?.error?.why || e.message);
    }
  }
  useEffect(() => { load();   }, [entity]);

  const items = data?.items || [];
  const entities = ['', ...Object.keys(ENTITY_LABELS)];

  return (
    <div {...nac('view.config-audit', 'region')}>
      <div className="page-head">
        <h2>{t('Auditoria de configuracion')}</h2>
        <div className="sub">{t('Registro de todo cambio de configuracion del sistema: quien, que y cuando. Solo lectura.')}</div>
      </div>

      {err ? <div className="err-note" onClick={() => setErr(null)} {...nac('audit.error', 'region', 'dismiss', { state: 'error' })}>{err}</div> : null}

      <div className="card" style={{ marginBottom: 14 }} {...nac('audit.filters', 'region')}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <label style={{ fontSize: 12 }}>{t('Buscar')}<br />
            <input
              className="input"
              style={{ minWidth: 260 }}
              placeholder={t('Por entidad, slug, accion, resumen o autor...')}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') load(); }}
              {...nac('audit.search', 'field', 'search')}
            />
          </label>
          <label style={{ fontSize: 12 }}>{t('Entidad')}<br />
            <select className="input" value={entity} onChange={(e) => setEntity(e.target.value)} {...nac('audit.filter.entity', 'field', 'filter')}>
              {entities.map((e) => <option key={e || 'all'} value={e}>{e ? t(ENTITY_LABELS[e]) : t('Todas')}</option>)}
            </select>
          </label>
          <button className="btn-primary" onClick={load} {...nac('audit.apply', 'action', 'search')}>{t('Buscar')}</button>
        </div>
        {data ? <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>{data.shown} {t('de')} {data.total} {t('cambios registrados.')}</div> : null}
      </div>

      <div className="card" {...nac('audit.list', 'region')}>
        <table className="grid">
          <thead><tr><th>{t('Cuando')}</th><th>{t('Autor')}</th><th>{t('Entidad')}</th><th>{t('Accion')}</th><th>{t('Detalle')}</th><th>{t('Efecto')}</th></tr></thead>
          <tbody>
            {items.length === 0 ? <tr><td colSpan="6" className="muted">{t('Sin cambios registrados todavia.')}</td></tr> : null}
            {items.map((it) => (
              <tr key={it.id} {...nac('audit.row.' + it.id, 'region')}>
                <td style={{ fontSize: 12, whiteSpace: 'nowrap' }}><code>{String(it.at || '').slice(0, 19).replace('T', ' ')}</code></td>
                <td style={{ fontSize: 12 }}>{it.actor}</td>
                <td style={{ fontSize: 12 }}><span className="chip">{t(ENTITY_LABELS[it.entity] || it.entity)}</span>{it.entity_slug ? ' ' + it.entity_slug : ''}</td>
                <td style={{ fontSize: 12 }}>{t(ACTION_LABELS[it.action] || it.action)}</td>
                <td style={{ fontSize: 12 }}>{it.summary}</td>
                <td style={{ fontSize: 12 }}>
                  {it.reindexed ? <span className="chip chip-ok" title={t('reindexo el asistente')}>{t('asistente')}</span> : null}
                  {it.applied_on_the_fly ? <span className="chip" title={t('aplico en caliente, sin reiniciar')}>{t('en caliente')}</span> : <span className="chip" style={{ color: 'var(--danger,#c33)' }}>{t('requiere reinicio')}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
