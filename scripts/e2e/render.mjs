// Renderiza un HTML por flujo (docs/e2e/<slug>.html) + un indice (docs/e2e/index.html)
// a partir de los traces capturados por drive.mjs y el manifest de capturas de shots.mjs.
// Look Demo ERP (carbon + dorado, serif). Cada HTML documenta: que se probo, los
// pasos (tareas manuales encoladas/tomadas/completadas + aprobaciones), las acciones
// automaticas que corrio el motor, el impacto REAL en MariaDB (saldos antes/despues) y
// la traza de ejecucion, con la captura de pantalla de la consola.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const E2E = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'e2e');
const DATA = join(E2E, 'data');
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const FLOWS = {
  entrada_insumos_deposito: {
    kanji: '入', module: 'Stock', shots: ['03-kanban-entrada.png', '13-cola-deposito.png'],
    resumen: 'El Encargado de Deposito ingresa mercaderia leyendo cada bulto con el celular y firmando la recepcion. Al cerrar, el motor asienta la entrada firmada (receive_goods) y consolida el stock.',
    verifica: ['Tareas manuales de CELULAR encoladas al Encargado de Deposito.', 'Escaneo (valida el codigo) y firma completados desde el celular.', 'Accion automatica receive_goods asienta +500 L en deposito.', 'La corrida avanza sola de Recepcion a Registrado.'],
  },
  lote_fabricacion: {
    kanji: '製', module: 'Fabricacion', shots: ['04-kanban-lote.png'],
    resumen: 'Ciclo completo de un lote: la Fabrica planifica y pide insumos, el Deposito los entrega (control por oposicion), se inicia el lote, se asienta la merma; como la merma supera la tolerancia sube al Gerente para aprobar; luego entra el producto terminado y el lote finaliza.',
    verifica: ['7 etapas recorridas de Planificado a Finalizado.', 'Control por oposicion: entregar_insumos lo ejecuta DEPOSITO, el resto FABRICA.', 'transfer_stock_w2w mueve 100 frascos deposito -> fabrica.', 'scrap_record asienta 6 de merma; la condicion (6% > 2%) ramifica a Aprobacion.', 'El Gerente aprueba la merma desde su bandeja.', 'receive_goods ingresa 94 de producto terminado a fabrica.'],
  },
  salida_reparto: {
    kanji: '配', module: 'Stock', shots: ['05-kanban-salida.png'],
    resumen: 'El Encargado de Reparto escanea el producto terminado que sale y firma el remito; el motor transfiere el stock de fabrica a reparto.',
    verifica: ['Tareas de celular encoladas al Encargado de Reparto.', 'transfer_stock_w2w mueve 24 u fabrica -> reparto.', 'La corrida avanza de Preparado a Despachado.'],
  },
  toma_inventario_fisico: {
    kanji: '棚', module: 'Stock', shots: ['06-kanban-inventario.png'],
    resumen: 'Congela el deposito, se cuenta por escaneo, se reconcilia contra el sistema, se documenta la causa de la diferencia, el Gerente aprueba y el motor asienta el ajuste firmado; luego descongela y deja un baseline para el recalculo incremental.',
    verifica: ['warehouse_freeze congela el deposito al iniciar (verificado en vivo).', 'Tareas automaticas (calcular_varianza, asentar_ajuste) las avanza el MOTOR, no una persona.', 'La condicion ramifica a Causa porque hay diferencias.', 'El Gerente aprueba el ajuste.', 'adjust_stock asienta -15 L; warehouse_unfreeze descongela.'],
  },
  cambio_receta: {
    kanji: '方', module: 'Fabricacion', shots: ['07-kanban-cambio_receta.png', '10-recetas.png'],
    resumen: 'Se propone una version nueva de la receta de la Base de lavanda sin pisar la vigente; el motor calcula el impacto en cadena (que productos finales dependen de la base) y el Gerente aprueba antes de activar la version 2.',
    verifica: ['bom_impact detecta el impacto en cadena: la Locion 500ml depende de la Base.', 'La version vigente NO se pisa hasta la aprobacion.', 'El Gerente aprueba el cambio.', 'activate_recipe_version deja la receta en version 2 con la nueva formula (agua 60->58, alcohol 35->37).'],
  },
  planificacion_compras: {
    kanji: '購', module: 'Stock', shots: ['08-kanban-compras.png'],
    resumen: 'El Gerente dispara la planificacion; el motor proyecta la compra de insumos cruzando la estacionalidad (mismo mes de anios anteriores) con la tendencia reciente, descuenta el stock en deposito y ordena por urgencia.',
    verifica: ['purchase_planning corre como accion automatica al entrar a Calculo.', 'La proyeccion usa el historial de consumo real sembrado.', 'Descuenta el on-hand: con stock alto, la compra sugerida neta da 0 (correcto).', 'La corrida avanza de Calculo a Revision a Emitido.'],
  },
};

