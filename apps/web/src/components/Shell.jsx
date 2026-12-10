import React from 'react';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';
import LanguageSelector from './LanguageSelector.jsx';

// App shell sumi-e: sidebar con marca + acentos petalo, topbar con regla dorada
// y etiqueta de rol. El menu lo arma App segun el perfil (el admin ve Configuracion).
export default function Shell({ profile, nav, sections, active, onNavigate, onLogout, title, children }) {
  // Agrupa los items por seccion (Deposito / Fabrica / Sistema...) conservando el orden.
  // Cada seccion con items rinde un encabezado; si no hay secciones, cae a lista plana.
  const groups = (sections || [])
    .map((s) => ({ ...s, items: nav.filter((it) => it.section === s.key) }))
    .filter((g) => g.items.length);
  const grouped = groups.length ? groups : [{ key: '_all', label: null, items: nav }];

  const NavButton = (item) => (
    <button
      key={item.key}
      className={'nav-item' + (item.key === active ? ' active' : '')}
      onClick={() => onNavigate(item.key)}
      {...nac('nav.' + item.key, 'action', 'navigate', { state: item.key === active ? 'selected' : null, target: 'view.' + item.key })}
    >
      <span className="petal" />
      {item.label}
      {item.badge > 0 ? (
        <span className="nav-badge" {...nac('nav.' + item.key + '.badge', 'value')}>{item.badge > 99 ? '99+' : item.badge}</span>
      ) : null}
    </button>
  );

  return (
    <div className="shell" {...nac('shell.root', 'region')}>
      <aside className="sidebar">
        <div className="brand">
          <img src="/branding/yujin-mark.svg" alt="Yujin Kikan" />
          <div>
            <div className="brand-title">Yujin Kikan</div>
            <div className="brand-sub">{'機関'}</div>
          </div>
        </div>
        <nav className="nav" {...nac('shell.nav', 'region')}>
          {grouped.map((g) => (
            <div key={g.key} className="nav-group" {...nac('nav.section.' + g.key, 'region')}>
              {g.label ? <div className="nav-group-label">{g.label}</div> : null}
              {g.items.map(NavButton)}
            </div>
          ))}
        </nav>
        <div className="user-footer">
          <div className="user-name">{profile?.name ? t(profile.name) : ''}</div>
          <div className="muted" style={{ fontSize: 'var(--fs-xs)' }}>{profile?.scope}</div>
          <LanguageSelector className="lang-select-sidebar" />
          <button className="logout" onClick={onLogout} {...nac('shell.logout', 'action', 'navigate')}>{t('Salir')}</button>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <span className="accent-bar" />
          <span className="topbar-title">{title}</span>
          <span className="spacer" />
          {profile ? <span className="role-tag">{profile.name ? t(profile.name) : ''}</span> : null}
        </header>
        <main className="content" {...nac('shell.content', 'region', null, { target: 'view.' + active })}>{children}</main>
      </div>
    </div>
  );
}
