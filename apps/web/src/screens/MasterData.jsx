import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import { t } from '../i18n/index.js';

// ABMs de datos maestros (alta/baja/modificacion). El acceso de escritura lo controla el
// server (permiso abm.*). Una MINITARJETA por tabla del sistema; al abrirla se despliega su
// ABM en un MODAL con buscador textual. Las recetas se ven en Catalogo (su ABM con preview
// de impacto va por el pipeline de cambio de receta); las listas de precio tienen su propia
// pantalla (Precios). Al sumar una tabla maestra nueva, agregala a TABLES: nace como tarjeta.
const TABLES = [
  { key: 'productos', label: t('Productos'), desc: t('Catalogo de productos con roles: insumo, semielaborado y terminado.'), Comp: Productos },
  { key: 'clientes', label: t('Clientes'), desc: t('Cartera de clientes del CRM: datos, canal, limite de credito y estado.'), Comp: Clientes },
  { key: 'presentaciones', label: t('Presentaciones'), desc: t('Arbol de empaques por producto (Caja -> Paquete -> Frasco).'), Comp: Presentaciones },
  { key: 'ubicaciones', label: t('Ubicaciones'), desc: t('Depositos, fabrica, reparto y ubicaciones propias.'), Comp: Ubicaciones },
  { key: 'carteras', label: t('Carteras'), desc: t('Carteras de atencion (pools) y el representante asignado a cada una.'), Comp: Carteras },
];

// Tablas maestras que se administran en su PROPIA pantalla (evita dos ABM para la misma tabla,
// que derivaria en drift). Se listan aca para que Datos maestros sea el indice completo.
const ELSEWHERE = [
  { label: t('Recetas / BOM'), where: t('Catalogo'), why: t('Se editan con vista de impacto en cadena (cambio de receta).') },
  { label: t('Listas de precio'), where: t('Precios'), why: t('Versiones con ventana de vigencia; una version publicada es inmutable.') },
  { label: t('Cuentas de canal'), where: t('Mesa de Atencion'), why: t('Multi-cuenta por canal (WhatsApp / email); su ABM vive junto a la bandeja.') },
  { label: t('Perfiles y usuarios'), where: t('Workflows / Roles'), why: t('Identidad y permisos; se administran en la seccion Sistema.') },
];

