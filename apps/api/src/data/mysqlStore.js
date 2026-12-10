// Store write-through a MariaDB con hidratacion al arranque.
//
// Mantiene el working set EN MEMORIA (lecturas sincronas, interfaz IDENTICA a
// createMemoryStore -> no reescribe el motor kawa/sazanami) y persiste CADA
// cambio en la tabla generica engine_rows como fila JSON. Al arrancar rehidrata
// desde engine_rows: apagar y prender el backend conserva todo el estado.
//
// engine_rows (JSON por fila) es la FUENTE DE LA VERDAD, fiel al 100%. Ademas, si las
// tablas relacionales 3NF existen (migraciones 0001/0003 aplicadas), cada escritura se
// PROYECTA tambien columna-por-columna a esas tablas via relationalProjector -> habilita
// SQL externo + FULLTEXT. La proyeccion es DERIVADA y best-effort: un fallo suyo se loguea
// y NO afecta la durabilidad de engine_rows (cero dano silencioso, SQ 0.3). Al hidratar se
// hace un backfill completo desde engine_rows, asi el read-model se auto-sana.
import { projectOne, deleteOne, projectAll } from './relationalProjector.js';
import { debugTrace } from '../observability/debug.js';
import { logger } from '../observability/logger.js';

const CREATE_ENGINE_ROWS = `
CREATE TABLE IF NOT EXISTS engine_rows (
  table_name VARCHAR(64) NOT NULL,
  row_id     VARCHAR(64) NOT NULL,
  row_json   JSON NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (table_name, row_id)
) ENGINE=InnoDB`;

