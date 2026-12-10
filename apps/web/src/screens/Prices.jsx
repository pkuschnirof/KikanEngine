import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';

// Listas de precio MULTIVERSION (datos maestros). Lectura autenticada; el ABM (crear lista,
// versiones, editar items, publicar) exige permiso abm.* / administrador -- la regla vive en
// el server: si el perfil no puede, el boton falla con el ForgeError del backend (honesto).
//
// Modelo: una LISTA (minorista/mayorista/canal) evoluciona por VERSIONES. Una version draft es
// editable; publicar la vuelve INMUTABLE y en VENTANA (supersede a la abierta anterior). El precio
// es por producto Y presentacion (presentacion vacia = precio base del producto).

const slugify = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

function Err({ e }) {
  if (!e) return null;
  return <div className="err-note" style={{ marginBottom: 10 }}>{e.body?.error?.why || e.body?.error?.what || e.message}</div>;
}

export default function Prices() {
  const [lists, setLists] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [sel, setSel] = useState(null); // lista seleccionada
  const [creating, setCreating] = useState(false);
  const [nl, setNl] = useState({ name: '', code: '', slugTouched: false, currency: 'ARS' });

  async function reload() {
    setLoading(true);
    try { setLists(await api.priceLists()); setErr(null); }
    catch (e) { setErr(e); }
    finally { setLoading(false); }
  }
  useEffect(() => { reload(); }, []);

  async function createList(e) {
    e.preventDefault();
    setErr(null);
    try {
      const row = await api.createPriceList({ code: nl.code || slugify(nl.name), name: nl.name, currency: nl.currency });
      setCreating(false);
      setNl({ name: '', code: '', slugTouched: false, currency: 'ARS' });
      await reload();
      setSel(row);
    } catch (e2) { setErr(e2); }
  }

  if (sel) return <ListDetail list={sel} onBack={() => { setSel(null); reload(); }} />;

  return (
    <div {...nac('view.precios', 'region')}>
      <div className="notice">{t('Listas de precio multiversion. El precio es por producto y presentacion; cada lista evoluciona por versiones con ventana de vigencia. Publicar una version la vuelve inmutable (el precio de una transaccion pasada no cambia).')}</div>
      <Err e={err} />
      <div style={{ margin: '12px 0' }}>
        {!creating && <button className="btn-primary" onClick={() => setCreating(true)} {...nac('precios.list_new', 'action', 'open')}>{t('＋ Nueva lista')}</button>}
      </div>
      {creating && (
        <form className="card" onSubmit={createList} style={{ marginBottom: 12 }} {...nac('precios.list_new_form', 'region', 'submit')}>
          <div className="form-row">
            <div className="field"><label className="field-label">{t('Nombre')}</label>
              <input className="input" autoFocus value={nl.name} placeholder={t('ej: Mayorista')}
                onChange={(e) => setNl((v) => ({ ...v, name: e.target.value, code: v.slugTouched ? v.code : slugify(e.target.value) }))}
                {...nac('precios.list_new_name', 'field')} /></div>
            <div className="field"><label className="field-label">{t('Codigo')}</label>
              <input className="input" value={nl.code} placeholder="mayorista"
                onChange={(e) => setNl({ ...nl, code: e.target.value, slugTouched: true })} {...nac('precios.list_new_code', 'field')} /></div>
            <div className="field"><label className="field-label">{t('Moneda')}</label>
              <input className="input" value={nl.currency} style={{ width: 90 }}
                onChange={(e) => setNl({ ...nl, currency: e.target.value })} {...nac('precios.list_new_currency', 'field')} /></div>
          </div>
          <div style={{ marginTop: 10 }}>
            <button className="btn-primary" type="submit" disabled={!nl.name.trim()} {...nac('precios.list_new_submit', 'action', 'submit')}>{t('Crear lista')}</button>
            <button className="btn-ghost" type="button" onClick={() => setCreating(false)} style={{ marginLeft: 6 }} {...nac('precios.list_new_cancel', 'action', 'dismiss')}>{t('Cancelar')}</button>
          </div>
        </form>
      )}
      {loading ? <div className="muted">{t('Cargando...')}</div> : (
        <table className="table">
          <thead><tr><th>{t('Codigo')}</th><th>{t('Nombre')}</th><th>{t('Moneda')}</th><th>{t('Versiones')}</th><th>{t('Publicadas')}</th><th>{t('Vigente')}</th><th></th></tr></thead>
          <tbody>
            {lists.map((l) => (
              <tr key={l.id} {...nac('precios.list_row.' + l.code, 'value')}>
                <td><span className="chip">{l.code}</span></td>
                <td>{l.name}</td>
                <td>{l.currency}</td>
                <td>{l.versions}</td>
                <td>{l.published}</td>
                <td>{l.current_version != null ? 'v' + l.current_version : <span className="muted">-</span>}</td>
                <td><button className="btn-primary" onClick={() => setSel(l)} {...nac('precios.list_open.' + l.code, 'action', 'open')}>{t('Abrir')}</button></td>
              </tr>
            ))}
            {!lists.length && <tr><td colSpan={7} className="muted">{t('No hay listas de precio. Crea la primera.')}</td></tr>}
          </tbody>
        </table>
      )}
    </div>
  );
}

