// Arranque persistente del motor Yujin Kikan conectado a su MariaDB dedicada (para el
// runner de tareas de Forge, que no pasa env). Fija DATABASE_URL e hidrata el estado
// existente (SEED_DEMO=0: no re-siembra; carga lo que ya vive en la base). Kikan es el
// framework GENERICO: sin INSTANCE_PROFILE usa el perfil embebido "Yujin (desarrollo)"
// (vertical both, todos los modulos) -> la seccion CRM y la Mesa quedan visibles.
// Base propia (puerto 3308) -> aislada de otras instancias de la maquina.
process.env.DATABASE_URL ||= 'mysql://kikan:kikan_dev_pw@127.0.0.1:3308/yujin_kikan';
process.env.SEED_DEMO ||= '0';
process.env.PORT ||= '4000';
process.env.ORCHESTRATOR_TICK_MS ||= '60000';
await import('./src/index.js');
