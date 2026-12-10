import React, { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { loadProfile, clearProfile, isAdmin, isCommercial } from './profiles.js';
import { notifyNewMessages, stopFlashTitle } from './notify.js';
import Login from './screens/Login.jsx';
import Dashboard from './screens/Dashboard.jsx';
import Kanban from './screens/Kanban.jsx';
import Admin from './screens/Admin.jsx';
import Stock from './screens/Stock.jsx';
import Catalog from './screens/Catalog.jsx';
import MasterData from './screens/MasterData.jsx';
import Recipes from './screens/Recipes.jsx';
import Purchases from './screens/Purchases.jsx';
import Inventory from './screens/Inventory.jsx';
import Assistant from './screens/Assistant.jsx';
import Scheduler from './screens/Scheduler.jsx';
import System from './screens/System.jsx';
import Worklist from './screens/Worklist.jsx';
import Prices from './screens/Prices.jsx';
import Integration from './screens/Integration.jsx';
import Promotion from './screens/Promotion.jsx';
import Views from './screens/Views.jsx';
import Mesa from './screens/Mesa.jsx';
import MesaMetrics from './screens/MesaMetrics.jsx';
import Campanias from './screens/Campanias.jsx';
import PipelineLauncher from './screens/PipelineLauncher.jsx';
import Shell from './components/Shell.jsx';
import Banner from './components/Banner.jsx';
import { t, useLang, setVocabulary } from './i18n/index.js';

// Titulos por vista (clave-es; se traducen al render con t()).
const TITLES = {
  dashboard: 'Operaciones',
  cola: 'Mi cola de trabajo',
  stock: 'Stock consolidado',
  catalogo: 'Catalogo',
  asistente: 'Asistente y busqueda',
  recetas: 'Recetas',
  compras: 'Compras sugeridas',
  inventario: 'Inventario fisico',
  mesa: 'Mesa de Atencion',
  mesa_metricas: 'Metricas de la Mesa',
  campanias: 'Campanas',
  datos: 'Datos maestros',
  precios: 'Listas de precio',
  integracion: 'Integracion (ETL / conectores)',
  promocion: 'Promocion UAT -> PRD',
  vistas: 'Vistas generativas',
  agendas: 'Orquestador',
  sistema: 'Componentes del sistema',
  admin: 'Workflows',
};

// Subdominio (module) al que pertenece cada pantalla de operacion. Alimenta el gating por
// VISIBILIDAD de dominio y define a que DOMINIO se agrupa cada pantalla en el arbol.
const NAV_MODULE = {
  stock: 'stock', catalogo: 'stock', inventario: 'stock',
  kanban: 'fabricacion', recetas: 'fabricacion', compras: 'fabricacion',
  mesa: 'mensajeria', mesa_metricas: 'mensajeria',
  campanias: 'campanias',
};

// Dominio de cada modulo (espejo de apps/api/src/config/domains.js SUBDOMAINS). Fallback
// cuando caps no cargo (offline): todo cae en ERP para no dejar el menu vacio.
const MODULE_DOMAIN = {
  stock: 'erp', fabricacion: 'erp', facturacion: 'erp',
  mensajeria: 'crm', campanias: 'crm', atencion_clientes: 'crm', sistema: 'erp',
};

// Orden de los dominios en el arbol. General y Sistema quedan FUERA de los dominios.
const DOMAIN_ORDER = ['erp', 'crm'];

// Dominio de un modulo: preferimos el dato del server (caps.domains.subdomains); si no, fallback.
function moduleDomain(caps, module) {
  const sd = caps?.domains?.subdomains?.find((s) => s.key === module);
  return sd?.domain || MODULE_DOMAIN[module] || 'erp';
}
// True si el dominio (erp/crm) esta habilitado por el admin. Sin dato => visible.
function domainEnabled(caps, key) {
  if (!key || !caps?.domains) return true;
  const d = (caps.domains.domains || []).find((x) => x.key === key);
  return d ? d.enabled : true;
}
// Etiqueta visible de un dominio (del server o fallback en mayusculas: ERP/CRM).
function domainLabel(caps, key) {
  const d = caps?.domains?.domains?.find((x) => x.key === key);
  return d?.label || key.toUpperCase();
}

// True si el subdominio (module) esta habilitado en la config de dominios. Sin dato => visible.
function subdomainEnabled(caps, module) {
  if (!module || !caps?.domains) return true;
  const sd = (caps.domains.subdomains || []).find((s) => s.key === module);
  return sd ? sd.enabled : true;
}

// True si la pantalla esta permitida por la MATRIZ de capabilities del perfil. Solo gatea si
// el perfil tiene la matriz configurada y no es admin (admin ve todo; sin configurar = defaults).
function screenAllowed(caps, admin, key) {
  if (admin) return true;
  const c = caps?.capabilities;
  if (!c || !c.configured) return true;
  const e = c.map && c.map['screen.' + key];
  return !!(e && e.desktop);
}

// Menu segun el perfil. Las pantallas de OPERACION se agrupan por su DOMINIO (erp/crm);
// General (transversal) y Sistema (config, solo admin) quedan fuera de los dominios. El
// server valida cada dato: la pantalla no es el candado. Ademas se filtra por VISIBILIDAD
// de dominio + subdominio (config del admin) y por la MATRIZ de capabilities del perfil.
function buildNav(profile, caps) {
  const slug = profile?.slug;
  const admin = isAdmin(profile);
  const nav = [];
  const opSection = (key) => moduleDomain(caps, NAV_MODULE[key]); // seccion = dominio del modulo
  const add = (key, label, section) => nav.push({ key, label, section });

  // General (transversal a todos los perfiles).
  add('dashboard', t('Operaciones'), 'general');
  add('cola', t('Mi cola'), 'general');
  add('asistente', t('Asistente'), 'general');

  // Operacion (cada item se ancla a la seccion de SU dominio: erp/crm).
  add('stock', t('Stock'), opSection('stock'));
  add('catalogo', t('Catalogo'), opSection('catalogo'));
  if (admin || slug === 'encargado_deposito' || slug === 'gerente_planta') add('inventario', t('Inventario'), opSection('inventario'));
  add('kanban', t('Tablero'), opSection('kanban'));
  if (admin || slug === 'encargado_fabrica' || slug === 'gerente_planta') add('recetas', t('Recetas'), opSection('recetas'));
  if (admin || slug === 'gerente_planta') add('compras', t('Compras'), opSection('compras'));
  // Mesa de Atencion (CRM / mensajeria): la bandeja HITL omnicanal. La ven el admin y los
  // perfiles comerciales que atienden la cola. Se ancla a la seccion CRM (aparece cuando el
  // dominio crm + el subdominio mensajeria estan habilitados).
  if (admin || slug === 'coordinador_comercial' || slug === 'gerente_comercial' || slug === 'vendedor'
      || slug === 'rep_atencion' || slug === 'coordinador_atencion') add('mesa', t('Mesa de Atencion'), opSection('mesa'));
  // Metricas de la Mesa: tablero de gestion SOLO para supervisores (admin / coordinadores /
  // gerente comercial). Un REP atiende, no supervisa; el server ademas aplica el candado (403).
  if (admin || slug === 'coordinador_atencion' || slug === 'coordinador_comercial' || slug === 'gerente_comercial')
    add('mesa_metricas', t('Metricas de la Mesa'), opSection('mesa_metricas'));
  // Orquestador de Campanas (CRM): planifica el envio cron de encuestas/informacion/promociones.
  // Lo gestionan el admin y los perfiles COMERCIALES (el ABM del server los habilita), anclado a
  // la seccion CRM. Es un instrumento comercial, por eso lo operan los perfiles del CRM.
  if (admin || isCommercial(profile)) add('campanias', t('Campanas'), opSection('campanias'));
  // Aprobaciones NO tienen menu propio: viven en la Cola de trabajo (Mi cola), unica
  // superficie de ejecucion. El Gerente las decide desde ahi (escritorio y celular).

  // Sistema (config + observabilidad; solo administrador).
  if (admin) {
    add('datos', t('Datos maestros'), 'sistema');
    add('precios', t('Precios'), 'sistema');
    add('integracion', t('Integracion'), 'sistema');
    add('promocion', t('Promocion'), 'sistema');
    add('vistas', t('Vistas'), 'sistema');
    add('agendas', t('Orquestador'), 'sistema');
    add('sistema', t('Componentes'), 'sistema');
    add('admin', t('Workflows'), 'sistema');
  }
  // Gating final: Sistema queda SIEMPRE visible para el admin (para re-habilitar lo apagado).
  // El resto se filtra por dominio + subdominio + matriz del perfil.
  return nav.filter((it) => {
    if (it.section === 'sistema') return true;
    const mod = NAV_MODULE[it.key];
    if (mod) {
      if (!domainEnabled(caps, moduleDomain(caps, mod))) return false; // dominio apagado -> oculto
      if (!subdomainEnabled(caps, mod)) return false; // subdominio apagado -> oculto
    }
    if (!screenAllowed(caps, admin, it.key)) return false; // matriz del perfil (no-admin configurado)
    return true;
  });
}

// Secciones del arbol (dinamicas): General, luego los DOMINIOS que tengan items, luego Sistema.
// Un dominio aparece SOLO si tiene alguna funcionalidad habilitada (items tras el gating).
// General y Sistema quedan al mismo nivel que los dominios, fuera de ellos.
function navSections(nav, caps) {
  const out = [{ key: 'general', label: t('General') }];
  for (const dk of DOMAIN_ORDER) {
    if (nav.some((it) => it.section === dk)) out.push({ key: dk, label: domainLabel(caps, dk) });
  }
  out.push({ key: 'sistema', label: t('Sistema') });
  return out;
}

export default function App() {
  useLang(); // suscribe al idioma activo: cambiarlo re-renderiza todo el arbol (cada t() se re-evalua)
  const [profile, setProfile] = useState(loadProfile());
  const [view, setView] = useState('dashboard');
  const [pipelines, setPipelines] = useState([]);
  const [sazanamis, setSazanamis] = useState([]);
  const [selected, setSelected] = useState(null);
  const [runs, setRuns] = useState([]);
  const [offline, setOffline] = useState(false);
  const [loading, setLoading] = useState(false);
  const [actionErr, setActionErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [launcher, setLauncher] = useState(null); // pipeline que exige elegir contexto antes de arrancar
  const [recipesPreselect, setRecipesPreselect] = useState(null); // receta a abrir en el editor
  const [caps, setCaps] = useState(null); // capabilities del perfil + visibilidad de dominios (gatea el menu)
  const [mesaUnread, setMesaUnread] = useState(0); // no leidos de la Mesa (badge del menu + aviso)
  const prevUnread = useRef(0);
  const viewRef = useRef('dashboard');
  viewRef.current = view; // vista actual accesible desde el poll sin re-crear el intervalo

  const admin = isAdmin(profile);
  const commercial = isCommercial(profile);
  const nav = buildNav(profile, caps);
  const sections = navSections(nav, caps);
  // Badge de la Mesa en el menu: aviso tipo WhatsApp del total de no leidos visibles al perfil.
  const mesaNavItem = nav.find((it) => it.key === 'mesa');
  if (mesaNavItem) mesaNavItem.badge = mesaUnread;

  // Filtra las operaciones por la MATRIZ del perfil (op.<slug>). Las pipelines ya vienen
  // filtradas por dominio del server (/catalog); esto agrega el gating por perfil. Admin ve todo.
  const visiblePipelines = pipelines.filter((p) => {
    if (admin) return true;
    const c = caps?.capabilities;
    if (!c || !c.configured) return true;
    const e = c.map && c.map['op.' + p.slug];
    return !!(e && (e.desktop || e.mobile));
  });

  useEffect(() => {
    if (!profile) return;
    let alive = true;
    setLoading(true);
    api
      .catalog()
      .then((data) => {
        if (!alive) return;
        setPipelines(data.pipelines || []);
        setSazanamis(data.sazanami || []);
        setOffline(false);
      })
      .catch((e) => {
        if (!alive) return;
        if (e.sessionExpired) { clearProfile(); window.location.reload(); return; }
        setOffline(true);
        setPipelines([]);
        setSazanamis([]);
        if (!e.offline) console.error(e);
      })
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [profile]);

  // Carga las capabilities del perfil + la visibilidad de dominios para gatear el menu.
  // Si falla (API caida), caps queda null => se usan los defaults (no deja a nadie afuera).
  // De paso hidrata el vocabulario de terminologia (Cliente->Afiliado/Paciente/...) que
  // t() aplica; setVocabulary recarga solo si el override cambio de lo cacheado.
  useEffect(() => {
    if (!profile) return;
    let alive = true;
    api.myCapabilities().then((d) => {
      if (!alive) return;
      setCaps(d);
      setVocabulary(d?.vocabulary || {});
    }).catch(() => { if (alive) setCaps(null); });
    return () => { alive = false; };
  }, [profile]);

  // Poll del total de no leidos de la Mesa (badge del menu + aviso tipo WhatsApp EN-APP). Solo si
  // el perfil puede ver la Mesa. En cada AUMENTO (mensaje nuevo) y si el REP no esta mirando la
  // bandeja enfocada, avisa: tono + parpadeo del titulo. La primera lectura solo siembra el
  // baseline (no dispara aviso al ingresar). El push con la app CERRADA llega con el deploy (HTTPS).
  const canSeeMesa = !!mesaNavItem;
  useEffect(() => {
    if (!profile || !canSeeMesa) { setMesaUnread(0); return undefined; }
    let alive = true;
    let seeded = false;
    const poll = async () => {
      try {
        const d = await api.attentionUnread();
        if (!alive) return;
        const total = Number(d?.total) || 0;
        setMesaUnread(total);
        const looking = viewRef.current === 'mesa' && (typeof document === 'undefined' || document.hasFocus());
        if (seeded && total > prevUnread.current && !looking) {
          notifyNewMessages(total, { title: t('Mesa de Atencion'), body: t('Tenes mensajes sin atender') });
        }
        prevUnread.current = total;
        seeded = true;
      } catch { /* API caida: no rompe el menu */ }
    };
    poll();
    const h = setInterval(poll, 15000);
    return () => { alive = false; clearInterval(h); };
  }, [profile, canSeeMesa]);

  // Corta el parpadeo del titulo cuando el REP entra a la Mesa o cuando no quedan no leidos.
  useEffect(() => {
    if (view === 'mesa' || mesaUnread === 0) stopFlashTitle();
  }, [view, mesaUnread]);

  useEffect(() => {
    if (!selected) return;
    let alive = true;
    api
      .runs(selected)
      .then((data) => {
        if (!alive) return;
        setRuns(Array.isArray(data) ? data : []);
        setOffline(false);
      })
      .catch((e) => {
        if (!alive) return;
        setRuns([]);
        if (e.offline) setOffline(true);
      });
    return () => { alive = false; };
  }, [selected]);

  function openKanban(slug) {
    setSelected(slug);
    setView('kanban');
  }

  // Refresca la lista de corridas del pipeline abierto en el tablero. Lo llaman
  // las pantallas tras iniciar/avanzar una corrida para que el tablero quede vivo.
  async function reloadRuns(slug = selected) {
    if (!slug) return;
    try {
      const data = await api.runs(slug);
      setRuns(Array.isArray(data) ? data : []);
      setOffline(false);
    } catch (e) {
      if (e.offline) setOffline(true);
    }
  }

  // Instancia una corrida (crea el pipeline_run y entra a la primera etapa en el
  // server) y abre el tablero de ese pipeline. Los guards de dominio se aplican en
  // el server al completar cada tarea; un rechazo se muestra tal cual (honesto).
  async function startRun(slug, context = {}) {
    setActionErr(null);
    setBusy(true);
    try {
      const run = await api.createRun(slug, context);
      setSelected(slug);
      setView('kanban');
      await reloadRuns(slug);
      return run;
    } catch (e) {
      setActionErr(e.body?.error?.why || e.body?.error?.what || e.message || t('No se pudo iniciar la corrida'));
      return null;
    } finally {
      setBusy(false);
    }
  }

  // Arranque MANUAL de una automatizacion (sazanami) al click, desde Operaciones o el Tablero,
  // igual que un kawa. El motor la corre inline; devolvemos el resultado real para que la UI
  // muestre el status (succeeded/failed), sin "listo" enunciativo. Un rechazo se propaga.
  async function runSazanami(slug) {
    setActionErr(null);
    const res = await api.runSazanami(slug);
    return res;
  }

  // Punto de entrada de "Iniciar" desde Operaciones y el Tablero. Si el pipeline declara
  // un contexto obligatorio (launch.requires), NO arranca una corrida vacia: abre el
  // launcher para elegirlo. Ej: cambio_receta exige el producto y abre el editor de recetas.
  function requestStart(slug, context = {}) {
    const p = pipelines.find((x) => x.slug === slug);
    if (p?.launch?.requires === 'product') {
      setActionErr(null);
      setLauncher(p);
      return undefined;
    }
    return startRun(slug, context);
  }

  // Launcher: eligio un producto existente -> crea la corrida del kawa con el CONTEXTO del
  // producto (recipe_id / output_product_id / new_version) y deriva a la COLA. La edicion de
  // la receta NO se hace desde el menu: el step editar_receta queda encolado al perfil
  // resolutor y se ejecuta desde la Cola (exec_view=recipe_editor). Modelo: la Cola es la
  // unica superficie de ejecucion; los menus son visores.
  async function launcherPickExisting(recipe) {
    const p = launcher;
    setLauncher(null);
    setActionErr(null);
    setBusy(true);
    try {
      await api.createRun(p?.slug || 'cambio_receta', {
        recipe_id: recipe.id,
        output_product_id: recipe.output_product_id,
        new_version: (recipe.active_version || recipe.version || 1) + 1,
      });
      setView('cola');
    } catch (e) {
      setActionErr(e.body?.error?.why || e.body?.error?.what || e.message || t('No se pudo iniciar el cambio de receta'));
    } finally {
      setBusy(false);
    }
  }
  // Launcher: producto nuevo -> a Datos maestros (crear producto) si es admin; si no, avisa.
  function launcherPickNew() {
    setLauncher(null);
    if (admin) {
      setView('datos');
    } else {
      setActionErr(t('Los productos nuevos se cargan en Datos maestros (perfil Administrador). Para el cambio de receta, elegi un producto existente.'));
    }
  }

  function logout() {
    clearProfile();
    setProfile(null);
    setPipelines([]);
    setSelected(null);
    setRuns([]);
    setLauncher(null);
    setRecipesPreselect(null);
    setView('dashboard');
  }

  // Navegacion manual (menu): al salir de Recetas se limpia el preselect para no reabrir
  // un editor viejo la proxima vez que se entre a Recetas desde el menu.
  function navigate(v) {
    if (v !== 'recetas') setRecipesPreselect(null);
    setView(v);
  }

  if (!profile) return <Login onDone={(p) => { setProfile(p); setView('dashboard'); }} />;

  const selectedPipeline = pipelines.find((p) => p.slug === selected) || null;
  let title = t(TITLES[view] || 'Operaciones');
  if (view === 'kanban' && selectedPipeline) title = selectedPipeline.name;

  return (
    <Shell profile={profile} nav={nav} sections={sections} active={view} onNavigate={navigate} onLogout={logout} title={title}>
      {launcher ? (
        <PipelineLauncher
          pipeline={launcher}
          onPickExisting={launcherPickExisting}
          onPickNew={launcherPickNew}
          onClose={() => setLauncher(null)}
        />
      ) : null}

      {offline ? (
        <Banner>
          {t('La API no responde. Mostrando la consola en modo degradado; los datos se actualizaran cuando el motor este disponible.')}
        </Banner>
      ) : null}

      {actionErr ? (
        <div className="err-note" style={{ marginBottom: 14 }} onClick={() => setActionErr(null)}>
          {actionErr}
        </div>
      ) : null}

      {view === 'admin' && admin ? (
        <Admin />
      ) : view === 'agendas' && admin ? (
        <Scheduler />
      ) : view === 'sistema' && admin ? (
        <System />
      ) : view === 'datos' && admin ? (
        <MasterData />
      ) : view === 'precios' && admin ? (
        <Prices />
      ) : view === 'integracion' && admin ? (
        <Integration />
      ) : view === 'promocion' && admin ? (
        <Promotion />
      ) : view === 'vistas' && admin ? (
        <Views />
      ) : view === 'cola' ? (
        <Worklist />
      ) : view === 'stock' ? (
        <Stock />
      ) : view === 'catalogo' ? (
        <Catalog />
      ) : view === 'asistente' ? (
        <Assistant />
      ) : view === 'recetas' ? (
        <Recipes />
      ) : view === 'compras' ? (
        <Purchases />
      ) : view === 'inventario' ? (
        <Inventory />
      ) : view === 'mesa' ? (
        <Mesa />
      ) : view === 'mesa_metricas' ? (
        <MesaMetrics />
      ) : view === 'campanias' && (admin || commercial) ? (
        <Campanias />
      ) : view === 'kanban' ? (
        <Kanban
          pipeline={selectedPipeline}
          pipelines={visiblePipelines}
          sazanamis={sazanamis}
          onSelectPipeline={openKanban}
          onRunSazanami={runSazanami}
          runs={runs}
          busy={busy}
          onStart={requestStart}
          onChanged={reloadRuns}
          onError={setActionErr}
          onBack={() => setView('dashboard')}
        />
      ) : loading ? (
        <div className="muted">{t('Cargando catalogo...')}</div>
      ) : (
        <Dashboard pipelines={visiblePipelines} sazanamis={sazanamis} onOpen={openKanban} onStart={requestStart} onRunSazanami={runSazanami} busy={busy} />
      )}
    </Shell>
  );
}
