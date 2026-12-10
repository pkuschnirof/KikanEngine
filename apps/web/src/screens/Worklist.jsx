import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { loadProfile, isAdmin } from '../profiles.js';
import RecipeEditorPanel from './RecipeEditorPanel.jsx';
import TaskFormPanel from './TaskFormPanel.jsx';
import ReviewPanel from './ReviewPanel.jsx';
import ApprovalContext from './ApprovalContext.jsx';
import { t } from '../i18n/index.js';

// "Mi cola de trabajo": la UNICA cola de ejecucion de steps manuales del perfil, la misma
// que ve el celular (la superficie decide donde se opera). El motor la llena via el plugin
// enqueue_task al materializar cada etapa; aca solo la leemos y cerramos items. Al hacer
// click en un item se abre el FORM EXACTO para ejecutarlo; al dar "Done" el motor valida
// (validate_task) y avanza la corrida. Las aprobaciones se deciden en linea (approve/reject).
//
// Superficie: la consola de escritorio ve toda la cola ('any') y marca los steps de celular
// (escanear/firmar) como "se opera en el celular" -- honesto, sin fingir que se hacen aca.
//
// El ADMINISTRADOR ademas puede ver la cola de TODOS los grupos y usuarios (scope=all):
// una vista de supervision, agrupada por perfil, de solo lectura (no opera el trabajo de
// otro grupo -- eso lo hace cada responsable, respetando el control por oposicion).

const SURFACES = [
  { key: 'any', label: 'Todas' },
  { key: 'desktop', label: 'Escritorio' },
  { key: 'mobile', label: 'Celular' },
];

const KIND_LABEL = { scan: 'Escaneo', sign: 'Firma', approval: 'Aprobacion', form: 'Formulario' };
const SURFACE_LABEL = { desktop: 'Escritorio', mobile: 'Celular', any: 'Cualquiera' };

// Etiqueta legible para un campo requerido del form (fallback: el nombre crudo).
const FIELD_LABEL = {
  code: 'Codigo leido', barcode: 'Codigo de barras', qty: 'Cantidad',
  signer_name: 'Nombre de quien firma', reason: 'Motivo', note: 'Observacion',
};
const fieldLabel = (f) => FIELD_LABEL[f] || f;

