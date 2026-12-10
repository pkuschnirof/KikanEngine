-- Yujin ERP - Demo ERP. Seed de identidad (perfiles + usuarios).
-- Espejo EXACTO de apps/api/src/data/seedIdentity.js (simetria productor/consumidor):
-- si cambia uno, cambia el otro. Idempotente via INSERT IGNORE sobre claves unicas.
-- password_hash '!' = cuenta sin clave local (login por perfil / SSO); no es un secreto.
-- ASCII puro. Cargar con: mysql < 0002_identity_seed.sql

SET NAMES utf8mb4;

-- ============ Perfiles (roles) ============
INSERT IGNORE INTO profiles (slug, name, location_scope, permissions_json) VALUES
  ('encargado_deposito', 'Encargado de Deposito', 'deposito', JSON_ARRAY('deposito.operar')),
  ('encargado_fabrica',  'Encargado de Fabrica',  'fabrica',  JSON_ARRAY('fabrica.operar')),
  ('encargado_reparto',  'Encargado de Reparto',  'reparto',  JSON_ARRAY('reparto.operar')),
  ('gerente_planta',     'Gerente de Planta',     'global',   JSON_ARRAY('aprobaciones.decidir','compras.ver')),
  ('administrador',      'Administrador',         'global',   JSON_ARRAY('config.*','kawas.*','sazanamis.*','acciones.*','roles.*','usuarios.*','branding.*','abm.*'));

-- ============ Usuarios ============
-- El administrador es admin@example.com (dueno del sistema).
-- Dos operarios comparten el perfil Encargado de Deposito (deposito + deposito2): la tarea se
-- ofrece a ambos y el primero que la toma manda (adjudicacion first-come-first-served).
-- Las filas de siembra de `users` se retiraron de esta distribucion.
-- Estan guardadas en yujin-kikan-seed-extraido/ (ver RESTORE.md).
-- El esquema no cambia; lo unico que falta son las filas de ejemplo.

-- ============ Vinculo usuario <-> perfil ============
INSERT IGNORE INTO user_profiles (user_id, profile_id)
SELECT u.id, p.id FROM users u JOIN profiles p ON (
     (u.username = 'admin'     AND p.slug = 'administrador')
  OR (u.username = 'deposito'  AND p.slug = 'encargado_deposito')
  OR (u.username = 'deposito2' AND p.slug = 'encargado_deposito')
  OR (u.username = 'fabrica'   AND p.slug = 'encargado_fabrica')
  OR (u.username = 'reparto'   AND p.slug = 'encargado_reparto')
  OR (u.username = 'gerente'   AND p.slug = 'gerente_planta')
);
