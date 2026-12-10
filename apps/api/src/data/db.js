// Pool MariaDB para produccion (Google Cloud). Se crea de forma perezosa solo si hay
// DATABASE_URL; en su ausencia el sistema usa el store en memoria (ver bootstrap.js).
// El repo relacional que mapea la interfaz del store contra estas tablas (ver
// db/migrations/0001_core_schema.sql) es el paso de wiring para persistencia.
import mysql from 'mysql2/promise';
import { config } from '../config/index.js';

let pool = null;

export function getPool() {
  if (!config.databaseUrl) return null;
  if (!pool) {
    pool = mysql.createPool({
      uri: config.databaseUrl,
      connectionLimit: 10,       // pool para escalar de 10 a 300 usuarios sin cuello
      waitForConnections: true,
      queueLimit: 0,
      namedPlaceholders: true,
      timezone: 'Z',
    });
  }
  return pool;
}

export async function ping() {
  const p = getPool();
  if (!p) return { ok: false, mode: 'memory' };
  const [rows] = await p.query('SELECT 1 AS ok');
  return { ok: rows[0].ok === 1, mode: 'mariadb' };
}
