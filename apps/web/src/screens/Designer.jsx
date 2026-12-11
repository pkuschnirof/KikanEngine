import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { nac } from '../nac.js';
import FnIcon, { iconForAction, iconForKind } from '../icons.jsx';
import { t } from '../i18n/index.js';

// Diseñador visual de kawas, sazanamis y acciones (lienzo con nodos + inspector).
//  - KawaDesigner:  lienzo por etapas (columnas) con nodos de tarea y de accion; paleta
//                   buscadora; inspector de nodo con formulario + JSON espejo.
//  - SazanamiDesigner: cadena ordenada de acciones (grafo lineal) + disparador.
//  - ActionEditor:  edita la implementacion de una accion (tipo, direccion de plugin,
//                   variables de entrada/salida via schema + template JSON).
//  - DangerZone:    candados de las guardas sensibles. Una guarda con candado puesto
//                   NO se puede quitar/mover desde el lienzo; hay que deshabilitarla aca.
//
// Todo NAC-3 (data-nac-*) para ser dirigible por agentes y por los tests.

// ---------------------------------------------------------------------------
// Inspector generico: formulario derivado de un JSON Schema + textarea JSON espejo.
// Editar el formulario actualiza el objeto; editar el JSON lo reparsea (si es valido).
// ---------------------------------------------------------------------------
// Lee/escribe un valor por camino (array de claves) de forma inmutable. Soporta el
// anidamiento de los contratos (ej: source.connector, target.key) sin perder ramas hermanas.
function getAt(obj, path) { return path.reduce((o, k) => (o == null ? undefined : o[k]), obj); }
function setAt(obj, path, v) {
  if (path.length === 0) return v;
  const [head, ...rest] = path;
  const base = obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {};
  return { ...base, [head]: setAt(base[head], rest, v) };
}

// Opciones de un campo: enum del contrato, o widget dinamico (ej: selector de conector
// poblado desde las integraciones registradas). optionsFor(widget) -> [{value,label,group?}].
function fieldOptions(prop, optionsFor) {
  if (prop && prop.x_widget && typeof optionsFor === 'function') return optionsFor(prop.x_widget) || [];
  if (prop && Array.isArray(prop.enum)) return prop.enum.map((e) => ({ value: e, label: String(e) }));
  return null;
}

function SchemaSelect({ id, options, value, onChange }) {
  // Agrupa por `group` con optgroup cuando alguna opcion lo declara.
  const groups = [];
  const byGroup = new Map();
  options.forEach((o) => {
    const g = o.group || '';
    if (!byGroup.has(g)) { byGroup.set(g, []); groups.push(g); }
    byGroup.get(g).push(o);
  });
  const flat = groups.length === 1 && groups[0] === '';
  return (
    <select className="select" value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)} {...nac(id, 'field')}>
      <option value="">{t('(sin seleccionar)')}</option>
      {flat
        ? options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)
        : groups.map((g) => (
            <optgroup key={g || '_'} label={g || t('Otros')}>
              {byGroup.get(g).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </optgroup>
          ))}
    </select>
  );
}

// Editor visual de mapeo de campos ETL (x_widget: "field_mapping"): reemplaza la edicion por
// JSON crudo de mapping.fields por un tablero de filas. Cada fila = un campo destino: columna
// de ORIGEN -> campo DESTINO, con tipo opcional y, en modo avanzado, const/default. Escribe el
// arreglo NORMALIZADO hacia arriba (descarta claves vacias para no romper validateMapping en el
// backend). Las columnas de origen no mapeadas caen como atributo (auto-atributo del ETL).
function FieldMappingEditor({ id, value, onChange }) {
  const rows = Array.isArray(value) ? value : [];
  const [adv, setAdv] = useState(false);
  const TYPES = [
    { value: '', label: t('(texto)') },
    { value: 'string', label: t('texto') },
    { value: 'number', label: t('numero') },
    { value: 'bool', label: t('booleano') },
    { value: 'date', label: t('fecha') },
  ];
  function commit(next) {
    const clean = next.map((r) => {
      const o = {};
      if (r.to != null && r.to !== '') o.to = r.to;
      if (r.from != null && r.from !== '') o.from = r.from;
      if (r.type) o.type = r.type;
      if (r.const != null && r.const !== '') o.const = r.const;
      if (r.default != null && r.default !== '') o.default = r.default;
      return o;
    });
    onChange(clean);
  }
  const setRow = (i, patch) => commit(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const addRow = () => commit([...rows, { from: '', to: '' }]);
  const delRow = (i) => commit(rows.filter((_, idx) => idx !== i));
  const cols = adv ? '1fr 1fr 110px 1fr 1fr 28px' : '1fr 24px 1fr 120px 28px';
  return (
    <div className="etl-mapping" {...nac(id, 'region')}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, gap: 8 }}>
        <span className="muted" style={{ fontSize: 12 }}>{t('Una fila por campo destino. Las columnas de origen no mapeadas se guardan como atributo.')}</span>
        <label className="muted" style={{ fontSize: 12, display: 'inline-flex', gap: 4, alignItems: 'center', whiteSpace: 'nowrap' }}>
          <input type="checkbox" checked={adv} onChange={(e) => setAdv(e.target.checked)} {...nac(id + '.advanced', 'field', 'toggle')} />
          {t('Avanzado (const/default)')}
        </label>
      </div>
      {rows.length === 0 && <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>{t('Sin campos mapeados todavia.')}</div>}
      {rows.map((r, i) => {
        const noOrigin = (r.from == null || r.from === '') && (r.const == null || r.const === '') && (r.default == null || r.default === '');
        const noTarget = r.to == null || r.to === '';
        return (
          <div className="etl-mapping-row" key={i} style={{ display: 'grid', gridTemplateColumns: cols, gap: 6, alignItems: 'center', marginBottom: 6 }}>
            <input className="input" placeholder={t('columna de origen')} value={r.from ?? ''} onChange={(e) => setRow(i, { from: e.target.value })} {...nac(id + '.from.' + i, 'field')} />
            {!adv && <span className="muted" style={{ textAlign: 'center' }}>&rarr;</span>}
            <input className="input" placeholder={t('campo destino')} value={r.to ?? ''} onChange={(e) => setRow(i, { to: e.target.value })} {...nac(id + '.to.' + i, 'field', undefined, { state: noTarget ? 'error' : null })} />
            <select className="select" value={r.type ?? ''} onChange={(e) => setRow(i, { type: e.target.value })} {...nac(id + '.type.' + i, 'field')}>
              {TYPES.map((tp) => <option key={tp.value} value={tp.value}>{tp.label}</option>)}
            </select>
            {adv && <input className="input" placeholder={t('const')} value={r.const ?? ''} onChange={(e) => setRow(i, { const: e.target.value })} {...nac(id + '.const.' + i, 'field')} />}
            {adv && <input className="input" placeholder={t('default')} value={r.default ?? ''} onChange={(e) => setRow(i, { default: e.target.value })} {...nac(id + '.default.' + i, 'field')} />}
            <button type="button" className="chip-x" title={noOrigin ? t('Falta origen (from/const/default)') : t('Quitar campo')} onClick={() => delRow(i)} {...nac(id + '.remove.' + i, 'action', 'dismiss')}>×</button>
          </div>
        );
      })}
      <button type="button" className="btn-ghost" onClick={addRow} {...nac(id + '.add', 'action', 'submit')}>+ {t('Agregar campo')}</button>
    </div>
  );
}

// Renderiza recursivamente los campos de un JSON Schema (un objeto anidado se muestra como
// grupo con sus subcampos). Un campo con enum o x_widget se muestra como selector.
function SchemaFields({ props, required, path, value, onChange, optionsFor }) {
  const keys = Object.keys(props || {});
  if (keys.length === 0) return null;
  return (
    <div className="form-grid">
      {keys.map((k) => {
        const p = props[k] || {};
        const keyPath = [...path, k];
        const idKey = keyPath.join('_');
        const req = Array.isArray(required) && required.includes(k);
        const label = p.title || k;
        const type = p.type || 'string';
        // Objeto con subcampos -> grupo anidado.
        if (type === 'object' && p.properties && Object.keys(p.properties).length > 0) {
          return (
            <div className="designer-subgroup" key={idKey} style={{ gridColumn: '1 / -1', borderLeft: '2px solid var(--gold-dim, #7a6a3a)', paddingLeft: 8, marginTop: 4 }}>
              <div className="field-label" style={{ fontWeight: 600 }}>{label}{req ? ' *' : ''}</div>
              <SchemaFields props={p.properties} required={p.required} path={keyPath} value={value} onChange={onChange} optionsFor={optionsFor} />
            </div>
          );
        }
        const cur = getAt(value || {}, keyPath);
        const set = (v) => onChange(setAt(value || {}, keyPath, v));
        // Arreglo de mapeo de campos ETL -> editor visual de filas (a todo el ancho del inspector).
        if (type === 'array' && p.x_widget === 'field_mapping') {
          return (
            <div className="field" key={idKey} style={{ gridColumn: '1 / -1' }}>
              <label className="field-label">{label}{req ? ' *' : ''}</label>
              <FieldMappingEditor id={'designer.field.' + idKey} value={cur} onChange={set} />
            </div>
          );
        }
        const options = fieldOptions(p, optionsFor);
        return (
          <div className="field" key={idKey}>
            <label className="field-label">{label}{req ? ' *' : ''} <span className="muted">({type})</span></label>
            {options ? (
              <SchemaSelect id={'designer.field.' + idKey} options={options} value={cur} onChange={set} />
            ) : type === 'boolean' ? (
              <input type="checkbox" checked={!!cur} onChange={(e) => set(e.target.checked)} {...nac('designer.field.' + idKey, 'field', 'toggle')} />
            ) : type === 'integer' || type === 'number' ? (
              <input className="input" type="number" value={cur ?? ''} onChange={(e) => set(e.target.value === '' ? undefined : Number(e.target.value))} {...nac('designer.field.' + idKey, 'field')} />
            ) : type === 'array' ? (
              <div className="muted" style={{ fontSize: 12 }}>{t('Lista: editala en el JSON del nodo (abajo).')}</div>
            ) : (
              <input className="input" value={cur ?? ''} onChange={(e) => set(e.target.value)} {...nac('designer.field.' + idKey, 'field')} />
            )}
          </div>
        );
      })}
    </div>
  );
}

