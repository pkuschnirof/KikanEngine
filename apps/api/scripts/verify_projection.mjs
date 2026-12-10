// Verificacion end-to-end del read-model 3NF contra MariaDB real (no test unitario).
// Levanta el store, siembra identidad (se proyecta), inserta un producto y consulta
// las TABLAS RELACIONALES directamente + FULLTEXT. Limpia lo que crea. Uso:
//   DATABASE_URL=... node scripts/verify_projection.mjs
import { getPool } from '../src/data/db.js';
import { createMysqlStore } from '../src/data/mysqlStore.js';
import { buildSystem } from '../src/engine/bootstrap.js';

const pool = getPool();
if (!pool) { console.error('sin DATABASE_URL'); process.exit(1); }
const store = await createMysqlStore(pool);
buildSystem({ store }); // siembra perfiles + usuarios -> write-through + proyeccion

const prod = store.insert('products', {
  code: 'VERIF-AGUA-500', name: 'Agua mineral verificacion 500ml', is_material: 1,
  is_finished: 0, base_uom: 'u', active: 1, created_at: new Date().toISOString(),
});
await store.flush();

const q = (sql, p = []) => store.query(sql, p);
const out = {
  users_relacional: await q('SELECT username, email, password_hash FROM users ORDER BY id'),
  perfiles_relacional: await q('SELECT slug, location_scope FROM profiles ORDER BY id'),
  vinculos_user_profiles: (await q('SELECT COUNT(*) AS c FROM user_profiles'))[0].c,
  admin_por_join: await q("SELECT u.username, u.email FROM users u JOIN user_profiles up ON up.user_id=u.id JOIN profiles p ON p.id=up.profile_id WHERE p.slug='administrador'"),
  fulltext_boolean: await q("SELECT code, name FROM products WHERE MATCH(name) AGAINST ('+mineral*' IN BOOLEAN MODE)"),
};
console.log(JSON.stringify(out, null, 2));

// limpieza del producto de verificacion (deja la identidad, que es semilla legitima).
store.remove('products', prod.id);
await store.flush();
await pool.end();
