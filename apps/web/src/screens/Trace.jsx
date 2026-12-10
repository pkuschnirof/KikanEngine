import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';

// Trazabilidad de ejecucion (solo administrador):
//   - Nivel de logging configurable en caliente (off/error/info/debug/trace).
//   - Mapa de acciones REALES por step de cada kawa (que hace cada etapa + si el
//     handler esta registrado -> caza steps muertos).
//   - Traza de una corrida: eventos + acciones ejecutadas + estado de tareas.
export default function Trace() {
  const [level, setLevel] = useState(null);
  const [levels, setLevels] = useState([]);
  const [map, setMap] = useState([]);
  const [runs, setRuns] = useState([]);
  const [trace, setTrace] = useState(null);
  const [err, setErr] = useState(null);
  const [maxEvents, setMaxEvents] = useState(0);
  const [maxDays, setMaxDays] = useState(0);
  const [counts, setCounts] = useState(null);
  const [msg, setMsg] = useState(null);
  const [runQ, setRunQ] = useState(''); // buscador de trazas (por circuito, estado o #)

  function applyLogging(lg) {
    setLevel(lg.level); setLevels(lg.levels || []);
    setMaxEvents(lg.retention?.max_events ?? 0);
    setMaxDays(lg.retention?.max_days ?? 0);
    setCounts(lg.counts || null);
  }

  async function load() {
    try {
      const [lg, am, rn] = await Promise.all([api.admin.logging(), api.admin.actionMap(), api.runs()]);
      applyLogging(lg);
      setMap(am.pipelines || []);
      setRuns((Array.isArray(rn) ? rn : []).slice().sort((a, b) => b.id - a.id));
    } catch (e) {
      setErr(e.body?.error?.why || e.message);
    }
  }
  useEffect(() => { load(); }, []);

  async function changeLevel(l) {
    try { applyLogging(await api.admin.setLogging(l)); }
    catch (e) { setErr(e.body?.error?.why || e.message); }
  }
  async function saveRetention() {
    setErr(null); setMsg(null);
    try { applyLogging(await api.admin.setTraceRetention(Number(maxEvents) || 0, Number(maxDays) || 0)); setMsg(t('Retencion guardada.')); }
    catch (e) { setErr(e.body?.error?.why || e.message); }
  }
  async function purgeNow() {
    setErr(null); setMsg(null);
    try {
      const out = await api.admin.purgeTrace();
      setCounts(out.counts || null);
      setMsg(out.removed > 0 ? t('Purga: {removed} registros borrados, {remaining} quedan.', { removed: out.removed, remaining: out.remaining }) : t('Nada para purgar con la retencion actual.'));
    } catch (e) { setErr(e.body?.error?.why || e.message); }
  }
  async function openTrace(id) {
    setErr(null);
    try { setTrace(await api.admin.traceRun(id)); }
    catch (e) { setErr(e.body?.error?.why || e.message); }
  }
  function exportTrace() {
    if (!trace) return;
    const blob = new Blob([JSON.stringify(trace, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `traza-corrida-${trace.run.id}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <div {...nac('view.trace', 'region')}>
      <div className="page-head">
        <h2>{t('Trazabilidad de ejecucion')}</h2>
        <div className="sub">{t('Nivel de detalle, que accion real corre cada step, y la traza completa de cada corrida.')}</div>
      </div>

      {err ? <div className="err-note" onClick={() => setErr(null)} {...nac('trace.error', 'region', 'dismiss', { state: 'error' })}>{err}</div> : null}
      {msg ? <div className="ok-note" onClick={() => setMsg(null)} {...nac('trace.msg', 'region', 'dismiss')}>{msg}</div> : null}

      <div className="card" style={{ marginBottom: 18 }} {...nac('trace.logging', 'region')}>
        <b>{t('Nivel de logging')}</b>
        <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>{t('Cuanta traza se registra. off no guarda nada; trace guarda todo. Cambia en caliente y persiste (sobrevive reinicios).')}</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {levels.map((l) => (
            <button key={l} className={l === level ? 'btn-primary' : 'btn-ghost'} onClick={() => changeLevel(l)}
              {...nac('trace.level.' + l, 'action', 'toggle', { state: l === level ? 'selected' : null })}>{l}</button>
          ))}
        </div>
      </div>

      <div className="card" style={{ marginBottom: 18 }} {...nac('trace.retention', 'region')}>
        <b>{t('Retencion de traza')}</b>
        <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>{t('Cota de crecimiento de la traza (0 = ilimitado). El orquestador la aplica una vez por dia; tambien podes purgar ahora.')}</div>
        <div style={{ display: 'flex', gap: 14, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <label style={{ fontSize: 12 }}>{t('Maximo de registros')}<br />
            <input type="number" min="0" value={maxEvents} onChange={(e) => setMaxEvents(e.target.value)} style={{ width: 120 }}
              {...nac('trace.retention.max_events', 'field')} />
          </label>
          <label style={{ fontSize: 12 }}>{t('Antiguedad maxima (dias)')}<br />
            <input type="number" min="0" value={maxDays} onChange={(e) => setMaxDays(e.target.value)} style={{ width: 120 }}
              {...nac('trace.retention.max_days', 'field')} />
          </label>
          <button className="btn-primary" onClick={saveRetention} {...nac('trace.retention.save', 'action', 'save')}>{t('Guardar retencion')}</button>
          <button className="btn-ghost" onClick={purgeNow} {...nac('trace.retention.purge', 'action', 'purge')}>{t('Purgar ahora')}</button>
        </div>
        {counts ? <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>{t('Traza actual:')} {counts.total} {t('registros')} ({counts.by_table?.run_events || 0} {t('eventos,')} {counts.by_table?.workflow_execution_log || 0} {t('acciones).')}</div> : null}
      </div>

      <div className="card" style={{ marginBottom: 18 }} {...nac('trace.actionmap', 'region')}>
        <b>{t('Mapa de acciones por step')}</b>
        <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>{t('Lo que hace realmente cada etapa de cada circuito.')}</div>
        {map.map((p) => (
          <details key={p.slug} style={{ marginBottom: 8 }} {...nac('trace.pipeline.' + p.slug, 'region')}>
            <summary>{p.name} {p.unregistered > 0 ? <span className="chip" style={{ color: 'var(--danger,#c33)' }}>{p.unregistered} {t('sin handler')}</span> : <span className="chip chip-ok">ok</span>}</summary>
            <table className="grid" style={{ marginTop: 6 }}>
              <thead><tr><th>{t('Etapa')}</th><th>{t('Tareas')}</th><th>{t('Acciones reales')}</th></tr></thead>
              <tbody>
                {p.stages.map((st) => (
                  <tr key={st.slug}>
                    <td><b>{st.name}</b></td>
                    <td style={{ fontSize: 12 }}>{st.tasks.length ? st.tasks.map((t) => `${t.name}${t.mobile_action_type ? ' [' + t.mobile_action_type + ']' : ''}${t.assign_mode === 'automatic' ? ' (auto)' : ''}`).join('; ') : <span className="muted">-</span>}</td>
                    <td style={{ fontSize: 12 }}>{st.actions.length ? st.actions.map((a, i) => (
                      <div key={i}>{a.event}: {a.does} {a.registered ? '' : <span style={{ color: 'var(--danger,#c33)' }}>{t('(sin handler)')}</span>}</div>
                    )) : <span className="muted">-</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        ))}
      </div>

      <div className="card" {...nac('trace.runs', 'region')}>
        <b>{t('Traza de corridas')}</b>
        <input
          className="input"
          style={{ maxWidth: 320, margin: '8px 0' }}
          placeholder={t('Buscar por circuito, estado o numero...')}
          value={runQ}
          onChange={(e) => setRunQ(e.target.value)}
          {...nac('trace.runs.search', 'field', 'search')}
        />
        {(() => {
          const needle = runQ.trim().toLowerCase();
          const filtered = needle
            ? runs.filter((r) => String(r.pipeline_slug || '').toLowerCase().includes(needle)
                || String(r.run_status || '').toLowerCase().includes(needle)
                || String(r.id) === needle || ('#' + r.id) === needle)
            : runs;
          return (
        <div style={{ display: 'flex', gap: 16, marginTop: 4, flexWrap: 'wrap' }}>
          <div style={{ minWidth: 200 }}>
            <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>{filtered.length} {t('de')} {runs.length} {t('corridas')}</div>
            <table className="grid">
              <thead><tr><th>#</th><th>{t('Circuito')}</th><th>{t('Estado')}</th></tr></thead>
              <tbody>
                {filtered.length === 0 ? <tr><td colSpan="3" className="muted">{needle ? t('Sin corridas que coincidan.') : t('Sin corridas aun.')}</td></tr> : null}
                {filtered.slice(0, 30).map((r) => (
                  <tr key={r.id} onClick={() => openTrace(r.id)} style={{ cursor: 'pointer' }} {...nac('trace.run.' + r.id, 'action', 'open')}>
                    <td>{r.id}</td><td>{r.pipeline_slug}</td><td><span className="chip">{r.run_status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ flex: 1, minWidth: 280 }}>
            {trace ? (
              <div {...nac('trace.detail', 'region')}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div className="muted" style={{ fontSize: 12 }}>{t('Corrida')} {trace.run.id} - {trace.run.pipeline_slug} - {t('etapa')} {trace.run.current_stage} - {t('nivel')} {trace.log_level}</div>
                  <button className="btn-ghost" onClick={exportTrace} {...nac('trace.export', 'action', 'export')}>{t('Exportar')}</button>
                </div>
                <h4 style={{ margin: '8px 0 4px' }}>{t('Eventos')}</h4>
                <ul style={{ fontSize: 12, margin: 0, paddingLeft: 16 }}>
                  {trace.events.map((e, i) => <li key={i}><code>{(e.at || '').slice(11, 19)}</code> {e.kind} {e.data?.stage ? '(' + e.data.stage + ')' : ''}</li>)}
                </ul>
                <h4 style={{ margin: '8px 0 4px' }}>{t('Acciones ejecutadas')}</h4>
                <ul style={{ fontSize: 12, margin: 0, paddingLeft: 16 }}>
                  {trace.actions.length ? trace.actions.map((a, i) => <li key={i}>{a.action_type} [{a.event}] - <b>{a.status}</b></li>) : <li className="muted">{t('sin acciones')}</li>}
                </ul>
              </div>
            ) : <div className="muted">{t('Elegi una corrida para ver su traza.')}</div>}
          </div>
        </div>
          );
        })()}
      </div>
    </div>
  );
}
