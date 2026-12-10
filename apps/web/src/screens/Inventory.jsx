import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';

// Toma de inventario fisico: estado del freeze de deposito + las tomas (corridas del
// kawa toma_inventario_fisico) con su avance por etapa. Iniciar una toma CONGELA el
// deposito (no entra ni sale nada) hasta cerrarla; el conteo va por escaneo desde el
// celular, la reconciliacion calcula diferencias, la causa se documenta, el Gerente
// aprueba las mermas y recien ahi se asienta el ajuste firmado y se descongela.
const STATUS_LABEL = { active: 'en curso', completed: 'cerrada', on_hold: 'en espera', cancelled: 'cancelada' };

export default function Inventory() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  async function reload() {
    setError(null);
    try {
      setData(await api.inventorySessions());
    } catch (e) {
      setError(e.message || t('No se pudo cargar el inventario'));
    }
  }

  useEffect(() => { reload();   }, []);

  // Esta pantalla es un VISOR: muestra el estado del freeze y las tomas. Iniciar una toma
  // se hace desde Operaciones (kawa toma_inventario_fisico) y se ejecuta desde la Cola --
  // la Cola es la unica superficie de ejecucion; los menus son visores.
  return (
    <div {...nac('view.inventory', 'region')}>
      <div className="page-head">
        <h2>{t('Inventario fisico')}</h2>
        <div className="sub">{t('Congela el deposito, conteo por escaneo, reconciliacion contra el calculado, causa de cada diferencia, aprobacion del Gerente y ajuste firmado.')}</div>
      </div>

      {error && <div className="err-note">{error}</div>}

      {data && (
        <div className="notice" style={data.deposito_frozen ? { borderColor: 'var(--accent)' } : undefined}>
          {data.deposito_frozen ? (
            <span><span className="pill off">{t('deposito congelado')}</span> {t('No entra ni sale mercaderia del deposito mientras dura la toma (desde {when}).', { when: String(data.frozen_since || '').slice(0, 19).replace('T', ' ') })}</span>
          ) : (
            <span><span className="pill on">{t('deposito operativo')}</span> {t('No hay una toma en curso que congele el deposito.')}</span>
          )}
        </div>
      )}

      <div className="notice" style={{ margin: '14px 0' }} {...nac('inventory.launch_hint', 'region')}>
        {t('Para iniciar una toma, anda a')} <strong>{t('Operaciones, Toma de inventario fisico, Iniciar')}</strong>{t('. El conteo y la reconciliacion se ejecutan desde')} <strong>{t('Mi cola de trabajo')}</strong>.
      </div>

      {data === null && !error ? (
        <div className="muted">{t('Cargando tomas...')}</div>
      ) : data && data.sessions.length === 0 ? (
        <div className="muted">{t('Todavia no se hicieron tomas de inventario.')}</div>
      ) : data ? (
        <table className="table">
          <thead><tr><th>{t('Toma')}</th><th>{t('Etapa actual')}</th><th>{t('Estado')}</th><th>{t('Avance')}</th><th>{t('Aprobacion')}</th></tr></thead>
          <tbody>
            {data.sessions.map((s) => {
              const done = s.tasks.filter((t) => t.status === 'done').length;
              return (
                <tr key={s.run_id}>
                  <td>
                    <div style={{ fontWeight: 500 }}>{t('Toma #{n}', { n: s.run_id })}</div>
                    <div className="muted">{String(s.created_at || '').slice(0, 19).replace('T', ' ')}</div>
                  </td>
                  <td><span className="chip">{s.stage_name}</span></td>
                  <td><span className={'pill ' + (s.run_status === 'completed' ? 'on' : 'off')}>{t(STATUS_LABEL[s.run_status] || s.run_status)}</span></td>
                  <td className="muted">{done}/{s.tasks.length} {t('tareas')}</td>
                  <td>{s.pending_approval ? <span className="pill off">{t('espera Gerente')}</span> : <span className="muted">-</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}
