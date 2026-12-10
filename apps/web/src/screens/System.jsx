import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';
import ConfigAudit from './ConfigAudit.jsx';
import Trace from './Trace.jsx';
import { Roles, Usuarios, Claves, Marca } from './AccessConfig.jsx';
import LanguageSelector from '../components/LanguageSelector.jsx';
import { LANGS } from '../i18n/index.js';

// Seccion Componentes (ex "Sistema", solo administrador): tablero de sistema en PESTAÑAS
// (mismo modelo que Workflows). Monitorea los componentes, prende/apaga los que corren EN
// PROCESO (el orquestador), configura dominios/modulos, muestra los circuitos/automatizaciones/
// acciones en SOLO LECTURA (editar vive en Workflows), depuraciones, logs, y pliega la
// Auditoria de configuracion y la Traza como pestañas. Honestidad: la base y la consola web
// se MONITOREAN (health); su arranque/parada a nivel SO es de la capa de despliegue.

const TABS = [
  { key: 'instancia', label: t('Perfil de instancia') },
  { key: 'idioma', label: t('Idioma') },
  { key: 'servicios', label: t('Servicios') },
  { key: 'dominios', label: t('Dominios y subdominios') },
  { key: 'capacidades', label: t('Modulos') },
  { key: 'terminologia', label: t('Terminologia') },
  { key: 'roles', label: t('Roles') },
  { key: 'usuarios', label: t('Usuarios') },
  { key: 'claves', label: t('Claves API') },
  { key: 'marca', label: t('Marca') },
  { key: 'circuitos', label: t('Circuitos') },
  { key: 'automatizaciones', label: t('Automatizaciones') },
  { key: 'acciones', label: t('Acciones') },
  { key: 'depuraciones', label: t('Depuraciones') },
  { key: 'logs', label: t('Logs') },
  { key: 'auditoria', label: t('Auditoria') },
  { key: 'traza', label: t('Traza') },
];

