import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';

// Consola de AGENDAS (orquestador). El Administrador programa cron-style que un kawa
// se inicie o un sazanami se dispare a una hora dada. El reloj del server (un tick por
// minuto) las ejecuta; aca se crean, habilitan/deshabilitan, corren al instante y se ve
// el ultimo resultado. La regla de acceso vive en el server (solo administrador).
const EMPTY = { name: '', cron_expr: '0 3 * * *', target_kind: 'sazanami', target_slug: '' };

export default function Scheduler() {
  const [rows, setRows] = useState([]);
  const [pipelines, setPipelines] = useState([]);
  const [sazanami, setSazanami] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const [s, p, z] = await Promise.all([api.admin.schedules(), api.admin.pipelines(), api.admin.sazanami()]);
      setRows(s || []);
      setPipelines(p || []);
      setSazanami(z || []);
    } catch (e) {
      setErr(e.body?.error?.why || e.message);
    }
  }
  useEffect(() => { load(); }, []);

  // Selector unificado de PROCESO: auto-lista TODO lo corrible, agrupado por categoria
  // (Circuitos / Integraciones / Automatizaciones), sin pedir primero el tipo. La
  // integracion es una faceta (flujo con acciones ETL), no una entidad aparte -- se
  // deriva de is_integration que emite el server. Cada opcion codifica 'kind::slug'.
  const circuitos = pipelines.filter((p) => !p.is_integration);
  const integraciones = [
    ...pipelines.filter((p) => p.is_integration).map((p) => ({ kind: 'kawa', ...p })),
    ...sazanami.filter((z) => z.is_integration).map((z) => ({ kind: 'sazanami', ...z })),
  ];
  const automatizaciones = sazanami.filter((z) => !z.is_integration);
  const selectedProcess = form.target_slug ? `${form.target_kind}::${form.target_slug}` : '';
  function pickProcess(value) {
    if (!value) { setForm({ ...form, target_kind: 'sazanami', target_slug: '' }); return; }
    const [kind, slug] = value.split('::');
    setForm({ ...form, target_kind: kind, target_slug: slug });
  }

  async function create(e) {
    e.preventDefault();
    setErr(null); setBusy(true);
    try {
      await api.admin.createSchedule(form);
      setForm(EMPTY);
      await load();
    } catch (ex) {
      setErr(ex.body?.error?.why || ex.body?.error?.what || ex.message);
    } finally { setBusy(false); }
  }

  async function toggle(row) {
    try { await api.admin.updateSchedule(row.id, { enabled: !row.enabled }); await load(); }
    catch (ex) { setErr(ex.body?.error?.why || ex.message); }
  }
  async function runNow(row) {
    setErr(null);
    try { await api.admin.runScheduleNow(row.id); await load(); }
    catch (ex) { setErr(ex.body?.error?.why || ex.message); }
  }
  async function remove(row) {
    try { await api.admin.deleteSchedule(row.id); await load(); }
    catch (ex) { setErr(ex.body?.error?.why || ex.message); }
  }

  return (
    <div {...nac('view.scheduler', 'region')}>
      <div className="page-head">
        <h2>{t('Agendas (orquestador)')}</h2>
        <div className="sub">{t('Programa cron-style el inicio de un circuito o el disparo de una automatizacion. El reloj del server las corre cada minuto.')}</div>
      </div>

      {err ? <div className="err-note" onClick={() => setErr(null)} {...nac('scheduler.error', 'region', 'dismiss', { state: 'error' })}>{err}</div> : null}

      <form className="card" onSubmit={create} style={{ marginBottom: 18 }} {...nac('scheduler.form', 'region')}>
        <div className="form-row sched-fields" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label>{t('Nombre')}
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={t('Recalculo nocturno')} {...nac('scheduler.field.name', 'field')} />
          </label>
          <label>Cron
            <input value={form.cron_expr} onChange={(e) => setForm({ ...form, cron_expr: e.target.value })} placeholder="0 3 * * *" {...nac('scheduler.field.cron', 'field')} />
          </label>
          <label>{t('Nombre del proceso')}
            <select value={selectedProcess} onChange={(e) => pickProcess(e.target.value)} {...nac('scheduler.field.process', 'field')}>
              <option value="">{t('Elegir...')}</option>
              {circuitos.length ? (
                <optgroup label={t('Circuitos (kawas)')}>
                  {circuitos.map((p) => <option key={'k' + p.slug} value={'kawa::' + p.slug}>{p.name}</option>)}
                </optgroup>
              ) : null}
              {integraciones.length ? (
                <optgroup label={t('Integraciones (ETL)')}>
                  {integraciones.map((x) => <option key={'i' + x.kind + x.slug} value={x.kind + '::' + x.slug}>{x.name}</option>)}
                </optgroup>
              ) : null}
              {automatizaciones.length ? (
                <optgroup label={t('Automatizaciones (sazanamis)')}>
                  {automatizaciones.map((z) => <option key={'z' + z.slug} value={'sazanami::' + z.slug}>{z.name}</option>)}
                </optgroup>
              ) : null}
            </select>
          </label>
          <button className="btn-primary" disabled={busy || !form.name || !form.target_slug} {...nac('scheduler.create', 'action', 'submit', { state: busy ? 'disabled' : null })}>{t('Agendar')}</button>
        </div>
        <div className="muted" style={{ marginTop: 6, fontSize: 12 }}>
          {t('Cron: minuto hora dia-mes mes dia-semana. Ej:')} <code>0 3 * * *</code> {t('= 3am diario,')} <code>*/15 * * * *</code> {t('= cada 15 min,')} <code>0 6 1 * *</code> {t('= dia 1 6am.')}
        </div>
      </form>

      <table className="grid" {...nac('scheduler.table', 'region')}>
        <thead>
          <tr><th>{t('Agenda')}</th><th>Cron</th><th>{t('Objetivo')}</th><th>{t('Estado')}</th><th>{t('Corridas')}</th><th>{t('Ultimo')}</th><th></th></tr>
        </thead>
        <tbody>
          {rows.length === 0 ? <tr><td colSpan="7" className="muted">{t('No hay agendas.')}</td></tr> : null}
          {rows.map((r) => (
            <tr key={r.id} {...nac('scheduler.row.' + r.id, 'region')}>
              <td>{r.name} {r.origin === 'catalog' ? <span className="chip">{t('catalogo')}</span> : null}</td>
              <td><code>{r.cron_expr}</code></td>
              <td>{r.target_kind === 'kawa' ? t('Circuito') : t('Automatizacion')}: <b>{r.target_slug}</b></td>
              <td><span className={r.enabled ? 'chip chip-ok' : 'chip'}>{r.enabled ? t('activa') : t('pausada')}</span></td>
              <td>{r.run_count}</td>
              <td className="muted" style={{ fontSize: 12 }}>{r.last_error ? <span style={{ color: 'var(--danger, #c33)' }}>{t('err:')} {r.last_error}</span> : (r.last_run_at ? r.last_run_at.slice(0, 16).replace('T', ' ') : '-')}</td>
              <td style={{ whiteSpace: 'nowrap' }}>
                <button className="btn-ghost" onClick={() => runNow(r)} {...nac('scheduler.runnow.' + r.id, 'action', 'submit')}>{t('Ejecutar')}</button>
                <button className="btn-ghost" onClick={() => toggle(r)} {...nac('scheduler.toggle.' + r.id, 'action', 'toggle')}>{r.enabled ? t('Pausar') : t('Activar')}</button>
                {r.origin !== 'catalog' ? <button className="btn-ghost" onClick={() => remove(r)} {...nac('scheduler.delete.' + r.id, 'action', 'dismiss')}>{t('Quitar')}</button> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
