// Ensambla el sistema: catalogo declarativo + store + motores kawa/sazanami,
// con los plugins de dominio ya registrados. Ademas siembra la identidad
// (perfiles + usuarios, incluido el administrador) y resuelve el perfil de instancia.
//
// seedDemo: siembra ademas los datos maestros DEMO (catalogo, presentaciones,
// recetas, stock) para que la consola tenga datos reales. Es OPT-IN: el runtime
// (index.js) lo activa, pero los TESTS del motor NO -- necesitan un ledger limpio
// para verificar invariantes sin que el seed demo contamine los fixtures (SQ 7).
import { loadCatalog } from '../catalog/loader.js';
import { createMemoryStore } from '../data/memoryStore.js';
import { seedIdentity } from '../data/seedIdentity.js';
import { seedCatalog } from '../data/seedCatalog.js';
import { seedActivity } from '../data/seedActivity.js';
import { seedRenewalCampaign } from '../data/seedRenewalCampaign.js';
import { KawaEngine } from './kawa/engine.js';
import { SazanamiEngine } from './sazanami/engine.js';
import { Orchestrator } from './orchestrator.js';
import { reindexRag } from '../domain/rag.js';
import './actions/registry.js'; // registra acciones genericas + verbos mobile (primitivas del motor)
import './plugins/index.js'; // carga los plugins de dominio desde el directorio (built-in + externo)
import './connectors/index.js'; // carga los conectores de integracion (ETL) drop-in (built-in + externo)
import './channels/index.js'; // carga los canales de la Mesa de Atencion (simulacion + externos gated)
import './approval_views/index.js'; // carga las vistas de aprobacion drop-in (info del modal de decision)
import { config } from '../config/index.js';
import { loadInstanceProfile } from '../config/instance.js';

export function buildSystem({ store = null, lang = config.defaultLang, seedDemo = false, seedActivity: doSeedActivity = false, instance = null } = {}) {
  const catalog = loadCatalog();
  const st = store || createMemoryStore();
  // Perfil de instancia: define cliente/vertical/entorno/modulos de ESTE despliegue.
  // Inmutable. Los tests pueden inyectar uno; el runtime lo resuelve por env.
  const inst = instance || loadInstanceProfile();
  seedIdentity(st); // perfiles + usuarios (idempotente)
  if (seedDemo) seedCatalog(st); // datos maestros demo (idempotente; se reemplazan por planillas)
  const kawa = new KawaEngine({ store: st, catalog, lang });
  const sazanami = new SazanamiEngine({
    store: st,
    catalog,
    kawa,
    executeInline: config.sazanami.executeInline || true,
    slowMs: config.sazanami.slowRecipeThresholdMs,
  });
  kawa.sazanami = sazanami; // referencia cruzada para invoke_sazanami
  const orchestrator = new Orchestrator({ store: st, catalog, kawa, sazanami });
  orchestrator.seedFromCatalog(); // agendas iniciales desde los sazanamis schedule_cron (idempotente)
  const system = { catalog, store: st, kawa, sazanami, orchestrator, instance: inst };
  // Actividad demo (opt-in del runtime; nunca en los tests del motor): pedidos, casos,
  // conversaciones de la Mesa con timestamps esparcidos, precios y campanas. Requiere los datos
  // maestros de seedCatalog (productos/pools/cuentas), por eso va atada tambien a seedDemo.
  if (seedDemo && doSeedActivity) {
    seedActivity(system);
    // Escenario de la campana de renovacion anual (Mesa + Campanas), para el manual de usuario.
    // Misma condicion que seedActivity (necesita los datos maestros + cuentas de canal ya sembrados).
    seedRenewalCampaign(system);
  }
  reindexRag(system); // ingesta el corpus RAG desde el estado (idempotente por ref)
  return system;
}
