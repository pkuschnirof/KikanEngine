import React, { useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';

// Tablero kanban de una pipeline: una columna por stage, cada corrida
// (pipeline_run) es una tarjeta ubicada en su current_stage.
//
// Es un VISOR (solo lectura), NO una superficie de ejecucion:
//  - "Iniciar corrida" instancia un pipeline_run (entra a la primera etapa en el server).
//  - Al abrir una tarjeta se ven sus tareas (run_tasks) y el estado de la corrida.
//  - AVANZAR de fase NO se hace aca: es prerrogativa del workflow. Las tareas MANUALES se
//    ejecutan exclusivamente desde "Mi cola de trabajo" (que valida y avanza); las
//    AUTOMATICAS las corre el motor de avance. El Tablero solo muestra donde esta cada
//    corrida y por que (pendiente de ejecucion en la cola / en espera / cerrada).
function runTitle(run) {
  const ctx = run.context || {};
  return ctx.title || ctx.name || run.pipeline_slug + ' #' + run.id;
}

// Estado legible de una corrida para el Tablero (punto 2: inequivoco).
//  active  -> "Pendiente de ejecucion" (esperando la cola o el motor de avance)
//  on_hold -> "En espera / rechazada"  (una aprobacion la freno)
//  otro    -> cerrada (completed / lost / cancelled)
function runStatusBadge(run) {
  const s = run.run_status || 'active';
  if (s === 'active') return { cls: 'off', label: t('Pendiente de ejecucion') };
  if (s === 'on_hold') return { cls: 'off', label: t('En espera / rechazada') };
  return { cls: 'on', label: t('Cerrada ({s})', { s }) };
}

export default function Kanban({ pipeline, pipelines, sazanamis = [], onSelectPipeline, onRunSazanami, runs, busy, onStart, onChanged, onError, onBack }) {
  const [title, setTitle] = useState('');
  const [openRun, setOpenRun] = useState(null); // id de la corrida expandida
  const [detail, setDetail] = useState(null); // { ...run, tasks }
  const [detailLoading, setDetailLoading] = useState(false);
  const [sazMsg, setSazMsg] = useState(null); // resultado inline de ejecutar una automatizacion

  // Selector de Operacion: cambia el circuito abierto en el Tablero sin volver a Operaciones.
  // Lista todos los kawas del catalogo; agrupa por modulo cuando hay mas de uno. Ademas
  // ofrece las AUTOMATIZACIONES (sazanamis): elegir una la EJECUTA a mano (no tiene tablero),
  // igual que un kawa se inicia -- cubre "iniciar sazanamis desde el tablero".
  const all = Array.isArray(pipelines) ? pipelines : [];
  const sazList = Array.isArray(sazanamis) ? sazanamis : [];
  const grouped = [];
  const seen = new Set();
  for (const p of all) {
    const mod = p.module_view?.name || p.module || t('Sin modulo');
    if (!seen.has(mod)) { seen.add(mod); grouped.push({ mod, items: [] }); }
    grouped.find((g) => g.mod === mod).items.push(p);
  }

  // Ejecuta una automatizacion elegida en el selector y muestra el resultado real inline.
  async function runSazFromSelect(slug) {
    setSazMsg({ slug, busy: true });
    try {
      const res = await onRunSazanami(slug);
      setSazMsg({ slug, result: res });
    } catch (e) {
      const why = e?.body?.error?.why || e?.message || t('No se pudo ejecutar');
      setSazMsg({ slug, error: why });
      onError && onError(why);
    }
  }

  if (!pipeline) return <div className="muted">{t('Pipeline no encontrada.')}</div>;

  const stages = [...pipeline.stages].sort((a, b) => (a.order || 0) - (b.order || 0));
  const byStage = {};
  for (const s of stages) byStage[s.slug] = [];
  for (const run of runs) {
    if (byStage[run.current_stage]) byStage[run.current_stage].push(run);
  }

  async function toggleDetail(runId) {
    if (openRun === runId) { setOpenRun(null); setDetail(null); return; }
    setOpenRun(runId); setDetail(null); setDetailLoading(true);
    try {
      setDetail(await api.runDetail(runId));
    } catch (e) {
      onError && onError(e.body?.error?.why || e.message || t('No se pudo cargar la corrida'));
    } finally {
      setDetailLoading(false);
    }
  }

  async function start(e) {
    e.preventDefault();
    const t = title.trim();
    await onStart(pipeline.slug, t ? { title: t } : {});
    setTitle('');
  }

  return (
    <div {...nac('view.kanban', 'region', null, { target: 'pipeline.' + pipeline.slug })}>
      <div className="kanban-head">
        <div className="page-head" style={{ marginBottom: 0 }}>
          <h2>{pipeline.name}</h2>
          <div className="sub">{t('{n} corridas', { n: runs.length })}</div>
        </div>
        <button className="logout" onClick={onBack} {...nac('kanban.back', 'action', 'navigate')}>
          {t('Volver')}
        </button>
      </div>

      {(all.length > 1 || sazList.length) && onSelectPipeline ? (
        <div className="op-select" {...nac('kanban.op_select_row', 'region')}>
          <label className="field-label" style={{ margin: 0 }}>{t('Operacion')}</label>
          <select
            className="select"
            value={pipeline.slug}
            onChange={(e) => {
              const v = e.target.value;
              if (!v) return;
              if (v.startsWith('saz:')) { runSazFromSelect(v.slice(4)); return; } // ejecutar automatizacion
              if (v !== pipeline.slug) onSelectPipeline(v);
            }}
            {...nac('kanban.op_select', 'field', 'navigate')}
          >
            {grouped.map((g) => (
              <optgroup key={g.mod} label={g.mod}>
                {g.items.map((p) => (
                  <option key={p.slug} value={p.slug}>{p.name}</option>
                ))}
              </optgroup>
            ))}
            {sazList.length ? (
              <optgroup label={t('Automatizaciones (ejecutar)')}>
                {sazList.map((s) => (
                  <option key={s.slug} value={'saz:' + s.slug}>{s.name}</option>
                ))}
              </optgroup>
            ) : null}
          </select>
          {sazMsg ? (
            <span className="chip" style={{ marginLeft: 8 }} {...nac('kanban.saz_result', 'value')}>
              {sazMsg.busy ? t('Ejecutando {slug}...', { slug: sazMsg.slug })
                : sazMsg.error ? t('Error: {msg}', { msg: sazMsg.error })
                : t('Automatizacion {slug}: {status}', { slug: sazMsg.slug, status: sazMsg.result?.status || 'ok' })}
            </span>
          ) : null}
        </div>
      ) : null}

      <form className="form-row" onSubmit={start} style={{ marginBottom: 16 }} {...nac('kanban.new_run_form', 'region', 'submit')}>
        <div className="field" style={{ flex: 1 }}>
          <label className="field-label">{t('Nueva corrida')}</label>
          <input
            className="input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t('Referencia (ej: {name} {date})', { name: pipeline.name, date: new Date().toLocaleDateString() })}
            {...nac('kanban.new_run_title', 'field')}
          />
        </div>
        <button className="btn-primary" type="submit" disabled={busy} {...nac('kanban.start_run', 'action', 'submit', { state: busy ? 'disabled' : null })}>
          {t('Iniciar corrida')}
        </button>
      </form>

      <div className="pboard">
        {stages.map((s) => {
          const cards = byStage[s.slug] || [];
          return (
            <section key={s.slug} className="pcol">
              <div className="pcol-head">
                <span className="dot" style={{ background: s.color }} />
                {s.name}
                <span className="count">{cards.length}</span>
              </div>
              <div className="pcol-body">
                {cards.length === 0 ? (
                  <div className="pcol-empty">{t('Sin corridas')}</div>
                ) : (
                  cards.map((run) => {
                    const badge = runStatusBadge(run);
                    return (
                    <article
                      key={run.id}
                      className={'dc' + (openRun === run.id ? ' open' : '')}
                    >
                      <div className="dc-title" onClick={() => toggleDetail(run.id)} style={{ cursor: 'pointer' }} {...nac('kanban.run.' + run.id, 'action', 'open', { state: openRun === run.id ? 'selected' : null })}>
                        {runTitle(run)}
                      </div>
                      <div className="dc-stage" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span>{s.name}</span>
                        <span className={'pill ' + badge.cls} {...nac('kanban.run_status.' + run.id, 'value')}>{badge.label}</span>
                      </div>
                      {openRun === run.id ? (
                        <div className="dc-detail">
                          {detailLoading ? (
                            <div className="muted">{t('Cargando tareas...')}</div>
                          ) : detail ? (
                            <RunTasks detail={detail} />
                          ) : null}
                        </div>
                      ) : null}
                    </article>
                    );
                  })
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

// Tareas de una corrida (VISOR, solo lectura). Diferencia MANUALES (requieren una persona;
// se ejecutan desde "Mi cola de trabajo") de AUTOMATICAS (las corre el motor de avance). El
// Tablero NO avanza fases: avanzar es prerrogativa del workflow. Cada tarea muestra su estado
// (pendiente / hecha / error) para que se vea inequivocamente que espera cada corrida.
function RunTasks({ detail }) {
  const closed = detail.run_status && detail.run_status !== 'active' && detail.run_status !== 'on_hold';
  const tasks = detail.tasks || [];
  const currentPendingManual = tasks.filter((t) => t.stage_slug === detail.current_stage && t.assign_mode !== 'automatic' && t.status === 'pending');
  return (
    <div>
      {closed ? (
        <div className="pill off" style={{ marginBottom: 8 }}>{t('Corrida {status}', { status: detail.run_status })}</div>
      ) : null}
      {detail.run_status === 'on_hold' ? (
        <div className="muted" style={{ marginBottom: 8 }}>{t('En espera (una aprobacion la freno o fue rechazada).')}</div>
      ) : null}
      <ul className="task-list">
        {tasks.map((task) => {
          // Diferenciacion auto/manual (SQ: motores de avance vs tarea humana encolable).
          const auto = task.assign_mode === 'automatic';
          const isCurrent = task.stage_slug === detail.current_stage;
          const errored = task.status === 'error';
          const pill = task.status === 'done' ? 'on' : 'off';
          return (
            <li key={task.task_key} style={isCurrent ? null : { opacity: 0.7 }}>
              <span className={'pill ' + pill} {...nac('kanban.task_status.' + task.task_key, 'value')}>{task.status}</span>
              <span className={'chip ' + (auto ? '' : 'muted-chip')} title={auto ? t('La avanza el motor de forma automatica') : t('Se ejecuta desde Mi cola de trabajo')}>
                {auto ? t('Automatica (motor)') : t('Manual')}
              </span>
              <span className="task-name">{task.title || task.task_key}</span>
              {!auto && isCurrent && task.status === 'pending' && !closed ? (
                <span className="chip muted-chip" title={t('Esta tarea se ejecuta desde Mi cola de trabajo')} {...nac('kanban.task_incola.' + task.task_key, 'value')}>{t('en la cola')}</span>
              ) : null}
              {errored ? (
                <span className="chip" style={{ color: '#e05a4a' }} title={task.error || t('La tarea quedo en error')} {...nac('kanban.task_error.' + task.task_key, 'value')}>{t('error')}</span>
              ) : null}
            </li>
          );
        })}
        {tasks.length === 0 ? (
          <li className="muted">{t('Sin tareas materializadas todavia.')}</li>
        ) : currentPendingManual.length === 0 && !closed ? (
          <li className="muted">{t('Sin tareas manuales pendientes en la etapa actual (avance automatico o aprobacion del Gerente pendiente).')}</li>
        ) : null}
      </ul>
      {currentPendingManual.length > 0 && !closed ? (
        <div className="muted" style={{ marginTop: 6, fontSize: 'var(--fs-xs)' }}>
          {t('Las tareas manuales pendientes se ejecutan desde')} <strong>{t('Mi cola de trabajo')}</strong> {t('(ahi se valida y avanza sola la corrida). El Tablero es solo lectura.')}
        </div>
      ) : null}
      {(detail.errors || []).length > 0 ? (
        <div style={{ marginTop: 10 }} {...nac('kanban.run_errors.' + detail.id, 'region')}>
          <div className="apctx-label" style={{ color: '#e05a4a' }}>{t('Errores de ejecucion ({n})', { n: detail.errors.length })}</div>
          <ul className="task-list">
            {detail.errors.map((e, i) => (
              <li key={i} {...nac('kanban.run_error.' + detail.id + '.' + i, 'value')}>
                <span className="chip" style={{ color: '#e05a4a' }}>{e.action_type || t('accion')}</span>
                <span className="task-name" title={e.at || ''}>{e.error}</span>
              </li>
            ))}
          </ul>
          <div className="muted" style={{ fontSize: 'var(--fs-xs)' }}>
            {t('Es el detalle de por que una corrida quedo trabada. Corregi la config del nodo (o el dato) y reintentala.')}
          </div>
        </div>
      ) : null}
    </div>
  );
}