export async function createMysqlStore(pool) {
  const tables = new Map();
  const seq = new Map();

  function tbl(name) {
    if (!tables.has(name)) tables.set(name, new Map());
    return tables.get(name);
  }
  function bumpSeq(name, id) {
    const n = Number(id);
    if (Number.isFinite(n) && n > (seq.get(name) || 0)) seq.set(name, n);
  }
  function nextId(name) {
    const n = (seq.get(name) || 0) + 1;
    seq.set(name, n);
    return n;
  }

  // Se resuelve tras hidratar: true solo si las tablas relacionales existen.
  let relationalReady = false;

  // --- cola de escritura serializada + flush (durabilidad ordenada) ---
  // Cada mutacion encola su escritura; la cadena preserva el orden. flush() espera
  // a que se vacie. Un fallo de escritura se LOGUEA (no se traga en silencio) y la
  // cadena continua para no bloquear el resto.
  let tail = Promise.resolve();
  function enqueue(thunk) {
    tail = tail.then(() =>
      thunk().catch((e) => {
        logger.error('mysqlStore', 'fallo de escritura a MariaDB', { code: e.code, message: e.message });
      }),
    );
    return tail;
  }
  const upsert = (table, id, row) =>
    pool.query(
      'INSERT INTO engine_rows (table_name, row_id, row_json) VALUES (?, ?, ?) ' +
        'ON DUPLICATE KEY UPDATE row_json = VALUES(row_json)',
      [table, String(id), JSON.stringify(row)],
    );
  const del = (table, id) =>
    pool.query('DELETE FROM engine_rows WHERE table_name = ? AND row_id = ?', [table, String(id)]);

  // Escritura durable de una fila: primero engine_rows (fuente fiel), luego la
  // proyeccion relacional (derivada, best-effort; su fallo no compromete la fuente).
  function writeThrough(table, id, row) {
    enqueue(async () => {
      await upsert(table, id, row);
      if (relationalReady) await projectOne(pool, table, row);
    });
  }

  const api = {
    _tables: tables,
    _pool: pool,
    get relationalReady() {
      return relationalReady;
    },

    // Espera a que la cola de escritura se vacie. Lo usa el middleware HTTP antes
    // de responder y el apagado ordenado, para no perder el ultimo cambio.
    async flush() {
      await tail;
    },

    // Reproyeccion completa a demanda (consola admin / mantenimiento). Idempotente.
    async projectRelational() {
      if (!relationalReady) return { ok: false, reason: 'tablas relacionales ausentes' };
      const counts = await projectAll(pool, tables);
      return { ok: true, counts };
    },

    // Consulta read-only al read-model relacional (API SQL externa / FULLTEXT).
    async query(sql, params = []) {
      const [rows] = await pool.query(sql, params);
      return rows;
    },

    insert(table, row) {
      const id = row.id ?? nextId(table);
      const rec = { id, ...row };
      tbl(table).set(id, rec);
      bumpSeq(table, id);
      writeThrough(table, id, rec);
      return rec;
    },
    update(table, id, patch) {
      const rec = tbl(table).get(id);
      if (!rec) return null;
      Object.assign(rec, patch);
      writeThrough(table, id, rec);
      return rec;
    },
    get(table, id) {
      return tbl(table).get(id) || null;
    },
    all(table) {
      return [...tbl(table).values()];
    },
    find(table, pred) {
      return this.all(table).filter(pred);
    },
    findOne(table, pred) {
      return this.all(table).find(pred) || null;
    },
    remove(table, id) {
      const rec = tbl(table).get(id); // capturar ANTES de borrar (para la PK de la proyeccion)
      const ok = tbl(table).delete(id);
      if (ok) {
        enqueue(async () => {
          await del(table, id);
          if (relationalReady && rec) await deleteOne(pool, table, rec);
        });
      }
      return ok;
    },

    // --- Ledger de stock (append-only): mismo contrato que memoryStore. ---
    appendMovement(mov) {
      if (mov.idem_key) {
        const dup = this.findOne('stock_movements', (m) => m.idem_key === mov.idem_key);
        if (dup) return { row: dup, duplicated: true };
      }
      const row = this.insert('stock_movements', {
        ...mov,
        signed_at: mov.signed_at || new Date().toISOString(),
      });
      // Depuracion (canal 'movements'): traza detallada por asiento cuando el canal esta ON.
      debugTrace(this, 'movements', 'append', {
        movement_id: row.id, product_id: row.product_id, location_kind: row.location_kind,
        qty: row.qty, reason: row.reason, lot_id: row.lot_id || null, actor_id: row.actor_id || null,
        balance: this.balance(row.product_id, row.location_kind),
      });
      return { row, duplicated: false };
    },
    balance(productId, locationKind) {
      return this.find('stock_movements', (m) =>
        m.product_id === productId && (locationKind ? m.location_kind === locationKind : true),
      ).reduce((s, m) => s + Number(m.qty || 0), 0);
    },
  };

  // --- hidratacion: reconstruye el working set desde engine_rows ---
  await pool.query(CREATE_ENGINE_ROWS);
  const [rows] = await pool.query('SELECT table_name, row_id, row_json FROM engine_rows');
  for (const r of rows) {
    const rec = typeof r.row_json === 'string' ? JSON.parse(r.row_json) : r.row_json;
    tbl(r.table_name).set(rec.id, rec);
    bumpSeq(r.table_name, rec.id);
  }

  // Detecta si las tablas relacionales 3NF existen (migraciones aplicadas). Si no,
  // la proyeccion queda deshabilitada con UN aviso -- engine_rows funciona igual.
  try {
    const [t] = await pool.query("SHOW TABLES LIKE 'products'");
    relationalReady = t.length > 0;
  } catch {
    relationalReady = false;
  }
  if (relationalReady) {
    // Backfill: reproyecta todo lo hidratado, en orden FK-seguro. Auto-sana el read-model.
    const counts = await projectAll(pool, tables);
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    logger.info('mysqlStore', 'proyeccion 3NF activa', { backfill_rows: total, tables: Object.keys(counts).length });
  } else {
    logger.warn('mysqlStore', 'tablas relacionales ausentes -- proyeccion 3NF deshabilitada', { fix: 'correr las migraciones 0001-0003 sobre la base' });
  }

  return api;
}
