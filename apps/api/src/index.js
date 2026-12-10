// Punto de entrada del backend. Ensambla el sistema y levanta el servicio HTTP.
// Con DATABASE_URL usa el store MariaDB write-through (persistente, rehidrata al
// arrancar); sin ella corre con el store en memoria (tests / demo).
import { buildSystem } from './engine/bootstrap.js';
import { createServer } from './http/server.js';
import { config } from './config/index.js';
import { getPool } from './data/db.js';
import { createMysqlStore } from './data/mysqlStore.js';
import { logger } from './observability/logger.js';

const pool = getPool(); // null si no hay DATABASE_URL
const store = pool ? await createMysqlStore(pool) : null; // hidrata desde MariaDB

const system = buildSystem({ store, seedDemo: config.seedDemo, seedActivity: config.seedActivity });
const app = createServer(system, { lang: config.defaultLang });

const server = app.listen(config.port, () => {
  const mode = store ? 'MariaDB (persistente)' : 'memoria (demo)';
  console.log(
    `[yujin-erp-api] escuchando en :${config.port} | store=${mode} | pipelines=${system.catalog.pipelines.size} sazanami=${system.catalog.sazanami.size} acciones=${system.catalog.actions.size}`,
  );
  if (system.catalog.warnings.length) logger.warn('catalogo', 'advertencias al cargar el catalogo', { count: system.catalog.warnings.length });
  // Reloj del orquestador: un tick por minuto dispara las agendas cron y avanza corridas.
  // Se puede desactivar con ORCHESTRATOR_DISABLED=1 (tests/CI no lo necesitan).
  if (process.env.ORCHESTRATOR_DISABLED !== '1') {
    system.orchestrator.start(Number(process.env.ORCHESTRATOR_TICK_MS || 60000));
    console.log('[orchestrator] reloj activo | agendas=' + system.store.all('schedules').length);
  }
});

// Apagado ordenado: vacia la cola de escritura y cierra el pool antes de salir,
// para no perder el ultimo cambio (cero dano silencioso).
let closing = false;
async function shutdown(sig) {
  if (closing) return;
  closing = true;
  console.log(`[yujin-erp-api] apagando (${sig})...`);
  try {
    if (store?.flush) await store.flush();
    if (pool) await pool.end();
  } catch (e) {
    logger.error('shutdown', e.message, { stack: e.stack });
  } finally {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  }
}
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => shutdown(s));
