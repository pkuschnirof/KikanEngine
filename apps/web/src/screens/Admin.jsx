import React, { useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { KawaDesigner, SazanamiDesigner, ActionEditor, DangerZone } from './Designer.jsx';
import { useAsync, Loading, slugify } from './adminCommon.jsx';
import { t } from '../i18n/index.js';

// Consola de Workflows (solo administrador): el modelo declarativo PURO -- kawas
// (pipelines), sazanamis (automatizaciones), acciones (paleta) y la Danger Zone que
// afloja los candados de las reglas duras. La configuracion de ACCESO E IDENTIDAD
// (roles, usuarios, claves API, marca) vive en Componentes (Sistema): configurar quien
// entra y como se ve la instancia es administracion del sistema, no diseño de workflows.
// El acceso lo controla el server (requireAdmin); esta pantalla solo se muestra al admin.
const TABS = [
  { key: 'resumen', label: t('Resumen') },
  { key: 'kawas', label: t('Kawas') },
  { key: 'sazanamis', label: t('Sazanamis') },
  { key: 'acciones', label: t('Acciones') },
  { key: 'dangerzone', label: 'Danger Zone' },
];

export default function Admin() {
  const [tab, setTab] = useState('resumen');
  // Diseñador visual full-screen: { kind:'kawa'|'sazanami'|'action', slug }.
  const [designer, setDesigner] = useState(null);

  if (designer) {
    const close = () => setDesigner(null);
    return (
      <div {...nac('view.admin', 'region')}>
        {designer.kind === 'kawa' && <KawaDesigner slug={designer.slug} onClose={close} />}
        {designer.kind === 'sazanami' && <SazanamiDesigner slug={designer.slug} onClose={close} />}
        {designer.kind === 'action' && <ActionEditor slug={designer.slug} onClose={close} />}
      </div>
    );
  }

  return (
    <div {...nac('view.admin', 'region')}>
      <div className="page-head">
        <h2>{t('Configuracion del sistema')}</h2>
        <div className="sub">{t('Kawas, sazanamis, acciones, roles y usuarios. Todo declarativo y editable.')}</div>
      </div>
      <div className="tabs">
        {TABS.map((t) => (
          <button key={t.key} className={'tab' + (t.key === tab ? ' active' : '')} onClick={() => setTab(t.key)} {...nac('admin.tab.' + t.key, 'action', 'navigate', { state: t.key === tab ? 'selected' : null })}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'resumen' && <Resumen />}
      {tab === 'kawas' && <Kawas onDesign={(slug) => setDesigner({ kind: 'kawa', slug })} />}
      {tab === 'sazanamis' && <Sazanamis onDesign={(slug) => setDesigner({ kind: 'sazanami', slug })} />}
      {tab === 'acciones' && <Acciones onEdit={(slug) => setDesigner({ kind: 'action', slug })} />}
      {tab === 'dangerzone' && <DangerZone />}
    </div>
  );
}

function Resumen() {
  const [s] = useAsync(() => api.admin.summary());
  if (s.loading || s.error) return <Loading s={s} />;
  const d = s.data;
  const tiles = [
    { n: d.pipelines, l: t('Kawas') },
    { n: d.sazanami, l: t('Sazanamis') },
    { n: d.actions, l: t('Acciones') },
    { n: d.roles, l: t('Roles') },
    { n: d.users, l: t('Usuarios') },
  ];
  return (
    <div>
      <div className="notice">{t('Sos administrador: podes configurar todo el sistema. Los cambios de rol y usuario impactan el control de acceso en el servidor.')}</div>
      <div className="stat-row">
        {tiles.map((t) => (
          <div key={t.l} className="stat"><div className="n">{t.n}</div><div className="l">{t.l}</div></div>
        ))}
      </div>
    </div>
  );
}

function Kawas({ onDesign }) {
  const [s, setS] = useAsync(() => api.admin.pipelines());
  const [editing, setEditing] = useState(null); // slug en edicion
  const [form, setForm] = useState({ name: '', description: '', icon: '', kanji: '' });
  const [err, setErr] = useState(null);
  const [saving, setSaving] = useState(false);
  // Alta de kawa nuevo: nombre + slug (auto-derivado, editable).
  const [creating, setCreating] = useState(false);
  const [nk, setNk] = useState({ name: '', slug: '', slugTouched: false });
  const [confirmDel, setConfirmDel] = useState(null); // slug a confirmar antes de borrar

  async function reload() { setS({ loading: false, data: await api.admin.pipelines(), error: null }); }

  async function createKawa(e) {
    e.preventDefault(); setErr(null); setSaving(true);
    try {
      const slug = (nk.slug || slugify(nk.name)).trim();
      const def = await api.admin.createPipeline({ slug, name: nk.name.trim() });
      setCreating(false); setNk({ name: '', slug: '', slugTouched: false });
      await reload();
      // Abre el diseñador del kawa recien creado para que el usuario lo arme.
      if (onDesign) onDesign(def.slug);
    } catch (e2) {
      setErr(e2.body?.error?.why || e2.message || t('No se pudo crear el kawa'));
    } finally { setSaving(false); }
  }

  async function removeKawa(slug) {
    setErr(null);
    try { await api.admin.deletePipeline(slug); await reload(); }
    catch (e2) { setErr(e2.body?.error?.why || e2.message || t('No se pudo eliminar')); }
  }

  function startEdit(p) {
    setErr(null);
    setEditing(p.slug);
    setForm({ name: p.name || '', description: p.description || '', icon: p.icon || '', kanji: p.kanji || '' });
  }

  async function save(slug) {
    setErr(null); setSaving(true);
    try {
      await api.admin.updatePipelineMeta(slug, {
        name_i18n: form.name,
        description_i18n: form.description,
        icon: form.icon,
        kanji: form.kanji,
      });
      setEditing(null);
      await reload();
    } catch (e2) {
      setErr(e2.body?.error?.why || e2.message || t('No se pudo guardar'));
    } finally {
      setSaving(false);
    }
  }

  if (s.loading || s.error) return <Loading s={s} />;
  return (
    <div>
      <div className="notice">{t('Los circuitos se declaran como fichas. Aca editas su presentacion (nombre, descripcion, icono, kanji). Para agregar, quitar o reordenar etapas y tareas, abri el diseñador: las reglas duras con candado quedan protegidas (se aflojan solo desde Danger Zone).')}</div>
      <div className="toolbar-row" style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 10 }}>
        {!creating && <button className="btn-primary" onClick={() => { setErr(null); setCreating(true); }} {...nac('admin.kawa_new', 'action', 'open')}>{t('＋ Crear Kawa')}</button>}
      </div>
      {creating && (
        <form className="card" onSubmit={createKawa} style={{ marginBottom: 12 }} {...nac('admin.kawa_new_form', 'region', 'submit')}>
          <div className="form-row">
            <div className="field"><label className="field-label">{t('Nombre del circuito')}</label>
              <input className="input" autoFocus value={nk.name} placeholder={t('ej: Control de calidad de lote')}
                onChange={(e) => setNk((v) => ({ ...v, name: e.target.value, slug: v.slugTouched ? v.slug : slugify(e.target.value) }))}
                {...nac('admin.kawa_new_name', 'field')} /></div>
            <div className="field"><label className="field-label">{t('Identificador')}</label>
              <input className="input" value={nk.slug} placeholder="control_calidad_lote"
                onChange={(e) => setNk((v) => ({ ...v, slug: e.target.value, slugTouched: true }))}
                {...nac('admin.kawa_new_slug', 'field')} /></div>
          </div>
          <div className="muted" style={{ marginTop: 4, fontSize: 12 }}>{t('Nace con dos etapas (Inicio → Hecho) y sin tareas. Al crearlo se abre el diseñador para que lo armes.')}</div>
          <div style={{ marginTop: 10 }}>
            <button className="btn-primary" type="submit" disabled={saving || !nk.name.trim()} {...nac('admin.kawa_new_submit', 'action', 'submit')}>{saving ? t('Creando...') : t('Crear y abrir diseñador')}</button>
            <button className="btn-ghost" type="button" onClick={() => { setCreating(false); setErr(null); }} style={{ marginLeft: 6 }} {...nac('admin.kawa_new_cancel', 'action', 'dismiss')}>{t('Cancelar')}</button>
          </div>
        </form>
      )}
      {err && <div className="err-note">{err}</div>}
      <table className="table">
        <thead><tr><th>{t('Kawa')}</th><th>{t('Etapas')}</th><th>{t('Tareas')}</th><th></th></tr></thead>
        <tbody>
          {s.data.map((p) => (
            editing === p.slug ? (
              <tr key={p.slug}>
                <td colSpan={4}>
                  <div className="form-row">
                    <div className="field"><label className="field-label">{t('Nombre')}</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
                    <div className="field"><label className="field-label">{t('Kanji')}</label><input className="input" style={{ maxWidth: 90 }} value={form.kanji} onChange={(e) => setForm({ ...form, kanji: e.target.value })} /></div>
                    <div className="field"><label className="field-label">{t('Icono')}</label><input className="input" style={{ maxWidth: 120 }} value={form.icon} onChange={(e) => setForm({ ...form, icon: e.target.value })} /></div>
                  </div>
                  <div className="field" style={{ marginTop: 8 }}><label className="field-label">{t('Descripcion')}</label><input className="input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
                  <div style={{ marginTop: 10 }}>
                    <button className="btn-primary" disabled={saving} onClick={() => save(p.slug)}>{t('Guardar')}</button>
                    <button className="btn-ghost" onClick={() => setEditing(null)} style={{ marginLeft: 6 }}>{t('Cancelar')}</button>
                  </div>
                </td>
              </tr>
            ) : (
              <tr key={p.slug}>
                <td>
                  <div style={{ fontWeight: 500 }}>{p.kanji ? p.kanji + '  ' : ''}{p.name}</div>
                  <div className="muted">{p.description}</div>
                </td>
                <td>
                  {p.stages.map((st) => (
                    <span key={st.slug} className="chip"><span className="dot" style={{ background: st.color, display: 'inline-block', marginRight: 4 }} />{st.name}</span>
                  ))}
                </td>
                <td>{p.stages.reduce((n, st) => n + (st.tasks?.length || 0), 0)}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button className="btn-ghost" onClick={() => startEdit(p)}>{t('Editar')}</button>
                  <button className="btn-primary" style={{ marginLeft: 6 }} onClick={() => onDesign && onDesign(p.slug)} {...nac('admin.kawa_design.' + p.slug, 'action', 'open')}>{t('Abrir diseñador')}</button>
                  {confirmDel === p.slug ? (
                    <span style={{ marginLeft: 6 }}>
                      <span className="muted" style={{ marginRight: 4 }}>{t('Eliminar?')}</span>
                      <button className="btn-danger" onClick={() => { setConfirmDel(null); removeKawa(p.slug); }} {...nac('admin.kawa_delete_confirm.' + p.slug, 'action', 'submit')}>{t('Si')}</button>
                      <button className="btn-ghost" onClick={() => setConfirmDel(null)} style={{ marginLeft: 4 }} {...nac('admin.kawa_delete_cancel.' + p.slug, 'action', 'dismiss')}>{t('No')}</button>
                    </span>
                  ) : (
                    <button className="btn-ghost" style={{ marginLeft: 6 }} onClick={() => setConfirmDel(p.slug)} {...nac('admin.kawa_delete.' + p.slug, 'action', 'dismiss')}>{t('Eliminar')}</button>
                  )}
                </td>
              </tr>
            )
          ))}
        </tbody>
      </table>
    </div>
  );
}

const TRIGGERS = ['manual', 'stock_changed', 'schedule_cron', 'movement_created', 'lot_finished'];

function Sazanamis({ onDesign }) {
  const [s, setS] = useAsync(() => api.admin.sazanami());
  // slug auto-derivado del nombre (editable), igual que en el alta de kawas.
  const [form, setForm] = useState({ slug: '', name: '', slugTouched: false, trigger_type: 'manual' });
  const [err, setErr] = useState(null);

  async function reload() { setS({ loading: false, data: await api.admin.sazanami(), error: null }); }

  async function create(e) {
    e.preventDefault(); setErr(null);
    try {
      const slug = (form.slug || slugify(form.name)).trim();
      await api.admin.createSazanami({ slug, name: form.name.trim(), trigger_type: form.trigger_type });
      setForm({ slug: '', name: '', slugTouched: false, trigger_type: 'manual' });
      await reload();
    } catch (e2) { setErr(e2.body?.error?.why || e2.message || t('No se pudo crear')); }
  }
  async function toggle(slug) { setErr(null); try { await api.admin.toggleSazanami(slug); await reload(); } catch (e2) { setErr(e2.message); } }
  async function remove(slug) { setErr(null); try { await api.admin.deleteSazanami(slug); await reload(); } catch (e2) { setErr(e2.message); } }

  return (
    <div>
      <div className="notice">{t('Las automatizaciones se disparan por un evento (un escaneo, un cambio de stock, un horario). Activarlas/desactivarlas impacta el motor en caliente y persiste en disco.')}</div>
      <form className="form-row" onSubmit={create} {...nac('admin.sazanami_form', 'region', 'submit')}>
        <div className="field"><label className="field-label">{t('Identificador')}</label><input className="input" value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value, slugTouched: true })} placeholder="alerta_vencimiento" {...nac('admin.sazanami_slug', 'field')} /></div>
        <div className="field"><label className="field-label">{t('Nombre')}</label><input className="input" autoFocus value={form.name} onChange={(e) => setForm((v) => ({ ...v, name: e.target.value, slug: v.slugTouched ? v.slug : slugify(e.target.value) }))} placeholder={t('ej: Alerta de vencimiento')} {...nac('admin.sazanami_name', 'field')} /></div>
        <div className="field"><label className="field-label">{t('Disparador')}</label>
          <select className="select" value={form.trigger_type} onChange={(e) => setForm({ ...form, trigger_type: e.target.value })} {...nac('admin.sazanami_trigger', 'field')}>
            {TRIGGERS.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
        <button className="btn-ghost" type="submit" disabled={!form.name.trim()} {...nac('admin.sazanami_submit', 'action', 'submit')}>{t('Crear sazanami')}</button>
      </form>
      {err && <div className="err-note">{err}</div>}
      <Loading s={s} />
      {!s.loading && !s.error && (
        <table className="table">
          <thead><tr><th>{t('Sazanami')}</th><th>{t('Disparador')}</th><th>{t('Pasos')}</th><th>{t('Estado')}</th><th></th></tr></thead>
          <tbody>
            {s.data.map((z) => (
              <tr key={z.slug}>
                <td style={{ fontWeight: 500 }}>{z.name}<div className="muted">{z.slug} · v{z.version}</div></td>
                <td><span className="chip muted-chip">{z.trigger_type}</span></td>
                <td>{z.steps}</td>
                <td><span className={'pill ' + (z.active ? 'on' : 'off')}>{z.active ? t('activo') : t('inactivo')}</span></td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button className="btn-primary" onClick={() => onDesign && onDesign(z.slug)} {...nac('admin.sazanami_design.' + z.slug, 'action', 'open')}>{t('Diseñador')}</button>
                  <button className="btn-ghost" onClick={() => toggle(z.slug)} style={{ marginLeft: 6 }}>{z.active ? t('Desactivar') : t('Activar')}</button>
                  <button className="btn-ghost" onClick={() => remove(z.slug)} style={{ marginLeft: 6 }}>{t('Eliminar')}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function Acciones({ onEdit }) {
  const [s, setS] = useAsync(() => api.admin.actions());
  const [q, setQ] = useState('');
  const [form, setForm] = useState({ slug: '', name: '', action_type: 'plugin' });
  const [err, setErr] = useState(null);

  async function reload() { setS({ loading: false, data: await api.admin.actions(), error: null }); }
  async function create(e) {
    e.preventDefault(); setErr(null);
    try {
      await api.admin.createAction({ slug: form.slug, name: form.name, action_type: form.action_type });
      setForm({ slug: '', name: '', action_type: 'plugin' });
      await reload();
    } catch (e2) { setErr(e2.body?.error?.why || e2.message || t('No se pudo crear')); }
  }
  async function toggle(slug) { setErr(null); try { await api.admin.toggleAction(slug); await reload(); } catch (e2) { setErr(e2.message); } }

  if (s.loading || s.error) return <Loading s={s} />;
  const list = s.data.filter((a) => !q || (a.name + a.slug + a.action_type).toLowerCase().includes(q.toLowerCase()));
  return (
    <div>
      <div className="notice">{t('La paleta de acciones es el vocabulario reutilizable de los kawas y sazanamis. Podes sumar acciones propias y activar/desactivar las existentes.')}</div>
      <form className="form-row" onSubmit={create}>
        <div className="field"><label className="field-label">Slug</label><input className="input" value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} placeholder={t('ej: avisar_supervisor')} /></div>
        <div className="field"><label className="field-label">{t('Nombre')}</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
        <div className="field"><label className="field-label">{t('Tipo')}</label>
          <select className="select" value={form.action_type} onChange={(e) => setForm({ ...form, action_type: e.target.value })}>
            {['plugin', 'notify', 'mobile', 'stage_advance', 'invoke_sazanami'].map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
        <button className="btn-ghost" type="submit">{t('Crear accion')}</button>
      </form>
      {err && <div className="err-note">{err}</div>}
      <input className="input" style={{ maxWidth: 320, margin: '14px 0' }} placeholder={t('Buscar accion...')} value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="muted" style={{ marginBottom: 10 }}>{t('{n} de {total} acciones', { n: list.length, total: s.data.length })}</div>
      <table className="table">
        <thead><tr><th>{t('Accion')}</th><th>{t('Tipo')}</th><th>{t('Evento')}</th><th>{t('Asignacion')}</th><th>{t('Estado')}</th><th></th></tr></thead>
        <tbody>
          {list.map((a) => (
            <tr key={a.slug}>
              <td style={{ fontWeight: 500 }}>{a.name}<div className="muted">{a.slug}</div></td>
              <td><span className="chip muted-chip">{a.action_type}</span></td>
              <td>{a.default_event}</td>
              <td>{a.assign_mode}</td>
              <td><span className={'pill ' + (a.active ? 'on' : 'off')}>{a.active ? t('activa') : t('inactiva')}</span></td>
              <td style={{ whiteSpace: 'nowrap' }}>
                <button className="btn-ghost" onClick={() => onEdit && onEdit(a.slug)} {...nac('admin.action_edit.' + a.slug, 'action', 'open')}>{t('Editar')}</button>
                <button className="btn-ghost" onClick={() => toggle(a.slug)} style={{ marginLeft: 6 }}>{a.active ? t('Desactivar') : t('Activar')}</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
