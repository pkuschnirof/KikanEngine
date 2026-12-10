import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';
import { useAsync, Loading } from './adminCommon.jsx';

// Configuracion de ACCESO E IDENTIDAD: perfiles (con matriz de funcionalidades por
// superficie), usuarios, claves API y marca. Vive en Componentes (Sistema): configurar
// QUIEN accede y COMO se ve la instancia es administracion del sistema, no diseño de
// workflows. El candado de EJECUCION sigue en el server (requireAdmin); estas pantallas
// solo se muestran al administrador. Los ids NAC-3 internos conservan el prefijo historico
// admin.* (son direccionables y estables; renombrarlos romperia el contrato sin ganancia).

// Editor de perfiles con MATRIZ DE FUNCIONALIDADES. Cada funcionalidad (pantalla u
// operacion) tiene un checkbox por superficie: Escritorio y Celular. Una pantalla es solo
// de escritorio (su casilla celular queda deshabilitada); una operacion habilita las
// superficies que soporta su kawa (entrada de insumos = celular; cambio de receta =
// escritorio). Un perfil SIN nada marcado usa los defaults del sistema (no gatea). El
// candado de EJECUCION sigue en el server; esta matriz gobierna la VISIBILIDAD del menu.
export function Roles() {
  const [s, setS] = useAsync(() => api.admin.roles());
  const [caps] = useAsync(() => api.admin.capabilities());
  const [form, setForm] = useState({ slug: '', name: '', location_scope: 'global' });
  const [err, setErr] = useState(null);
  const [editing, setEditing] = useState(null); // slug del perfil cuya matriz se edita
  const [matrix, setMatrix] = useState({}); // { key: { desktop, mobile } }
  const [saving, setSaving] = useState(false);

  async function reload() { setS({ loading: false, data: await api.admin.roles(), error: null }); }

  async function create(e) {
    e.preventDefault();
    setErr(null);
    try {
      await api.admin.createRole({ slug: form.slug, name: form.name, location_scope: form.location_scope, permissions: [] });
      await reload();
      setForm({ slug: '', name: '', location_scope: 'global' });
    } catch (e2) {
      setErr(e2.body?.error?.why || e2.message || t('No se pudo crear el rol'));
    }
  }

  function startEdit(role) {
    setErr(null);
    setEditing(role.slug);
    setMatrix({ ...(role.capabilities || {}) });
  }
  function granted(key, surface) { return !!(matrix[key] && matrix[key][surface]); }
  function toggleCap(key, surface, on) {
    setMatrix((m) => {
      const cur = m[key] || { desktop: false, mobile: false };
      return { ...m, [key]: { ...cur, [surface]: on } };
    });
  }
  async function saveMatrix(slug) {
    setSaving(true); setErr(null);
    try {
      // No guarda entradas totalmente en false (no infla el mapa: vacio = defaults).
      const clean = {};
      for (const [k, v] of Object.entries(matrix)) {
        if (v && (v.desktop || v.mobile)) clean[k] = { desktop: !!v.desktop, mobile: !!v.mobile };
      }
      await api.admin.updateRole(slug, { capabilities: clean });
      setEditing(null); setMatrix({});
      await reload();
    } catch (e2) {
      setErr(e2.body?.error?.why || e2.message || t('No se pudo guardar la matriz'));
    } finally { setSaving(false); }
  }

  // Agrupa el catalogo de funcionalidades por grupo, conservando el orden de aparicion.
  const groups = [];
  const byGroup = {};
  for (const it of caps.data?.items || []) {
    if (!byGroup[it.group]) { byGroup[it.group] = []; groups.push(it.group); }
    byGroup[it.group].push(it);
  }

  if (editing) {
    const role = (s.data || []).find((r) => r.slug === editing);
    return (
      <div {...nac('admin.roles', 'region')}>
        <div className="page-head">
          <h2>{t('Funcionalidades de {name}', { name: role?.name || editing })}</h2>
          <div className="sub">{t('Marca que funcionalidades ve este perfil, por superficie. Vacio = usa los defaults del sistema.')}</div>
        </div>
        {err && <div className="err-note">{err}</div>}
        {caps.loading ? <div className="muted">{t('Cargando funcionalidades...')}</div> : (
          <div>
            {groups.map((g) => (
              <div key={g} className="card" style={{ marginBottom: 12 }}>
                <div className="nav-group-label" style={{ marginBottom: 6 }}>{t(g)}</div>
                <table className="table">
                  <thead><tr><th>{t('Funcionalidad')}</th><th style={{ width: 110, textAlign: 'center' }}>{t('Escritorio')}</th><th style={{ width: 110, textAlign: 'center' }}>{t('Celular')}</th></tr></thead>
                  <tbody>
                    {byGroup[g].map((it) => {
                      const deskOk = it.surfaces.includes('desktop');
                      const mobOk = it.surfaces.includes('mobile');
                      return (
                        <tr key={it.key}>
                          <td>{t(it.label)}{it.admin ? <span className="chip muted-chip" style={{ marginLeft: 6 }}>{t('solo admin')}</span> : null}</td>
                          <td style={{ textAlign: 'center' }}>
                            <input type="checkbox" disabled={!deskOk} checked={granted(it.key, 'desktop')} onChange={(e) => toggleCap(it.key, 'desktop', e.target.checked)} {...nac('admin.cap.' + it.key + '.desktop', 'field')} />
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            <input type="checkbox" disabled={!mobOk} checked={granted(it.key, 'mobile')} onChange={(e) => toggleCap(it.key, 'mobile', e.target.checked)} {...nac('admin.cap.' + it.key + '.mobile', 'field')} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ))}
            <div style={{ marginTop: 8 }}>
              <button className="btn-primary" disabled={saving} onClick={() => saveMatrix(editing)} {...nac('admin.role_caps_save', 'action', 'submit')}>{saving ? t('Guardando...') : t('Guardar funcionalidades')}</button>
              <button className="btn-ghost" onClick={() => { setEditing(null); setMatrix({}); }} style={{ marginLeft: 6 }} {...nac('admin.role_caps_cancel', 'action', 'dismiss')}>{t('Cancelar')}</button>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div {...nac('admin.roles', 'region')}>
      <div className="notice">{t('La administracion de perfiles: cada perfil declara que funcionalidades ve, discriminando escritorio y celular. Abri "Funcionalidades" para editar su matriz.')}</div>
      <form className="form-row" onSubmit={create} {...nac('admin.role_form', 'region', 'submit')}>
        <div className="field"><label className="field-label">Slug</label><input className="input" value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} placeholder={t('ej: supervisor')} {...nac('admin.role_slug', 'field')} /></div>
        <div className="field"><label className="field-label">{t('Nombre')}</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={t('ej: Supervisor')} {...nac('admin.role_name', 'field')} /></div>
        <div className="field"><label className="field-label">{t('Ambito')}</label>
          <select className="select" value={form.location_scope} onChange={(e) => setForm({ ...form, location_scope: e.target.value })}>
            <option value="global">global</option>
            <option value="deposito">deposito</option>
            <option value="fabrica">fabrica</option>
            <option value="reparto">reparto</option>
          </select>
        </div>
        <button className="btn-ghost" type="submit" {...nac('admin.role_submit', 'action', 'submit')}>{t('Crear rol')}</button>
      </form>
      {err && <div className="err-note">{err}</div>}
      <Loading s={s} />
      {!s.loading && !s.error && (
        <table className="table">
          <thead><tr><th>{t('Rol')}</th><th>Slug</th><th>{t('Ambito')}</th><th>{t('Funcionalidades')}</th><th></th></tr></thead>
          <tbody>
            {s.data.map((r) => {
              const n = Object.keys(r.capabilities || {}).length;
              return (
                <tr key={r.slug}>
                  <td style={{ fontWeight: 500 }}>{r.name}</td>
                  <td><span className="chip muted-chip">{r.slug}</span></td>
                  <td>{r.location_scope || '-'}</td>
                  <td>{n > 0 ? <span className="chip">{t('{n} configuradas', { n })}</span> : <span className="muted">{t('defaults del sistema')}</span>}</td>
                  <td><button className="btn-ghost" onClick={() => startEdit(r)} {...nac('admin.role_caps_edit.' + r.slug, 'action', 'open')}>{t('Funcionalidades')}</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function Usuarios() {
  const [s, setS] = useAsync(() => api.admin.users());
  const [roles, setRoles] = useState([]);
  const [form, setForm] = useState({ username: '', full_name: '', email: '', phone_number: '', profile_slug: '' });
  const [err, setErr] = useState(null);
  const [minted, setMinted] = useState(null); // clave (propia o autogenerada) recien creada, texto plano una vez

  useEffect(() => { api.admin.roles().then(setRoles).catch(() => {}); }, []);

  async function reload() { setS({ loading: false, data: await api.admin.users(), error: null }); }

  async function create(e) {
    e.preventDefault();
    setErr(null); setMinted(null);
    try {
      const res = await api.admin.createUser(form);
      if (res.temp_password) setMinted({ username: res.username, password: res.temp_password });
      await reload();
      setForm({ username: '', full_name: '', email: '', phone_number: '', profile_slug: '' });
    } catch (e2) {
      setErr(e2.body?.error?.why || e2.message || t('No se pudo crear el usuario'));
    }
  }

  async function resetPassword(u) {
    setErr(null); setMinted(null);
    const nueva = window.prompt(t('Nueva clave para {username} (minimo 4 caracteres):', { username: u.username }));
    if (!nueva) return;
    try {
      await api.admin.resetUserPassword(u.id, nueva);
      setMinted({ username: u.username, password: nueva });
    } catch (e2) {
      setErr(e2.body?.error?.why || e2.message || t('No se pudo resetear la clave'));
    }
  }

  // Edicion inline: reasignar rol y activar/desactivar. El PUT /users/:id ya existe en el server.
  async function reassign(u, profile_slug) {
    setErr(null);
    try { await api.admin.updateUser(u.id, { profile_slug }); await reload(); }
    catch (e2) { setErr(e2.body?.error?.why || e2.message || t('No se pudo reasignar')); }
  }
  async function toggleActive(u) {
    setErr(null);
    try { await api.admin.updateUser(u.id, { active: !u.active }); await reload(); }
    catch (e2) { setErr(e2.body?.error?.why || e2.message || t('No se pudo cambiar el estado')); }
  }
  async function savePhone(u, phone) {
    if ((u.phone_number || '') === (phone || '')) return;
    setErr(null);
    try { await api.admin.updateUser(u.id, { phone_number: phone || null }); await reload(); }
    catch (e2) { setErr(e2.body?.error?.why || e2.message || t('No se pudo guardar')); }
  }

  return (
    <div>
      <div className="notice">{t('Alta y edicion de usuarios. Reasigna el rol o activa/desactiva a cada persona; el rol define que funcionalidades ve (matriz en la pestaña Roles).')}</div>
      <form className="form-row" onSubmit={create}>
        <div className="field"><label className="field-label">{t('Usuario')}</label><input className="input" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder={t('ej: jperez')} {...nac('admin.user_username', 'field')} /></div>
        <div className="field"><label className="field-label">{t('Nombre')}</label><input className="input" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} {...nac('admin.user_fullname', 'field')} /></div>
        <div className="field"><label className="field-label">Email</label><input className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} {...nac('admin.user_email', 'field')} /></div>
        <div className="field"><label className="field-label">{t('Telefono')}</label><input className="input" value={form.phone_number} onChange={(e) => setForm({ ...form, phone_number: e.target.value })} placeholder={t('opcional')} {...nac('admin.user_phone', 'field')} /></div>
        <div className="field"><label className="field-label">{t('Rol')}</label>
          <select className="select" value={form.profile_slug} onChange={(e) => setForm({ ...form, profile_slug: e.target.value })}>
            <option value="">{t('(sin rol)')}</option>
            {roles.map((r) => <option key={r.slug} value={r.slug}>{r.name}</option>)}
          </select>
        </div>
        <button className="btn-ghost" type="submit" {...nac('admin.user_submit', 'action', 'submit')}>{t('Crear usuario')}</button>
      </form>
      <div className="muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 4 }}>{t('El telefono habilita la transferencia en vivo de la llamada a este usuario (Twilio).')}</div>
      {err && <div className="err-note">{err}</div>}
      {minted && (
        <div className="notice" style={{ borderColor: 'var(--accent)' }}>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>{t('Clave de {username}: guardala ahora, no se vuelve a mostrar.', { username: minted.username })}</div>
          <pre style={{ margin: 0, userSelect: 'all', fontSize: 13, color: 'var(--text-primary)' }}>{minted.password}</pre>
        </div>
      )}
      <Loading s={s} />
      {!s.loading && !s.error && (
        <table className="table">
          <thead><tr><th>{t('Usuario')}</th><th>{t('Nombre')}</th><th>Email</th><th>{t('Telefono')}</th><th>{t('Rol')}</th><th>{t('Estado')}</th><th></th></tr></thead>
          <tbody>
            {s.data.map((u) => (
              <tr key={u.id}>
                <td><span className="chip muted-chip">{u.username}</span></td>
                <td style={{ fontWeight: 500 }}>{u.full_name}</td>
                <td>{u.email || '-'}</td>
                <td>
                  <input className="input" style={{ width: 140 }} defaultValue={u.phone_number || ''}
                    placeholder={t('opcional')} onBlur={(e) => savePhone(u, e.target.value.trim())}
                    {...nac('admin.user_phone.' + u.id, 'field')} />
                </td>
                <td>
                  <select className="select" value={(u.roles || [])[0] || ''} onChange={(e) => reassign(u, e.target.value)} {...nac('admin.user_role.' + u.id, 'field')}>
                    <option value="">{t('(sin rol)')}</option>
                    {roles.map((r) => <option key={r.slug} value={r.slug}>{r.name}</option>)}
                  </select>
                </td>
                <td><span className={'pill ' + (u.active ? 'on' : 'off')}>{u.active ? t('activo') : t('inactivo')}</span></td>
                <td>
                  <button className="btn-ghost" onClick={() => toggleActive(u)} {...nac('admin.user_toggle.' + u.id, 'action', 'submit')}>{u.active ? t('Desactivar') : t('Activar')}</button>
                  {' '}
                  <button className="btn-ghost" onClick={() => resetPassword(u)} {...nac('admin.user_reset_pw.' + u.id, 'action', 'submit')}>{t('Resetear clave')}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function Claves() {
  const [s, setS] = useAsync(() => api.admin.apiKeys());
  const [roles, setRoles] = useState([]);
  const [form, setForm] = useState({ label: '', scope_profile: '' });
  const [err, setErr] = useState(null);
  const [minted, setMinted] = useState(null); // clave recien creada (texto plano, una vez)

  useEffect(() => { api.admin.roles().then(setRoles).catch(() => {}); }, []);

  async function reload() {
    const data = await api.admin.apiKeys();
    setS({ loading: false, data, error: null });
  }

  async function create(e) {
    e.preventDefault();
    setErr(null); setMinted(null);
    try {
      const res = await api.admin.createApiKey({ label: form.label, scope_profile: form.scope_profile || undefined });
      setMinted(res); // contiene res.key en texto plano SOLO ahora
      setForm({ label: '', scope_profile: '' });
      await reload();
    } catch (e2) {
      setErr(e2.message || t('No se pudo crear la clave'));
    }
  }

  async function revoke(id) {
    setErr(null);
    try { await api.admin.revokeApiKey(id); await reload(); } catch (e2) { setErr(e2.message || t('No se pudo revocar')); }
  }

  return (
    <div>
      <div className="notice">{t('Las claves habilitan la API externa (integraciones y tableros) en modo solo lectura sobre /api/v1. Se guardan hasheadas: el texto plano se muestra una unica vez al crearla.')}</div>
      <form className="form-row" onSubmit={create}>
        <div className="field"><label className="field-label">{t('Etiqueta')}</label><input className="input" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder={t('ej: Integracion compras')} /></div>
        <div className="field"><label className="field-label">{t('Ambito (opcional)')}</label>
          <select className="select" value={form.scope_profile} onChange={(e) => setForm({ ...form, scope_profile: e.target.value })}>
            <option value="">{t('(sin ambito)')}</option>
            {roles.map((r) => <option key={r.slug} value={r.slug}>{r.name}</option>)}
          </select>
        </div>
        <button className="btn-ghost" type="submit">{t('Generar clave')}</button>
      </form>
      {err && <div className="err-note">{err}</div>}
      {minted && (
        <div className="notice" style={{ borderColor: 'var(--accent)' }}>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>{t('Clave generada: guardala ahora, no se vuelve a mostrar.')}</div>
          <pre style={{ margin: 0, userSelect: 'all', fontSize: 13, color: 'var(--text-primary)' }}>{minted.key}</pre>
        </div>
      )}
      <Loading s={s} />
      {!s.loading && !s.error && (
        <table className="table">
          <thead><tr><th>{t('Etiqueta')}</th><th>{t('Prefijo')}</th><th>{t('Ambito')}</th><th>{t('Ultimo uso')}</th><th>{t('Estado')}</th><th></th></tr></thead>
          <tbody>
            {s.data.map((k) => (
              <tr key={k.id}>
                <td style={{ fontWeight: 500 }}>{k.label}</td>
                <td><span className="chip muted-chip">{k.prefix}...</span></td>
                <td>{k.scope_profile || '-'}</td>
                <td className="muted">{k.last_used_at ? new Date(k.last_used_at).toLocaleString() : t('nunca')}</td>
                <td><span className={'pill ' + (k.active ? 'on' : 'off')}>{k.active ? t('activa') : t('revocada')}</span></td>
                <td>{k.active && <button className="btn-ghost" onClick={() => revoke(k.id)}>{t('Revocar')}</button>}</td>
              </tr>
            ))}
            {s.data.length === 0 && <tr><td colSpan={6} className="muted">{t('No hay claves generadas.')}</td></tr>}
          </tbody>
        </table>
      )}
    </div>
  );
}

// Lee/escribe un valor $value en una ruta anidada de los tokens DTCG (ej. color.accent.primary).
// Devuelve '' si la ruta no existe. Preserva el resto de la estructura al escribir.
function tokenAt(tokens, path) {
  let n = tokens;
  for (const k of path) { if (!n || typeof n !== 'object') return ''; n = n[k]; }
  return n && typeof n === 'object' && '$value' in n ? n.$value : (typeof n === 'string' ? n : '');
}
function setTokenAt(tokens, path, value) {
  const out = JSON.parse(JSON.stringify(tokens || {}));
  let n = out;
  for (let i = 0; i < path.length - 1; i++) { const k = path[i]; if (!n[k] || typeof n[k] !== 'object') n[k] = {}; n = n[k]; }
  const leaf = path[path.length - 1];
  if (n[leaf] && typeof n[leaf] === 'object' && '$value' in n[leaf]) n[leaf].$value = value;
  else n[leaf] = { $value: value, $type: 'color' };
  return out;
}

// Campos editables de la marca: nombre + colorimetria clave + tipografia + logo. El resto de
// los tokens DTCG se preserva. Guarda via PUT /admin/branding (config auditada). La regla de
// admin vive en el server: un no-admin recibe el "no" aunque fuerce la pantalla.
const BRAND_FIELDS = [
  { key: 'accent_primary', label: t('Acento (dorado)'), path: ['color', 'accent', 'primary'], type: 'color' },
  { key: 'accent_bright', label: t('Acento claro'), path: ['color', 'accent', 'bright'], type: 'color' },
  { key: 'bg_base', label: t('Fondo (carbon)'), path: ['color', 'bg', 'base'], type: 'color' },
  { key: 'bg_surface', label: t('Superficie'), path: ['color', 'bg', 'surface'], type: 'color' },
  { key: 'text_on_dark', label: t('Texto sobre fondo'), path: ['color', 'text', 'on_dark'], type: 'color' },
  { key: 'font_display', label: t('Tipografia display'), path: ['font', 'display'], type: 'text' },
  { key: 'logo_url', label: t('Logo (URL)'), path: ['logo', 'url'], type: 'text' },
];

export function Marca() {
  const [tokens, setTokens] = useState(null);
  const [err, setErr] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let alive = true;
    api.admin.branding().then((d) => alive && setTokens(d || {})).catch((e) => alive && setErr(e.message));
    return () => { alive = false; };
  }, []);

  function edit(path, value) { setTokens((t) => setTokenAt(t, path, value)); setSaved(false); }

  async function save() {
    setSaving(true); setErr(null);
    try { await api.admin.saveBranding(tokens); setSaved(true); }
    catch (e) { setErr(e.body?.error?.why || e.message); }
    finally { setSaving(false); }
  }

  if (err && !tokens) return <div className="err-note">{t('No se pudo cargar:')} {err}</div>;
  if (!tokens) return <div className="muted">{t('Cargando...')}</div>;

  return (
    <div {...nac('admin.marca', 'region')}>
      <div className="notice">{t('La marca (colorimetria y logo) es configurable por tenant, sin tocar codigo. El tema por defecto es la colorimetria Demo ERP (carbon + dorado) sobre el lenguaje visual sumi-e del CRM Yujin. Guardar aplica el override y queda auditado.')}</div>
      {err && <div className="err-note" style={{ marginTop: 8 }}>{err}</div>}
      <table className="table" style={{ marginTop: 10 }}>
        <thead><tr><th>Token</th><th>{t('Valor')}</th><th>{t('Vista')}</th></tr></thead>
        <tbody>
          {BRAND_FIELDS.map((f) => {
            const val = tokenAt(tokens, f.path);
            const isColor = f.type === 'color';
            return (
              <tr key={f.key}>
                <td>{f.label}</td>
                <td>
                  <input className="input" value={val} onChange={(e) => edit(f.path, e.target.value)}
                    style={{ width: isColor ? 130 : 220 }} {...nac('admin.marca_' + f.key, 'field')} />
                </td>
                <td>{isColor
                  ? <span className="chip" style={{ background: val, color: '#000', border: '1px solid var(--border)' }}>{val}</span>
                  : <span className="muted">{val}</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div style={{ marginTop: 12 }}>
        <button className="btn-primary" onClick={save} disabled={saving} {...nac('admin.marca_save', 'action', 'submit')}>{saving ? t('Guardando...') : t('Guardar marca')}</button>
        {saved && <span className="chip" style={{ marginLeft: 8 }}>{t('Guardado')}</span>}
      </div>
    </div>
  );
}
