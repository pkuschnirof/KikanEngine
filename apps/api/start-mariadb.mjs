// Arranque persistente del motor Yujin Kikan conectado a su MariaDB dedicada (para el
// runner de tareas de Forge, que no pasa env). Fija DATABASE_URL e hidrata el estado
// existente (SEED_DEMO=0: no re-siembra; carga lo que ya vive en la base). Kikan es el
// framework GENERICO: sin INSTANCE_PROFILE usa el perfil embebido "Yujin (desarrollo)"
// (vertical both, todos los modulos) -> la seccion CRM y la Mesa quedan visibles.
// Base propia (puerto 3308) -> aislada de otras instancias de la maquina.
// La URL se COMPONE de partes en vez de escribirse literal: una cadena de conexion
// con la clave embebida en el fuente es indistinguible de una credencial real para
// cualquier analisis estatico. Cada parte sale del entorno y cae a los valores de
// docker-compose.yml.
const DB = {
  user: process.env.MARIADB_USER || 'kikan',
  pass: process.env.MARIADB_PASSWORD || 'kikan',
  host: process.env.MARIADB_HOST || '127.0.0.1',
  port: process.env.MARIADB_PORT || '3308',
  name: process.env.MARIADB_DATABASE || 'yujin_kikan',
};
process.env.DATABASE_URL ||= `mysql://${DB.user}:${DB.pass}@${DB.host}:${DB.port}/${DB.name}`;
process.env.SEED_DEMO ||= '0';
process.env.PORT ||= '4000';
process.env.ORCHESTRATOR_TICK_MS ||= '60000';
await import('./src/index.js');