export default function System() {
  const [tab, setTab] = useState('instancia');

  const [status, setStatus] = useState(null);
  const [instance, setInstance] = useState(null); // perfil de instancia del despliegue (read-only)
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  // Logs
  const [logs, setLogs] = useState(null);
  const [q, setQ] = useState('');
  const [level, setLevel] = useState('');
  const [tail, setTail] = useState(200);

  // Depuraciones (canales de debug configurables)
  const [debug, setDebug] = useState(null);
  const [debugBusy, setDebugBusy] = useState(null);

  // Dominios (erp/crm) + subdominios (modulos): visibilidad configurable por el admin.
  const [domains, setDomainsState] = useState(null);
  const [domBusy, setDomBusy] = useState(null);

  // Capacidades del sistema: modulos dinamicos + asignacion dominio/modulo por item.
  const [capMap, setCapMap] = useState(null);
  const [capBusy, setCapBusy] = useState(null);
  const [newModule, setNewModule] = useState({ key: '', label: '', domain: 'erp' });

  // Terminologia customizable por rubro (ej "Cliente" -> "Afiliado"/"Paciente"). vocabForm es
  // el buffer de edicion { [group]: { singular, plural } }, sembrado desde los overrides vivos.
  const [vocab, setVocabState] = useState(null);
  const [vocabForm, setVocabForm] = useState({});
  const [vocabBusy, setVocabBusy] = useState(null);

  async function loadStatus() {
    try { setStatus(await api.admin.systemStatus()); }
    catch (e) { setErr(e.body?.error?.why || e.message); }
  }
  async function loadLogs() {
    try { setLogs(await api.admin.systemLogs({ q, level, tail })); }
    catch (e) { setErr(e.body?.error?.why || e.message); }
  }
  async function loadDebug() {
    try { setDebug(await api.admin.debugConfig()); }
    catch (e) { setErr(e.body?.error?.why || e.message); }
  }
  async function loadDomains() {
    try { setDomainsState(await api.admin.domains()); }
    catch (e) { setErr(e.body?.error?.why || e.message); }
  }
  async function loadCapMap() {
    try { setCapMap(await api.admin.capabilitiesMap()); }
    catch (e) { setErr(e.body?.error?.why || e.message); }
  }
  async function loadInstance() {
    try { setInstance(await api.instance()); }
    catch { /* la instancia es informativa; si falla no rompe la pantalla */ }
  }
  async function loadVocabulary() {
    try {
      const v = await api.admin.vocabulary();
      setVocabState(v);
      const form = {};
      for (const g of v.terms || []) {
        const [baseKey, pluralKey] = g.keys;
        form[g.group] = {
          singular: (v.overrides?.[baseKey] && v.overrides[baseKey].es) || '',
          plural: (v.overrides?.[pluralKey] && v.overrides[pluralKey].es) || '',
        };
      }
      setVocabForm(form);
    } catch (e) { setErr(e.body?.error?.why || e.message); }
  }
  useEffect(() => { loadStatus(); loadLogs(); loadDebug(); loadDomains(); loadCapMap(); loadInstance(); loadVocabulary(); }, []);

  async function addModuleFn() {
    setErr(null); setMsg(null); setCapBusy('add-module');
    try {
      await api.admin.addModule({ key: newModule.key.trim().toLowerCase(), label: newModule.label.trim() || newModule.key.trim(), domain: newModule.domain });
      setNewModule({ key: '', label: '', domain: 'erp' });
      await Promise.all([loadCapMap(), loadDomains()]);
      setMsg(t('Modulo agregado.'));
    } catch (e) { setErr(e.body?.error?.why || e.message); }
    finally { setCapBusy(null); }
  }
  async function removeModuleFn(key) {
    setErr(null); setMsg(null); setCapBusy('mod:' + key);
    try {
      await api.admin.removeModule(key);
      await Promise.all([loadCapMap(), loadDomains()]);
      setMsg(t('Modulo quitado.'));
    } catch (e) { setErr(e.body?.error?.why || e.message); }
    finally { setCapBusy(null); }
  }
  async function assignFn(it, patch) {
    setErr(null); setMsg(null); setCapBusy(it.type + ':' + it.slug);
    try {
      const domain = 'domain' in patch ? patch.domain : it.domain;
      const module = ('module' in patch ? patch.module : it.module) || null;
      await api.admin.setCapabilityAssignment({ type: it.type, slug: it.slug, domain, module });
      await loadCapMap();
    } catch (e) { setErr(e.body?.error?.why || e.message); }
    finally { setCapBusy(null); }
  }
  async function resetAssignFn(it) {
    setErr(null); setMsg(null); setCapBusy(it.type + ':' + it.slug);
    try {
      await api.admin.setCapabilityAssignment({ type: it.type, slug: it.slug, reset: true });
      await loadCapMap();
    } catch (e) { setErr(e.body?.error?.why || e.message); }
    finally { setCapBusy(null); }
  }

  const ASSIGN_TYPES = ['kawa', 'sazanami', 'action'];
  const TYPE_LABEL = { kawa: t('Circuito'), sazanami: t('Automatizacion'), action: t('Accion') };

  async function toggleDomain(kind, key, enabled) {
    setErr(null); setMsg(null); setDomBusy(kind + ':' + key);
    try {
      const patch = kind === 'domain' ? { domains: { [key]: enabled } } : { subdomains: { [key]: enabled } };
      const view = await api.admin.setDomains(patch);
      setDomainsState(view);
      setMsg((kind === 'domain' ? t('Dominio') : t('Subdominio')) + ' "' + key + '" ' + (enabled ? t('habilitado') : t('deshabilitado')) + '.');
    } catch (e) {
      setErr(e.body?.error?.why || e.message);
    } finally { setDomBusy(null); }
  }

  async function toggleDebug(channel, enabled) {
    setErr(null); setMsg(null); setDebugBusy(channel);
    try {
      const view = await api.admin.setDebugChannel(channel, enabled);
      setDebug(view);
      setMsg(t('Depuracion') + ' "' + channel + '" ' + (enabled ? t('activada') : t('desactivada')) + '.');
    } catch (e) {
      setErr(e.body?.error?.why || e.message);
    } finally { setDebugBusy(null); }
  }

  // Deriva los overrides { key: {es: texto} } de un grupo a partir de Singular/Plural: la
  // primera clave del grupo es el termino base, la segunda su plural, y el resto son frases
  // que contienen el termino base como substring (ej "Cliente actualizado.") -- se reemplaza
  // esa porcion, no hace falta que el admin escriba cada frase a mano.
  function deriveVocabOverrides(group, singular, plural) {
    const [baseKey, pluralKey, ...rest] = group.keys;
    const s = String(singular || '').trim();
    const p = String(plural || '').trim() || (s ? s + 's' : '');
    const patch = { [baseKey]: { es: s }, [pluralKey]: { es: p } };
    for (const k of rest) patch[k] = { es: s && k.includes(baseKey) ? k.split(baseKey).join(s) : '' };
    return patch;
  }
  function setVocabField(group, field, value) {
    setVocabForm((prev) => ({ ...prev, [group]: { ...prev[group], [field]: value } }));
  }
  async function saveVocabGroup(group) {
    setErr(null); setMsg(null); setVocabBusy(group.group);
    try {
      const form = vocabForm[group.group] || {};
      const view = await api.admin.setVocabulary(deriveVocabOverrides(group, form.singular, form.plural));
      setVocabState(view);
      setMsg(t('Terminologia actualizada.'));
    } catch (e) { setErr(e.body?.error?.why || e.message); }
    finally { setVocabBusy(null); }
  }

  async function control(cmd) {
    setErr(null); setMsg(null); setBusy(true);
    try {
      const out = await api.admin.systemOrchestrator(cmd);
      setMsg(out.orchestrator?.running ? t('Orquestador encendido.') : t('Orquestador apagado.'));
      await loadStatus();
    } catch (e) {
      setErr(e.body?.error?.why || e.message);
    } finally { setBusy(false); }
  }

  return (
    <div {...nac('view.system', 'region')}>
      <div className="page-head">
        <h2>{t('Componentes del sistema')}</h2>
        <div className="sub">{t('Estado de los componentes, control del orquestador, dominios, logs, auditoria y traza.')}</div>
      </div>

      <div className="tabs">
        {TABS.map((it) => (
          <button key={it.key} className={'tab' + (it.key === tab ? ' active' : '')} onClick={() => setTab(it.key)} {...nac('system.tab.' + it.key, 'action', 'navigate', { state: it.key === tab ? 'selected' : null })}>
            {it.label}
          </button>
        ))}
      </div>

      {err ? <div className="err-note" onClick={() => setErr(null)} {...nac('system.error', 'region', 'dismiss', { state: 'error' })}>{err}</div> : null}
      {msg ? <div className="ok-note" onClick={() => setMsg(null)} {...nac('system.msg', 'region', 'dismiss')}>{msg}</div> : null}

      {tab === 'instancia' && (
        instance ? (
          <div className="card" {...nac('system.instance', 'region')}>
            <b>{t('Perfil de instancia')}</b>
            <div className="muted" style={{ fontSize: 12, margin: '6px 0 10px' }}>
              {t('Este despliegue corre el mismo codigo del framework con la configuracion de un cliente. El perfil es inmutable por despliegue (se cambia por env/config, no desde la pantalla).')}
            </div>
            <table className="table">
              <tbody>
                <tr><td>{t('Empresa')}</td><td><b>{instance.display_name}</b> <span className="chip">{instance.client}</span></td></tr>
                <tr><td>{t('Vertical')}</td><td><span className="chip">{instance.vertical}</span></td></tr>
                <tr><td>{t('Entorno')}</td><td><span className={'chip ' + (instance.environment === 'prd' ? '' : 'muted-chip')}>{instance.environment}</span></td></tr>
                <tr><td>{t('Modulos')}</td><td>{(instance.modules || []).map((m) => <span key={m} className="chip" style={{ marginRight: 4 }}>{m}</span>)}</td></tr>
                <tr><td>API</td><td>{instance.api}</td></tr>
                <tr><td>{t('Recursos REST')}</td><td className="muted">{(instance.capabilities?.resources || []).join(', ') || '-'}</td></tr>
              </tbody>
            </table>
          </div>
        ) : <div className="muted" {...nac('system.instance', 'region')}>{t('Cargando perfil de instancia...')}</div>
      )}

      {tab === 'idioma' && (
        <div className="card" {...nac('system.language', 'region')}>
          <b>{t('Idioma')}</b>
          <div className="muted" style={{ fontSize: 12, margin: '6px 0 12px' }}>
            {t('Elegi el idioma de la consola y la app. El cambio es global (se aplica a toda la app), se recuerda en este navegador y ajusta la escritura de derecha a izquierda cuando corresponde.')}
          </div>
          <div className="field" style={{ maxWidth: 320 }}>
            <label className="field-label">{t('Idioma de la interfaz')}</label>
            <LanguageSelector />
          </div>
          <div className="muted" style={{ fontSize: 11, marginTop: 10 }}>
            {t('Idiomas disponibles:')} {LANGS.map((l) => l.label).join('  -  ')}
          </div>
        </div>
      )}

      {tab === 'servicios' && (
        <div className="card" {...nac('system.components', 'region')}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <b>{t('Servicios')}</b>
            <button className="btn-ghost" onClick={loadStatus} {...nac('system.refresh', 'action', 'reload')}>{t('Refrescar')}</button>
          </div>
          <table className="table" style={{ marginTop: 8 }}>
            <thead><tr><th>{t('Componente')}</th><th>{t('Estado')}</th><th>{t('Detalle')}</th><th></th></tr></thead>
            <tbody>
              {(status?.components || []).map((c) => (
                <tr key={c.key} {...nac('system.component.' + c.key, 'value')}>
                  <td style={{ fontWeight: 500 }}>{c.name}</td>
                  <td><span className={'pill ' + (c.up ? 'on' : 'off')}>{c.up ? t('activo') : t('detenido')}</span></td>
                  <td className="muted" style={{ fontSize: 12 }}>{c.detail}</td>
                  <td>
                    {c.controllable ? (
                      c.up ? (
                        <button className="btn-ghost" disabled={busy} onClick={() => control('stop')} {...nac('system.orchestrator.stop', 'action', 'submit', { state: busy ? 'disabled' : null })}>{t('Apagar')}</button>
                      ) : (
                        <button className="btn-primary" disabled={busy} onClick={() => control('start')} {...nac('system.orchestrator.start', 'action', 'submit', { state: busy ? 'disabled' : null })}>{t('Encender')}</button>
                      )
                    ) : <span className="muted" style={{ fontSize: 11 }}>{t('monitoreo')}</span>}
                  </td>
                </tr>
              ))}
              {status && !status.components?.length ? <tr><td colSpan="4" className="muted">{t('Sin componentes.')}</td></tr> : null}
              {!status ? <tr><td colSpan="4" className="muted">{t('Cargando estado...')}</td></tr> : null}
            </tbody>
          </table>
          <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>
            {t('El orquestador corre en proceso: encender/apagar es real y seguro (no toca datos ni corridas). La base y la consola web se monitorean; su arranque/parada es de la capa de despliegue.')}
          </div>
        </div>
      )}

      {tab === 'dominios' && (
        <div className="card" {...nac('system.domains', 'region')}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <b>{t('Dominios y subdominios')}</b>
            <button className="btn-ghost" onClick={loadDomains} {...nac('system.domains.refresh', 'action', 'reload')}>{t('Refrescar')}</button>
          </div>
          <div className="muted" style={{ fontSize: 12, margin: '6px 0 10px' }}>
            {t('Habilita o deshabilita que areas se ven. Un dominio (ERP / CRM) o subdominio (modulo) apagado oculta sus circuitos del menu, Operaciones y el Tablero. Nace todo habilitado. La configuracion del sistema queda siempre accesible para volver a habilitar lo que apagues.')}
          </div>
          <table className="table">
            <thead><tr><th>{t('Area')}</th><th>{t('Tipo')}</th><th>{t('Dominio')}</th><th style={{ width: 110 }}>{t('Estado')}</th></tr></thead>
            <tbody>
              {(domains?.domains || []).map((d) => (
                <tr key={'dom:' + d.key} {...nac('system.domain.' + d.key, 'value', null, { state: d.enabled ? 'on' : 'off' })}>
                  <td style={{ fontWeight: 600 }}>{d.label}</td>
                  <td><span className="chip">{t('dominio')}</span></td>
                  <td className="muted">-</td>
                  <td>
                    <button className={d.enabled ? 'btn-primary' : 'btn-ghost'} disabled={domBusy === 'domain:' + d.key}
                      onClick={() => toggleDomain('domain', d.key, !d.enabled)}
                      {...nac('system.domain.toggle.' + d.key, 'action', 'submit', { state: d.enabled ? 'on' : 'off' })}>
                      {d.enabled ? t('Habilitado') : t('Deshabilitado')}
                    </button>
                  </td>
                </tr>
              ))}
              {(domains?.subdomains || []).map((s) => (
                <tr key={'sub:' + s.key} {...nac('system.subdomain.' + s.key, 'value', null, { state: s.enabled ? 'on' : 'off' })}>
                  <td style={{ paddingLeft: 18 }}>{s.label}</td>
                  <td><span className="chip muted-chip">{t('subdominio')}</span></td>
                  <td className="muted">{s.domain}</td>
                  <td>
                    <button className={s.enabled ? 'btn-primary' : 'btn-ghost'} disabled={domBusy === 'subdomain:' + s.key}
                      onClick={() => toggleDomain('subdomain', s.key, !s.enabled)}
                      {...nac('system.subdomain.toggle.' + s.key, 'action', 'submit', { state: s.enabled ? 'on' : 'off' })}>
                      {s.enabled ? t('Habilitado') : t('Deshabilitado')}
                    </button>
                  </td>
                </tr>
              ))}
              {!domains ? <tr><td colSpan="4" className="muted">{t('Cargando dominios...')}</td></tr> : null}
            </tbody>
          </table>
          {domains?.updated_at ? <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>{t('Ultimo cambio:')} {String(domains.updated_at).slice(0, 19).replace('T', ' ')}{domains.updated_by ? ' ' + t('por') + ' ' + domains.updated_by : ''}.</div> : null}
        </div>
      )}

      {tab === 'capacidades' && (
        <div className="card" {...nac('system.capabilities', 'region')}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <b>{t('Capacidades del sistema')}</b>
            <button className="btn-ghost" onClick={loadCapMap} {...nac('system.capabilities.refresh', 'action', 'reload')}>{t('Refrescar')}</button>
          </div>
          <div className="muted" style={{ fontSize: 12, margin: '6px 0 10px' }}>
            {t('Define a que area pertenece cada circuito, automatizacion y accion: ERP, CRM, un modulo, o Todos. Los modulos son dinamicos: al agregar uno aparece al instante en los toggles de dominio, en esta asignacion y en la matriz de perfiles. Un item cuyo dominio o modulo efectivo esta apagado no se ofrece.')}
          </div>

          {/* Registro de modulos dinamicos */}
          <div style={{ marginBottom: 14 }}>
            <b style={{ fontSize: 13 }}>{t('Modulos')}</b>
            <table className="table" style={{ marginTop: 6 }}>
              <thead><tr><th>{t('Modulo')}</th><th>{t('Nombre')}</th><th>{t('Dominio')}</th><th>{t('Origen')}</th><th></th></tr></thead>
              <tbody>
                {(capMap?.modules || []).map((m) => (
                  <tr key={'capmod:' + m.key} {...nac('system.capmodule.' + m.key, 'value')}>
                    <td style={{ fontWeight: 500 }}>{m.label}</td>
                    <td className="muted"><code>{m.key}</code></td>
                    <td><span className="chip">{m.domain}</span></td>
                    <td><span className={'chip ' + (m.custom ? '' : 'muted-chip')}>{m.custom ? t('agregado') : t('sistema')}</span></td>
                    <td>
                      {m.custom ? (
                        <button className="btn-ghost" disabled={capBusy === 'mod:' + m.key} onClick={() => removeModuleFn(m.key)}
                          {...nac('system.capmodule.remove.' + m.key, 'action', 'delete')}>{t('Quitar')}</button>
                      ) : <span className="muted" style={{ fontSize: 11 }}>—</span>}
                    </td>
                  </tr>
                ))}
                {!capMap ? <tr><td colSpan="5" className="muted">{t('Cargando capacidades...')}</td></tr> : null}
              </tbody>
            </table>
            <form className="form-row" onSubmit={(e) => { e.preventDefault(); if (newModule.key.trim()) addModuleFn(); }} style={{ marginTop: 8 }} {...nac('system.capmodule.form', 'region', 'submit')}>
              <div className="field"><label className="field-label">{t('Nombre')}</label>
                <input className="input" value={newModule.key} onChange={(e) => setNewModule({ ...newModule, key: e.target.value })} placeholder="logistica" {...nac('system.capmodule.key', 'field')} /></div>
              <div className="field"><label className="field-label">{t('Etiqueta')}</label>
                <input className="input" value={newModule.label} onChange={(e) => setNewModule({ ...newModule, label: e.target.value })} placeholder="Logistica" {...nac('system.capmodule.label', 'field')} /></div>
              <div className="field"><label className="field-label">{t('Dominio')}</label>
                <select className="select" value={newModule.domain} onChange={(e) => setNewModule({ ...newModule, domain: e.target.value })} {...nac('system.capmodule.domain', 'field')}>
                  {(capMap?.domains || [{ key: 'erp', label: 'ERP' }, { key: 'crm', label: 'CRM' }]).map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}
                </select></div>
              <button className="btn-primary" type="submit" disabled={capBusy === 'add-module' || !newModule.key.trim()} {...nac('system.capmodule.add', 'action', 'submit', { state: (capBusy === 'add-module' || !newModule.key.trim()) ? 'disabled' : null })}>{t('Agregar modulo')}</button>
            </form>
          </div>

          {/* Asignacion dominio/modulo por item */}
          {ASSIGN_TYPES.map((typeKey) => {
            const rows = (capMap?.items || []).filter((it) => it.type === typeKey);
            if (!rows.length) return null;
            return (
              <div key={'captype:' + typeKey} style={{ marginBottom: 12 }}>
                <b style={{ fontSize: 13 }}>{TYPE_LABEL[typeKey]}</b>
                <table className="table" style={{ marginTop: 6 }}>
                  <thead><tr><th>{t('Item')}</th><th style={{ width: 150 }}>{t('Aplica a')}</th><th style={{ width: 180 }}>{t('Modulo')}</th><th style={{ width: 90 }}></th></tr></thead>
                  <tbody>
                    {rows.map((it) => (
                      <tr key={it.type + ':' + it.slug} {...nac('system.cap.' + it.type + '.' + it.slug, 'value', null, { state: it.assigned ? 'on' : 'off' })}>
                        <td>{it.name} <code className="muted" style={{ fontSize: 11 }}>{it.slug}</code></td>
                        <td>
                          <select className="select" value={it.domain} disabled={capBusy === it.type + ':' + it.slug}
                            onChange={(e) => assignFn(it, { domain: e.target.value })}
                            {...nac('system.cap.domain.' + it.type + '.' + it.slug, 'field')}>
                            {(capMap?.domains || []).map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}
                            <option value="all">{t('Todos')}</option>
                          </select>
                        </td>
                        <td>
                          <select className="select" value={it.module || ''} disabled={capBusy === it.type + ':' + it.slug}
                            onChange={(e) => assignFn(it, { module: e.target.value || null })}
                            {...nac('system.cap.module.' + it.type + '.' + it.slug, 'field')}>
                            <option value="">{t('Todos')}</option>
                            {(capMap?.modules || []).map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
                          </select>
                        </td>
                        <td>
                          {it.assigned ? (
                            <button className="btn-ghost" disabled={capBusy === it.type + ':' + it.slug} onClick={() => resetAssignFn(it)}
                              {...nac('system.cap.reset.' + it.type + '.' + it.slug, 'action', 'reset')}>{t('Reset')}</button>
                          ) : <span className="muted" style={{ fontSize: 11 }}>{t('por defecto')}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })}
          {capMap?.updated_at ? <div className="muted" style={{ fontSize: 11 }}>{t('Ultimo cambio:')} {String(capMap.updated_at).slice(0, 19).replace('T', ' ')}{capMap.updated_by ? ' ' + t('por') + ' ' + capMap.updated_by : ''}.</div> : null}
        </div>
      )}

      {tab === 'terminologia' && (
        <div className="card" {...nac('system.vocabulary', 'region')}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <b>{t('Terminologia')}</b>
            <button className="btn-ghost" onClick={loadVocabulary} {...nac('system.vocabulary.refresh', 'action', 'reload')}>{t('Refrescar')}</button>
          </div>
          <div className="muted" style={{ fontSize: 12, margin: '6px 0 10px' }}>
            {t('Renombra los terminos de negocio que cambian de sentido segun el rubro (ej: en salud, "Cliente" se dice "Afiliado" o "Paciente"). El cambio se aplica en toda la consola y la app movil. Dejar los campos vacios restaura el nombre por defecto.')}
          </div>
          {(vocab?.terms || []).map((g) => (
            <div key={g.group} style={{ marginBottom: 14 }} {...nac('system.vocabulary.' + g.group, 'region')}>
              <div style={{ fontWeight: 600, fontSize: 13 }}>{g.label}</div>
              <div className="muted" style={{ fontSize: 12, margin: '2px 0 8px' }}>{g.hint}</div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                <div className="field" style={{ minWidth: 200 }}>
                  <label className="field-label">{t('Singular')}</label>
                  <input className="input" value={vocabForm[g.group]?.singular || ''} placeholder={g.keys[0]}
                    onChange={(e) => setVocabField(g.group, 'singular', e.target.value)}
                    {...nac('system.vocabulary.singular.' + g.group, 'field')} />
                </div>
                <div className="field" style={{ minWidth: 200 }}>
                  <label className="field-label">{t('Plural')}</label>
                  <input className="input" value={vocabForm[g.group]?.plural || ''} placeholder={g.keys[1]}
                    onChange={(e) => setVocabField(g.group, 'plural', e.target.value)}
                    {...nac('system.vocabulary.plural.' + g.group, 'field')} />
                </div>
                <button className="btn-primary" disabled={vocabBusy === g.group} onClick={() => saveVocabGroup(g)}
                  {...nac('system.vocabulary.save.' + g.group, 'action', 'submit', { state: vocabBusy === g.group ? 'disabled' : null })}>
                  {t('Guardar')}
                </button>
              </div>
            </div>
          ))}
          {!vocab ? <div className="muted">{t('Cargando terminologia...')}</div> : null}
          {vocab?.updated_at ? <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>{t('Ultimo cambio:')} {String(vocab.updated_at).slice(0, 19).replace('T', ' ')}{vocab.updated_by ? ' ' + t('por') + ' ' + vocab.updated_by : ''}.</div> : null}
        </div>
      )}

      {tab === 'roles' && <Roles />}
      {tab === 'usuarios' && <Usuarios />}
      {tab === 'claves' && <Claves />}
      {tab === 'marca' && <Marca />}

      {tab === 'circuitos' && <ReadOnlyCatalog kind="kawa" />}
      {tab === 'automatizaciones' && <ReadOnlyCatalog kind="sazanami" />}
      {tab === 'acciones' && <ReadOnlyCatalog kind="action" />}

      {tab === 'depuraciones' && (
        <div className="card" {...nac('system.debug', 'region')}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <b>{t('Depuraciones')}</b>
            <button className="btn-ghost" onClick={loadDebug} {...nac('system.debug.refresh', 'action', 'reload')}>{t('Refrescar')}</button>
          </div>
          <div className="muted" style={{ fontSize: 12, margin: '6px 0 10px' }}>
            {t('Cada canal prende traza detallada de un subsistema puntual, SIN subir el nivel global. Nace todo apagado (inerte). Lo que capture aparece abajo en los logs (filtra nivel')} <code>debug</code> {t('o busca')} <code>dbg:</code>{t(').')}
          </div>
          <table className="table">
            <thead><tr><th>{t('Canal')}</th><th>{t('Que traza')}</th><th style={{ width: 90 }}>{t('Estado')}</th></tr></thead>
            <tbody>
              {(debug?.channels || []).map((c) => (
                <tr key={c.key} {...nac('system.debug.' + c.key, 'value', null, { state: c.enabled ? 'on' : 'off' })}>
                  <td style={{ fontWeight: 500 }}>{c.label}</td>
                  <td className="muted" style={{ fontSize: 12 }}>{c.desc}</td>
                  <td>
                    <button
                      className={c.enabled ? 'btn-primary' : 'btn-ghost'}
                      disabled={debugBusy === c.key}
                      onClick={() => toggleDebug(c.key, !c.enabled)}
                      {...nac('system.debug.toggle.' + c.key, 'action', 'submit', { state: debugBusy === c.key ? 'disabled' : (c.enabled ? 'on' : 'off') })}
                    >
                      {c.enabled ? t('Activada') : t('Apagada')}
                    </button>
                  </td>
                </tr>
              ))}
              {debug && !debug.channels?.length ? <tr><td colSpan="3" className="muted">{t('Sin canales.')}</td></tr> : null}
              {!debug ? <tr><td colSpan="3" className="muted">{t('Cargando canales...')}</td></tr> : null}
            </tbody>
          </table>
          {debug?.updated_at ? <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>{t('Ultimo cambio:')} {String(debug.updated_at).slice(0, 19).replace('T', ' ')}{debug.updated_by ? ' ' + t('por') + ' ' + debug.updated_by : ''}.</div> : null}
        </div>
      )}

      {tab === 'logs' && (
        <div className="card" {...nac('system.logs', 'region')}>
          <b>{t('Logs del sistema')}</b>
          <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>{t('Traza de ejecucion (los mas recientes primero). Buscador + tail. El nivel de detalle se configura en Traza.')}</div>
          <form className="form-row" onSubmit={(e) => { e.preventDefault(); loadLogs(); }} {...nac('system.logs.form', 'region', 'submit')}>
            <div className="field" style={{ flex: 1 }}>
              <label className="field-label">{t('Buscar')}</label>
              <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('kind, nivel, corrida, texto...')} {...nac('system.logs.search', 'field', 'search')} />
            </div>
            <div className="field">
              <label className="field-label">{t('Nivel')}</label>
              <select className="select" value={level} onChange={(e) => setLevel(e.target.value)} {...nac('system.logs.level', 'field')}>
                <option value="">{t('todos')}</option>
                <option value="error">error</option>
                <option value="info">info</option>
                <option value="debug">debug</option>
                <option value="trace">trace</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label">Tail</label>
              <input className="input" style={{ width: 90 }} type="number" min="1" max="1000" value={tail} onChange={(e) => setTail(e.target.value)} {...nac('system.logs.tail', 'field')} />
            </div>
            <button className="btn-primary" type="submit" {...nac('system.logs.apply', 'action', 'submit')}>{t('Aplicar')}</button>
          </form>
          {logs ? <div className="muted" style={{ fontSize: 12, margin: '6px 0' }}>{logs.shown} {t('de')} {logs.total} {t('eventos')}</div> : null}
          <table className="grid">
            <thead><tr><th>{t('Hora')}</th><th>{t('Nivel')}</th><th>{t('Evento')}</th><th>{t('Corrida')}</th><th>{t('Datos')}</th></tr></thead>
            <tbody>
              {logs && logs.rows.length === 0 ? <tr><td colSpan="5" className="muted">{t('Sin eventos que coincidan.')}</td></tr> : null}
              {(logs?.rows || []).map((e) => (
                <tr key={e.id} {...nac('system.log.' + e.id, 'value')}>
                  <td className="muted"><code>{String(e.at || '').slice(0, 19).replace('T', ' ')}</code></td>
                  <td><span className="chip">{e.level}</span></td>
                  <td>{e.kind}</td>
                  <td className="muted">{e.run_id ?? '-'}</td>
                  <td className="muted" style={{ fontSize: 11, maxWidth: 360, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{JSON.stringify(e.data)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'auditoria' && <ConfigAudit />}
      {tab === 'traza' && <Trace />}
    </div>
  );
}

// Vista de SOLO LECTURA de un tipo del catalogo (circuitos / automatizaciones / acciones).
// La EDICION vive en Workflows: aca solo se muestra el estado (fuente unica de verdad).
function ReadOnlyCatalog({ kind }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState(null);
  const meta = {
    kawa: { load: () => api.admin.pipelines(), region: 'system.circuitos', title: t('Circuitos'), empty: t('Sin circuitos.') },
    sazanami: { load: () => api.admin.sazanami(), region: 'system.automatizaciones', title: t('Automatizaciones'), empty: t('Sin automatizaciones.') },
    action: { load: () => api.admin.actions(), region: 'system.acciones', title: t('Acciones'), empty: t('Sin acciones.') },
  }[kind];

  useEffect(() => {
    let alive = true;
    meta.load().then((d) => alive && setRows(Array.isArray(d) ? d : [])).catch((e) => alive && setErr(e.message));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  return (
    <div className="card" {...nac(meta.region, 'region')}>
      <div className="notice">{t('Vista de solo lectura. La edicion de circuitos, automatizaciones y acciones vive en Workflows (una sola fuente de verdad).')}</div>
      {err ? <div className="err-note">{err}</div> : null}
      {!rows ? <div className="muted">{t('Cargando...')}</div> : (
        <table className="table" style={{ marginTop: 8 }}>
          {kind === 'kawa' && (
            <>
              <thead><tr><th>{t('Circuito')}</th><th>{t('Etapas')}</th><th>{t('Tareas')}</th></tr></thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.slug} {...nac('system.ro.kawa.' + p.slug, 'value')}>
                    <td style={{ fontWeight: 500 }}>{p.kanji ? p.kanji + '  ' : ''}{p.name}<div className="muted">{p.slug}</div></td>
                    <td>{(p.stages || []).length}</td>
                    <td>{(p.stages || []).reduce((n, st) => n + (st.tasks?.length || 0), 0)}</td>
                  </tr>
                ))}
                {!rows.length && <tr><td colSpan="3" className="muted">{meta.empty}</td></tr>}
              </tbody>
            </>
          )}
          {kind === 'sazanami' && (
            <>
              <thead><tr><th>{t('Automatizacion')}</th><th>{t('Disparador')}</th><th>{t('Pasos')}</th><th>{t('Estado')}</th></tr></thead>
              <tbody>
                {rows.map((z) => (
                  <tr key={z.slug} {...nac('system.ro.sazanami.' + z.slug, 'value')}>
                    <td style={{ fontWeight: 500 }}>{z.name}<div className="muted">{z.slug}</div></td>
                    <td><span className="chip muted-chip">{z.trigger_type}</span></td>
                    <td>{z.steps}</td>
                    <td><span className={'pill ' + (z.active ? 'on' : 'off')}>{z.active ? t('activo') : t('inactivo')}</span></td>
                  </tr>
                ))}
                {!rows.length && <tr><td colSpan="4" className="muted">{meta.empty}</td></tr>}
              </tbody>
            </>
          )}
          {kind === 'action' && (
            <>
              <thead><tr><th>{t('Accion')}</th><th>{t('Tipo')}</th><th>{t('Estado')}</th></tr></thead>
              <tbody>
                {rows.map((a) => (
                  <tr key={a.slug} {...nac('system.ro.action.' + a.slug, 'value')}>
                    <td style={{ fontWeight: 500 }}>{a.name}<div className="muted">{a.slug}</div></td>
                    <td><span className="chip muted-chip">{a.action_type}</span></td>
                    <td><span className={'pill ' + (a.active ? 'on' : 'off')}>{a.active ? t('activa') : t('inactiva')}</span></td>
                  </tr>
                ))}
                {!rows.length && <tr><td colSpan="3" className="muted">{meta.empty}</td></tr>}
              </tbody>
            </>
          )}
        </table>
      )}
    </div>
  );
}