function SchemaForm({ schema, value, onChange, idPrefix, optionsFor }) {
  const props = (schema && schema.properties) || {};
  const [raw, setRaw] = useState(() => JSON.stringify(value || {}, null, 2));
  const [jsonErr, setJsonErr] = useState(null);

  // Cuando cambia el value desde afuera (cambio de nodo), re-sincroniza el textarea.
  useEffect(() => { setRaw(JSON.stringify(value || {}, null, 2)); setJsonErr(null); }, [value]);

  function applyRaw(text) {
    setRaw(text);
    try {
      const parsed = text.trim() ? JSON.parse(text) : {};
      setJsonErr(null);
      onChange(parsed);
    } catch (e) {
      setJsonErr(t('JSON invalido: {v}', { v: e.message }));
    }
  }

  return (
    <div className="designer-inspector-body">
      <SchemaFields props={props} required={schema && schema.required} path={[]} value={value} onChange={onChange} optionsFor={optionsFor} />
      <label className="field-label" style={{ marginTop: 10 }}>{t('JSON del nodo (espejo)')}</label>
      <textarea
        className="input designer-json"
        rows={Math.min(16, Math.max(6, raw.split('\n').length + 1))}
        value={raw}
        onChange={(e) => applyRaw(e.target.value)}
        {...nac((idPrefix || 'designer') + '.inspector_json', 'field')}
      />
      {jsonErr && <div className="err-note" style={{ marginTop: 6 }}>{jsonErr}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Catalogo de acciones compartido por los diseñadores: indice (slug, tipo, binding,
// implementada) + cache lazy de los config_schema_json. Resuelve, para un nodo del
// lienzo, cual accion del catalogo lo respalda (por binding de plugin o por action_type).
// ---------------------------------------------------------------------------
function useActionCatalog() {
  const [list, setList] = useState([]);
  const [schemas, setSchemas] = useState({}); // slug -> config_schema_json
  useEffect(() => { api.admin.actions().then((a) => setList(a || [])).catch(() => {}); }, []);

  // slug del catalogo que corresponde a un nodo (task-wa o paso de sazanami).
  function slugFor(node) {
    if (!node) return null;
    if (node.action_type === 'plugin') {
      const plugin = (node.config_json || node.config_template || {}).plugin;
      const hit = list.find((a) => a.action_type === 'plugin' && a.binding === plugin);
      return hit ? hit.slug : null;
    }
    const hit = list.find((a) => a.action_type === node.action_type);
    return hit ? hit.slug : null;
  }
  function ensureSchema(slug) {
    if (!slug || schemas[slug] !== undefined) return;
    api.admin.actionFull(slug)
      .then((d) => setSchemas((s) => ({ ...s, [slug]: d.config_schema_json || {} })))
      .catch(() => setSchemas((s) => ({ ...s, [slug]: {} })));
  }
  // schema (posiblemente {} si aun no cargo o la accion no tiene contrato) para un nodo.
  function schemaFor(node) {
    const slug = slugFor(node);
    return slug ? (schemas[slug] || {}) : {};
  }
  return { list, schemas, slugFor, ensureSchema, schemaFor };
}

// Integraciones disponibles para poblar los selectores de conector de las acciones ETL en
// el disenador. Cruza los conectores REGISTRADOS (los que corren de verdad) con el catalogo
// de fuentes/destinos (el universo de referencia, con su estado). Devuelve un resolver por
// widget: optionsFor('connector_source' | 'connector_sink') -> [{value,label,group}].
function useConnectors() {
  const [data, setData] = useState(null);
  useEffect(() => { api.admin.etlConnectors().then(setData).catch(() => setData({ registered: [], sources: [], sinks: [] })); }, []);
  return useMemo(() => {
    const reg = (data && data.registered) || [];
    const statusLabel = (s) => ({ builtin: t('integrado'), stub: t('falta credencial'), planned: t('planificado') })[s] || s;
    const build = (canDir, cat) => {
      const out = []; const seen = new Set();
      reg.filter(canDir).forEach((c) => {
        out.push({ value: c.slug, label: (c.title || c.slug) + ' — ' + (c.requires_credentials ? t('falta credencial') : t('disponible')), group: t('Conectores registrados') });
        seen.add(c.slug);
      });
      (cat || []).forEach((s) => {
        if (seen.has(s.slug)) return;
        out.push({ value: s.slug, label: (s.name || s.slug) + ' — ' + statusLabel(s.status), group: t('Catalogo de integraciones') });
      });
      return out;
    };
    const map = {
      connector_source: build((c) => c.can_read, (data && data.sources) || []),
      connector_sink: build((c) => c.can_write, (data && data.sinks) || []),
    };
    return (widget) => map[widget] || [];
  }, [data]);
}

// ---------------------------------------------------------------------------
// FlowCanvas: lienzo libre. Nodos posicionables (x,y) sobre un plano,
// arrastrables (drag HTML5), unidos por conectores SVG (bezier). Cablear salida->entrada
// se hace por click: click en el puerto de salida de un nodo (queda "pendiente"), luego
// click en el puerto de entrada de otro -> onConnect(from,to). Click en el cuerpo del
// nodo -> onSelect. Todo NAC-3 para tests y agentes.
//
// props:
//  nodes:   [{ id, x, y, title, subtitle, badge, kind, locked, canOut, canIn }]
//  edges:   [{ from, to }]
//  onMove(id, x, y)   reposicionar (persistible como ui_layout)
//  onSelect(id)       seleccionar nodo
//  onConnect(a, b)    cablear salida de a -> entrada de b  (opcional)
//  selectedId
// ---------------------------------------------------------------------------
const NODE_W = 190;
const NODE_H = 62;

export function FlowCanvas({ nodes, edges, onMove, onSelect, onConnect, onDelete, selectedId, minHeight = 460 }) {
  const ref = React.useRef(null);
  const [drag, setDrag] = useState(null);   // { id, offX, offY }
  const [pending, setPending] = useState(null); // nodo cuyo puerto de salida quedo pendiente
  const byId = useMemo(() => Object.fromEntries((nodes || []).map((n) => [n.id, n])), [nodes]);

  function canvasPoint(e) {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }
  function onDragStart(e, n) {
    const p = canvasPoint(e);
    setDrag({ id: n.id, offX: p.x - n.x, offY: p.y - n.y });
    // Imagen de arrastre transparente para que no "fantasmee" el nodo.
    if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; }
  }
  function commitDrag(e) {
    if (!drag) return;
    const p = canvasPoint(e);
    // dragend a veces reporta clientX=0 (fuera del viewport): en ese caso, ignora.
    if (e.clientX === 0 && e.clientY === 0) { setDrag(null); return; }
    const x = Math.max(0, Math.round(p.x - drag.offX));
    const y = Math.max(0, Math.round(p.y - drag.offY));
    onMove && onMove(drag.id, x, y);
    setDrag(null);
  }
  function clickOut(n) {
    if (!onConnect) return;
    setPending(pending === n.id ? null : n.id); // toggle
  }
  function clickIn(n) {
    if (!onConnect || !pending || pending === n.id) { setPending(null); return; }
    onConnect(pending, n.id);
    setPending(null);
  }

  // Anclajes en los 4 costados de un nodo.
  const anchors = (n) => ({
    left: { x: n.x, y: n.y + NODE_H / 2 },
    right: { x: n.x + NODE_W, y: n.y + NODE_H / 2 },
    top: { x: n.x + NODE_W / 2, y: n.y },
    bottom: { x: n.x + NODE_W / 2, y: n.y + NODE_H },
  });
  // Ruteo: elige el lado de salida de A y de entrada de B segun la geometria relativa
  // (horizontal si la separacion X domina, vertical si domina Y) para un trazado claro.
  function edgePath(a, b) {
    const ca = { x: a.x + NODE_W / 2, y: a.y + NODE_H / 2 };
    const cb = { x: b.x + NODE_W / 2, y: b.y + NODE_H / 2 };
    const dx = cb.x - ca.x; const dy = cb.y - ca.y;
    const A = anchors(a); const B = anchors(b);
    let s; let t; let horizontal;
    if (Math.abs(dx) >= Math.abs(dy)) {
      horizontal = true;
      s = dx >= 0 ? A.right : A.left;
      t = dx >= 0 ? B.left : B.right;
    } else {
      horizontal = false;
      s = dy >= 0 ? A.bottom : A.top;
      t = dy >= 0 ? B.top : B.bottom;
    }
    if (horizontal) {
      const k = Math.max(40, Math.abs(t.x - s.x) / 2);
      return `M ${s.x} ${s.y} C ${s.x + (dx >= 0 ? k : -k)} ${s.y}, ${t.x - (dx >= 0 ? k : -k)} ${t.y}, ${t.x} ${t.y}`;
    }
    const k = Math.max(30, Math.abs(t.y - s.y) / 2);
    return `M ${s.x} ${s.y} C ${s.x} ${s.y + (dy >= 0 ? k : -k)}, ${t.x} ${t.y - (dy >= 0 ? k : -k)}, ${t.x} ${t.y}`;
  }
  const bounds = (nodes || []).reduce((m, n) => ({ w: Math.max(m.w, n.x + NODE_W + 60), h: Math.max(m.h, n.y + NODE_H + 60) }), { w: 600, h: minHeight });

  return (
    <div
      className="flow-canvas"
      ref={ref}
      onDragOver={(e) => { if (drag) e.preventDefault(); }}
      onDrop={(e) => { e.preventDefault(); commitDrag(e); }}
      style={{ position: 'relative', minHeight, width: '100%', height: bounds.h, overflow: 'auto' }}
      {...nac('designer.flow_canvas', 'region')}
    >
      <svg className="flow-edges" width={bounds.w} height={bounds.h} style={{ position: 'absolute', top: 0, left: 0, pointerEvents: 'none' }}>
        <defs>
          <marker id="fc-arrow" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto" markerUnits="strokeWidth">
            <path d="M0,0 L8,3 L0,6 Z" fill="var(--accent, #c8a24a)" />
          </marker>
        </defs>
        {(edges || []).map((ed, i) => {
          const a = byId[ed.from]; const b = byId[ed.to];
          if (!a || !b) return null;
          return <path key={i} d={edgePath(a, b)} className="flow-edge" fill="none" stroke="var(--accent, #c8a24a)" strokeWidth="1.6" markerEnd="url(#fc-arrow)" opacity="0.75" />;
        })}
      </svg>
      {(nodes || []).map((n) => {
        const active = selectedId === n.id;
        return (
          <div
            key={n.id}
            className={'flow-node k-' + (n.kind || 'action') + (active ? ' active' : '') + (n.locked ? ' locked' : '')}
            style={{ position: 'absolute', left: n.x, top: n.y, width: NODE_W, minHeight: NODE_H }}
            draggable
            onDragStart={(e) => onDragStart(e, n)}
            onDragEnd={(e) => commitDrag(e)}
            onClick={() => onSelect && onSelect(n.id)}
            {...nac('designer.canvas_node.' + n.id, 'action', 'open', { state: active ? 'selected' : null })}
          >
            {onConnect && n.canIn !== false && (
              <>
                <button className={'flow-port in' + (pending ? ' armed' : '')} title={t('Entrada (izquierda)')} onClick={(e) => { e.stopPropagation(); clickIn(n); }} {...nac('designer.port_in.' + n.id, 'action')} />
                <button className={'flow-port top' + (pending ? ' armed' : '')} title={t('Entrada (arriba)')} onClick={(e) => { e.stopPropagation(); clickIn(n); }} {...nac('designer.port_in_t.' + n.id, 'action')} />
              </>
            )}
            {onConnect && n.canOut !== false && (
              <>
                <button className={'flow-port out' + (pending === n.id ? ' armed' : '')} title={t('Salida (derecha)')} onClick={(e) => { e.stopPropagation(); clickOut(n); }} {...nac('designer.port_out.' + n.id, 'action')} />
                <button className={'flow-port bottom' + (pending === n.id ? ' armed' : '')} title={t('Salida (abajo)')} onClick={(e) => { e.stopPropagation(); clickOut(n); }} {...nac('designer.port_out_b.' + n.id, 'action')} />
              </>
            )}
            {onDelete && n.canDelete !== false && (
              <button
                className="flow-node-del"
                title={n.locked ? t('Tiene una regla con candado: deshabilitala en Danger Zone') : t('Borrar nodo')}
                onClick={(e) => { e.stopPropagation(); if (!n.locked) onDelete(n.id); }}
                {...nac('designer.canvas_del.' + n.id, 'action', 'dismiss', { state: n.locked ? 'readonly' : null })}
              >×</button>
            )}
            <div className="flow-node-title">{n.locked ? '🔒 ' : ''}<FnIcon name={n.icon || iconForKind(n.kind)} />{n.title}</div>
            {n.subtitle && <div className="flow-node-sub muted">{n.subtitle}</div>}
          </div>
        );
      })}
      {pending && <div className="flow-hint muted" {...nac('designer.flow_connect_hint', 'value')}>{t('Cableando desde “{title}”: hace click en la entrada del nodo destino (o de nuevo en la salida para cancelar).', { title: byId[pending]?.title })}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Paleta buscadora de acciones. Doble-click / boton agrega la accion al lienzo.
// Marca "sin implementar" las acciones que todavia son un cascaron (implemented=false).
// ---------------------------------------------------------------------------
function ActionPalette({ actions, onPick, sazanamis, onPickSazanami }) {
  const [q, setQ] = useState('');
  const [hideHollow, setHideHollow] = useState(false);
  const base = (actions || []).filter((x) => x.active !== false);
  const term = q.toLowerCase();
  const list = base
    .filter((a) => (!hideHollow || a.implemented))
    .filter((a) => !q || (a.name + a.slug + a.action_type).toLowerCase().includes(term));
  const implCount = base.filter((a) => a.implemented).length;
  const szList = (sazanamis || []).filter((s) => !q || ((s.name || '') + s.slug).toLowerCase().includes(term));
  return (
    <aside className="designer-palette" {...nac('designer.palette', 'region')}>
      <div className="field"><label className="field-label">{t('Paleta de acciones')}</label>
        <input className="input" placeholder={t('Buscar accion o automatizacion...')} value={q} onChange={(e) => setQ(e.target.value)} {...nac('designer.palette_search', 'field', 'search')} />
      </div>
      <label className="palette-filter" style={{ display: 'flex', alignItems: 'center', gap: 6, margin: '4px 0' }}>
        <input type="checkbox" checked={hideHollow} onChange={(e) => setHideHollow(e.target.checked)} {...nac('designer.palette_hide_hollow', 'field', 'toggle')} />
        <span className="muted" style={{ fontSize: 12 }}>{t('Solo implementadas ({n}/{total})', { n: implCount, total: base.length })}</span>
      </label>
      <div className="muted" style={{ margin: '6px 0' }}>{t('{n} de {total}', { n: list.length, total: base.length })}</div>
      <div className="designer-palette-list">
        {list.map((a) => (
          <button
            key={a.slug}
            className={'designer-palette-item' + (a.implemented ? '' : ' hollow')}
            onClick={() => onPick(a)}
            title={a.implemented ? '' : t('Sin implementar: agregarla no ejecuta nada en el motor todavia.')}
            {...nac('designer.palette.' + a.slug, 'action', 'open', { state: a.implemented ? null : 'readonly' })}
          >
            <div className="pi-name"><FnIcon name={iconForAction(a.action_type, a.binding)} />{a.name}{a.implemented ? '' : <span className="pill off" style={{ fontSize: 10, marginLeft: 6 }}>{t('sin implementar')}</span>}</div>
            <div className="pi-meta muted">{a.action_type}{a.binding && a.action_type === 'plugin' ? ' · ' + a.binding : ''}</div>
          </button>
        ))}
      </div>

      {onPickSazanami ? (
        <>
          <div className="field-label" style={{ marginTop: 12 }}>{t('Automatizaciones (sazanamis)')}</div>
          <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>{t('Agregar una la incluye en la etapa como accion "disparar automatizacion".')}</div>
          <div className="designer-palette-list">
            {szList.length === 0 && <div className="muted" style={{ fontSize: 12 }}>{t('No hay automatizaciones.')}</div>}
            {szList.map((s) => (
              <button
                key={s.slug}
                className="designer-palette-item"
                onClick={() => onPickSazanami(s)}
                title={t('Incluir esta automatizacion en la etapa seleccionada')}
                {...nac('designer.palette_sz.' + s.slug, 'action', 'open')}
              >
                <div className="pi-name"><FnIcon name="zap" />{s.name || s.slug}</div>
                <div className="pi-meta muted">{t('automatizacion')} · {s.slug}</div>
              </button>
            ))}
          </div>
        </>
      ) : null}
    </aside>
  );
}

// ---------------------------------------------------------------------------
// Columna "Nueva etapa": alta de etapa desde el propio lienzo. onAdd(slug, name)
// devuelve true si se agrego (limpia los campos) o false si hubo validacion.
// ---------------------------------------------------------------------------
function AddStageColumn({ onAdd }) {
  const [slug, setSlug] = useState('');
  const [name, setName] = useState('');
  function submit() {
    if (onAdd(slug, name)) { setSlug(''); setName(''); }
  }
  return (
    <div className="designer-stage add" {...nac('designer.stage_add_col', 'region')}>
      <div className="designer-stage-head muted">＋ {t('Nueva etapa')}</div>
      <div className="field"><label className="field-label">{t('Identificador')}</label>
        <input className="input" placeholder={t('ej: control_calidad')} value={slug} onChange={(e) => setSlug(e.target.value)} {...nac('designer.stage_add_slug', 'field')} />
      </div>
      <div className="field"><label className="field-label">{t('Nombre')}</label>
        <input className="input" placeholder={t('ej: Control de calidad')} value={name} onChange={(e) => setName(e.target.value)} {...nac('designer.stage_add_name', 'field')} />
      </div>
      <button className="btn-ghost" onClick={submit} {...nac('designer.stage_add', 'action', 'submit')}>{t('Agregar etapa')}</button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// KawaDesigner: lienzo por etapas.
// ---------------------------------------------------------------------------
export function KawaDesigner({ slug, onClose }) {
  const [def, setDef] = useState(null);
  const [locks, setLocks] = useState([]); // [{name, locked, label, why}]
  const [sel, setSel] = useState(null); // {type:'task'|'wa', id}
  const [err, setErr] = useState(null);
  const [hint, setHint] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [dragSlug, setDragSlug] = useState(null); // etapa que se esta arrastrando
  const [view, setView] = useState('columns'); // 'columns' (por etapas) | 'canvas' (lienzo libre n8n)
  const [users, setUsers] = useState([]); // usuarios (para reservar una tarea a una persona)
  const [roles, setRoles] = useState([]); // perfiles (para asignar una tarea a un grupo)
  const [sazanamis, setSazanamis] = useState([]); // automatizaciones (para incluir en el kawa)
  const [taskPlugins, setTaskPlugins] = useState({ exec_views: [], validators: [] }); // selectores de la tarea
  const [dragWa, setDragWa] = useState(null); // indice de la accion que se esta arrastrando (reordenar)
  const cat = useActionCatalog(); // indice de acciones + schemas para paleta e inspector
  const connectorOptions = useConnectors(); // selectores de conector para acciones de integracion

  useEffect(() => {
    let alive = true;
    Promise.all([api.admin.pipelineFull(slug), api.admin.guardLocks()])
      .then(([d, g]) => { if (!alive) return; setDef(d); setLocks(g.guards || []); })
      .catch((e) => alive && setErr(e.message || t('No se pudo cargar')));
    return () => { alive = false; };
  }, [slug]);

  // Usuarios + perfiles (asignacion de tareas) + sazanamis (para incluir automatizaciones).
  useEffect(() => {
    let alive = true;
    // Cada fuente se resuelve por separado: un fallo de UNA (p.ej. task-plugins ausente en un
    // server viejo) NO debe vaciar en silencio a las demas (usuarios/roles/sazanamis). allSettled
    // aisla cada carga; asi los desplegables de exec_view/validator no arrastran al resto.
    Promise.allSettled([api.admin.users(), api.admin.roles(), api.admin.sazanami(), api.admin.taskPlugins()])
      .then(([u, r, sz, tp]) => {
        if (!alive) return;
        if (u.status === 'fulfilled') setUsers(Array.isArray(u.value) ? u.value : []);
        if (r.status === 'fulfilled') setRoles(Array.isArray(r.value) ? r.value : []);
        if (sz.status === 'fulfilled') setSazanamis(Array.isArray(sz.value) ? sz.value : (sz.value?.sazanami || sz.value?.items || []));
        if (tp.status === 'fulfilled') setTaskPlugins({ exec_views: tp.value?.exec_views || [], validators: tp.value?.validators || [] });
      });
    return () => { alive = false; };
  }, []);

  const lockedSet = useMemo(() => new Set(locks.filter((g) => g.locked).map((g) => g.name)), [locks]);
  const sensitiveSet = useMemo(() => new Set(locks.map((g) => g.name)), [locks]);

  // Nodos y aristas del lienzo libre (n8n). Se calculan desde `def` (nullable) para que
  // los hooks corran SIEMPRE en el mismo orden, incluso antes de que cargue la ficha.
  const canvasNodes = useMemo(() => {
    if (!def) return [];
    const layout = def.ui_layout || {};
    const sts = [...(def.stages || [])].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
    const tks = def.tasks || [];
    const wcs = def.workflow_actions || [];
    const out = [];
    sts.forEach((st, si) => {
      const sid = 'stage:' + st.slug;
      out.push({ id: sid, ...(layout[sid] || { x: 30 + si * 280, y: 24 }), title: st.name_i18n?.es || st.slug, subtitle: t('etapa'), kind: 'stage', badge: 'E', canIn: false, canOut: false });
      const stTasks = tks.filter((t) => t.stage_slug === st.slug);
      stTasks.forEach((tk, ti) => {
        const id = 'task:' + (tk.key || tk.slug);
        out.push({ id, ...(layout[id] || { x: 30 + si * 280, y: 120 + ti * 78 }), title: tk.name_i18n?.es || (tk.key || tk.slug), subtitle: t('tarea'), kind: 'task', badge: 'T', locked: (tk.guards || []).some((g) => lockedSet.has(g)), canIn: false, canOut: false });
      });
      const stWas = wcs.map((w, i) => ({ w, i })).filter((x) => x.w.phase_key === st.slug);
      stWas.forEach(({ w, i }, wi) => {
        const id = 'wa:' + i;
        out.push({ id, ...(layout[id] || { x: 30 + si * 280, y: 120 + (stTasks.length + wi) * 78 }), title: w.action_type + (w.config_json?.plugin ? ' · ' + w.config_json.plugin : ''), subtitle: t('orden {n}', { n: w.execution_order }), kind: 'action', badge: 'A', icon: iconForAction(w.action_type, w.config_json?.plugin), canIn: false, canOut: false });
      });
    });
    return out;
  }, [def, lockedSet]);
  const canvasEdges = useMemo(() => {
    if (!def) return [];
    const sts = [...(def.stages || [])].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
    const tks = def.tasks || [];
    const wcs = def.workflow_actions || [];
    const out = [];
    sts.forEach((st, si) => {
      if (si < sts.length - 1) out.push({ from: 'stage:' + st.slug, to: 'stage:' + sts[si + 1].slug });
      tks.filter((t) => t.stage_slug === st.slug).forEach((t) => out.push({ from: 'stage:' + st.slug, to: 'task:' + (t.key || t.slug) }));
      wcs.map((w, i) => ({ w, i })).filter((x) => x.w.phase_key === st.slug).forEach(({ i }) => out.push({ from: 'stage:' + st.slug, to: 'wa:' + i }));
    });
    return out;
  }, [def]);

  if (err && !def) return <div className="err-note">{err}</div>;
  if (!def) return <div className="muted">{t('Cargando diseñador...')}</div>;

  const stages = [...(def.stages || [])].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  const tasks = def.tasks || [];
  const was = def.workflow_actions || [];

  function mutate(next) { setDef({ ...def, ...next }); setSaved(false); }

  // Usuarios candidatos para reservar una tarea: los del perfil dado (o todos si no hay perfil
  // o el perfil no tiene usuarios cargados, para no dejar el selector vacio).
  function usersForProfile(pslug) {
    if (!pslug) return users;
    const inRole = users.filter((u) => (u.roles || []).includes(pslug));
    return inRole.length ? inRole : users;
  }

  // Cambia la asignacion de una tarea. Ejecucion: manual (persona) vs automatica (motor).
  // Destino (si manual): PERFIL (pool del grupo, first-come) vs USUARIO (reservada a la persona).
  // El backend persiste assigned_profile/assigned_user en la tarea (updatePipelineStructure).
  function setTaskAssign(taskId, change) {
    mutate({ tasks: tasks.map((t) => {
      if ((t.key || t.slug) !== taskId) return t;
      const nt = { ...t };
      if ('mode' in change) {
        if (change.mode === 'automatic') { nt.assign_mode = 'automatic'; nt.assigned_user = null; }
        else nt.assign_mode = 'profile';
      }
      if ('target' in change) {
        if (change.target === 'profile') nt.assigned_user = null;
        else { const pool = usersForProfile(nt.assigned_profile); nt.assigned_user = (pool[0] && pool[0].id) ?? null; }
      }
      if ('profile' in change) { nt.assigned_profile = change.profile || null; nt.assigned_user = null; }
      if ('user' in change) {
        nt.assigned_user = change.user ? Number(change.user) : null;
        const u = users.find((x) => String(x.id) === String(change.user));
        if (u && (u.roles || []).length) nt.assigned_profile = u.roles[0]; // mantiene el perfil coherente (oposicion)
      }
      return nt;
    }) });
  }

  // --- Estructura de etapas (agregar / quitar / reordenar / renombrar) ---------
  // El backend (updatePipelineStructure) valida integridad y hace cumplir los
  // candados: quitar una etapa con una tarea de guarda candado se rechaza con
  // E_GUARD_LOCKED. Aca ademas pre-chequeamos para dar un aviso claro antes de guardar.
  function nextSortOrder() {
    return (def.stages || []).reduce((m, s) => Math.max(m, s.sort_order || 0), 0) + 1;
  }
  // Reasigna sort_order 1..N segun el orden visual de slugs recibido.
  function reindexStages(orderedSlugs) {
    const pos = new Map(orderedSlugs.map((s, i) => [s, i + 1]));
    return (def.stages || []).map((s) => ({ ...s, sort_order: pos.has(s.slug) ? pos.get(s.slug) : (s.sort_order || 0) }));
  }
  function moveStage(idx, dir) {
    const order = stages.map((s) => s.slug);
    const j = idx + dir;
    if (j < 0 || j >= order.length) return;
    [order[idx], order[j]] = [order[j], order[idx]];
    mutate({ stages: reindexStages(order) });
  }
  function reorderStage(fromSlug, toSlug) {
    if (!fromSlug || fromSlug === toSlug) return;
    const order = stages.map((s) => s.slug);
    const from = order.indexOf(fromSlug);
    const to = order.indexOf(toSlug);
    if (from < 0 || to < 0) return;
    order.splice(to, 0, order.splice(from, 1)[0]);
    mutate({ stages: reindexStages(order) });
  }
  function renameStage(stageSlug, name) {
    mutate({ stages: (def.stages || []).map((s) => (s.slug === stageSlug ? { ...s, name_i18n: { ...(s.name_i18n || {}), es: name } } : s)) });
  }
  function stageHasLockedGuard(stageSlug) {
    return tasks.filter((t) => t.stage_slug === stageSlug).some((t) => (t.guards || []).some((g) => lockedSet.has(g)));
  }
  function addStage(rawSlug, rawName) {
    const clean = String(rawSlug || '').trim().toLowerCase();
    if (!/^[a-z][a-z0-9_]*$/.test(clean)) {
      setHint(t('El identificador de la etapa debe ser minusculas, numeros y guion bajo, empezando por letra (ej: control_calidad).'));
      return false;
    }
    if ((def.stages || []).some((s) => s.slug === clean)) { setHint(t('Ya existe una etapa "{slug}".', { slug: clean })); return false; }
    const st = { slug: clean, stage_type: 'active', sort_order: nextSortOrder(), color: '#c8a24a', name_i18n: { es: (rawName || '').trim() || clean } };
    mutate({ stages: [...(def.stages || []), st] });
    setHint(t('Etapa "{slug}" agregada. Agregale tareas y acciones, y acordate de Guardar estructura.', { slug: clean }));
    return true;
  }
  // Alta rapida de etapa desde la barra (el camino mas visible; ademas de la columna
  // "Nueva etapa" del final). Genera un slug etapa_N, la agrega y la deja seleccionada.
  function quickAddStage() {
    const slugs = new Set((def.stages || []).map((s) => s.slug));
    let n = (def.stages || []).length + 1;
    let slug = 'etapa_' + n;
    while (slugs.has(slug)) { n += 1; slug = 'etapa_' + n; }
    if (addStage(slug, 'Nueva etapa')) { setView('columns'); setSel({ type: 'stage', id: slug, stageSlug: slug }); }
  }
  function removeStage(stageSlug) {
    if ((def.stages || []).length <= 1) { setHint(t('Un circuito necesita al menos una etapa.')); return; }
    if (stageHasLockedGuard(stageSlug)) {
      setHint(t('La etapa "{slug}" contiene una regla con candado puesto. Deshabilitala en Danger Zone antes de quitar la etapa.', { slug: stageSlug }));
      return;
    }
    mutate({
      stages: (def.stages || []).filter((s) => s.slug !== stageSlug),
      tasks: tasks.filter((t) => t.stage_slug !== stageSlug),
      workflow_actions: was.filter((w) => w.phase_key !== stageSlug),
    });
    if (sel && sel.stageSlug === stageSlug) setSel(null);
  }
  function addTaskToStage(stageSlug) {
    const keys = new Set(tasks.map((t) => t.key || t.slug));
    let n = tasks.length + 1;
    let taskKey = 'tarea_' + n;
    while (keys.has(taskKey)) { n += 1; taskKey = 'tarea_' + n; }
    const task = {
      key: taskKey, stage_slug: stageSlug, sort_order: tasks.filter((t) => t.stage_slug === stageSlug).length + 1,
      required: true, assign_mode: 'profile', name_i18n: { es: 'Nueva tarea' }, guards: [],
    };
    mutate({ tasks: [...tasks, task] });
    setSel({ type: 'task', id: taskKey, stageSlug });
    setHint(t('Tarea agregada a "{slug}". Renombrala en el inspector.', { slug: stageSlug }));
  }
  function renameTask(taskKey, name) {
    mutate({ tasks: tasks.map((t) => ((t.key || t.slug) === taskKey ? { ...t, name_i18n: { ...(t.name_i18n || {}), es: name } } : t)) });
  }
  // Configura la tarea como plugin: exec_view (pantalla que instancia) y validator (chequeo
  // de integridad al dar Done). Vacio => el motor cae al default (kind derivado / validate_task).
  function setTaskField(taskKey, patch) {
    mutate({ tasks: tasks.map((t) => ((t.key || t.slug) === taskKey ? { ...t, ...patch } : t)) });
  }
  function removeTask(taskKey) {
    const t = tasks.find((x) => (x.key || x.slug) === taskKey);
    if (t && (t.guards || []).some((g) => lockedSet.has(g))) {
      setHint(t('La tarea tiene una regla con candado. Deshabilitala en Danger Zone para poder quitarla.'));
      return;
    }
    mutate({ tasks: tasks.filter((x) => (x.key || x.slug) !== taskKey) });
    setSel(null);
  }

  function addActionToStage(action, stageSlug) {
    // Semilla del config: si es plugin, arrastra el binding para que el nodo NO nazca muerto
    // (sin plugin resuelto el motor devolveria plugin_no_registrado). Si es cascaron, avisa.
    const seed = action.action_type === 'plugin' && action.binding ? { plugin: action.binding } : {};
    const wa = {
      phase_key: stageSlug,
      event: action.default_event || 'on_enter',
      action_type: action.action_type,
      assign_mode: action.assign_mode || action.assign_mode_default || 'automatic',
      execution_order: (was.filter((w) => w.phase_key === stageSlug).length + 1) * 10,
      config_json: seed,
    };
    const nextWas = [...was, wa];
    mutate({ workflow_actions: nextWas });
    setSel({ type: 'wa', id: nextWas.length - 1 });
    cat.ensureSchema(cat.slugFor(wa));
    setHint(action.implemented
      ? t('Accion "{name}" agregada a la etapa {stage}. Configurala en el inspector.', { name: action.name, stage: stageSlug })
      : t('Ojo: "{name}" esta SIN IMPLEMENTAR: queda en el lienzo pero no ejecuta nada en el motor todavia.', { name: action.name }));
  }

  function removeWa(idx) {
    const nextWas = was.filter((_, i) => i !== idx);
    mutate({ workflow_actions: nextWas });
    setSel(null);
  }

  // Incluir una automatizacion (sazanami) en la etapa: se agrega como accion invoke_sazanami
  // con el slug preseteado. El motor la dispara al ejecutar la etapa (accion registrada).
  function addSazanamiToStage(sz, stageSlug) {
    const wa = {
      phase_key: stageSlug,
      event: 'on_complete',
      action_type: 'invoke_sazanami',
      assign_mode: 'automatic',
      execution_order: (was.filter((w) => w.phase_key === stageSlug).length + 1) * 10,
      config_json: { slug: sz.slug },
    };
    const nextWas = [...was, wa];
    mutate({ workflow_actions: nextWas });
    setSel({ type: 'wa', id: nextWas.length - 1, stageSlug });
    cat.ensureSchema(cat.slugFor(wa));
    setHint(t('Automatizacion "{name}" incluida en la etapa {stage} (se dispara al completar la etapa).', { name: sz.name || sz.slug, stage: stageSlug }));
  }

  // Reordenar acciones dentro de una etapa arrastrando su minitarjeta. Renumera el
  // execution_order de esa etapa (10, 20, ...) segun el nuevo orden visual.
  function reorderWa(fromIdx, toIdx) {
    if (fromIdx == null || fromIdx === toIdx) return;
    const from = was[fromIdx]; const to = was[toIdx];
    if (!from || !to || from.phase_key !== to.phase_key) return;
    const arr = was.slice();
    arr.splice(fromIdx, 1);
    const at = arr.indexOf(to);
    arr.splice(at, 0, from);
    let order = 1;
    const renum = arr.map((w) => (w.phase_key === from.phase_key ? { ...w, execution_order: order++ * 10 } : w));
    mutate({ workflow_actions: renum });
    setSel(null);
  }

  // Mover una accion ARRIBA/ABAJO dentro de su MISMA etapa (dir -1 sube, +1 baja). Nunca la
  // cambia de columna: swap con la accion vecina de la misma etapa + renumera execution_order.
  // Es el camino explicito (botones) que reemplaza al drag ambiguo que "saltaba de columna".
  function moveWaWithinStage(idx, dir) {
    const cur = was[idx];
    if (!cur) return;
    const stageIdxs = was.map((w, i) => ({ w, i })).filter(({ w }) => w.phase_key === cur.phase_key).map(({ i }) => i);
    const pos = stageIdxs.indexOf(idx);
    const swapPos = pos + dir;
    if (swapPos < 0 || swapPos >= stageIdxs.length) return; // ya esta en el borde de su columna
    const j = stageIdxs[swapPos];
    const arr = was.slice();
    [arr[idx], arr[j]] = [arr[j], arr[idx]];
    let order = 1;
    const renum = arr.map((w) => (w.phase_key === cur.phase_key ? { ...w, execution_order: order++ * 10 } : w));
    mutate({ workflow_actions: renum });
    setSel({ type: 'wa', id: j, stageSlug: cur.phase_key }); // la seleccion sigue a la accion movida
  }

  function updateWaConfig(idx, config_json) {
    const nextWas = was.map((w, i) => (i === idx ? { ...w, config_json } : w));
    mutate({ workflow_actions: nextWas });
  }

  function updateTaskGuards(taskKey, guards) {
    const nextTasks = tasks.map((t) => ((t.key || t.slug) === taskKey ? { ...t, guards } : t));
    mutate({ tasks: nextTasks });
  }

  function tryRemoveGuard(task, guard) {
    const taskKey = task.key || task.slug;
    if (lockedSet.has(guard)) {
      setHint(t('La regla "{guard}" tiene el candado puesto. Para quitarla, deshabilita el candado en la pestaña Danger Zone.', { guard }));
      return;
    }
    updateTaskGuards(taskKey, (task.guards || []).filter((g) => g !== guard));
  }

  // --- Lienzo libre (n8n): handlers de reposicion / seleccion (los nodos/aristas se
  //     memorizan arriba, antes de los early-return, para preservar el orden de hooks). ---
  function moveNode(id, x, y) { mutate({ ui_layout: { ...(def.ui_layout || {}), [id]: { x, y } } }); }
  // Una tarea se identifica por `key`; las definiciones viejas usan `slug`. La busqueda
  // por identificador queda en un solo lugar en vez de repetir la equivalencia.
  const findTask = (k) => tasks.find((x) => (x.key || x.slug) === k);
  function selectNode(id) {
    if (id.startsWith('task:')) {
      // El id del nodo es `task:<identificador>` (ver canvasNodes): esto es la inversa,
      // recupera el identificador de la tarea para seleccionarla en el inspector.
      const picked = id.slice(5);
      const t = findTask(picked);
      setSel({ type: 'task', id: picked, stageSlug: t?.stage_slug });
    }
    else if (id.startsWith('wa:')) { const i = Number(id.slice(3)); setSel({ type: 'wa', id: i, stageSlug: was[i]?.phase_key }); cat.ensureSchema(cat.slugFor(was[i])); }
    else if (id.startsWith('stage:')) { const sl = id.slice(6); setSel({ type: 'stage', id: sl, stageSlug: sl }); }
  }
  // Borrar un nodo del lienzo libre: rutea al quitar correcto (respeta candados adentro).
  function deleteNode(id) {
    if (id.startsWith('task:')) removeTask(id.slice(5));
    else if (id.startsWith('wa:')) removeWa(Number(id.slice(3)));
    else if (id.startsWith('stage:')) removeStage(id.slice(6));
  }
  const selStageSlug = (sel && sel.stageSlug) || stages[0]?.slug;

  async function save() {
    setErr(null); setSaving(true); setSaved(false);
    try {
      const out = await api.admin.savePipelineStructure(slug, {
        stages: def.stages, tasks: def.tasks, workflow_actions: def.workflow_actions,
        name_i18n: def.name_i18n, description_i18n: def.description_i18n, icon: def.icon, kanji: def.kanji,
        ui_layout: def.ui_layout || {},
      });
      setDef(out);
      setSaved(true);
    } catch (e) {
      setErr(e.body?.error?.why || e.body?.error?.what || e.message || t('No se pudo guardar'));
    } finally {
      setSaving(false);
    }
  }

  const selTask = sel?.type === 'task' ? tasks.find((t) => (t.key || t.slug) === sel.id) : null;
  const selWa = sel?.type === 'wa' ? was[sel.id] : null;
  const selStage = sel?.type === 'stage' ? stages.find((s) => s.slug === sel.id) : null;

  return (
    <div {...nac('view.designer.kawa', 'region')}>
      <div className="designer-toolbar">
        <button className="btn-ghost" onClick={onClose} {...nac('designer.close', 'action', 'dismiss')}>← {t('Volver')}</button>
        <div className="designer-title">{t('Diseñador de circuito:')} <strong>{def.name_i18n?.es || slug}</strong></div>
        <div className="spacer" />
        <button className="btn-ghost" onClick={quickAddStage} title={t('Agregar una etapa nueva al circuito')} style={{ marginRight: 8 }} {...nac('designer.stage_quickadd', 'action', 'open')}>＋ {t('Nueva etapa')}</button>
        <div className="view-toggle" role="group" style={{ marginRight: 8 }}>
          <button className={'btn-ghost' + (view === 'columns' ? ' on' : '')} onClick={() => setView('columns')} {...nac('designer.view_columns', 'action', 'open', { state: view === 'columns' ? 'selected' : null })}>{t('Columnas')}</button>
          <button className={'btn-ghost' + (view === 'canvas' ? ' on' : '')} onClick={() => setView('canvas')} {...nac('designer.view_canvas', 'action', 'open', { state: view === 'canvas' ? 'selected' : null })}>{t('Lienzo libre')}</button>
        </div>
        {saved && <span className="pill on" style={{ marginRight: 8 }}>{t('guardado')}</span>}
        <button className="btn-primary" disabled={saving} onClick={save} {...nac('designer.save', 'action', 'submit', { state: saving ? 'disabled' : null })}>{saving ? t('Guardando...') : t('Guardar estructura')}</button>
      </div>
      {err && <div className="err-note">{err}</div>}
      {hint && <div className="notice" onClick={() => setHint(null)}>{hint}</div>}

      <div className="designer-layout">
        <ActionPalette actions={cat.list} onPick={(a) => addActionToStage(a, selStageSlug)} sazanamis={sazanamis} onPickSazanami={(s) => addSazanamiToStage(s, selStageSlug)} />

        {view === 'canvas' && (
          <div className="designer-canvas-wrap" {...nac('designer.canvas', 'region')}>
            <div className="notice" style={{ margin: '0 0 8px' }}>{t('Vista lienzo: arrastra los nodos para ordenarlos; la posicion se guarda. Las etapas van encadenadas (E→E) y cada tarea/accion cuelga de su etapa. La estructura (agregar/quitar/reordenar etapas) y los candados se editan en la vista Columnas. Nodo seleccionado:')} <strong>{selStageSlug || '-'}</strong>.</div>
            <FlowCanvas nodes={canvasNodes} edges={canvasEdges} onMove={moveNode} onSelect={selectNode} onDelete={deleteNode} selectedId={sel?.type === 'task' ? 'task:' + sel.id : sel?.type === 'wa' ? 'wa:' + sel.id : sel?.type === 'stage' ? 'stage:' + sel.id : null} />
          </div>
        )}

        {view === 'columns' && (
        <div className="designer-canvas" {...nac('designer.canvas', 'region')}>
          {stages.map((st, sIdx) => {
            const stageTasks = tasks.filter((t) => t.stage_slug === st.slug);
            const stageWas = was.map((w, i) => ({ w, i })).filter(({ w }) => w.phase_key === st.slug);
            const stLocked = stageHasLockedGuard(st.slug);
            return (
              <div
                className={'designer-stage' + (dragSlug === st.slug ? ' dragging' : '')}
                key={st.slug}
                onDragOver={(e) => { if (dragSlug) e.preventDefault(); }}
                onDrop={(e) => { e.preventDefault(); reorderStage(dragSlug, st.slug); setDragSlug(null); }}
                {...nac('designer.stage.' + st.slug, 'region')}
              >
                <div
                  className="designer-stage-head"
                  style={{ borderColor: st.color || 'var(--border)' }}
                  draggable
                  onDragStart={() => setDragSlug(st.slug)}
                  onDragEnd={() => setDragSlug(null)}
                  title={t('Arrastra para reordenar la etapa')}
                  {...nac('designer.stage_drag.' + st.slug, 'action', 'move')}
                >
                  <span className="drag-grip" aria-hidden="true">⠿</span>
                  <span className="dot" style={{ background: st.color || '#888' }} />
                  <input
                    className="stage-name-input"
                    value={st.name_i18n?.es || st.slug}
                    onChange={(e) => renameStage(st.slug, e.target.value)}
                    onClick={(e) => e.stopPropagation()}
                    {...nac('designer.stage_rename.' + st.slug, 'field')}
                  />
                </div>
                <div className="designer-stage-controls">
                  <button className="chip-x" disabled={sIdx === 0} onClick={() => moveStage(sIdx, -1)} title={t('Subir etapa')} {...nac('designer.stage_up.' + st.slug, 'action')}>↑</button>
                  <button className="chip-x" disabled={sIdx === stages.length - 1} onClick={() => moveStage(sIdx, 1)} title={t('Bajar etapa')} {...nac('designer.stage_down.' + st.slug, 'action')}>↓</button>
                  <span className="spacer" />
                  <button
                    className="chip-x danger"
                    onClick={() => removeStage(st.slug)}
                    title={stLocked ? t('Contiene una regla con candado: deshabilitala en Danger Zone') : t('Quitar etapa')}
                    {...nac('designer.stage_remove.' + st.slug, 'action', 'dismiss', { state: stLocked ? 'readonly' : null })}
                  >🗑</button>
                </div>
                {stageTasks.map((tk) => {
                  const taskKey = tk.key || tk.slug;
                  const active = sel?.type === 'task' && sel.id === taskKey;
                  const taskLocked = (tk.guards || []).some((g) => lockedSet.has(g));
                  return (
                    <div key={taskKey} className={'designer-node task' + (active ? ' active' : '')} onClick={() => setSel({ type: 'task', id: taskKey, stageSlug: st.slug })} {...nac('designer.node.t_' + taskKey, 'action', 'open', { state: active ? 'selected' : null })}>
                      <button
                        className="designer-node-del"
                        onClick={(e) => { e.stopPropagation(); removeTask(taskKey); }}
                        title={taskLocked ? t('Tiene una regla con candado: deshabilitala en Danger Zone') : t('Quitar tarea')}
                        {...nac('designer.node_del.t_' + taskKey, 'action', 'dismiss', { state: taskLocked ? 'readonly' : null })}
                      >×</button>
                      <div className="node-name"><FnIcon name="list" />{tk.name_i18n?.es || taskKey}</div>
                      <div className="node-guards">
                        {(tk.guards || []).map((g) => (
                          <span key={g} className={'chip guard' + (lockedSet.has(g) ? ' locked' : sensitiveSet.has(g) ? ' sensitive' : '')} {...nac('designer.guard.' + taskKey + '.' + g, 'value')}>
                            {lockedSet.has(g) ? '🔒 ' : ''}{g}
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })}
                {stageWas.map(({ w, i }, waPos) => {
                  const active = sel?.type === 'wa' && sel.id === i;
                  return (
                    <div
                      key={'wa' + i}
                      className={'designer-node action' + (active ? ' active' : '') + (dragWa === i ? ' dragging' : '')}
                      draggable
                      onDragStart={(e) => { setDragWa(i); if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'; }}
                      onDragEnd={() => setDragWa(null)}
                      onDragOver={(e) => { if (dragWa != null && was[dragWa]?.phase_key === st.slug) e.preventDefault(); }}
                      onDrop={(e) => { e.preventDefault(); reorderWa(dragWa, i); setDragWa(null); }}
                      onClick={() => { setSel({ type: 'wa', id: i, stageSlug: st.slug }); cat.ensureSchema(cat.slugFor(w)); }}
                      {...nac('designer.node.w_' + i, 'action', 'open', { state: active ? 'selected' : null })}
                    >
                      <button
                        className="designer-node-del"
                        onClick={(e) => { e.stopPropagation(); removeWa(i); }}
                        title={t('Quitar accion')}
                        {...nac('designer.node_del.w_' + i, 'action', 'dismiss')}
                      >×</button>
                      <div className="node-name"><span className="drag-grip" aria-hidden="true">⠿</span><FnIcon name={iconForAction(w.action_type, w.config_json?.plugin)} />{w.action_type}</div>
                      <div className="muted" style={{ fontSize: 11 }}>{w.event} · {t('orden')} {w.execution_order}</div>
                      {/* Reordenar DENTRO de la misma columna (no cambia de etapa). */}
                      <div className="designer-node-order" style={{ display: 'flex', gap: 4, marginTop: 6, justifyContent: 'flex-end' }}>
                        <button
                          className="chip-x"
                          disabled={waPos === 0}
                          onClick={(e) => { e.stopPropagation(); moveWaWithinStage(i, -1); }}
                          title={t('Subir la accion en esta etapa')}
                          {...nac('designer.wa_up.w_' + i, 'action')}
                        >↑</button>
                        <button
                          className="chip-x"
                          disabled={waPos === stageWas.length - 1}
                          onClick={(e) => { e.stopPropagation(); moveWaWithinStage(i, 1); }}
                          title={t('Bajar la accion en esta etapa')}
                          {...nac('designer.wa_down.w_' + i, 'action')}
                        >↓</button>
                      </div>
                    </div>
                  );
                })}
                <button className="designer-add-task" onClick={() => addTaskToStage(st.slug)} {...nac('designer.stage_addtask.' + st.slug, 'action', 'open')}>+ {t('tarea')}</button>
                <div className="designer-stage-hint muted">{t('Elegi esta etapa y agrega una accion desde la paleta.')}</div>
              </div>
            );
          })}
          <AddStageColumn onAdd={addStage} />
        </div>
        )}

        <div className="designer-inspector" {...nac('designer.inspector', 'region')}>
          {!sel && <div className="muted">{t('Hace click en un nodo para configurarlo.')}</div>}
          {selStage && (
            <div {...nac('designer.stage_inspector.' + selStage.slug, 'region')}>
              <div className="designer-inspector-head">{t('Etapa:')} {selStage.name_i18n?.es || selStage.slug}</div>
              <div className="field"><label className="field-label">{t('Nombre de la etapa')}</label>
                <input className="input" value={selStage.name_i18n?.es || ''} onChange={(e) => renameStage(selStage.slug, e.target.value)} {...nac('designer.stage_inspector_name.' + selStage.slug, 'field')} />
              </div>
              <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>{t('Esta etapa esta seleccionada: las acciones que agregues desde la paleta van a esta etapa. Reordenar/quitar etapas se hace en la vista Columnas.')}</div>
            </div>
          )}
          {selTask && (
            <div>
              <div className="designer-inspector-head">{t('Tarea:')} {selTask.name_i18n?.es || sel.id}</div>
              <div className="field"><label className="field-label">{t('Nombre de la tarea')}</label>
                <input className="input" value={selTask.name_i18n?.es || ''} onChange={(e) => renameTask(sel.id, e.target.value)} {...nac('designer.task_name.' + sel.id, 'field')} />
              </div>
              <button className="btn-ghost" onClick={() => removeTask(sel.id)} title={t('Quitar la tarea del lienzo')} {...nac('designer.task_remove.' + sel.id, 'action', 'dismiss')}>{t('Quitar tarea')}</button>

              {selTask.assign_mode !== 'automatic' && (
                <div className="designer-taskexec" style={{ marginTop: 12, padding: 10, border: '1px solid var(--line, #333)', borderRadius: 8 }} {...nac('designer.task_exec_cfg.' + sel.id, 'region')}>
                  <div className="field-label" style={{ marginBottom: 6 }}>{t('Que hace esta tarea (plugins configurables)')}</div>
                  <div className="field"><label className="field-label">{t('Pantalla de ejecucion (exec_view)')}</label>
                    {(() => {
                      const opts = taskPlugins.exec_views || [];
                      const cur = selTask.exec_view || '';
                      const has = opts.some((v) => v.value === cur);
                      const derived = selTask.mobile_action_type
                        ? (({ scan_barcode: 'scan', scan_qr: 'scan', inventory_count: 'inventory_count', capture_signature: 'sign', request_approval: 'approval' })[selTask.mobile_action_type] || 'form')
                        : 'form';
                      return (
                        <select className="select" value={cur}
                          onChange={(e) => setTaskField(sel.id, { exec_view: e.target.value || undefined })}
                          {...nac('designer.task_execview.' + sel.id, 'field')}>
                          <option value="">{t('Automatico (default: {v})', { v: derived })}</option>
                          {opts.map((v) => <option key={v.value} value={v.value}>{v.label} ({v.value})</option>)}
                          {cur && !has && <option value={cur}>{cur} {t('(personalizado)')}</option>}
                        </select>
                      );
                    })()}
                  </div>
                  <div className="field" style={{ marginTop: 8 }}><label className="field-label">{t('Validador de integridad (validator)')}</label>
                    {(() => {
                      const opts = taskPlugins.validators || [];
                      const cur = selTask.validator || '';
                      const has = opts.some((v) => v.slug === cur);
                      return (
                        <select className="select" value={cur}
                          onChange={(e) => setTaskField(sel.id, { validator: e.target.value || undefined })}
                          {...nac('designer.task_validator.' + sel.id, 'field')}>
                          <option value="">Default (validate_task)</option>
                          {opts.map((v) => <option key={v.slug} value={v.slug}>{v.label} ({v.slug})</option>)}
                          {cur && !has && <option value={cur}>{cur} {t('(personalizado)')}</option>}
                        </select>
                      );
                    })()}
                  </div>
                  <div className="muted" style={{ marginTop: 8, fontSize: 12 }}>
                    {t('Campos que valida al dar Done:')} {(() => {
                      const req = (selTask.validate && selTask.validate.required_fields) || [];
                      const typed = (selTask.fields || []).filter((f) => f && f.required && f.key).map((f) => f.key);
                      const all = [...new Set([...req, ...typed])];
                      return all.length ? all.join(', ') : t('ninguno declarado');
                    })()}.
                  </div>
                  <div className="muted" style={{ marginTop: 4, fontSize: 12 }}>
                    {t('Al ejecutarse en la cola, esta tarea instancia')} <strong>{selTask.exec_view || (selTask.mobile_action_type ? t('la pantalla del verbo') : t('un formulario'))}</strong> {t('y al confirmar corre')} <strong>{selTask.validator || 'validate_task'}</strong>. {t('Vacio = el motor usa el default.')}
                  </div>
                </div>
              )}

              <div className="field" style={{ marginTop: 12 }}><label className="field-label">{t('Ejecucion')}</label>
                <select className="select" value={selTask.assign_mode === 'automatic' ? 'automatic' : 'manual'}
                  onChange={(e) => setTaskAssign(sel.id, { mode: e.target.value })} {...nac('designer.task_exec.' + sel.id, 'field')}>
                  <option value="manual">{t('Manual (la hace una persona)')}</option>
                  <option value="automatic">{t('Automatica (la ejecuta el motor)')}</option>
                </select>
              </div>
              {selTask.assign_mode !== 'automatic' && (
                <div className="field" style={{ marginTop: 10 }}><label className="field-label">{t('Asignar a')}</label>
                  <select className="select" value={selTask.assigned_user != null ? 'user' : 'profile'}
                    onChange={(e) => setTaskAssign(sel.id, { target: e.target.value })} {...nac('designer.task_target.' + sel.id, 'field')}>
                    <option value="profile">{t('Perfil (grupo, la toma el primero)')}</option>
                    <option value="user">{t('Usuario especifico (reservada)')}</option>
                  </select>
                  {selTask.assigned_user == null ? (
                    <select className="select" style={{ marginTop: 6 }} value={selTask.assigned_profile || ''}
                      onChange={(e) => setTaskAssign(sel.id, { profile: e.target.value })} {...nac('designer.task_profile.' + sel.id, 'field')}>
                      <option value="">{t('(segun la etapa / oposicion)')}</option>
                      {roles.map((p) => <option key={p.slug} value={p.slug}>{p.name || p.slug}</option>)}
                    </select>
                  ) : (
                    <select className="select" style={{ marginTop: 6 }} value={String(selTask.assigned_user)}
                      onChange={(e) => setTaskAssign(sel.id, { user: e.target.value })} {...nac('designer.task_user.' + sel.id, 'field')}>
                      <option value="">{t('(elegi un usuario)')}</option>
                      {usersForProfile(selTask.assigned_profile).map((u) => (
                        <option key={u.id} value={String(u.id)}>{(u.full_name || u.username) + ((u.roles || []).length ? ' - ' + u.roles.join('/') : '')}</option>
                      ))}
                    </select>
                  )}
                  <div className="muted" style={{ marginTop: 6, fontSize: 12 }}>
                    {t('Perfil: la tarea va a la cola del grupo y manda el primero que la toma. Usuario: queda reservada a esa persona (aparece solo en su cola). El candado por oposicion sigue firme.')}
                  </div>
                </div>
              )}

              <div className="field" style={{ marginTop: 10 }}><label className="field-label">{t('Reglas (guards)')}</label>
                <div className="node-guards">
                  {(selTask.guards || []).length === 0 && <span className="muted">{t('sin reglas')}</span>}
                  {(selTask.guards || []).map((g) => (
                    <span key={g} className={'chip guard' + (lockedSet.has(g) ? ' locked' : '')}>
                      {lockedSet.has(g) ? '🔒 ' : ''}{g}
                      <button className="chip-x" onClick={() => tryRemoveGuard(selTask, g)} title={lockedSet.has(g) ? t('Candado puesto: deshabilitalo en Danger Zone') : t('Quitar regla')} {...nac('designer.guard_remove.' + (selTask.key || selTask.slug) + '.' + g, 'action', 'dismiss', { state: lockedSet.has(g) ? 'readonly' : null })}>×</button>
                    </span>
                  ))}
                </div>
                <div className="muted" style={{ marginTop: 6, fontSize: 12 }}>{t('Las reglas con 🔒 son candados: no se pueden quitar sin deshabilitarlas en Danger Zone.')}</div>
              </div>
              <label className="field-label" style={{ marginTop: 10 }}>{t('Config de la guarda (JSON, opcional)')}</label>
              <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>{t('Solo aplica si la tarea usa una guarda que necesita parametros (ej: location_kind). Una tarea manual que abre una pantalla no necesita guard_config: su logica vive en exec_view + validator (arriba).')}</div>
              <SchemaForm schema={{}} value={selTask.guard_config || {}} onChange={(gc) => mutate({ tasks: tasks.map((t) => ((t.key || t.slug) === sel.id ? { ...t, guard_config: gc } : t)) })} idPrefix="designer.task" />
              <label className="field-label" style={{ marginTop: 10 }}>{t('JSON de la tarea (espejo, solo lectura)')}</label>
              <textarea className="input designer-json" readOnly rows={Math.min(16, Math.max(6, JSON.stringify(selTask, null, 2).split('\n').length))} value={JSON.stringify(selTask, null, 2)} {...nac('designer.task_json.' + sel.id, 'value')} />
            </div>
          )}
          {selWa && (() => {
            const waSlug = cat.slugFor(selWa);
            const waSchema = cat.schemaFor(selWa);
            const waImpl = waSlug ? cat.list.find((a) => a.slug === waSlug)?.implemented : false;
            const hasForm = waSchema && !Array.isArray(waSchema) && waSchema.properties && Object.keys(waSchema.properties).length > 0;
            return (
            <div>
              <div className="designer-inspector-head">{t('Accion:')} {selWa.action_type}{selWa.config_json?.plugin ? ' · ' + selWa.config_json.plugin : ''}</div>
              <div className="muted" style={{ marginBottom: 6 }}>{t('Etapa')} {selWa.phase_key} · {t('evento')} {selWa.event}</div>
              {waSlug && !waImpl && <div className="notice danger" style={{ marginBottom: 6 }}>{t('Accion sin implementar: no ejecuta nada en el motor todavia.')}</div>}
              <button className="btn-ghost" onClick={() => removeWa(sel.id)} {...nac('designer.node_remove', 'action', 'dismiss')}>{t('Quitar del lienzo')}</button>
              <label className="field-label" style={{ marginTop: 10 }}>{t('Configuracion de la accion')}{hasForm ? '' : t(' (JSON libre)')}</label>
              <SchemaForm schema={waSchema} value={selWa.config_json || {}} onChange={(cfg) => updateWaConfig(sel.id, cfg)} idPrefix="designer.wa" optionsFor={connectorOptions} />
            </div>
            );
          })()}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// SazanamiDesigner: cadena ordenada de acciones + disparador.
// ---------------------------------------------------------------------------
export function SazanamiDesigner({ slug, onClose }) {
  const [def, setDef] = useState(null);
  const [sel, setSel] = useState(null); // indice del paso
  const [err, setErr] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const cat = useActionCatalog();
  const connectorOptions = useConnectors(); // selectores de conector para acciones de integracion

  useEffect(() => {
    let alive = true;
    api.admin.sazanamiFull(slug).then((d) => alive && setDef(d)).catch((e) => alive && setErr(e.message));
    return () => { alive = false; };
  }, [slug]);

  // Nodos/aristas del lienzo (trigger + pasos). Se calculan desde `def` (nullable) para
  // que los hooks corran siempre en el mismo orden, aun antes de que cargue la ficha.
  const canvasNodes = useMemo(() => {
    if (!def) return [];
    const layout = def.ui_layout || {};
    const ch = def.chain_json || [];
    const out = [{ id: 'trigger', ...(layout.trigger || { x: 30, y: 40 }), title: '▶ ' + (def.trigger_type || 'manual'), subtitle: t('disparador'), kind: 'trigger', badge: '▶', canIn: false, canDelete: false }];
    ch.forEach((s, i) => {
      const id = 'step:' + i;
      out.push({ id, ...(layout[id] || { x: 30 + (i + 1) * 230, y: 40 }), title: s.action_type + (s.config_template?.plugin ? ' · ' + s.config_template.plugin : ''), subtitle: 'on_failure: ' + (s.on_failure || 'continue'), kind: 'action', badge: 'A', icon: iconForAction(s.action_type, s.config_template?.plugin) });
    });
    return out;
  }, [def]);
  const canvasEdges = useMemo(() => {
    if (!def) return [];
    const ch = def.chain_json || [];
    const out = [];
    if (ch.length) out.push({ from: 'trigger', to: 'step:0' });
    for (let i = 0; i < ch.length - 1; i += 1) out.push({ from: 'step:' + i, to: 'step:' + (i + 1) });
    return out;
  }, [def]);

  if (err && !def) return <div className="err-note">{err}</div>;
  if (!def) return <div className="muted">{t('Cargando diseñador...')}</div>;

  const chain = def.chain_json || [];
  function mutate(next) { setDef({ ...def, ...next }); setSaved(false); }
  function addStep(action) {
    const seed = action.action_type === 'plugin' && action.binding ? { plugin: action.binding } : {};
    const step = { action_type: action.action_type, config_template: seed, on_failure: 'continue' };
    const next = [...chain, step];
    mutate({ chain_json: next });
    setSel(next.length - 1);
    cat.ensureSchema(cat.slugFor(step));
  }
  function removeStep(idx) { mutate({ chain_json: chain.filter((_, i) => i !== idx) }); setSel(null); }
  function move(idx, dir) {
    const j = idx + dir;
    if (j < 0 || j >= chain.length) return;
    const next = [...chain];
    [next[idx], next[j]] = [next[j], next[idx]];
    mutate({ chain_json: next });
    setSel(j);
  }
  function updateStepConfig(idx, config_template) { mutate({ chain_json: chain.map((s, i) => (i === idx ? { ...s, config_template } : s)) }); }

  // --- Lienzo libre (n8n): handlers (los nodos/aristas se memorizan arriba). ---
  function moveNode(id, x, y) { mutate({ ui_layout: { ...(def.ui_layout || {}), [id]: { x, y } } }); }
  function selectNode(id) {
    if (id === 'trigger') { setSel('trigger'); return; }
    const i = Number(id.split(':')[1]);
    setSel(i); cat.ensureSchema(cat.slugFor(chain[i]));
  }
  // Cablear A_out -> B_in: "B corre despues de A". Reubica B justo detras de A.
  function connectNodes(fromId, toId) {
    if (toId === 'trigger') return; // el trigger no tiene entrada
    const toIdx = Number(toId.split(':')[1]);
    const item = chain[toIdx];
    if (!item) return;
    const rest = chain.filter((_, i) => i !== toIdx);
    if (fromId === 'trigger') {
      mutate({ chain_json: [item, ...rest] });
      setSel(0);
    } else {
      const fromItem = chain[Number(fromId.split(':')[1])];
      const pos = rest.indexOf(fromItem);
      if (pos < 0) return;
      rest.splice(pos + 1, 0, item);
      mutate({ chain_json: rest });
      setSel(pos + 1);
    }
  }

  async function save() {
    setErr(null); setSaving(true); setSaved(false);
    try {
      const out = await api.admin.updateSazanami(slug, { trigger_type: def.trigger_type, trigger_config_json: def.trigger_config_json, chain_json: def.chain_json, ui_layout: def.ui_layout || {} });
      setSaved(true);
      setDef({ ...def, version: out.version });
    } catch (e) { setErr(e.body?.error?.why || e.message || t('No se pudo guardar')); }
    finally { setSaving(false); }
  }

  const selStep = typeof sel === 'number' ? chain[sel] : null;
  return (
    <div {...nac('view.designer.sazanami', 'region')}>
      <div className="designer-toolbar">
        <button className="btn-ghost" onClick={onClose} {...nac('designer.close', 'action', 'dismiss')}>← {t('Volver')}</button>
        <div className="designer-title">{t('Diseñador de automatizacion:')} <strong>{def.name_i18n?.es || slug}</strong></div>
        <div className="spacer" />
        {saved && <span className="pill on" style={{ marginRight: 8 }}>{t('guardado')}</span>}
        <button className="btn-primary" disabled={saving} onClick={save} {...nac('designer.save', 'action', 'submit')}>{saving ? t('Guardando...') : t('Guardar cadena')}</button>
      </div>
      {err && <div className="err-note">{err}</div>}
      <div className="designer-layout">
        <ActionPalette actions={cat.list} onPick={addStep} />
        <div className="designer-canvas-wrap" {...nac('designer.canvas', 'region')}>
          <div className="notice" style={{ margin: '0 0 8px' }}>{t('Vista lienzo: arrastra los nodos para acomodarlos. Para cablear, hace click en la salida (○ derecha) de un nodo y luego en la entrada (○ izquierda) del siguiente: lo que quede cableado es el orden en que se ejecuta.')}</div>
          <FlowCanvas nodes={canvasNodes} edges={canvasEdges} onMove={moveNode} onSelect={selectNode} onConnect={connectNodes} onDelete={(id) => { if (id.startsWith('step:')) removeStep(Number(id.split(':')[1])); }} selectedId={sel === 'trigger' ? 'trigger' : typeof sel === 'number' ? 'step:' + sel : null} />
          {chain.length === 0 && <div className="muted" style={{ marginTop: 8 }}>{t('Agrega acciones desde la paleta para armar la cadena.')}</div>}
        </div>
        <div className="designer-inspector" {...nac('designer.inspector', 'region')}>
          {sel == null && <div className="muted">{t('Hace click en un nodo para configurarlo.')}</div>}
          {sel === 'trigger' && (
            <div {...nac('designer.trigger_inspector', 'region')}>
              <div className="designer-inspector-head">{t('Disparador')}</div>
              <div className="field"><label className="field-label">{t('Tipo de disparador')}</label>
                <select className="select" value={def.trigger_type} onChange={(e) => mutate({ trigger_type: e.target.value })} {...nac('designer.trigger_type', 'field')}>
                  {['manual', 'stock_changed', 'schedule_cron', 'movement_created', 'lot_finished', 'message_received'].map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
              <label className="field-label" style={{ marginTop: 10 }}>{t('Config del disparador (JSON)')}</label>
              <SchemaForm schema={{}} value={def.trigger_config_json || {}} onChange={(cfg) => mutate({ trigger_config_json: cfg })} idPrefix="designer.trigger" />
            </div>
          )}
          {selStep && (
            <div>
              <div className="designer-inspector-head">{t('Paso {n} de {total}:', { n: sel + 1, total: chain.length })} {selStep.action_type}</div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button className="btn-ghost" onClick={() => move(sel, -1)} disabled={sel === 0} {...nac('designer.step_up.' + sel, 'action')}>↑ {t('Subir')}</button>
                <button className="btn-ghost" onClick={() => move(sel, 1)} disabled={sel === chain.length - 1} {...nac('designer.step_down.' + sel, 'action')}>↓ {t('Bajar')}</button>
                <button className="btn-ghost" onClick={() => removeStep(sel)} {...nac('designer.node_remove', 'action', 'dismiss')}>{t('Quitar paso')}</button>
              </div>
              <div className="field" style={{ marginTop: 8 }}><label className="field-label">on_failure</label>
                <select className="select" value={selStep.on_failure || 'continue'} onChange={(e) => mutate({ chain_json: chain.map((s, i) => (i === sel ? { ...s, on_failure: e.target.value } : s)) })} {...nac('designer.step_onfailure', 'field')}>
                  {['continue', 'stop', 'retry'].map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              </div>
              <label className="field-label" style={{ marginTop: 10 }}>{t('Config del paso')}</label>
              <SchemaForm schema={cat.schemaFor(selStep)} value={selStep.config_template || {}} onChange={(cfg) => updateStepConfig(sel, cfg)} idPrefix="designer.step" optionsFor={connectorOptions} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// ActionEditor: edita la implementacion de una accion de la paleta.
// ---------------------------------------------------------------------------
export function ActionEditor({ slug, onClose }) {
  const [def, setDef] = useState(null);
  const [err, setErr] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let alive = true;
    api.admin.actionFull(slug).then((d) => alive && setDef(d)).catch((e) => alive && setErr(e.message));
    return () => { alive = false; };
  }, [slug]);

  if (err && !def) return <div className="err-note">{err}</div>;
  if (!def) return <div className="muted">{t('Cargando accion...')}</div>;

  function mutate(next) { setDef({ ...def, ...next }); setSaved(false); }
  async function save() {
    setErr(null); setSaving(true); setSaved(false);
    try {
      await api.admin.updateAction(slug, {
        name_i18n: def.name_i18n, action_type: def.action_type, default_event: def.default_event,
        assign_mode_default: def.assign_mode_default, config_schema_json: def.config_schema_json, config_template_json: def.config_template_json,
      });
      setSaved(true);
    } catch (e) { setErr(e.body?.error?.why || e.message || t('No se pudo guardar')); }
    finally { setSaving(false); }
  }
  function setJson(field, text) {
    try { mutate({ [field]: text.trim() ? JSON.parse(text) : {} }); setErr(null); }
    catch (e) { setErr(t('JSON invalido en {field}: {msg}', { field, msg: e.message })); }
  }

  return (
    <div {...nac('view.designer.action', 'region')}>
      <div className="designer-toolbar">
        <button className="btn-ghost" onClick={onClose} {...nac('designer.close', 'action', 'dismiss')}>← {t('Volver')}</button>
        <div className="designer-title">{t('Editor de accion:')} <strong>{def.name_i18n?.es || slug}</strong></div>
        <div className="spacer" />
        {saved && <span className="pill on" style={{ marginRight: 8 }}>{t('guardado')}</span>}
        <button className="btn-primary" disabled={saving} onClick={save} {...nac('designer.save', 'action', 'submit')}>{saving ? t('Guardando...') : t('Guardar accion')}</button>
      </div>
      {err && <div className="err-note">{err}</div>}
      <div className="form-grid" style={{ maxWidth: 720 }}>
        <div className="field"><label className="field-label">{t('Nombre (es)')}</label><input className="input" value={def.name_i18n?.es || ''} onChange={(e) => mutate({ name_i18n: { ...def.name_i18n, es: e.target.value } })} {...nac('action.name', 'field')} /></div>
        <div className="field"><label className="field-label">{t('Tipo (action_type)')}</label><input className="input" value={def.action_type || ''} onChange={(e) => mutate({ action_type: e.target.value })} {...nac('action.type', 'field')} /></div>
        <div className="field"><label className="field-label">{t('Evento por defecto')}</label>
          <select className="select" value={def.default_event} onChange={(e) => mutate({ default_event: e.target.value })} {...nac('action.event', 'field')}>
            {['on_enter', 'on_complete', 'on_exit'].map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </div>
        <div className="field"><label className="field-label">{t('Asignacion')}</label>
          <select className="select" value={def.assign_mode_default} onChange={(e) => mutate({ assign_mode_default: e.target.value })} {...nac('action.assign', 'field')}>
            {['automatic', 'profile', 'user'].map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </div>
      </div>
      <div style={{ marginTop: 12 }}>
        <label className="field-label">{t('Contrato de entrada (config_schema_json) — variables que pide la accion')}</label>
        <textarea className="input designer-json" rows={8} defaultValue={JSON.stringify(def.config_schema_json || {}, null, 2)} onChange={(e) => setJson('config_schema_json', e.target.value)} {...nac('action.schema_json', 'field')} />
      </div>
      <div style={{ marginTop: 12 }}>
        <label className="field-label">{t('Implementacion (config_template_json) — direccion del plugin y variables de salida')}</label>
        <textarea className="input designer-json" rows={8} defaultValue={JSON.stringify(def.config_template_json || {}, null, 2)} onChange={(e) => setJson('config_template_json', e.target.value)} {...nac('action.template_json', 'field')} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// DangerZone: candados de las guardas sensibles.
// ---------------------------------------------------------------------------
export function DangerZone() {
  const [guards, setGuards] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(null); // guard en transito
  const [confirming, setConfirming] = useState(null); // guard a confirmar antes de deshabilitar

  async function reload() { try { const g = await api.admin.guardLocks(); setGuards(g.guards || []); } catch (e) { setErr(e.message); } }
  useEffect(() => { reload(); }, []);

  async function disable(name) {
    setErr(null); setBusy(name);
    try { const g = await api.admin.disableLock(name); setGuards(g.guards || []); setConfirming(null); }
    catch (e) { setErr(e.body?.error?.why || e.message); }
    finally { setBusy(null); }
  }
  async function enable(name) {
    setErr(null); setBusy(name);
    try { const g = await api.admin.enableLock(name); setGuards(g.guards || []); }
    catch (e) { setErr(e.body?.error?.why || e.message); }
    finally { setBusy(null); }
  }

  if (!guards) return <div className="muted">{t('Cargando candados...')}</div>;
  return (
    <div {...nac('view.dangerzone', 'region')}>
      <div className="notice danger">{t('Danger Zone. Deshabilitar un candado permite quitar o mover una regla dura del negocio desde el lienzo del diseñador. Hacelo solo si sabes lo que estas haciendo; volve a ponerlo apenas termines.')}</div>
      {err && <div className="err-note">{err}</div>}
      <table className="table">
        <thead><tr><th>{t('Regla dura')}</th><th>{t('Por que existe')}</th><th>{t('Candado')}</th><th></th></tr></thead>
        <tbody>
          {guards.map((g) => (
            <tr key={g.name} {...nac('dangerzone.row.' + g.name, 'region')}>
              <td style={{ fontWeight: 500 }}>{g.locked ? '🔒 ' : '🔓 '}{g.label}<div className="muted">{g.name}</div></td>
              <td className="muted" style={{ maxWidth: 380 }}>{g.why}</td>
              <td><span className={'pill ' + (g.locked ? 'on' : 'off')}>{g.locked ? t('puesto') : t('deshabilitado')}</span></td>
              <td style={{ whiteSpace: 'nowrap' }}>
                {g.locked ? (
                  confirming === g.name ? (
                    <span>
                      <span className="muted" style={{ marginRight: 6 }}>{t('Confirmas?')}</span>
                      <button className="btn-danger" disabled={busy === g.name} onClick={() => disable(g.name)} {...nac('dangerzone.confirm.' + g.name, 'action', 'submit')}>{t('Si, deshabilitar')}</button>
                      <button className="btn-ghost" onClick={() => setConfirming(null)} style={{ marginLeft: 4 }} {...nac('dangerzone.cancel.' + g.name, 'action', 'dismiss')}>{t('No')}</button>
                    </span>
                  ) : (
                    <button className="btn-ghost" onClick={() => setConfirming(g.name)} {...nac('dangerzone.disable.' + g.name, 'action', 'open')}>{t('Deshabilitar candado')}</button>
                  )
                ) : (
                  <button className="btn-primary" disabled={busy === g.name} onClick={() => enable(g.name)} {...nac('dangerzone.enable.' + g.name, 'action', 'submit')}>{t('Reponer candado')}</button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