export default function Worklist() {
  const me = loadProfile();
  const admin = isAdmin(me);
  // Identidad del actor para el claim: usuario individual si el login lo eligio, si no el perfil.
  const myKey = me?.userId != null ? String(me.userId) : String(me?.slug || '');
  const claimStateOf = (it) => {
    if (it.claimed_by == null) return 'free';
    return String(it.claimed_by) === myKey ? 'mine' : 'other';
  };
  const [scope, setScope] = useState('mine'); // 'mine' | 'all' (all solo admin)
  const [surface, setSurface] = useState('any');
  const [items, setItems] = useState(null);
  const [groups, setGroups] = useState(null); // vista admin (scope=all): grupos por perfil
  const [error, setError] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [values, setValues] = useState({}); // { [itemId]: { [field]: value } }
  const [reason, setReason] = useState({}); // { [itemId]: motivo } (aprobaciones)
  const [busy, setBusy] = useState(null);

  async function reload(sfc = surface, scp = scope) {
    setError(null);
    try {
      if (scp === 'all') {
        const d = await api.worklistAll(sfc);
        setGroups(d.groups || []);
      } else {
        const d = await api.worklist(sfc);
        setItems(d.items || []);
      }
    } catch (e) {
      setItems([]); setGroups([]);
      setError(e.offline ? t('El motor no responde. Reintenta en unos segundos.') : (e.body?.error?.why || e.message || t('No se pudo cargar la cola')));
    }
  }

  useEffect(() => { reload(surface, scope); setOpenId(null);   }, [surface, scope]);

  function setField(itemId, field, v) {
    setValues((s) => ({ ...s, [itemId]: { ...(s[itemId] || {}), [field]: v } }));
  }

  // Cierra un step (origin='task'): manda el result al motor, que valida y avanza.
  async function complete(item) {
    return completeWith(item, values[item.id] || {});
  }

  // Cierra un step con un payload arbitrario (el que produjo la pantalla de ejecucion exacta,
  // ej: la formula editada del editor de recetas). El motor valida (validator de la tarea),
  // mezcla el result en el contexto de la corrida y avanza autonomamente al proximo step.
  async function completeWith(item, payload) {
    setBusy(item.id);
    setError(null);
    try {
      await api.completeWorkItem(item.id, payload || {});
      setOpenId(null);
      setValues((s) => { const n = { ...s }; delete n[item.id]; return n; });
      await reload();
    } catch (e) {
      setError(e.body?.error?.why || e.message || t('No se pudo completar el step'));
    } finally {
      setBusy(null);
    }
  }

  // Abrir un item = INSTANCIAR su ejecucion. Al hacer click en una tarea libre de mi perfil
  // la TOMO (claim) y abro el form EXACTO listo para ejecutar -- un solo gesto, sin el paso
  // intermedio de "Tomar tarea". Las aprobaciones se abren para decidir (no se toman); una
  // tarea tomada por otro se muestra bloqueada. Segundo click sobre la misma cierra el panel.
  async function openItem(item) {
    if (openId === item.id) { setOpenId(null); return; }
    const isApproval = item.origin === 'approval' || item.kind === 'approval';
    if (!isApproval && claimStateOf(item) === 'free') {
      await claim(item); // toma + abre + recarga; si otro la tomo primero, avisa y no la abre
      return;
    }
    setOpenId(item.id);
  }

  // Tomar (adjudicar) una tarea: el primero que la toma manda. Si otro la tomo primero,
  // el server responde 409 y refrescamos para que se vea tomada.
  async function claim(item) {
    setBusy(item.id);
    setError(null);
    try {
      await api.claimWorkItem(item.id);
      setOpenId(item.id);
      await reload();
    } catch (e) {
      setError(e.body?.error?.why || e.message || t('No se pudo tomar la tarea'));
      await reload();
    } finally {
      setBusy(null);
    }
  }

  // Liberar una tarea tomada (devolverla al pool para que la agarre otro del perfil).
  async function release(item) {
    setBusy(item.id);
    setError(null);
    try {
      await api.releaseWorkItem(item.id);
      setOpenId(null);
      await reload();
    } catch (e) {
      setError(e.body?.error?.why || e.message || t('No se pudo liberar la tarea'));
    } finally {
      setBusy(null);
    }
  }

  // Decide una aprobacion en linea (approve/reject): avanza o pone en espera la corrida.
  async function decide(item, decision) {
    setBusy(item.id);
    setError(null);
    try {
      await api.decideApproval(item.id, decision, reason[item.id] || null);
      setOpenId(null);
      setReason((r) => { const n = { ...r }; delete n[item.id]; return n; });
      await reload();
    } catch (e) {
      setError(e.body?.error?.why || e.message || t('No se pudo registrar la decision'));
    } finally {
      setBusy(null);
    }
  }

  // Panel de EJECUCION de un item, renderizado dentro de un MODAL (foco pleno, sin distraccion
  // del fondo). Contiene el form exacto segun el tipo: aprobacion / bloqueo / editor de receta /
  // form tipado / campos requeridos. Conserva las mismas anclas NAC-3 que la version inline.
  function renderExecPanel(it) {
    const isApproval = it.origin === 'approval' || it.kind === 'approval';
    const onPhone = it.surface === 'mobile';
    const required = (it.form && it.form.required_fields) || [];
    const cs = isApproval ? null : claimStateOf(it);
    return (
      <div {...nac('worklist.exec.' + it.id, 'region')}>
        {isApproval ? (
          <>
            {/* Info de decision que arma el plugin de vista (approval_view) de la tarea:
                el que aprueba ve lo necesario (ej receta: vigente vs propuesta + motivo). */}
            <ApprovalContext approvalId={it.id} />
            <div className="muted" style={{ margin: '12px 0 8px' }}>{t('Decidi esta solicitud: aprobar avanza el circuito, rechazar lo deja en espera.')}</div>
            <input
              className="input"
              placeholder={t('Motivo (opcional)')}
              value={reason[it.id] || ''}
              onChange={(e) => setReason((r) => ({ ...r, [it.id]: e.target.value }))}
              style={{ marginBottom: 8 }}
              {...nac('worklist.reason.' + it.id, 'field')}
            />
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn-primary" disabled={busy === it.id} onClick={() => decide(it, 'approve')} {...nac('worklist.approve.' + it.id, 'action', 'submit', { state: busy === it.id ? 'disabled' : null })}>{t('Aprobar')}</button>
              <button className="btn-ghost" disabled={busy === it.id} onClick={() => decide(it, 'reject')} {...nac('worklist.reject.' + it.id, 'action', 'submit', { state: busy === it.id ? 'disabled' : null })}>{t('Rechazar')}</button>
            </div>
          </>
        ) : cs === 'other' ? (
          <div className="muted" {...nac('worklist.locked.' + it.id, 'value')}>
            {t('La tomo')} <strong>{it.claimed_by_label || t('otro usuario')}</strong>{t('. El primero que la toma manda: solo esa persona puede completarla. Si la libera, vas a poder tomarla.')}
          </div>
        ) : (
          <>
            {onPhone && (
              <div className="muted" style={{ marginBottom: 8 }}>
                {t('Este paso se opera en el celular (lectura de codigo / firma). Podes cargarlo a mano aca si no tenes el telefono a mano.')}
              </div>
            )}
            {cs === 'free' ? (
              <div style={{ marginBottom: 10 }}>
                <div className="muted" style={{ marginBottom: 8 }}>{t('Esta tarea esta disponible para tu perfil. Tomala para ejecutarla (queda adjudicada a vos).')}</div>
                <button className="btn-primary" disabled={busy === it.id} onClick={() => claim(it)} {...nac('worklist.claim.' + it.id, 'action', 'submit', { state: busy === it.id ? 'disabled' : null })}>
                  {busy === it.id ? t('Tomando...') : t('Tomar tarea')}
                </button>
              </div>
            ) : (it.form && it.form.exec_view === 'recipe_editor') ? (
              <>
                <RecipeEditorPanel runId={it.run_id} busy={busy === it.id} onSubmit={(payload) => completeWith(it, payload)} />
                <div style={{ marginTop: 10 }}>
                  <button className="btn-ghost" disabled={busy === it.id} onClick={() => release(it)} {...nac('worklist.release.' + it.id, 'action', 'dismiss', { state: busy === it.id ? 'disabled' : null })}>
                    {t('Liberar')}
                  </button>
                </div>
              </>
            ) : (it.form && it.form.exec_view === 'review') ? (
              <ReviewPanel item={it} busy={busy === it.id} onSubmit={(payload) => completeWith(it, payload)} onRelease={() => release(it)} />
            ) : (it.form && Array.isArray(it.form.fields) && it.form.fields.length > 0) ? (
              <TaskFormPanel item={it} busy={busy === it.id} onSubmit={(payload) => completeWith(it, payload)} onRelease={() => release(it)} />
            ) : (
              <>
                {required.length > 0 ? (
                  required.map((f) => (
                    <label key={f} style={{ display: 'block', marginBottom: 8 }}>
                      <span className="muted" style={{ fontSize: 'var(--fs-xs)', display: 'block', marginBottom: 2 }}>{fieldLabel(f)}</span>
                      <input
                        className="input"
                        value={(values[it.id] && values[it.id][f]) || ''}
                        onChange={(e) => setField(it.id, f, e.target.value)}
                        {...nac('worklist.field.' + it.id + '.' + f, 'field')}
                      />
                    </label>
                  ))
                ) : (
                  <div className="muted" style={{ marginBottom: 8 }}>{t('Este step no requiere datos. Marcalo hecho para avanzar.')}</div>
                )}
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="btn-primary" disabled={busy === it.id} onClick={() => complete(it)} {...nac('worklist.complete.' + it.id, 'action', 'submit', { state: busy === it.id ? 'disabled' : null })}>
                    {busy === it.id ? t('Guardando...') : t('Marcar hecho')}
                  </button>
                  <button className="btn-ghost" disabled={busy === it.id} onClick={() => release(it)} {...nac('worklist.release.' + it.id, 'action', 'dismiss', { state: busy === it.id ? 'disabled' : null })}>
                    {t('Liberar')}
                  </button>
                </div>
              </>
            )}
          </>
        )}
      </div>
    );
  }

  // Item abierto (para el modal de ejecucion). Funciona en mi cola Y en la vista 'all' del
  // administrador: aca los items viven dentro de los grupos, asi que se aplanan para buscarlo.
  const allGroupItems = (groups || []).flatMap((g) => g.items || []);
  const openItemObj = (scope === 'all' ? allGroupItems : (items || [])).find((x) => x.id === openId) || null;

  return (
    <div {...nac('view.worklist', 'region')}>
      <div className="page-head">
        <h2>{scope === 'all' ? t('Cola de trabajo (todos los grupos)') : t('Mi cola de trabajo')}</h2>
        <div className="sub">
          {scope === 'all'
            ? t('Supervision: los steps pendientes de todos los grupos y usuarios. Cada responsable opera lo suyo (control por oposicion); aca es solo lectura.')
            : t('Los steps que el motor tiene pendientes para tu perfil. Es la misma cola que ves en el celular; hace click en un item para ejecutarlo.')}
        </div>
      </div>

      {admin && (
        <div style={{ display: 'flex', gap: 8, marginBottom: 10 }} {...nac('worklist.scope', 'region')}>
          <button
            className={'wl-chip' + (scope === 'mine' ? ' sel' : '')}
            onClick={() => { setScope('mine'); }}
            {...nac('worklist.scope.mine', 'action', 'toggle', { state: scope === 'mine' ? 'selected' : null })}
          >{t('Mi cola')}</button>
          <button
            className={'wl-chip' + (scope === 'all' ? ' sel' : '')}
            onClick={() => { setScope('all'); }}
            {...nac('worklist.scope.all', 'action', 'toggle', { state: scope === 'all' ? 'selected' : null })}
          >{t('Todas las colas')}</button>
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, marginBottom: 14 }} {...nac('worklist.surface', 'region')}>
        {SURFACES.map((s) => (
          <button
            key={s.key}
            className={'wl-chip' + (surface === s.key ? ' sel' : '')}
            onClick={() => { setOpenId(null); setSurface(s.key); }}
            {...nac('worklist.surface.' + s.key, 'action', 'toggle', { state: surface === s.key ? 'selected' : null })}
          >
            {t(s.label)}
          </button>
        ))}
        <span className="spacer" style={{ flex: 1 }} />
        <button className="btn-ghost" onClick={() => reload()} {...nac('worklist.refresh', 'action', 'search')}>{t('Refrescar')}</button>
      </div>

      {error && <div className="err-note" onClick={() => setError(null)}>{error}</div>}

      {scope === 'all' ? (
        groups === null && !error ? (
          <div className="muted">{t('Cargando la cola de todos los grupos...')}</div>
        ) : groups && groups.length === 0 ? (
          <div className="muted" {...nac('worklist.all.empty', 'region')}>{t('No hay steps pendientes en ningun grupo.')}</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {(groups || []).map((g) => (
              <div key={g.profile || 'sin_asignar'} className="card" style={{ border: '1px solid var(--line, #333)', borderRadius: 8, padding: 12 }} {...nac('worklist.group.' + (g.profile || 'sin_asignar'), 'region')}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600 }}>{g.profile_name}</div>
                    <div className="muted" style={{ fontSize: 'var(--fs-xs)' }}>
                      {g.users && g.users.length ? t('Usuarios: {list}', { list: g.users.map((u) => u.full_name || u.username).join(', ') }) : t('Sin usuarios asignados')}
                    </div>
                  </div>
                  <span className="chip">{g.count === 1 ? t('{n} pendiente', { n: g.count }) : t('{n} pendientes', { n: g.count })}</span>
                </div>
                {(g.items || []).length === 0 ? (
                  <div className="muted" style={{ fontSize: 'var(--fs-xs)' }}>{t('Sin steps pendientes.')}</div>
                ) : (
                  <ul className="task-list" style={{ margin: 0 }}>
                    {(g.items || []).map((it) => (
                      <li key={it.id} {...nac('worklist.groupitem.' + it.id, 'region')}>
                        <span className="chip muted-chip">{t(KIND_LABEL[it.kind] || it.kind)}</span>
                        <span className="task-name" style={{ flex: 1 }}>{it.title || it.task_key}</span>
                        <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>{it.pipeline_name} - {it.stage_name} - {t('corrida')} {it.run_id}</span>
                        {it.assigned_user != null && <span className="chip" {...nac('worklist.groupassigned.' + it.id, 'value')}>{t('Reservada:')} {it.assigned_user_label || t('usuario')}</span>}
                        {it.claimed_by != null && <span className="chip" {...nac('worklist.groupclaim.' + it.id, 'value')}>{t('Tomada:')} {it.claimed_by_label || t('usuario')}</span>}
                        <span className="chip muted-chip">{t(SURFACE_LABEL[it.surface] || it.surface)}</span>
                        {/* El administrador ejecuta CUALQUIER tarea de CUALQUIER perfil desde aca
                            (super-rol transversal; el candado por oposicion vive en el server y lo
                            deja pasar). Una tarea ya tomada por otro se muestra sin boton. */}
                        {(() => {
                          const isApproval = it.origin === 'approval' || it.kind === 'approval';
                          const cs = isApproval ? null : claimStateOf(it);
                          if (cs === 'other') return null;
                          return (
                            <button
                              className="btn-primary sm"
                              disabled={busy === it.id}
                              onClick={(e) => { e.stopPropagation(); openItem(it); }}
                              title={isApproval ? t('Abrir para decidir') : t('Tomar y ejecutar esta tarea')}
                              {...nac('worklist.groupexec.' + it.id, 'action', 'open', { state: busy === it.id ? 'disabled' : (openId === it.id ? 'selected' : null), target: 'worklist.exec.' + it.id })}
                            >
                              {busy === it.id ? '...' : (isApproval ? t('Revisar') : t('Ejecutar'))}
                            </button>
                          );
                        })()}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        )
      ) : items === null && !error ? (
        <div className="muted">{t('Cargando tu cola...')}</div>
      ) : items && items.length === 0 ? (
        <div className="muted" {...nac('worklist.empty', 'region')}>{t('No tenes steps pendientes en esta vista.')}</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {(items || []).map((it) => {
            const isOpen = openId === it.id;
            const isApproval = it.origin === 'approval' || it.kind === 'approval';
            const cs = isApproval ? null : claimStateOf(it); // 'free' | 'mine' | 'other'
            return (
              <div key={it.id} className="card" style={{ border: '1px solid var(--line, #333)', borderRadius: 8, padding: 12 }} {...nac('worklist.item.' + it.id, 'region')}>
                <div
                  style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}
                  onClick={() => openItem(it)}
                  {...nac('worklist.open.' + it.id, 'action', 'open', { state: isOpen ? 'selected' : null, target: 'worklist.exec.' + it.id })}
                >
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 500 }}>{it.title || it.task_key}</div>
                    <div className="muted" style={{ fontSize: 'var(--fs-xs)' }}>
                      {it.pipeline_name} - {it.stage_name} - {t('corrida')} {it.run_id}
                    </div>
                  </div>
                  <span className="chip muted-chip">{t(KIND_LABEL[it.kind] || it.kind)}</span>
                  <span className="chip muted-chip">{t(SURFACE_LABEL[it.surface] || it.surface)}</span>
                  {it.assigned_user != null && <span className="chip" {...nac('worklist.assigned.' + it.id, 'value')}>{String(it.assigned_user) === myKey ? t('Reservada a vos') : t('Reservada: {who}', { who: it.assigned_user_label || t('usuario') })}</span>}
                  {cs === 'mine' && <span className="chip" {...nac('worklist.claim.mine.' + it.id, 'value')}>{t('Tomada por vos')}</span>}
                  {cs === 'other' && <span className="chip muted-chip" {...nac('worklist.claim.other.' + it.id, 'value')}>{t('Tomada:')} {it.claimed_by_label || t('otro')}</span>}
                  {cs !== 'other' && (
                    <button
                      className="btn-primary sm"
                      disabled={busy === it.id}
                      onClick={(e) => { e.stopPropagation(); if (openId !== it.id) openItem(it); }}
                      title={isApproval ? t('Abrir para decidir') : t('Tomar y ejecutar esta tarea')}
                      {...nac('worklist.exec_btn.' + it.id, 'action', 'open', { state: busy === it.id ? 'disabled' : (isOpen ? 'selected' : null), target: 'worklist.exec.' + it.id })}
                    >
                      {busy === it.id ? '...' : (isApproval ? t('Revisar') : (isOpen ? t('Abierta') : t('Ejecutar')))}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {openItemObj && (
        <div className="modal-backdrop" onClick={() => setOpenId(null)} {...nac('worklist.modal_backdrop', 'region')}>
          <div className="modal" onClick={(e) => e.stopPropagation()} {...nac('worklist.modal', 'region')}>
            <div className="kanban-head" style={{ marginBottom: 10 }}>
              <div className="section-title" style={{ margin: 0 }}>{openItemObj.title || openItemObj.task_key}</div>
              <button className="logout" onClick={() => setOpenId(null)} {...nac('worklist.modal_close', 'action', 'dismiss')}>{t('Cerrar')}</button>
            </div>
            <div className="muted" style={{ marginBottom: 12, fontSize: 'var(--fs-xs)' }}>
              {openItemObj.pipeline_name} - {openItemObj.stage_name} - {t('corrida')} {openItemObj.run_id}
            </div>
            {renderExecPanel(openItemObj)}
          </div>
        </div>
      )}
    </div>
  );
}
