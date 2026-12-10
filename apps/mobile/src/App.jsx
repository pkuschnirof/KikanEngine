import React, { useCallback, useEffect, useState } from 'react';
import { loadProfile, clearProfile, isAttention } from './profiles.js';
import { api } from './api.js';
import { mockItemsFor } from './mockTasks.js';
import { mobileGate } from './gating.js';
import { nac } from './nac.js';
import { t, useLang, setVocabulary } from './i18n/index.js';
import LanguageSelector from './LanguageSelector.jsx';
import Login from './screens/Login.jsx';
import Tasks from './screens/Tasks.jsx';
import Scan from './screens/Scan.jsx';
import Signature from './screens/Signature.jsx';
import Approve from './screens/Approve.jsx';
import Form from './screens/Form.jsx';
import Confirm from './screens/Confirm.jsx';
import Mesa from './screens/Mesa.jsx';

const NAME_BY_ACTION = {
  scan_barcode: 'Escanear codigo', scan_qr: 'Escanear QR', inventory_count: 'Contar producto',
  capture_signature: 'Firmar', request_approval: 'Aprobar', fill_form: 'Completar', ask_question: 'Responder',
};
const COLOR_BY_KIND = { scan: '#c8a24a', sign: '#c8a24a', approval: '#943020', form: '#5A66E8' };

// Proyecta la cola de trabajo UNIFICADA (misma que la consola de escritorio, surface=mobile)
// a la lista de operaciones del celular. Cada item ya trae su kind (scan/sign/approval/form),
// su form descriptor (required_fields) y el id real que usa el motor para cerrarlo.
function buildItems(worklist) {
  return (worklist.items || []).map((it) => {
    const isApproval = it.origin === 'approval' || it.kind === 'approval';
    const kind = isApproval ? 'approval' : (it.kind || 'form');
    return {
      id: it.id,                                  // work_queue id (task) | approval_requests id
      origin: it.origin || (isApproval ? 'approval' : 'task'),
      // nacKey estable y sin colision entre tablas (work_queue vs approvals comparten ids numericos).
      nacKey: (it.origin || (isApproval ? 'approval' : 'task')) + '_' + String(it.id).replace(/[^a-z0-9_.]+/gi, '_'),
      kind,
      name: it.title || it.task_key || NAME_BY_ACTION[it.action_type] || 'Operacion',
      pipeline: it.pipeline_name, pipelineSlug: it.pipeline_slug || null, stage: it.stage_name,
      actionType: it.action_type || null,
      form: it.form || {},                        // { kind, action_type, required_fields }
      claimed_by: it.claimed_by ?? null,          // adjudicacion: identidad de quien la tomo
      claimed_by_label: it.claimed_by_label || null,
      color: COLOR_BY_KIND[kind] || COLOR_BY_KIND.form,
    };
  });
}