export default function MasterData() {
  const [open, setOpen] = useState(null); // key de la tabla abierta en el modal
  const active = TABLES.find((x) => x.key === open);
  return (
    <div {...nac('view.masterdata', 'region')}>
      <div className="page-head">
        <h2>{t('Datos maestros')}</h2>
        <div className="sub">{t('Alta, baja y modificacion de las tablas del sistema. Los cambios se persisten y proyectan al read-model relacional.')}</div>
      </div>
      <div className="card-grid">
        {TABLES.map((tb) => (
          <button key={tb.key} className="card" style={{ textAlign: 'left', cursor: 'pointer', display: 'block', width: '100%' }}
            onClick={() => setOpen(tb.key)} {...nac('masterdata.card.' + tb.key, 'action', 'open')}>
            <div className="section-title" style={{ marginTop: 0 }}>{tb.label}</div>
            <div className="muted" style={{ fontSize: 'var(--fs-xs)', minHeight: 32 }}>{tb.desc}</div>
            <span className="chip">{t('Abrir')}</span>
          </button>
        ))}
      </div>

      <div className="card" style={{ marginTop: 22 }} {...nac('masterdata.elsewhere', 'region')}>
        <div className="section-title" style={{ marginTop: 0 }}>{t('Se administran en su propia pantalla')}</div>
        <div className="muted" style={{ fontSize: 'var(--fs-xs)', marginBottom: 10 }}>
          {t('Estas tablas maestras tienen su ABM dedicado (con sus propias reglas). Desde aca, el atajo.')}
        </div>
        <table className="table">
          <thead><tr><th>{t('Tabla')}</th><th>{t('Se gestiona en')}</th><th>{t('Por que')}</th></tr></thead>
          <tbody>
            {ELSEWHERE.map((e) => (
              <tr key={e.label} {...nac('masterdata.elsewhere_row.' + e.label, 'value')}>
                <td style={{ fontWeight: 500 }}>{e.label}</td>
                <td><span className="chip muted-chip">{e.where}</span></td>
                <td className="muted" style={{ fontSize: 'var(--fs-xs)' }}>{e.why}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 10 }}>
          {t('Las tablas transaccionales (movimientos de stock, pedidos, casos, conversaciones) son un registro append-only: no se editan a mano, se generan por los circuitos. Es una guarda, no una tabla faltante.')}
        </div>
      </div>

      {active && (
        <div className="modal-backdrop" onClick={() => setOpen(null)} {...nac('masterdata.modal_backdrop', 'region')}>
          <div className="modal" style={{ maxWidth: 940 }} onClick={(e) => e.stopPropagation()} {...nac('masterdata.modal', 'region')}>
            <div className="kanban-head" style={{ marginBottom: 12 }}>
              <div className="section-title" style={{ margin: 0 }}>{active.label}</div>
              <button className="logout" onClick={() => setOpen(null)} {...nac('masterdata.modal_close', 'action', 'dismiss')}>{t('Cerrar')}</button>
            </div>
            <active.Comp />
          </div>
        </div>
      )}
    </div>
  );
}

const EMPTY_PROD = { code: '', name: '', base_uom: 'u', is_material: false, is_semifinished: false, is_finished: false, reorder_point: 0 };

function Productos() {
  const [list, setList] = useState([]);
  const [form, setForm] = useState(EMPTY_PROD);
  const [editId, setEditId] = useState(null);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);
  const [q, setQ] = useState('');

  const reload = () => api.products().then(setList).catch((e) => setErr(e.message));
  useEffect(() => { reload(); }, []);

  const shown = list.filter((p) => !q || (p.name + ' ' + p.code).toLowerCase().includes(q.toLowerCase()));

  function edit(p) {
    setEditId(p.id);
    setForm({ code: p.code, name: p.name, base_uom: p.base_uom, is_material: p.is_material, is_semifinished: p.is_semifinished, is_finished: p.is_finished, reorder_point: p.reorder_point });
    setErr(null); setMsg(null);
  }
  function reset() { setEditId(null); setForm(EMPTY_PROD); }

  async function submit(e) {
    e.preventDefault();
    setErr(null); setMsg(null);
    try {
      if (editId) {
        await api.updateProduct(editId, { name: form.name, base_uom: form.base_uom, is_material: form.is_material, is_semifinished: form.is_semifinished, is_finished: form.is_finished, reorder_point: Number(form.reorder_point) });
        setMsg(t('Producto actualizado.'));
      } else {
        await api.createProduct({ ...form, reorder_point: Number(form.reorder_point) });
        setMsg(t('Producto creado.'));
      }
      reset();
      reload();
    } catch (e2) {
      setErr(e2.body?.error?.what || e2.message || t('No se pudo guardar'));
    }
  }

  return (
    <div>
      <form className="form-row" onSubmit={submit} {...nac('masterdata.product_form', 'region', 'submit', { state: editId ? 'selected' : null })}>
        <div className="field"><label className="field-label">{t('Codigo')}</label><input className="input" value={form.code} disabled={!!editId} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder={t('ej: CREMA-200')} {...nac('masterdata.product_code', 'field', null, { state: editId ? 'readonly' : null })} /></div>
        <div className="field"><label className="field-label">{t('Nombre')}</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={t('ej: Crema corporal 200ml')} {...nac('masterdata.product_name', 'field')} /></div>
        <div className="field"><label className="field-label">{t('Unidad base')}</label><input className="input" style={{ width: 90 }} value={form.base_uom} onChange={(e) => setForm({ ...form, base_uom: e.target.value })} {...nac('masterdata.product_uom', 'field')} /></div>
        <div className="field"><label className="field-label">{t('Punto reposicion')}</label><input className="input" style={{ width: 120 }} type="number" value={form.reorder_point} onChange={(e) => setForm({ ...form, reorder_point: e.target.value })} {...nac('masterdata.product_reorder', 'field')} /></div>
        <div className="field">
          <label className="field-label">{t('Roles')}</label>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', height: 40 }}>
            <label className="muted" style={{ display: 'flex', gap: 5, alignItems: 'center' }}><input type="checkbox" checked={form.is_material} onChange={(e) => setForm({ ...form, is_material: e.target.checked })} {...nac('masterdata.product_is_material', 'field', 'toggle')} /> {t('insumo')}</label>
            <label className="muted" style={{ display: 'flex', gap: 5, alignItems: 'center' }}><input type="checkbox" checked={form.is_semifinished} onChange={(e) => setForm({ ...form, is_semifinished: e.target.checked })} {...nac('masterdata.product_is_semi', 'field', 'toggle')} /> {t('semi')}</label>
            <label className="muted" style={{ display: 'flex', gap: 5, alignItems: 'center' }}><input type="checkbox" checked={form.is_finished} onChange={(e) => setForm({ ...form, is_finished: e.target.checked })} {...nac('masterdata.product_is_finished', 'field', 'toggle')} /> {t('terminado')}</label>
          </div>
        </div>
        <button className="btn-ghost" type="submit" {...nac('masterdata.product_submit', 'action', 'submit')}>{editId ? t('Guardar cambios') : t('Crear producto')}</button>
        {editId && <button className="btn-ghost" type="button" onClick={reset} {...nac('masterdata.product_cancel', 'action', 'dismiss')}>{t('Cancelar')}</button>}
      </form>
      {err && <div className="err-note" {...nac('masterdata.product_error', 'value', null, { state: 'error' })}>{err}</div>}
      {msg && <div className="notice" {...nac('masterdata.product_notice', 'value')}>{msg}</div>}
      <input className="input" style={{ maxWidth: 320, margin: '4px 0 12px' }} placeholder={t('Buscar')} value={q} onChange={(e) => setQ(e.target.value)} {...nac('masterdata.product_search', 'field', 'search')} />
      <table className="table">
        <thead><tr><th>{t('Producto')}</th><th>{t('Codigo')}</th><th>{t('Unidad')}</th><th>{t('Roles')}</th><th>{t('Repos.')}</th><th></th></tr></thead>
        <tbody>
          {shown.map((p) => (
            <tr key={p.id} {...nac('masterdata.product_row.' + p.code, 'value')}>
              <td style={{ fontWeight: 500 }}>{p.name}</td>
              <td><span className="chip muted-chip">{p.code}</span></td>
              <td>{p.base_uom}</td>
              <td>
                {p.is_material && <span className="chip">{t('insumo')}</span>}
                {p.is_semifinished && <span className="chip">{t('semi')}</span>}
                {p.is_finished && <span className="chip">{t('terminado')}</span>}
              </td>
              <td>{p.reorder_point || '-'}</td>
              <td><button className="btn-ghost" onClick={() => edit(p)} {...nac('masterdata.product_edit.' + p.code, 'action', 'open')}>{t('Editar')}</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Presentaciones() {
  const [products, setProducts] = useState([]);
  const [productId, setProductId] = useState('');
  const [rows, setRows] = useState([]);
  const [form, setForm] = useState({ level_name: '', parent_id: '', qty_per_parent: 1, barcode: '' });
  const [err, setErr] = useState(null);
  const [q, setQ] = useState('');

  const shown = rows.filter((r) => !q || (r.level_name + ' ' + (r.barcode || '')).toLowerCase().includes(q.toLowerCase()));

  useEffect(() => { api.products().then(setProducts).catch((e) => setErr(e.message)); }, []);

  const reload = (pid) => {
    if (!pid) { setRows([]); return; }
    api.presentations(pid).then(setRows).catch((e) => setErr(e.message));
  };
  useEffect(() => { reload(productId); }, [productId]);

  async function add(e) {
    e.preventDefault();
    setErr(null);
    try {
      await api.createPresentation({ product_id: Number(productId), level_name: form.level_name, parent_id: form.parent_id || null, qty_per_parent: Number(form.qty_per_parent), barcode: form.barcode || null });
      setForm({ level_name: '', parent_id: '', qty_per_parent: 1, barcode: '' });
      reload(productId);
    } catch (e2) {
      setErr(e2.body?.error?.what || e2.message || t('No se pudo crear la presentacion'));
    }
  }

  async function del(id) {
    setErr(null);
    try { await api.deletePresentation(id); reload(productId); } catch (e2) { setErr(e2.message); }
  }

  return (
    <div>
      <div className="field" style={{ marginBottom: 16, maxWidth: 360 }}>
        <label className="field-label">{t('Producto')}</label>
        <select className="select" value={productId} onChange={(e) => setProductId(e.target.value)} {...nac('masterdata.presentation_product', 'field', 'navigate')}>
          <option value="">{t('(elegir producto)')}</option>
          {products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.code})</option>)}
        </select>
      </div>

      {productId && (
        <>
          <form className="form-row" onSubmit={add} {...nac('masterdata.presentation_form', 'region', 'submit')}>
            <div className="field"><label className="field-label">{t('Nivel')}</label><input className="input" value={form.level_name} onChange={(e) => setForm({ ...form, level_name: e.target.value })} placeholder={t('ej: Caja x100')} {...nac('masterdata.presentation_level', 'field')} /></div>
            <div className="field"><label className="field-label">{t('Contenido de')}</label>
              <select className="select" value={form.parent_id} onChange={(e) => setForm({ ...form, parent_id: e.target.value })} {...nac('masterdata.presentation_parent', 'field')}>
                <option value="">{t('(raiz)')}</option>
                {rows.map((r) => <option key={r.id} value={r.id}>{r.level_name}</option>)}
              </select>
            </div>
            <div className="field"><label className="field-label">{t('Cant. x contenedor')}</label><input className="input" style={{ width: 130 }} type="number" value={form.qty_per_parent} onChange={(e) => setForm({ ...form, qty_per_parent: e.target.value })} {...nac('masterdata.presentation_qty', 'field')} /></div>
            <div className="field"><label className="field-label">{t('Codigo de barras')}</label><input className="input" value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} placeholder={t('opcional')} {...nac('masterdata.presentation_barcode', 'field')} /></div>
            <button className="btn-ghost" type="submit" {...nac('masterdata.presentation_submit', 'action', 'submit')}>{t('Agregar nivel')}</button>
          </form>
          {err && <div className="err-note" {...nac('masterdata.presentation_error', 'value', null, { state: 'error' })}>{err}</div>}
          <input className="input" style={{ maxWidth: 320, margin: '4px 0 12px' }} placeholder={t('Buscar')} value={q} onChange={(e) => setQ(e.target.value)} {...nac('masterdata.presentation_search', 'field', 'search')} />
          <table className="table">
            <thead><tr><th>{t('Nivel')}</th><th>{t('Contiene')}</th><th>{t('Codigo de barras')}</th><th></th></tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} {...nac('masterdata.presentation_row.' + r.id, 'value')}>
                  <td style={{ fontWeight: 500 }}>{r.level_name}</td>
                  <td className="muted">x{r.qty_per_parent}</td>
                  <td>{r.barcode ? <span className="chip muted-chip">{r.barcode}</span> : <span className="muted">{t('sin codigo')}</span>}</td>
                  <td><button className="btn-ghost" onClick={() => del(r.id)} {...nac('masterdata.presentation_remove.' + r.id, 'action', 'dismiss')}>{t('Quitar')}</button></td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={4} className="muted">{t('Sin presentaciones. Agregue el primer nivel (raiz).')}</td></tr>}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

const EMPTY_CUST = { code: '', name: '', tax_id: '', email: '', phone: '', credit_limit: 0, channel: '', active: true };

function Clientes() {
  const [list, setList] = useState([]);
  const [form, setForm] = useState(EMPTY_CUST);
  const [editId, setEditId] = useState(null);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);
  const [q, setQ] = useState('');

  const reload = () => api.crmCustomers().then(setList).catch((e) => setErr(e.message));
  useEffect(() => { reload(); }, []);

  const shown = list.filter((c) => !q || (c.name + ' ' + c.code + ' ' + (c.email || '')).toLowerCase().includes(q.toLowerCase()));

  function edit(c) {
    setEditId(c.id);
    setForm({ code: c.code, name: c.name, tax_id: c.tax_id || '', email: c.email || '', phone: c.phone || '', credit_limit: c.credit_limit || 0, channel: c.channel || '', active: c.active !== false });
    setErr(null); setMsg(null);
  }
  function reset() { setEditId(null); setForm(EMPTY_CUST); }

  async function submit(e) {
    e.preventDefault();
    setErr(null); setMsg(null);
    try {
      if (editId) {
        await api.updateCustomer(editId, { name: form.name, tax_id: form.tax_id, email: form.email, phone: form.phone, credit_limit: Number(form.credit_limit), channel: form.channel, active: form.active });
        setMsg(t('Cliente actualizado.'));
      } else {
        await api.createCustomer({ ...form, credit_limit: Number(form.credit_limit) });
        setMsg(t('Cliente creado.'));
      }
      reset();
      reload();
    } catch (e2) {
      setErr(e2.body?.error?.what || e2.message || t('No se pudo guardar'));
    }
  }

  return (
    <div>
      <form className="form-row" onSubmit={submit} {...nac('masterdata.customer_form', 'region', 'submit', { state: editId ? 'selected' : null })}>
        <div className="field"><label className="field-label">{t('Codigo')}</label><input className="input" value={form.code} disabled={!!editId} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder={t('ej: CLI-010')} {...nac('masterdata.customer_code', 'field', null, { state: editId ? 'readonly' : null })} /></div>
        <div className="field"><label className="field-label">{t('Nombre')}</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={t('ej: Farmacia del Sol')} {...nac('masterdata.customer_name', 'field')} /></div>
        <div className="field"><label className="field-label">{t('CUIT / ID fiscal')}</label><input className="input" value={form.tax_id} onChange={(e) => setForm({ ...form, tax_id: e.target.value })} placeholder={t('opcional')} {...nac('masterdata.customer_tax', 'field')} /></div>
        <div className="field"><label className="field-label">{t('Email')}</label><input className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder={t('opcional')} {...nac('masterdata.customer_email', 'field')} /></div>
        <div className="field"><label className="field-label">{t('Telefono')}</label><input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder={t('opcional')} {...nac('masterdata.customer_phone', 'field')} /></div>
        <div className="field"><label className="field-label">{t('Canal')}</label>
          <input className="input" list="customer-channels" value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value })} placeholder={t('minorista / mayorista')} {...nac('masterdata.customer_channel', 'field')} />
          <datalist id="customer-channels"><option value="minorista" /><option value="mayorista" /></datalist>
        </div>
        <div className="field"><label className="field-label">{t('Limite de credito')}</label><input className="input" style={{ width: 130 }} type="number" value={form.credit_limit} onChange={(e) => setForm({ ...form, credit_limit: e.target.value })} {...nac('masterdata.customer_credit', 'field')} /></div>
        <div className="field">
          <label className="field-label">{t('Estado')}</label>
          <label className="muted" style={{ display: 'flex', gap: 6, alignItems: 'center', height: 40 }}><input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} {...nac('masterdata.customer_active', 'field', 'toggle')} /> {t('activo')}</label>
        </div>
        <button className="btn-ghost" type="submit" {...nac('masterdata.customer_submit', 'action', 'submit')}>{editId ? t('Guardar cambios') : t('Crear cliente')}</button>
        {editId && <button className="btn-ghost" type="button" onClick={reset} {...nac('masterdata.customer_cancel', 'action', 'dismiss')}>{t('Cancelar')}</button>}
      </form>
      {err && <div className="err-note" {...nac('masterdata.customer_error', 'value', null, { state: 'error' })}>{err}</div>}
      {msg && <div className="notice" {...nac('masterdata.customer_notice', 'value')}>{msg}</div>}
      <input className="input" style={{ maxWidth: 320, margin: '4px 0 12px' }} placeholder={t('Buscar')} value={q} onChange={(e) => setQ(e.target.value)} {...nac('masterdata.customer_search', 'field', 'search')} />
      <table className="table">
        <thead><tr><th>{t('Cliente')}</th><th>{t('Codigo')}</th><th>{t('Canal')}</th><th>{t('Credito')}</th><th>{t('Estado')}</th><th></th></tr></thead>
        <tbody>
          {shown.map((c) => (
            <tr key={c.id} {...nac('masterdata.customer_row.' + c.code, 'value')}>
              <td style={{ fontWeight: 500 }}>{c.name}</td>
              <td><span className="chip muted-chip">{c.code}</span></td>
              <td>{c.channel ? <span className="chip">{t(c.channel)}</span> : <span className="muted">-</span>}</td>
              <td>{Number(c.credit_limit || 0).toLocaleString()}</td>
              <td>{c.active ? <span className="chip">{t('activo')}</span> : <span className="chip muted-chip">{t('inactivo')}</span>}</td>
              <td><button className="btn-ghost" onClick={() => edit(c)} {...nac('masterdata.customer_edit.' + c.code, 'action', 'open')}>{t('Editar')}</button></td>
            </tr>
          ))}
          {shown.length === 0 && <tr><td colSpan={6} className="muted">{t('Sin clientes. Cree el primero.')}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

function Carteras() {
  const [pools, setPools] = useState([]);
  const [reps, setReps] = useState([]);
  const [form, setForm] = useState({ slug: '', name: '', rep_user_id: '' });
  const [editing, setEditing] = useState(false);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);
  const [q, setQ] = useState('');

  const reload = () => api.attentionPools().then((r) => { setPools(r.data || []); setReps(r.meta?.reps || []); }).catch((e) => setErr(e.message));
  useEffect(() => { reload(); }, []);

  const shown = pools.filter((p) => !q || (p.name + ' ' + p.slug).toLowerCase().includes(q.toLowerCase()));

  function edit(p) {
    setEditing(true);
    setForm({ slug: p.slug, name: p.name || '', rep_user_id: p.rep_user_id != null ? String(p.rep_user_id) : '' });
    setErr(null); setMsg(null);
  }
  function reset() { setEditing(false); setForm({ slug: '', name: '', rep_user_id: '' }); }

  async function submit(e) {
    e.preventDefault();
    setErr(null); setMsg(null);
    try {
      await api.savePool({ slug: form.slug, name: form.name || form.slug, rep_user_id: form.rep_user_id ? Number(form.rep_user_id) : null });
      setMsg(editing ? t('Cartera actualizada.') : t('Cartera creada.'));
      reset();
      reload();
    } catch (e2) {
      setErr(e2.body?.error?.what || e2.message || t('No se pudo guardar'));
    }
  }

  return (
    <div>
      <form className="form-row" onSubmit={submit} {...nac('masterdata.pool_form', 'region', 'submit', { state: editing ? 'selected' : null })}>
        <div className="field"><label className="field-label">{t('Identificador')}</label><input className="input" value={form.slug} disabled={editing} onChange={(e) => setForm({ ...form, slug: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })} placeholder={t('ej: zona_norte')} {...nac('masterdata.pool_slug', 'field', null, { state: editing ? 'readonly' : null })} /></div>
        <div className="field"><label className="field-label">{t('Nombre')}</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={t('ej: Zona Norte')} {...nac('masterdata.pool_name', 'field')} /></div>
        <div className="field"><label className="field-label">{t('Representante')}</label>
          <select className="select" value={form.rep_user_id} onChange={(e) => setForm({ ...form, rep_user_id: e.target.value })} {...nac('masterdata.pool_rep', 'field')}>
            <option value="">{t('(sin asignar)')}</option>
            {reps.map((rep) => <option key={rep.id} value={rep.id}>{rep.full_name}</option>)}
          </select>
        </div>
        <button className="btn-ghost" type="submit" {...nac('masterdata.pool_submit', 'action', 'submit')}>{editing ? t('Guardar cambios') : t('Crear cartera')}</button>
        {editing && <button className="btn-ghost" type="button" onClick={reset} {...nac('masterdata.pool_cancel', 'action', 'dismiss')}>{t('Cancelar')}</button>}
      </form>
      <div className="muted" style={{ fontSize: 'var(--fs-xs)', margin: '2px 0 10px' }}>{t('Un cliente se rutea al representante de su cartera cuando una conversacion se deriva a un humano.')}</div>
      {err && <div className="err-note" {...nac('masterdata.pool_error', 'value', null, { state: 'error' })}>{err}</div>}
      {msg && <div className="notice" {...nac('masterdata.pool_notice', 'value')}>{msg}</div>}
      <input className="input" style={{ maxWidth: 320, margin: '4px 0 12px' }} placeholder={t('Buscar')} value={q} onChange={(e) => setQ(e.target.value)} {...nac('masterdata.pool_search', 'field', 'search')} />
      <table className="table">
        <thead><tr><th>{t('Cartera')}</th><th>{t('Identificador')}</th><th>{t('Representante')}</th><th>{t('Clientes')}</th><th></th></tr></thead>
        <tbody>
          {shown.map((p) => (
            <tr key={p.slug} {...nac('masterdata.pool_row.' + p.slug, 'value')}>
              <td style={{ fontWeight: 500 }}>{p.name}</td>
              <td><span className="chip muted-chip">{p.slug}</span></td>
              <td>{p.rep_name ? p.rep_name : <span className="muted">{t('(sin asignar)')}</span>}</td>
              <td>{p.customer_count}</td>
              <td><button className="btn-ghost" onClick={() => edit(p)} {...nac('masterdata.pool_edit.' + p.slug, 'action', 'open')}>{t('Editar')}</button></td>
            </tr>
          ))}
          {shown.length === 0 && <tr><td colSpan={5} className="muted">{t('Sin carteras. Cree la primera.')}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

function Ubicaciones() {
  const [list, setList] = useState([]);
  const [form, setForm] = useState({ kind: 'deposito', name: '' });
  const [err, setErr] = useState(null);
  const [q, setQ] = useState('');

  const reload = () => api.locations().then(setList).catch((e) => setErr(e.message));
  useEffect(() => { reload(); }, []);

  const shown = list.filter((l) => !q || (l.name + ' ' + l.kind).toLowerCase().includes(q.toLowerCase()));

  async function add(e) {
    e.preventDefault();
    setErr(null);
    try {
      await api.createLocation(form);
      setForm({ kind: 'deposito', name: '' });
      reload();
    } catch (e2) {
      setErr(e2.body?.error?.what || e2.message || t('No se pudo crear la ubicacion'));
    }
  }

  return (
    <div>
      <form className="form-row" onSubmit={add} {...nac('masterdata.location_form', 'region', 'submit')}>
        <div className="field"><label className="field-label">{t('Tipo')}</label>
          <input className="input" list="location-kinds" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })} placeholder={t('deposito, fabrica, reparto o uno nuevo')} {...nac('masterdata.location_kind', 'field')} />
          <datalist id="location-kinds">
            <option value="deposito" />
            <option value="fabrica" />
            <option value="reparto" />
          </datalist>
        </div>
        <div className="field"><label className="field-label">{t('Nombre')}</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={t('ej: Deposito Norte')} {...nac('masterdata.location_name', 'field')} /></div>
        <button className="btn-ghost" type="submit" {...nac('masterdata.location_submit', 'action', 'submit')}>{t('Crear ubicacion')}</button>
      </form>
      <div className="muted" style={{ fontSize: 'var(--fs-xs)', margin: '2px 0 10px' }}>{t('Un tipo nuevo (p.ej. "cuarentena") crea su columna en la vista de Stock.')}</div>
      {err && <div className="err-note" {...nac('masterdata.location_error', 'value', null, { state: 'error' })}>{err}</div>}
      <input className="input" style={{ maxWidth: 320, margin: '4px 0 12px' }} placeholder={t('Buscar')} value={q} onChange={(e) => setQ(e.target.value)} {...nac('masterdata.location_search', 'field', 'search')} />
      <table className="table">
        <thead><tr><th>{t('Ubicacion')}</th><th>{t('Tipo')}</th></tr></thead>
        <tbody>
          {shown.map((l) => (
            <tr key={l.id} {...nac('masterdata.location_row.' + l.id, 'value')}><td style={{ fontWeight: 500 }}>{l.name}</td><td><span className="chip muted-chip">{l.kind}</span></td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
