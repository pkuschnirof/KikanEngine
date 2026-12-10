import React, { useEffect, useState } from 'react';
import { saveProfile } from '../profiles.js';
import { api } from '../api.js';
import { nac } from '../nac.js';
import YujinLogo from '../components/YujinLogo.jsx';

// Login movil real (AUD-SEC-01): usuario + clave contra el hash del server, que devuelve
// un token de sesion firmado (Authorization: Bearer en cada request de ahi en mas).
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
      setError(err?.body?.error?.what || 'Usuario o clave incorrectos');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="mlogin" onSubmit={submit} {...nac('view.login', 'region', 'submit')}>
      <YujinLogo className="mlogin-logo" />
      <div className="brandbig-product">Yujin Kikan<span className="k">{'機関'}</span></div>

      <div>
        <label className="field-label" htmlFor="who">Quien sos</label>
        <select id="who" className="select" value={username} onChange={(e) => setUsername(e.target.value)} {...nac('login.user', 'field')}>
          {users.map((u) => (
            <option key={u.id} value={u.username}>{u.full_name || u.username}</option>
          ))}
        </select>
      </div>

      <div>
        <label className="field-label" htmlFor="password">Clave</label>
        <input
          id="password"
          type="password"
          className="input"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          {...nac('login.password', 'field')}
        />
        <p className="field-hint">Clave de demostracion: es igual a tu usuario.</p>
      </div>

      {error && <p className="field-error" role="alert">{error}</p>}

      <button className="btn" type="submit" disabled={busy} {...nac('login.submit', 'action', 'submit')}>
        {busy ? 'Ingresando...' : 'Entrar'}
      </button>
    </form>
  );
}
