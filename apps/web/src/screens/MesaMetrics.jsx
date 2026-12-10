import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';
import {
  KpiTile, Funnel, BarChart, Donut, TrendChart, formatMs, fmtInt, fmtPct,
} from '../components/Charts.jsx';

// Metricas de la Mesa de Atencion: tablero de gestion SUPERVISOR con pestanias (no una pagina
// interminable). Comparte una barra de filtros (afiliado via ranking, REP, cartera/area, canal,
// intencion, estado, rango de fechas) y cada pestania profundiza un angulo del ciclo de atencion.
// El candado (solo supervisores) vive en el server; aca solo pintamos lo que devuelve.

// Etiquetas (render via t(map[...]); las claves-es viven en EXTRAS del extractor i18n).
const STEP_LABEL = {
  recibida: 'Recibidas', clasificada: 'Clasificadas', derivada: 'Derivadas a humano',
  asignada: 'Asignadas a REP', atendida: 'Atendidas', cerrada: 'Cerradas',
};
const STATUS_LABEL = { open: 'En curso (bot)', hitl: 'Sin atender', attended: 'Atendida', closed: 'Cerrada' };
const INTENT_LABEL = {
  saludo: 'Saludo', info: 'Consulta informativa', cuenta: 'Consulta de cuenta',
  transaccion: 'Transaccion', handoff: 'Pide un humano',
};
const ANOMALY_LABEL = {
  sla_agent: 'SLA de respuesta humana superado', sla_agent_pending: 'Derivada sin respuesta humana',
  backlog_unassigned: 'Backlog sin asignar', stuck: 'Conversacion estancada',
  resolution_outlier: 'Resolucion anomala (outlier)',
};
const TABS = [
  { key: 'resumen', label: 'Resumen' },
  { key: 'pasos', label: 'Pasos del ciclo' },
  { key: 'dimensiones', label: 'Canales e intenciones' },
  { key: 'rankings', label: 'Rankings' },
  { key: 'anomalias', label: 'Anormalidades' },
];

// Rango rapido: devuelve {from,to,all} en yyyy-mm-dd. AUD-PERF-03: "Todo" ahora manda
// all=1 explicito -- el server por default acota a 30 dias, asi que "todo el historico"
// tiene que pedirse a proposito (WYSIWYG: lo que el boton dice es lo que se trae).
function quickRange(days) {
  if (!days) return { from: '', to: '', all: '1' };
  const to = new Date();
  const from = new Date(to.getTime() - (days - 1) * 24 * 60 * 60 * 1000);
  const ymd = (d) => d.toISOString().slice(0, 10);
  return { from: ymd(from), to: ymd(to), all: '' };
}

