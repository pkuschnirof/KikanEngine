-- Yujin ERP / CRM - Modelo de datos CRM (venta / postventa) + seed de identidad comercial.
-- Framework agnostico ERP/CRM: the same kawa engine serves an ERP tenant and a CRM tenant.
--
-- Estas tablas son la PROYECCION relacional 3NF (read-model para SQL externo / BI). La fuente
-- fiel al 100% sigue siendo engine_rows (JSON por fila, write-through); el motor persiste los
-- pedidos y casos como filas engine_rows y las proyecta aca best-effort. Espejo del seed en
-- memoria apps/api/src/data/seedIdentity.js + seedCatalog.js (simetria productor/consumidor,
-- SQ 7): si cambia uno, cambia el otro. Idempotente. ASCII puro.

SET NAMES utf8mb4;

-- ============ Clientes CRM ============
CREATE TABLE IF NOT EXISTS crm_customers (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  code          VARCHAR(64)  NOT NULL,
  name          VARCHAR(191) NOT NULL,
  tax_id        VARCHAR(32)  NULL,
  email         VARCHAR(191) NULL,
  phone         VARCHAR(64)  NULL,
  credit_limit  DECIMAL(14,2) NOT NULL DEFAULT 0,
  channel       VARCHAR(32)  NULL,
  active        TINYINT(1)   NOT NULL DEFAULT 1,
  attributes_json JSON       NULL,
  created_at    DATETIME     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_crm_customers_code (code),
  KEY ix_crm_customers_name (name),
  KEY ix_crm_customers_channel (channel)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ============ Pedidos de venta ============
CREATE TABLE IF NOT EXISTS crm_orders (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  customer_id   BIGINT UNSIGNED NULL,
  status        VARCHAR(24)  NOT NULL DEFAULT 'draft',
  discount_pct  DECIMAL(6,2) NOT NULL DEFAULT 0,
  currency      VARCHAR(8)   NOT NULL DEFAULT 'ARS',
  total         DECIMAL(14,2) NOT NULL DEFAULT 0,
  price_version_id BIGINT UNSIGNED NULL,
  created_by    BIGINT UNSIGNED NULL,
  confirmed_by  BIGINT UNSIGNED NULL,
  confirmed_at  DATETIME     NULL,
  delivered_by  BIGINT UNSIGNED NULL,
  delivered_at  DATETIME     NULL,
  created_at    DATETIME     NULL,
  PRIMARY KEY (id),
  KEY ix_crm_orders_customer (customer_id),
  KEY ix_crm_orders_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ============ Lineas de pedido ============
CREATE TABLE IF NOT EXISTS crm_order_items (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_id      BIGINT UNSIGNED NOT NULL,
  product_id    BIGINT UNSIGNED NULL,
  presentation_id BIGINT UNSIGNED NULL,
  qty           DECIMAL(14,3) NOT NULL DEFAULT 0,
  unit_price    DECIMAL(14,2) NOT NULL DEFAULT 0,
  line_total    DECIMAL(14,2) NOT NULL DEFAULT 0,
  price_version_id BIGINT UNSIGNED NULL,
  price_derived TINYINT(1)   NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY ix_crm_order_items_order (order_id),
  KEY ix_crm_order_items_product (product_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ============ Casos de postventa ============
CREATE TABLE IF NOT EXISTS crm_cases (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  customer_id   BIGINT UNSIGNED NULL,
  order_id      BIGINT UNSIGNED NULL,
  case_type     VARCHAR(24)  NOT NULL DEFAULT 'consulta',
  description   TEXT         NULL,
  refund_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
  status        VARCHAR(24)  NOT NULL DEFAULT 'open',
  resolution    TEXT         NULL,
  created_by    BIGINT UNSIGNED NULL,
  resolved_by   BIGINT UNSIGNED NULL,
  resolved_at   DATETIME     NULL,
  created_at    DATETIME     NULL,
  PRIMARY KEY (id),
  KEY ix_crm_cases_customer (customer_id),
  KEY ix_crm_cases_status (status),
  KEY ix_crm_cases_type (case_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ============ Perfiles CRM (roles) ============
INSERT IGNORE INTO profiles (slug, name, location_scope, permissions_json) VALUES
  ('vendedor',              'Vendedor',             'global', JSON_ARRAY('ventas.operar')),
  ('coordinador_comercial', 'Coordinador Comercial','global', JSON_ARRAY('ventas.coordinar','postventa.operar')),
  ('gerente_comercial',     'Gerente Comercial',    'global', JSON_ARRAY('aprobaciones.decidir','ventas.ver'));

-- ============ Usuarios CRM ============
-- Las filas de siembra de `users` se retiraron de esta distribucion.
-- Estan guardadas en yujin-kikan-seed-extraido/ (ver RESTORE.md).
-- El esquema no cambia; lo unico que falta son las filas de ejemplo.

-- ============ Vinculo usuario <-> perfil ============
INSERT IGNORE INTO user_profiles (user_id, profile_id)
SELECT u.id, p.id FROM users u JOIN profiles p ON (
     (u.username = 'vendedor'    AND p.slug = 'vendedor')
  OR (u.username = 'coordinador' AND p.slug = 'coordinador_comercial')
  OR (u.username = 'gcomercial'  AND p.slug = 'gerente_comercial')
);

-- ============ Clientes CRM demo (idempotente por code) ============
-- Las filas de siembra de `crm_customers` se retiraron de esta distribucion.
-- Estan guardadas en yujin-kikan-seed-extraido/ (ver RESTORE.md).
-- El esquema no cambia; lo unico que falta son las filas de ejemplo.