function ListDetail({ list, onBack }) {
  const [versions, setVersions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [editing, setEditing] = useState(null); // version en edicion (draft)

  async function reload() {
    setLoading(true);
    try { setVersions(await api.priceVersions(list.id)); setErr(null); }
    catch (e) { setErr(e); }
    finally { setLoading(false); }
  }
  useEffect(() => { reload(); }, [list.id]);

  async function newVersion() {
    setErr(null);
    try {
      const ver = await api.createPriceVersion(list.id, {});
      await reload();
      setEditing(ver);
    } catch (e) { setErr(e); }
  }
  async function publish(v) {
    setErr(null);
    try { await api.publishPriceVersion(v.id, {}); await reload(); }
    catch (e) { setErr(e); }
  }
  async function archive(v) {
    setErr(null);
    try { await api.archivePriceVersion(v.id); await reload(); }
    catch (e) { setErr(e); }
  }

  if (editing) return <VersionEditor version={editing} listCode={list.code} onBack={() => { setEditing(null); reload(); }} />;

  return (
    <div {...nac('view.precios_lista', 'region')}>
      <button className="btn-ghost" onClick={onBack} {...nac('precios.back', 'action', 'navigate')}>&larr; {t('Listas')}</button>
      <h3 style={{ marginTop: 10 }}>{list.name} <span className="chip">{list.code}</span> <span className="muted">{list.currency}</span></h3>
      <Err e={err} />
      <div style={{ margin: '10px 0' }}>
        <button className="btn-primary" onClick={newVersion} {...nac('precios.version_new', 'action', 'submit')}>{t('＋ Nueva version (draft)')}</button>
      </div>
      {loading ? <div className="muted">{t('Cargando...')}</div> : (
        <table className="table">
          <thead><tr><th>{t('Version')}</th><th>{t('Estado')}</th><th>{t('Vigente desde')}</th><th>{t('Vigente hasta')}</th><th>{t('Precios')}</th><th></th></tr></thead>
          <tbody>
            {versions.map((v) => (
              <tr key={v.id} {...nac('precios.version_row.' + v.version, 'value')}>
                <td>v{v.version}</td>
                <td><span className={'chip ' + (v.status === 'published' ? '' : 'muted-chip')}>{v.status}</span></td>
                <td>{v.effective_from || <span className="muted">-</span>}</td>
                <td>{v.effective_to || (v.status === 'published' ? <span className="muted">{t('abierta')}</span> : '-')}</td>
                <td>{v.items_count}</td>
                <td>
                  {v.status === 'draft' && <>
                    <button className="btn-primary" onClick={() => setEditing(v)} {...nac('precios.version_edit.' + v.version, 'action', 'open')}>{t('Editar')}</button>
                    <button className="btn-primary" onClick={() => publish(v)} disabled={!v.items_count} style={{ marginLeft: 6 }} {...nac('precios.version_publish.' + v.version, 'action', 'submit')}>{t('Publicar')}</button>
                  </>}
                  {v.status !== 'archived' && <button className="btn-ghost" onClick={() => archive(v)} style={{ marginLeft: 6 }} {...nac('precios.version_archive.' + v.version, 'action', 'dismiss')}>{t('Archivar')}</button>}
                </td>
              </tr>
            ))}
            {!versions.length && <tr><td colSpan={6} className="muted">{t('Sin versiones. Crea una version draft para cargar precios.')}</td></tr>}
          </tbody>
        </table>
      )}
    </div>
  );
}

function VersionEditor({ version, listCode, onBack }) {
  const [items, setItems] = useState([]);
  const [products, setProducts] = useState([]);
  const [presByProduct, setPresByProduct] = useState({});
  const [meta, setMeta] = useState({ effective_from: version.effective_from || '', notes: version.notes || '' });
  const [err, setErr] = useState(null);
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [full, prods] = await Promise.all([api.priceVersion(version.id), api.products()]);
        if (!alive) return;
        setItems((full.items || []).map((it) => ({ product_id: it.product_id, presentation_id: it.presentation_id ?? '', unit_price: it.unit_price })));
        setProducts(prods.data || prods || []);
        setLoaded(true);
      } catch (e) { if (alive) setErr(e); }
    })();
    return () => { alive = false; };
  }, [version.id]);

  async function loadPres(pid) {
    if (!pid || presByProduct[pid]) return;
    try { const pr = await api.presentations(pid); setPresByProduct((m) => ({ ...m, [pid]: pr || [] })); }
    catch { setPresByProduct((m) => ({ ...m, [pid]: [] })); }
  }

  const addRow = () => setItems((r) => [...r, { product_id: '', presentation_id: '', unit_price: '' }]);
  const setRow = (i, patch) => setItems((r) => r.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const delRow = (i) => setItems((r) => r.filter((_, k) => k !== i));

  async function save() {
    setSaving(true); setErr(null);
    try {
      const clean = items.filter((it) => it.product_id).map((it) => ({ product_id: Number(it.product_id), presentation_id: it.presentation_id === '' ? null : Number(it.presentation_id), unit_price: Number(it.unit_price) }));
      await api.updatePriceVersion(version.id, { effective_from: meta.effective_from || null, notes: meta.notes || null, items: clean });
      onBack();
    } catch (e) { setErr(e); }
    finally { setSaving(false); }
  }

  return (
    <div {...nac('view.precios_version', 'region')}>
      <button className="btn-ghost" onClick={onBack} {...nac('precios.version_back', 'action', 'navigate')}>&larr; {t('Versiones')}</button>
      <h3 style={{ marginTop: 10 }}>{t('Editar')} v{version.version} <span className="chip">{listCode}</span> <span className="muted">draft</span></h3>
      <Err e={err} />
      <div className="form-row" style={{ marginBottom: 10 }}>
        <div className="field"><label className="field-label">{t('Vigente desde')}</label>
          <input className="input" type="date" value={meta.effective_from || ''} onChange={(e) => setMeta({ ...meta, effective_from: e.target.value })} {...nac('precios.version_from', 'field')} /></div>
        <div className="field" style={{ flex: 1 }}><label className="field-label">{t('Notas')}</label>
          <input className="input" value={meta.notes} onChange={(e) => setMeta({ ...meta, notes: e.target.value })} {...nac('precios.version_notes', 'field')} /></div>
      </div>
      {!loaded ? <div className="muted">{t('Cargando productos...')}</div> : (<>
      <table className="table">
          <thead><tr><th>{t('Producto')}</th><th>{t('Presentacion')}</th><th>{t('Precio')}</th><th></th></tr></thead>
          <tbody>
            {items.map((it, i) => (
              <tr key={i} {...nac('precios.item_row.' + i, 'value')}>
                <td>
                  <select className="select" value={it.product_id} onChange={(e) => { setRow(i, { product_id: e.target.value, presentation_id: '' }); loadPres(e.target.value); }} {...nac('precios.item_product.' + i, 'field')}>
                    <option value="">{t('-- producto --')}</option>
                    {products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.code})</option>)}
                  </select>
                </td>
                <td>
                  <select className="select" value={it.presentation_id} onFocus={() => loadPres(it.product_id)} onChange={(e) => setRow(i, { presentation_id: e.target.value })} {...nac('precios.item_presentation.' + i, 'field')}>
                    <option value="">{t('base (producto)')}</option>
                    {(presByProduct[it.product_id] || []).map((pr) => <option key={pr.id} value={pr.id}>{pr.level_name || pr.name}</option>)}
                  </select>
                </td>
                <td><input className="input" type="number" step="0.01" min="0" style={{ width: 120 }} value={it.unit_price} onChange={(e) => setRow(i, { unit_price: e.target.value })} {...nac('precios.item_price.' + i, 'field')} /></td>
                <td><button className="btn-ghost" onClick={() => delRow(i)} {...nac('precios.item_del.' + i, 'action', 'dismiss')}>{t('Quitar')}</button></td>
              </tr>
            ))}
            {!items.length && <tr><td colSpan={4} className="muted">{t('Sin precios. Agrega una fila.')}</td></tr>}
          </tbody>
        </table>
      <div style={{ marginTop: 10 }}>
        <button className="btn-ghost" onClick={addRow} {...nac('precios.item_add', 'action', 'open')}>{t('＋ Agregar precio')}</button>
        <button className="btn-primary" onClick={save} disabled={saving} style={{ marginLeft: 6 }} {...nac('precios.version_save', 'action', 'submit')}>{saving ? t('Guardando...') : t('Guardar')}</button>
      </div>
      </>)}
    </div>
  );
}
