-- Yujin ERP / CRM - Mesa de Atencion: perfiles REP/Coordinador + ruteo por cartera (pool).
-- Proyeccion relacional 3NF (read-model). La fuente fiel al 100% sigue siendo engine_rows;
-- espejo del seed en memoria apps/api/src/data/seedIdentity.js + seedCatalog.js (simetria
-- productor/consumidor, SQ 7): si cambia uno, cambia el otro. Idempotente. ASCII puro.

SET NAMES utf8mb4;

-- ============ Perfiles de la Mesa de Atencion ============
-- rep_atencion: atiende las conversaciones que le rutea su cartera de clientes.
-- coordinador_atencion: ve TODA la bandeja, rutea/reasigna a un REP.
INSERT IGNORE INTO profiles (slug, name, location_scope, permissions_json) VALUES
  ('rep_atencion',          'REP de Atencion',          'global', JSON_ARRAY('atencion.operar')),
  ('coordinador_atencion',  'Coordinador de Atencion',  'global', JSON_ARRAY('atencion.operar','atencion.coordinar','atencion.rutear'));

-- ============ Usuarios de la Mesa (dos REPs comparten el perfil -> cartera por REP) ============
-- Las filas de siembra de `users` se retiraron de esta distribucion.
-- Estan guardadas en yujin-kikan-seed-extraido/ (ver RESTORE.md).
-- El esquema no cambia; lo unico que falta son las filas de ejemplo.

INSERT IGNORE INTO user_profiles (user_id, profile_id)
SELECT u.id, p.id FROM users u JOIN profiles p ON (
     (u.username = 'rep1'          AND p.slug = 'rep_atencion')
  OR (u.username = 'rep2'          AND p.slug = 'rep_atencion')
  OR (u.username = 'coordatencion' AND p.slug = 'coordinador_atencion')
);

-- ============ Carteras (pools) de la Mesa de Atencion ============
-- Un pool agrupa clientes bajo un REP. El ruteo entrante manda la conversacion al REP dueno
-- del cliente. rep_user_id = NULL -> cartera sin REP (cae al Coordinador para reasignar).
CREATE TABLE IF NOT EXISTS att_pools (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  slug         VARCHAR(64)  NOT NULL,
  name         VARCHAR(191) NOT NULL,
  rep_user_id  BIGINT UNSIGNED NULL,
  rep_profile  VARCHAR(64)  NOT NULL DEFAULT 'rep_atencion',
  active       TINYINT(1)   NOT NULL DEFAULT 1,
  created_at   DATETIME     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_att_pools_slug (slug),
  KEY ix_att_pools_rep (rep_user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT IGNORE INTO att_pools (slug, name, rep_user_id, rep_profile, active)
SELECT 'cartera_norte', 'Cartera Norte', u.id, 'rep_atencion', 1 FROM users u WHERE u.username = 'rep1';
INSERT IGNORE INTO att_pools (slug, name, rep_user_id, rep_profile, active)
SELECT 'cartera_sur', 'Cartera Sur', u.id, 'rep_atencion', 1 FROM users u WHERE u.username = 'rep2';

-- ============ Cliente -> cartera (pool) ============
-- Columna nueva en crm_customers. Se agrega solo si no existe (idempotente en MariaDB 10.x+).
ALTER TABLE crm_customers ADD COLUMN IF NOT EXISTS pool VARCHAR(64) NULL AFTER channel;
ALTER TABLE crm_customers ADD KEY IF NOT EXISTS ix_crm_customers_pool (pool);

UPDATE crm_customers SET pool = 'cartera_norte' WHERE code = 'CLI-001' AND (pool IS NULL OR pool = '');
UPDATE crm_customers SET pool = 'cartera_sur'   WHERE code = 'CLI-002' AND (pool IS NULL OR pool = '');