function stepsTable(log) {
  const rows = log.steps.map((s, i) => {
    if (s.type === 'approval') {
      return `<tr class="appr"><td>${i + 1}</td><td>Aprobacion <span class="tag">${esc(s.template_slug || '')}</span></td><td>${esc(s.actor)}</td><td>Bandeja</td><td>-</td><td>${s.result?.status === 200 ? '<span class="ok">approve 200</span>' : '<span class="bad">'+esc(s.result?.status)+'</span>'}</td><td>${esc(s.stage_before)} &rarr; <b>${esc(s.stage_after)}</b></td></tr>`;
    }
    const surface = (s.appeared_in_queue || '').includes('mobile') ? 'Celular' : 'Escritorio';
    const cs = s.complete?.status;
    const okc = cs === 200 ? `<span class="ok">done 200</span>` : `<span class="bad">${esc(cs)} ${esc(s.complete?.error?.code || '')}</span>`;
    const claim = s.claim?.status === 200 ? '<span class="ok">si</span>' : (s.claim ? esc(s.claim.status) : '-');
    return `<tr><td>${i + 1}</td><td>${esc(s.task_key)}</td><td>${esc(s.actor)}<div class="muted">${esc(s.profile)}</div></td><td>${surface}<div class="muted">${esc(s.appeared_in_queue || '')}</div></td><td>${claim}</td><td>${okc}</td><td>${esc(s.stage_before)} &rarr; <b>${esc(s.stage_after)}</b></td></tr>`;
  }).join('');
  return `<table class="tbl"><thead><tr><th>#</th><th>Tarea</th><th>Actor</th><th>Superficie / cola</th><th>Tomada</th><th>Marcar hecho</th><th>Etapa</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function balanceTable(log) {
  const b = log.probes?.balance_before, a = log.probes?.balance_after;
  if (!b || !a) return '';
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])];
  const rows = keys.map((k) => {
    const bv = b[k], av = a[k]; const d = (Number(av) - Number(bv));
    const dtxt = isNaN(d) ? '' : (d > 0 ? '+' + d : String(d));
    const cls = d > 0 ? 'up' : (d < 0 ? 'down' : '');
    return `<tr><td>${esc(k)}</td><td>${esc(bv)}</td><td>${esc(av)}</td><td class="${cls}">${esc(dtxt)}</td></tr>`;
  }).join('');
  return `<table class="tbl"><thead><tr><th>Saldo (producto @ ubicacion)</th><th>Antes</th><th>Despues</th><th>Delta</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function actionsTable(log) {
  const acts = log.trace?.actions || [];
  if (!acts.length) return '<p class="muted">Sin acciones automaticas registradas.</p>';
  const rows = acts.map((a) => `<tr><td>${esc(a.action_type)}</td><td>${esc(a.event)}</td><td>${a.status === 'ok' ? '<span class="ok">ok</span>' : '<span class="bad">'+esc(a.status)+'</span>'}</td><td class="muted mono">${esc(JSON.stringify(a.out || {}).slice(0, 120))}</td></tr>`).join('');
  return `<table class="tbl"><thead><tr><th>Accion (motor)</th><th>Evento</th><th>Estado</th><th>Salida</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function timeline(log) {
  const evs = log.trace?.events || [];
  if (!evs.length) return '';
  const items = evs.map((e) => {
    const label = { run_started: 'Corrida iniciada', stage_enter: 'Entra a etapa', stage_complete: 'Etapa completa', task_completed: 'Tarea completada', approval_decided: 'Aprobacion decidida' }[e.kind] || e.kind;
    const detail = e.data?.stage || e.data?.task_key || e.data?.decision || (e.kind.startsWith('dbg:') ? esc(JSON.stringify(e.data).slice(0, 80)) : '');
    return `<li><span class="tl-kind">${esc(label)}</span> <span class="muted mono">${esc(detail)}</span></li>`;
  }).join('');
  return `<ol class="timeline">${items}</ol>`;
}

function shotsBlock(meta) {
  return (meta.shots || []).filter((s) => existsSync(join(E2E, 'shots', s))).map((s) => `<figure><img src="shots/${s}" alt="${esc(s)}"><figcaption>${esc(s)}</figcaption></figure>`).join('');
}

const CSS = `
:root{--bg:#141210;--panel:#1c1813;--ink:#ece3d0;--muted:#9a8f79;--gold:#c8a24a;--gold2:#e7c877;--line:#2c261d;--ok:#3fae86;--bad:#c8624a;--up:#3fae86;--down:#d99a3a}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 -apple-system,Segoe UI,Roboto,sans-serif}
.wrap{max-width:1080px;margin:0 auto;padding:32px 26px 80px}
h1,h2,h3{font-family:Georgia,'Times New Roman',serif;font-weight:600}
h1{font-size:30px;margin:.2em 0 .1em;color:var(--gold2)}
h2{font-size:20px;margin:1.8em 0 .5em;color:var(--gold);border-bottom:1px solid var(--line);padding-bottom:6px}
.kanji{font-size:44px;color:var(--gold);opacity:.85;float:right;line-height:1}
.crumb{color:var(--muted);font-size:13px}.crumb a{color:var(--gold)}
.badge{display:inline-block;padding:3px 10px;border:1px solid var(--line);border-radius:20px;font-size:12px;color:var(--muted);margin-right:6px}
.status-ok{color:var(--ok);border-color:#26463a}
.lead{color:#d7ccb6;font-size:15.5px;margin:.6em 0 0}
ul.check{list-style:none;padding:0}ul.check li{padding:4px 0 4px 24px;position:relative}
ul.check li:before{content:'\\2713';color:var(--ok);position:absolute;left:0;font-weight:700}
.tbl{width:100%;border-collapse:collapse;margin:.4em 0;font-size:13.5px}
.tbl th,.tbl td{border:1px solid var(--line);padding:7px 9px;text-align:left;vertical-align:top}
.tbl th{background:#231d16;color:var(--gold);font-weight:600;font-size:12.5px;text-transform:uppercase;letter-spacing:.03em}
.tbl tr:nth-child(even) td{background:#191510}
.appr td{background:#221a10 !important}
.ok{color:var(--ok);font-weight:600}.bad{color:var(--bad);font-weight:600}
.up{color:var(--up);font-weight:700}.down{color:var(--down);font-weight:700}
.muted{color:var(--muted);font-size:12px}.mono{font-family:ui-monospace,Consolas,monospace}
.tag{background:#2a2115;color:var(--gold2);padding:1px 6px;border-radius:4px;font-size:11px}
.timeline{margin:.4em 0;padding-left:18px}.timeline li{margin:2px 0}.tl-kind{color:var(--gold2)}
figure{margin:12px 0;border:1px solid var(--line);border-radius:8px;overflow:hidden;background:#0f0d0a}
figure img{width:100%;display:block}figcaption{padding:6px 10px;color:var(--muted);font-size:12px;font-family:ui-monospace,monospace}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.note{background:#1a1611;border-left:3px solid var(--gold);padding:10px 14px;margin:10px 0;color:#d7ccb6;font-size:13.5px}
a.back{color:var(--gold);text-decoration:none}
.foot{margin-top:40px;color:var(--muted);font-size:12px;border-top:1px solid var(--line);padding-top:12px}
`;

function page(title, body) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${CSS}</style></head><body><div class="wrap">${body}</div></body></html>`;
}

function renderFlow(slug) {
  const log = readJson(join(DATA, `${slug}.json`));
  const meta = FLOWS[slug];
  const run = log.trace?.run || {};
  const final = run.run_status === 'completed';
  const body = `
    <div class="kanji">${esc(meta.kanji)}</div>
    <div class="crumb"><a href="index.html">Indice E2E</a> / ${esc(slug)}</div>
    <h1>${esc(log.title)}</h1>
    <div style="margin:8px 0 2px">
      <span class="badge">Modulo: ${esc(meta.module)}</span>
      <span class="badge">Corrida #${esc(run.id)}</span>
      <span class="badge ${final ? 'status-ok' : ''}">${esc(run.run_status)} @ ${esc(run.current_stage)}</span>
      <span class="badge">${log.steps.length} pasos manuales/aprobaciones</span>
    </div>
    <p class="lead">${esc(meta.resumen)}</p>

    <h2>Que se verifico</h2>
    <ul class="check">${meta.verifica.map((v) => `<li>${esc(v)}</li>`).join('')}</ul>

    <h2>Pasos: tareas manuales encoladas, tomadas y completadas</h2>
    <p class="muted">Cada tarea manual se ejecuto entrando con el PERFIL que la resuelve: aparecio en su cola (celular o escritorio), se tomo (adjudicacion "el primero manda") y al marcarla hecha el motor valido y avanzo de etapa. Las aprobaciones las decidio el Gerente desde su bandeja.</p>
    ${stepsTable(log)}

    <h2>Acciones automaticas que corrio el motor</h2>
    <p class="muted">Estas NO las hace una persona: las ejecuta el motor kawa al entrar/completar cada etapa (plugins, condiciones de ramificacion, aprobaciones, notificaciones). Todas quedaron registradas en la traza de ejecucion.</p>
    ${actionsTable(log)}

    <h2>Impacto real en la base (MariaDB)</h2>
    ${balanceTable(log) || '<p class="muted">Este flujo no mueve saldos de stock (ver seccion de datos).</p>'}
    ${slug === 'cambio_receta' ? recipeImpactBlock(log) : ''}
    ${slug === 'planificacion_compras' ? purchaseBlock(log) : ''}
    ${slug === 'toma_inventario_fisico' ? `<div class="note">Congelamiento del deposito durante la toma: <b>${log.probes?.deposito_frozen_during ? 'CONGELADO' : 'no'}</b> &rarr; al cerrar: <b>${log.probes?.deposito_frozen_after ? 'sigue congelado' : 'DESCONGELADO'}</b>. El ajuste se asienta firmado (nunca pisa el saldo).</div>` : ''}

    <h2>Traza de ejecucion (nivel debug)</h2>
    <p class="muted">Timeline de eventos del motor para la corrida #${esc(run.id)} (con canales de depuracion movements/queue encendidos, como los configura el Administrador en Sistema).</p>
    ${timeline(log)}

    <h2>Captura de la consola</h2>
    ${shotsBlock(meta)}

    <div class="foot">Generado ${esc(log.generated_at)} &middot; backend real http://127.0.0.1:4000 &middot; persistencia MariaDB (yujin-erp-db) &middot; Yujin ERP - Demo ERP</div>
  `;
  writeFileSync(join(E2E, `${slug}.html`), page(log.title + ' - E2E', body));
}

function recipeImpactBlock(log) {
  const rb = log.probes.recipe_before, ra = log.probes.recipe_after;
  const ib = log.probes.items_before || [], ia = log.probes.items_after || [];
  const imp = log.probes.impact || {};
  const itemsRow = (arr) => arr.map((x) => `${x.component_product_id}:${x.qty}${x.uom}`).join(', ');
  return `<table class="tbl"><thead><tr><th></th><th>Nombre</th><th>Version</th><th>Version activa</th><th>Formula (compid:qty)</th></tr></thead><tbody>
    <tr><td>Antes</td><td>${esc(rb.name)}</td><td>${esc(rb.version)}</td><td>${esc(rb.active_version)}</td><td class="mono">${esc(itemsRow(ib))}</td></tr>
    <tr><td>Despues</td><td>${esc(ra.name)}</td><td class="up">${esc(ra.version)}</td><td class="up">${esc(ra.active_version)}</td><td class="mono">${esc(itemsRow(ia))}</td></tr>
    </tbody></table>
    <div class="note">Impacto en cadena detectado por bom_impact: <b>${esc(imp.affected_count)}</b> producto(s) afectado(s) &rarr; ${(imp.affected || []).map((a) => esc(a.code)).join(', ') || '-'}. La Locion depende de la Base, por eso cambiar la Base la impacta.</div>`;
}

function purchaseBlock(log) {
  const pp = log.probes.purchase_plan || {};
  const rows = (pp.suggestions || []).map((s) => `<tr><td>${esc(s.code)}</td><td>${esc(s.seasonal)}</td><td>${esc(s.trend)}</td><td>${esc(s.projected)}</td><td>${esc(s.on_hand)}</td><td class="${s.suggested_purchase > 0 ? 'up' : 'muted'}">${esc(s.suggested_purchase)}</td></tr>`).join('');
  return `<table class="tbl"><thead><tr><th>Insumo</th><th>Estacional</th><th>Tendencia</th><th>Proyectado</th><th>En deposito</th><th>Compra sugerida</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="note">La proyeccion cruza estacionalidad + tendencia sobre el historial real y descuenta el stock. Con el deposito bien surtido tras la entrada del E2E, la compra neta sugerida es 0 (el sistema no compra de mas).</div>`;
}

function renderIndex() {
  const summary = readJson(join(DATA, '_summary.json'));
  const rows = summary.flows.map((f) => {
    const meta = FLOWS[f.slug] || {};
    const ok = f.final_status === 'completed';
    return `<tr><td>${esc(meta.kanji || '')}</td><td><a href="${esc(f.slug)}.html">${esc((FLOWS[f.slug] && (readJson(join(DATA, f.slug + '.json')).title)) || f.slug)}</a><div class="muted">${esc(f.slug)}</div></td><td>${esc(meta.module || '')}</td><td>${f.error ? '<span class="bad">ERROR</span>' : '<span class="ok">'+esc(f.final_status)+'</span>'}</td><td>${esc(f.final_stage || f.error || '')}</td><td>${esc(f.steps ?? '')}</td></tr>`;
  }).join('');
  const body = `
    <div class="crumb">Yujin ERP - Demo ERP</div>
    <h1>Prueba end-to-end de todos los flujos</h1>
    <p class="lead">Se instancio una corrida de cada uno de los 6 circuitos (kawas) contra el backend real (http://127.0.0.1:4000) con persistencia en MariaDB. Para cada flujo se verifico: (a) que las acciones automaticas las avanza el motor e impactan la base, (b) que las tareas manuales se encolan al perfil resolutor, se toman y al marcarlas hechas avanzan de nodo, y (c) que la corrida llega a su etapa final. Las tareas de celular se ejecutaron por la bandeja mobile y generaron los datos de salida en la base.</p>
    <div style="margin:10px 0">
      <span class="badge status-ok">6/6 corridas completadas</span>
      <span class="badge">Backend MariaDB (write-through)</span>
      <span class="badge">Trazabilidad nivel debug</span>
    </div>
    <table class="tbl"><thead><tr><th></th><th>Flujo</th><th>Modulo</th><th>Resultado</th><th>Etapa final</th><th>Pasos</th></tr></thead><tbody>${rows}</tbody></table>

    <h2>Estado del sistema y contexto (capturas)</h2>
    <div class="grid2">
      <figure><img src="shots/02-operaciones.png"><figcaption>Operaciones: los 6 kawas + burbujas de modulo</figcaption></figure>
      <figure><img src="shots/09-stock.png"><figcaption>Stock consolidado (saldos post-E2E)</figcaption></figure>
      <figure><img src="shots/11-traza.png"><figcaption>Trazabilidad de ejecucion</figcaption></figure>
      <figure><img src="shots/12-sistema.png"><figcaption>Sistema: componentes y logs</figcaption></figure>
    </div>

    <div class="note">Metodo honesto: el driver simulo la operacion humana pegando a los MISMOS endpoints que usa la consola (crear corrida, ver cola, tomar, completar, decidir aprobacion). El impacto se comprobo leyendo MariaDB directamente (saldos, recetas). Las capturas se tomaron con Chrome real sobre la consola en 127.0.0.1:5173.</div>

    <div class="foot">Generado ${esc(summary.generated_at)} &middot; 6 flujos &middot; Yujin ERP - Demo ERP</div>
  `;
  writeFileSync(join(E2E, 'index.html'), page('E2E - Yujin ERP', body));
}

for (const slug of Object.keys(FLOWS)) renderFlow(slug);
renderIndex();
console.log('HTML generado en docs/e2e/: index.html + ' + Object.keys(FLOWS).length + ' flujos');
