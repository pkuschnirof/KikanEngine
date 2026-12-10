import React, { useEffect, useState } from 'react';
import { saveProfile } from '../profiles.js';
import { api } from '../api.js';
import { nac } from '../nac.js';
import YujinLogo from '../components/YujinLogo.jsx';
import { t } from '../i18n/index.js';
import LanguageSelector from '../components/LanguageSelector.jsx';

// Login real (AUD-SEC-01): usuario + clave contra el hash del server, que devuelve un token
// de sesion firmado (Authorization: Bearer en cada request de ahi en mas). El selector "quien
// sos" sigue existiendo (lista de cuentas activas, sin exponer password_hash) pero ya no basta
// con elegir un nombre -- hace falta la clave. El look & feel sumi-e viene del CRM Yujin.
export default function Login({ onDone }) {
  const [users, setUsers] = useState([]);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    api.authUsers()
      .then((d) => { if (alive) { const us = d.users || []; setUsers(us); if (us.length) setUsername(us[0].username); } })
      .catch(() => { if (alive) setUsers([]); });
    return () => { alive = false; };
  }, []);

  async function submit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const d = await api.login(username, password);
      const profile = {
        slug: d.user.profile,
        name: d.user.profile_name,
        admin: d.user.is_admin,
        userId: d.user.id,
        userName: d.user.full_name || d.user.username,
        token: d.token,
      };
      saveProfile(profile);
      onDone(profile);
    } catch (err) {
      setError(err?.body?.error?.what || t('Usuario o clave incorrectos'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap" {...nac('login.screen', 'region')}>
      <div className="login-lang"><LanguageSelector /></div>
      <form className="login-card" onSubmit={submit} {...nac('login.form', 'region', 'submit')}>
        <YujinLogo className="login-logo" />
        <div className="brand-product">Yujin Kikan<span className="brand-kanji">{'機関'}</span></div>
        <h1>{t('Ingresar')}</h1>
        <p>{t('Elegi tu usuario e ingresa tu clave para continuar.')}</p>

        <label className="field-label" htmlFor="who">{t('Quien sos')}</label>
        <select id="who" className="select" value={username} onChange={(e) => setUsername(e.target.value)} {...nac('login.user', 'field')}>
          {users.map((u) => (
            <option key={u.id} value={u.username}>{u.full_name || u.username}</option>
          ))}
        </select>

        <label className="field-label" htmlFor="password" style={{ marginTop: 12 }}>{t('Ingreso seguro')}</label>
        <input
          id="password"
          type="password"
          className="input"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          {...nac('login.password', 'field')}
        />
        <p className="field-hint">{t('Clave de demostracion: es igual a tu usuario (cambiala en Sistema > Usuarios antes de un uso real).')}</p>

        {error && <p className="field-error" role="alert">{error}</p>}

        <button className="btn" type="submit" disabled={busy} style={{ marginTop: 16 }} {...nac('login.submit', 'action', 'submit')}>{busy ? t('Ingresando...') : t('Entrar')}</button>
      </form>
    </div>
  );
}