export default function App() {
  useLang(); // suscribe al idioma activo: cambiarlo re-renderiza todo el arbol (cada t() se re-evalua)
  const [profile, setProfile] = useState(loadProfile());
  const [screen, setScreen] = useState('tasks'); // tasks | scan | sign | approve | form | confirm
  const [items, setItems] = useState([]);
  const [caps, setCaps] = useState(null); // capabilities + dominios: gatea que operaciones se ofrecen
  const [demoMode, setDemoMode] = useState(false);
  const [loading, setLoading] = useState(false);
  const [task, setTask] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const reload = useCallback(() => {
    if (!profile) return;
    setLoading(true);
    api
      .worklist('mobile')
      .then((worklist) => {
        setItems(buildItems(worklist));
        setDemoMode(false);
      })
      .catch((e) => {
        if (e.sessionExpired) { clearProfile(); window.location.reload(); return; }
        // Sin conexion: modo demo con operaciones de ejemplo (no escribe nada real).
        setItems(mockItemsFor(profile.slug));
        setDemoMode(true);
        if (!e.offline) console.error(e);
      })
      .finally(() => setLoading(false));
  }, [profile]);

  useEffect(() => { reload(); }, [reload]);

  // Capabilities + dominios del perfil: gatean que operaciones se OFRECEN en la cola del
  // celular (matriz mobile + dominios). Si falla (API caida), caps queda null => no se gatea
  // (no dejamos al operario sin cola por un fallo de red; el server ya filtro por surface).
  useEffect(() => {
    if (!profile) { setCaps(null); return; }
    let alive = true;
    api.myCapabilities().then((d) => {
      if (!alive) return;
      setCaps(d);
      setVocabulary(d?.vocabulary || {});
    }).catch(() => { if (alive) setCaps(null); });
    return () => { alive = false; };
  }, [profile]);

  // Items VISIBLES en el celular: los de la cola menos los gateados por dominio/matriz mobile.
  const gate = mobileGate(caps);
  const visibleItems = items.filter((it) => gate(it.pipelineSlug));

  function logout() {
    clearProfile();
    setProfile(null);
    setItems([]);
    setCaps(null);
    setScreen('tasks');
    setTask(null);
    setResult(null);
    setError('');
  }

  // Identidad del actor para el claim (usuario individual si el login lo eligio, si no el perfil).
  const myKey = profile ? (profile.userId != null ? String(profile.userId) : String(profile.slug)) : '';

  // Abrir una operacion: primero la TOMA (claim). Si otro usuario del perfil la tomo antes,
  // el server responde 409 y no se abre -> "el primero que la toma manda". Las aprobaciones
  // no se toman; en modo demo tampoco (no hay item real que lockear).
  async function openTask(t) {
    setError('');
    if (t.origin === 'task' && !demoMode) {
      const mine = t.claimed_by != null && String(t.claimed_by) === myKey;
      if (!mine) {
        try {
          await api.claimWorkItem(t.id);
        } catch (e) {
          if (e.status === 409) {
            setError(e.body?.error?.why || t('Otro ya tomo esta tarea.'));
            reload();
            return;
          }
          if (!e.offline) { setError(e.body?.error?.why || e.message); return; }
          // sin conexion: se cae a modo demo en el proximo reload; no bloquea abrir.
        }
      }
    }
    setTask(t);
    if (t.kind === 'scan') setScreen('scan');
    else if (t.kind === 'sign') setScreen('sign');
    else if (t.kind === 'approval') setScreen('approve');
    else setScreen('form'); // form generico: rinde el form EXACTO (required_fields) del step
  }

  // Cancelar una operacion tomada: la LIBERA (vuelve al pool para otro del perfil) y vuelve.
  async function cancelTask() {
    if (task && task.origin === 'task' && !demoMode) {
      try { await api.releaseWorkItem(task.id); } catch { /* si falla, queda tomada; no bloquea */ }
    }
    backToTasks();
  }

  // Cierra un step de la cola unificada (scan/sign/form) contra el motor, que valida
  // (validate_task) y avanza la corrida. En demo o sin item real: solo muestra la captura.
  async function completeWork(captured) {
    if (demoMode || task?.origin !== 'task') {
      setResult({ ...captured, task, demo: true });
      setScreen('confirm');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.completeWorkItem(task.id, captured.payload || {}, api.idemKey());
      setResult({ ...captured, task, demo: false });
      setScreen('confirm');
    } catch (e) {
      setError(e.offline ? t('Sin conexion: se reintenta al volver la red.') : (e.body?.error?.why || e.message));
    } finally {
      setBusy(false);
    }
  }

  // Decision del Gerente sobre una aprobacion (item origin='approval' de la misma cola).
  async function submitApproval(decision, reason) {
    if (demoMode || task?.origin !== 'approval') {
      setResult({ type: 'approval', task, decision, demo: true });
      setScreen('confirm');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.decideApproval(task.id, decision, reason || null);
      setResult({ type: 'approval', task, decision, demo: false });
      setScreen('confirm');
    } catch (e) {
      setError(e.offline ? t('Sin conexion: no se registro la decision.') : (e.body?.error?.why || e.message));
    } finally {
      setBusy(false);
    }
  }

  function backToTasks() {
    setTask(null);
    setResult(null);
    setError('');
    setScreen('tasks');
    reload();
  }

  // Payload del escaneo -> motor. Ademas del codigo, fija el PRODUCTO y la CANTIDAD base que
  // el operario confirmo (barrido codigo->producto): asi las acciones automaticas que siguen
  // (receive_goods, transfer) trabajan con producto y cantidad reales, no con texto suelto.
  function onScanResult(r) {
    const payload = { code: r.code, source: r.source };
    if (r.resolved?.product && r.qty != null) {
      payload.product_id = r.resolved.product.id;
      payload.product_code = r.resolved.product.code;
      payload.units_scanned = r.units;
      payload.base_units_per_scan = r.resolved.base_units_per_scan;
      payload.qty = r.qty;
    }
    completeWork({ type: 'scan', code: r.code, source: r.source, resolved: r.resolved, resolveError: r.resolveError, units: r.units, qty: r.qty, payload });
  }

  if (!profile) return <Login onDone={setProfile} />;

  return (
    <div className="app" {...nac('view.app', 'region')}>
      <header className="mtop" {...nac('shell.header', 'region')}>
        <img src="/branding/yujin-mark.svg" alt="Yujin Kikan" />
        <div>
          <div className="t-title">Yujin Kikan</div>
          <div className="t-sub">{profile.name}</div>
        </div>
        <span className="t-spacer" />
        <LanguageSelector />
        <button className="link-btn" onClick={logout} {...nac('shell.logout', 'action', 'dismiss')}>{t('Salir')}</button>
      </header>

      {demoMode ? <div className="banner" {...nac('shell.demo_banner', 'value', null, { state: 'error' })}>{t('Modo demo (sin conexion al servidor). Las operaciones no se registran.')}</div> : null}
      {error ? <div className="banner" {...nac('shell.error_banner', 'value', null, { state: 'error' })}>{error}</div> : null}

      <div className="mbody" {...nac('shell.content', 'region')}>
        {screen === 'tasks' ? (
          <Tasks profile={profile} items={visibleItems} loading={loading} myKey={myKey} onOpenTask={openTask} onReload={reload} />
        ) : null}
        {screen === 'scan' ? (
          <Scan task={task} busy={busy}
            onResult={onScanResult}
            onCancel={cancelTask} />
        ) : null}
        {screen === 'sign' ? (
          <Signature task={task} busy={busy}
            onResult={(r) => completeWork({ type: 'sign', dataUrl: r.dataUrl, payload: { signer_name: task?.name || 'firma', signature: true } })}
            onCancel={cancelTask} />
        ) : null}
        {screen === 'approve' ? (
          <Approve task={task} busy={busy} onDecide={submitApproval} onCancel={cancelTask} />
        ) : null}
        {screen === 'form' ? (
          <Form task={task} busy={busy}
            onSubmit={(values) => completeWork({ type: 'form', values, payload: values })}
            onCancel={cancelTask} />
        ) : null}
        {screen === 'confirm' && result ? (
          <Confirm result={result} onDone={backToTasks} />
        ) : null}
        {screen === 'mesa' ? (
          <Mesa />
        ) : null}
      </div>

      <nav className="tabbar" {...nac('shell.nav', 'region')}>
        <button className={'tab' + (screen === 'tasks' ? ' active' : '')} onClick={backToTasks}
          {...nac('nav.operaciones', 'action', 'navigate', { state: screen === 'tasks' ? 'selected' : null })}>
          {t('Operaciones')}
        </button>
        {isAttention(profile) ? (
          <button className={'tab' + (screen === 'mesa' ? ' active' : '')} onClick={() => { setTask(null); setScreen('mesa'); }}
            {...nac('nav.mesa', 'action', 'navigate', { state: screen === 'mesa' ? 'selected' : null })}>
            {t('Mensajes')}
          </button>
        ) : null}
        <button className={'tab' + (screen === 'scan' ? ' active' : '')} onClick={() => task && setScreen('scan')} disabled={!task || task.kind !== 'scan'}
          {...nac('nav.escanear', 'action', 'navigate', { state: (!task || task.kind !== 'scan') ? 'disabled' : (screen === 'scan' ? 'selected' : null) })}>
          {t('Escanear')}
        </button>
        <button className={'tab' + (screen === 'sign' ? ' active' : '')} onClick={() => task && setScreen('sign')} disabled={!task || task.kind !== 'sign'}
          {...nac('nav.firmar', 'action', 'navigate', { state: (!task || task.kind !== 'sign') ? 'disabled' : (screen === 'sign' ? 'selected' : null) })}>
          {t('Firmar')}
        </button>
      </nav>
    </div>
  );
}