export default function MesaMetrics() {
  const [tab, setTab] = useState('resumen');
  const [filters, setFilters] = useState({ ...quickRange(30), channel: '', intent: '', status: '', rep: '', pool: '' });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  async function load(f = filters) {
    setLoading(true); setError(null);
    try {
      const params = {};
      for (const [k, v] of Object.entries(f)) if (v) params[k] = v;
      setData(await api.attentionMetrics(params));
    } catch (e) {
      setData(null);
      setError(e.status === 403 ? t('Las metricas de la Mesa son para perfiles supervisores.')
        : (e.offline ? t('El motor no responde. Reintenta en unos segundos.') : (e.body?.error?.why || e.message || t('No se pudieron cargar las metricas'))));
    } finally { setLoading(false); }
  }
  useEffect(() => { load(filters);   }, [filters]);

  const setF = (patch) => setFilters((s) => ({ ...s, ...patch }));
  const avail = data?.filters_available || { channels: [], intents: [], statuses: [], reps: [], pools: [] };

  const activeRange = useMemo(() => {
    if (filters.all === '1') return 0;
    for (const d of [7, 30, 90]) { const r = quickRange(d); if (filters.from === r.from && filters.to === r.to) return d; }
    return -1;
  }, [filters.from, filters.to, filters.all]);

  return (
    <div {...nac('view.mesa_metrics', 'region')} className="mm-root">
      {error && <div className="err-note" onClick={() => setError(null)} {...nac('mm.error', 'region', 'dismiss', { state: 'error' })}>{error}</div>}

      {/* ---- Barra de filtros compartida ---- */}
      <div className="mm-filters" {...nac('mm.filters', 'region')}>
        <div className="mm-ranges" {...nac('mm.ranges', 'region')}>
          {[[7, '7 dias'], [30, '30 dias'], [90, '90 dias'], [0, 'Todo']].map(([d, label]) => (
            <button
              key={d}
              className={'wl-chip' + (activeRange === d ? ' sel' : '')}
              onClick={() => { const r = quickRange(d); setF({ from: r.from, to: r.to, all: r.all }); }}
              {...nac('mm.range.' + d, 'action', 'toggle', { state: activeRange === d ? 'selected' : null })}
            >{t(label)}</button>
          ))}
        </div>
        <div className="mm-filter-fields">
          <label>{t('Desde')}<input type="date" className="input" value={filters.from} onChange={(e) => setF({ from: e.target.value, all: '' })} {...nac('mm.from', 'field')} /></label>
          <label>{t('Hasta')}<input type="date" className="input" value={filters.to} onChange={(e) => setF({ to: e.target.value, all: '' })} {...nac('mm.to', 'field')} /></label>
          <label>{t('Canal')}
            <select className="input" value={filters.channel} onChange={(e) => setF({ channel: e.target.value })} {...nac('mm.channel', 'field')}>
              <option value="">{t('Todos')}</option>
              {avail.channels.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label>{t('Intencion')}
            <select className="input" value={filters.intent} onChange={(e) => setF({ intent: e.target.value })} {...nac('mm.intent', 'field')}>
              <option value="">{t('Todas')}</option>
              {avail.intents.map((i) => <option key={i} value={i}>{t(INTENT_LABEL[i] || i)}</option>)}
            </select>
          </label>
          <label>{t('Estado')}
            <select className="input" value={filters.status} onChange={(e) => setF({ status: e.target.value })} {...nac('mm.status', 'field')}>
              <option value="">{t('Todas')}</option>
              {avail.statuses.map((s) => <option key={s} value={s}>{t(STATUS_LABEL[s] || s)}</option>)}
            </select>
          </label>
          <label>{t('REP')}
            <select className="input" value={filters.rep} onChange={(e) => setF({ rep: e.target.value })} {...nac('mm.rep', 'field')}>
              <option value="">{t('Todos')}</option>
              {avail.reps.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
          <label>{t('Cartera')}
            <select className="input" value={filters.pool} onChange={(e) => setF({ pool: e.target.value })} {...nac('mm.pool', 'field')}>
              <option value="">{t('Todas')}</option>
              {avail.pools.map((p) => <option key={p.slug} value={p.slug}>{p.name}</option>)}
            </select>
          </label>
          <button className="btn-ghost" onClick={() => load()} {...nac('mm.refresh', 'action', 'search')}>{t('Refrescar')}</button>
        </div>
      </div>

      {/* ---- Pestanias ---- */}
      <div className="tabs" {...nac('mm.tabs', 'region')}>
        {TABS.map((tb) => (
          <button key={tb.key} className={'tab' + (tab === tb.key ? ' active' : '')} onClick={() => setTab(tb.key)}
            {...nac('mm.tab.' + tb.key, 'action', 'navigate', { state: tab === tb.key ? 'selected' : null })}>{t(tb.label)}</button>
        ))}
      </div>

      {loading && !data ? (
        <div className="muted">{t('Cargando metricas...')}</div>
      ) : !data ? (
        <div className="muted" {...nac('mm.empty', 'region')}>{t('Sin datos.')}</div>
      ) : (
        <div className="mm-panel" {...nac('mm.panel.' + tab, 'region')}>
          {tab === 'resumen' && <TabResumen m={data} />}
          {tab === 'pasos' && <TabPasos m={data} />}
          {tab === 'dimensiones' && <TabDimensiones m={data} />}
          {tab === 'rankings' && <TabRankings m={data} />}
          {tab === 'anomalias' && <TabAnomalias m={data} />}
        </div>
      )}
    </div>
  );
}

// ---- Pestania: Resumen (KPIs + tendencia + funnel compacto) ----
function TabResumen({ m }) {
  const o = m.overview;
  const trendKeys = [
    { key: 'recibidas', label: t('Recibidas') },
    { key: 'auto', label: t('Auto-resueltas') },
    { key: 'derivadas', label: t('Derivadas') },
    { key: 'cerradas', label: t('Cerradas') },
  ];
  return (
    <div className="mm-section">
      <div className="mm-kpis" {...nac('mm.kpis', 'region')}>
        <KpiTile nacId="mm.kpi.total" label={t('Conversaciones')} value={fmtInt(o.total)} sub={t('{n} afiliados').replace('{n}', fmtInt(o.distinct_contacts))} />
        <KpiTile nacId="mm.kpi.automation" label={t('Tasa de automatizacion')} value={fmtPct(o.automation_rate)} sub={t('{n} auto-resueltas').replace('{n}', fmtInt(o.auto_resolved))} tone="ok" />
        <KpiTile nacId="mm.kpi.frt" label={t('Primera respuesta (mediana)')} value={formatMs(o.first_response.median_ms)} sub={'p90 ' + formatMs(o.first_response.p90_ms)} />
        <KpiTile nacId="mm.kpi.agent" label={t('Respuesta humana (mediana)')} value={formatMs(o.agent_response.median_ms)} sub={t('{n} derivadas').replace('{n}', fmtInt(o.escalated))} />
        <KpiTile nacId="mm.kpi.resolution" label={t('Resolucion (mediana)')} value={formatMs(o.resolution.median_ms)} sub={t('{n} cerradas').replace('{n}', fmtInt(o.closed))} />
        <KpiTile nacId="mm.kpi.backlog" label={t('Backlog sin atender')} value={fmtInt(o.backlog)} sub={t('{n} sin asignar').replace('{n}', fmtInt(o.backlog_unassigned))} tone={o.backlog_unassigned > 0 ? 'warn' : undefined} />
        <KpiTile nacId="mm.kpi.anomalies" label={t('Anormalidades')} value={fmtInt(m.anomaly_summary.total)} tone={m.anomaly_summary.total > 0 ? 'danger' : 'ok'} />
        <KpiTile nacId="mm.kpi.messages" label={t('Mensajes')} value={fmtInt(o.messages.total)} sub={t('{a} IA / {b} agente').replace('{a}', fmtInt(o.messages.bot)).replace('{b}', fmtInt(o.messages.agent))} />
      </div>

      <div className="mm-grid2">
        <div className="mm-card">
          <div className="mm-card-title">{t('Tendencia por dia')}</div>
          <TrendChart series={m.series} keys={trendKeys} />
        </div>
        <div className="mm-card">
          <div className="mm-card-title">{t('Estado de las conversaciones')}</div>
          <Donut data={m.breakdowns.by_status} labelMap={Object.fromEntries(Object.entries(STATUS_LABEL).map(([k, v]) => [k, t(v)]))} />
        </div>
      </div>
    </div>
  );
}

// ---- Pestania: Pasos del ciclo (funnel + conversion) ----
function TabPasos({ m }) {
  const labels = Object.fromEntries(Object.entries(STEP_LABEL).map(([k, v]) => [k, t(v)]));
  return (
    <div className="mm-section">
      <div className="mm-card">
        <div className="mm-card-title">{t('Funnel de atencion (cada paso, conteo y conversion)')}</div>
        <Funnel steps={m.funnel} labels={labels} />
        <div className="mm-note">
          {t('Rama automatica')}: <b>{fmtInt(m.auto_branch.count)}</b> <span className="mm-dim">({m.auto_branch.of_total}% {t('del total, resueltas por el bot sin humano')})</span>
        </div>
      </div>
      <div className="mm-grid2">
        <div className="mm-card">
          <div className="mm-card-title">{t('Tiempos por etapa (mediana)')}</div>
          <div className="mm-times">
            <div className="mm-time-row"><span>{t('Primera respuesta')}</span><b>{formatMs(m.overview.first_response.median_ms)}</b><span className="mm-dim">p90 {formatMs(m.overview.first_response.p90_ms)}</span></div>
            <div className="mm-time-row"><span>{t('Primera respuesta humana')}</span><b>{formatMs(m.overview.agent_response.median_ms)}</b><span className="mm-dim">p90 {formatMs(m.overview.agent_response.p90_ms)}</span></div>
            <div className="mm-time-row"><span>{t('Resolucion total')}</span><b>{formatMs(m.overview.resolution.median_ms)}</b><span className="mm-dim">p90 {formatMs(m.overview.resolution.p90_ms)}</span></div>
          </div>
        </div>
        <div className="mm-card">
          <div className="mm-card-title">{t('Conversion entre pasos')}</div>
          <BarChart
            data={m.funnel.map((s) => ({ key: s.key, of_total: s.of_total }))}
            valueKey="of_total" format={fmtPct} colorIndex={1}
            labelMap={labels}
          />
        </div>
      </div>
    </div>
  );
}

// ---- Pestania: Canales e intenciones (breakdowns) ----
function TabDimensiones({ m }) {
  const intentMap = Object.fromEntries(Object.entries(INTENT_LABEL).map(([k, v]) => [k, t(v)]));
  return (
    <div className="mm-section">
      <div className="mm-grid2">
        <div className="mm-card">
          <div className="mm-card-title">{t('Volumen por canal')}</div>
          <BarChart data={m.breakdowns.by_channel} valueKey="total" colorIndex={0} />
        </div>
        <div className="mm-card">
          <div className="mm-card-title">{t('Automatizacion por canal')}</div>
          <BarChart data={m.breakdowns.by_channel} valueKey="automation_rate" format={fmtPct} colorIndex={2} />
        </div>
        <div className="mm-card">
          <div className="mm-card-title">{t('Intenciones detectadas')}</div>
          <Donut data={m.breakdowns.by_intent.map((x) => ({ key: x.key, count: x.total }))} labelMap={intentMap} />
        </div>
        <div className="mm-card">
          <div className="mm-card-title">{t('Cerebro (multibrain)')}</div>
          {m.breakdowns.by_brain.length
            ? <BarChart data={m.breakdowns.by_brain} valueKey="count" colorIndex={3} />
            : <div className="muted mm-empty">{t('Sin clasificaciones registradas.')}</div>}
        </div>
      </div>
    </div>
  );
}

// ---- Pestania: Rankings (REPs, carteras, afiliados) ----
function TabRankings({ m }) {
  return (
    <div className="mm-section">
      <div className="mm-card">
        <div className="mm-card-title">{t('REPs (carga y desempeno)')}</div>
        {m.rankings.reps.length ? (
          <table className="mm-table" {...nac('mm.rank.reps', 'region')}>
            <thead><tr><th>{t('REP')}</th><th>{t('Total')}</th><th>{t('Atendidas')}</th><th>{t('Cerradas')}</th><th>{t('Backlog')}</th><th>{t('Sin leer')}</th><th>{t('Resp. humana')}</th></tr></thead>
            <tbody>
              {m.rankings.reps.map((r) => (
                <tr key={r.user_id}><td>{r.name}</td><td>{fmtInt(r.total)}</td><td>{fmtInt(r.attended)}</td><td>{fmtInt(r.closed)}</td><td>{fmtInt(r.backlog)}</td><td>{fmtInt(r.unread)}</td><td>{formatMs(r.median_agent_response_ms)}</td></tr>
              ))}
            </tbody>
          </table>
        ) : <div className="muted mm-empty">{t('Sin conversaciones asignadas a un REP en el periodo.')}</div>}
      </div>
      <div className="mm-grid2">
        <div className="mm-card">
          <div className="mm-card-title">{t('Carteras (areas)')}</div>
          {m.rankings.areas.length ? (
            <table className="mm-table" {...nac('mm.rank.areas', 'region')}>
              <thead><tr><th>{t('Cartera')}</th><th>{t('REP')}</th><th>{t('Total')}</th><th>{t('Backlog')}</th><th>{t('Resolucion')}</th></tr></thead>
              <tbody>
                {m.rankings.areas.map((a) => (
                  <tr key={a.slug}><td>{a.name}</td><td>{a.rep_name || '-'}</td><td>{fmtInt(a.total)}</td><td>{fmtInt(a.backlog)}</td><td>{formatMs(a.median_resolution_ms)}</td></tr>
                ))}
              </tbody>
            </table>
          ) : <div className="muted mm-empty">{t('Sin carteras con actividad.')}</div>}
        </div>
        <div className="mm-card">
          <div className="mm-card-title">{t('Afiliados mas activos')}</div>
          {m.rankings.affiliates.length ? (
            <table className="mm-table" {...nac('mm.rank.affiliates', 'region')}>
              <thead><tr><th>{t('Afiliado')}</th><th>{t('Cliente')}</th><th>{t('Conversaciones')}</th><th>{t('Mensajes')}</th></tr></thead>
              <tbody>
                {m.rankings.affiliates.map((a) => (
                  <tr key={a.contact_id}><td>{a.name}</td><td>{a.customer_name || '-'}</td><td>{fmtInt(a.conversations)}</td><td>{fmtInt(a.messages)}</td></tr>
                ))}
              </tbody>
            </table>
          ) : <div className="muted mm-empty">{t('Sin afiliados en el periodo.')}</div>}
        </div>
      </div>
    </div>
  );
}

// ---- Pestania: Anormalidades ----
function TabAnomalias({ m }) {
  const s = m.anomaly_summary;
  return (
    <div className="mm-section">
      <div className="mm-kpis" {...nac('mm.anom.summary', 'region')}>
        <KpiTile nacId="mm.anom.total" label={t('Anormalidades detectadas')} value={fmtInt(s.total)} tone={s.total > 0 ? 'danger' : 'ok'} />
        {s.by_type.map((bt) => (
          <KpiTile key={bt.key} nacId={'mm.anom.type.' + bt.key} label={t(ANOMALY_LABEL[bt.key] || bt.key)} value={fmtInt(bt.count)} tone="warn" />
        ))}
      </div>
      <div className="mm-card">
        <div className="mm-card-title">{t('Detalle de anormalidades (mas severas primero)')}</div>
        {m.anomalies.length ? (
          <table className="mm-table" {...nac('mm.anom.list', 'region')}>
            <thead><tr><th>{t('Tipo')}</th><th>{t('Afiliado')}</th><th>{t('Canal')}</th><th>{t('Valor')}</th><th>{t('Severidad')}</th></tr></thead>
            <tbody>
              {m.anomalies.slice(0, 50).map((a, i) => (
                <tr key={a.conversation_id + '-' + i} {...nac('mm.anom.row.' + a.conversation_id, 'value')}>
                  <td>{t(ANOMALY_LABEL[a.type] || a.type)}</td>
                  <td>{a.contact}</td>
                  <td>{a.channel || '-'}</td>
                  <td>{formatMs(a.value_ms)}</td>
                  <td><span className={'chip' + (a.severity === 'danger' ? ' chip-danger' : '')} style={{ color: a.severity === 'danger' ? 'var(--danger)' : 'var(--warn)' }}>{a.severity === 'danger' ? t('Critica') : t('Alerta')}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <div className="muted mm-empty" {...nac('mm.anom.empty', 'region')}>{t('No se detectaron anormalidades en el periodo. Todo dentro de los umbrales.')}</div>}
      </div>
    </div>
  );
}
