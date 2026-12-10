-- Yujin ERP - Demo ERP. Esquema nucleo para MariaDB (Google Cloud).
-- Diseno relacional en 3ra forma normal con tres excepciones deliberadas:
--   (a) stock_movements: ledger append-only (el stock es la suma de asientos firmados).
--   (b) stock_snapshots: foto recalculada por el batch nocturno (lectura rapida).
--   (c) products.attributes_json: atributos configurables (columna JSON + columnas
--       generadas indexables cuando el ABM marca un atributo como "indexable").
-- ASCII puro. Cargar con: mysql < 0001_core_schema.sql

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 1;

-- ============ Identidad y perfiles ============
CREATE TABLE IF NOT EXISTS users (
  id            INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  username      VARCHAR(64) NOT NULL UNIQUE,
  -- NULL-able a proposito: en modo demo el login es por perfil (sin secreto); el hash
  -- real se setea despues via /admin/users. La semilla y el ABM crean usuarios con
  -- password_hash null -> la columna debe admitirlo (simetria productor/consumidor, SQ 7).
  password_hash VARCHAR(191),
  full_name     VARCHAR(120),
  email         VARCHAR(120),
  active        TINYINT(1) NOT NULL DEFAULT 1,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS profiles (
  id             INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  slug           VARCHAR(64) NOT NULL UNIQUE,
  name           VARCHAR(120) NOT NULL,
  -- control por oposicion: deposito | fabrica | reparto | global
  location_scope VARCHAR(20),
  permissions_json JSON,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS user_profiles (
  user_id    INT UNSIGNED NOT NULL,
  profile_id INT UNSIGNED NOT NULL,
  PRIMARY KEY (user_id, profile_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ============ Ubicaciones ============
CREATE TABLE IF NOT EXISTS locations (
  id   INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  kind ENUM('deposito','fabrica','reparto') NOT NULL,
  name VARCHAR(120) NOT NULL,
  UNIQUE KEY uq_loc (kind, name)
) ENGINE=InnoDB;

-- ============ Catalogo unico de productos (con roles) ============
CREATE TABLE IF NOT EXISTS products (
  id             INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  code           VARCHAR(64) NOT NULL UNIQUE,
  name           VARCHAR(191) NOT NULL,
  is_material    TINYINT(1) NOT NULL DEFAULT 0,  -- puede ser insumo de receta
  is_finished    TINYINT(1) NOT NULL DEFAULT 0,  -- puede ser resultado de fabricacion
  is_semifinished TINYINT(1) NOT NULL DEFAULT 0, -- semielaborado (ambos roles)
  base_uom       VARCHAR(16) NOT NULL DEFAULT 'u',
  reorder_point  DECIMAL(14,3) NOT NULL DEFAULT 0,
  photo_url      VARCHAR(255),
  attributes_json JSON,                          -- atributos configurables
  active         TINYINT(1) NOT NULL DEFAULT 1,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FULLTEXT KEY ft_products (name)
) ENGINE=InnoDB;

-- Arbol de presentaciones: Caja x100 -> Paquete x10 -> Frasco. Codigo de barras por nivel.
CREATE TABLE IF NOT EXISTS product_presentations (
  id             INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  product_id     INT UNSIGNED NOT NULL,
  parent_id      INT UNSIGNED,                   -- presentacion contenedora (NULL = raiz)
  level_name     VARCHAR(64) NOT NULL,           -- 'caja' | 'paquete' | 'frasco'
  barcode        VARCHAR(64),
  qty_per_parent DECIMAL(14,3) NOT NULL DEFAULT 1,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
  FOREIGN KEY (parent_id) REFERENCES product_presentations(id) ON DELETE SET NULL,
  KEY ix_pres_product (product_id),
  KEY ix_pres_barcode (barcode)
) ENGINE=InnoDB;

-- ============ Recetas / BOM multinivel ============
CREATE TABLE IF NOT EXISTS recipes (
  id                INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  output_product_id INT UNSIGNED NOT NULL,
  version           INT NOT NULL DEFAULT 1,
  active_version    INT NOT NULL DEFAULT 1,
  name              VARCHAR(191),
  yield_qty         DECIMAL(14,3) NOT NULL DEFAULT 1,
  status            ENUM('draft','active','superseded') NOT NULL DEFAULT 'active',
  created_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (output_product_id) REFERENCES products(id),
  UNIQUE KEY uq_recipe_ver (output_product_id, version),
  KEY ix_recipe_out (output_product_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS recipe_items (
  id                   INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  recipe_id            INT UNSIGNED NOT NULL,
  component_product_id INT UNSIGNED NOT NULL,   -- puede ser un semielaborado (recursion)
  qty                  DECIMAL(14,4) NOT NULL,
  uom                  VARCHAR(16) NOT NULL DEFAULT 'u',
  FOREIGN KEY (recipe_id) REFERENCES recipes(id) ON DELETE CASCADE,
  FOREIGN KEY (component_product_id) REFERENCES products(id),
  KEY ix_ri_recipe (recipe_id),
  KEY ix_ri_component (component_product_id)
) ENGINE=InnoDB;

-- ============ Lotes de fabricacion ============
CREATE TABLE IF NOT EXISTS production_lots (
  id          INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  code        VARCHAR(64) NOT NULL UNIQUE,
  product_id  INT UNSIGNED NOT NULL,
  recipe_id   INT UNSIGNED,
  planned_qty DECIMAL(14,3) NOT NULL,
  status      ENUM('planned','open','closed','cancelled') NOT NULL DEFAULT 'planned',
  created_by  INT UNSIGNED,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  closed_at   DATETIME,
  FOREIGN KEY (product_id) REFERENCES products(id),
  FOREIGN KEY (recipe_id) REFERENCES recipes(id),
  KEY ix_lot_status (status)
) ENGINE=InnoDB;

-- ============ Ledger de stock (append-only, fuente de la verdad) ============
CREATE TABLE IF NOT EXISTS stock_movements (
  id            BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  product_id    INT UNSIGNED NOT NULL,
  location_kind ENUM('deposito','fabrica','reparto') NOT NULL,
  qty           DECIMAL(16,4) NOT NULL,           -- con signo: + entrada, - salida
  lot_id        INT UNSIGNED,
  reason        VARCHAR(64) NOT NULL,
  actor_id      INT UNSIGNED,
  idem_key      VARCHAR(128),                      -- anti doble-lectura del celular
  signed_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_idem (idem_key),
  KEY ix_mov_prod_loc (product_id, location_kind),
  KEY ix_mov_lot (lot_id),
  FOREIGN KEY (product_id) REFERENCES products(id)
) ENGINE=InnoDB;

-- ============ Snapshots (recalculados por el batch nocturno) ============
CREATE TABLE IF NOT EXISTS stock_snapshots (
  product_id    INT UNSIGNED NOT NULL,
  location_kind ENUM('deposito','fabrica','reparto') NOT NULL,
  qty           DECIMAL(16,4) NOT NULL DEFAULT 0,
  recomputed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (product_id, location_kind)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS snapshot_corrections (
  id            BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  product_id    INT UNSIGNED NOT NULL,
  location_kind ENUM('deposito','fabrica','reparto') NOT NULL,
  from_qty      DECIMAL(16,4) NOT NULL,
  to_qty        DECIMAL(16,4) NOT NULL,
  corrected_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS consumption_history (
  id         BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  product_id INT UNSIGNED NOT NULL,
  year       SMALLINT UNSIGNED NOT NULL,
  month      TINYINT UNSIGNED NOT NULL,
  qty        DECIMAL(16,4) NOT NULL,
  KEY ix_ch_prod (product_id, year, month)
) ENGINE=InnoDB;

-- ============ Runtime kawa (pipelines) ============
CREATE TABLE IF NOT EXISTS pipeline_runs (
  id            BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  pipeline_slug VARCHAR(64) NOT NULL,
  current_stage VARCHAR(64) NOT NULL,
  run_status    ENUM('active','completed','cancelled','on_hold','lost') NOT NULL DEFAULT 'active',
  context_json  JSON,
  created_by    INT UNSIGNED,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  closed_at     DATETIME,
  KEY ix_run_pipe (pipeline_slug, run_status)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS run_tasks (
  id                 BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  run_id             BIGINT UNSIGNED NOT NULL,
  stage_slug         VARCHAR(64) NOT NULL,
  task_key           VARCHAR(80) NOT NULL,
  title              VARCHAR(191),
  assign_mode        ENUM('user','profile','automatic') NOT NULL DEFAULT 'user',
  mobile_action_type VARCHAR(40),
  required           TINYINT(1) NOT NULL DEFAULT 1,
  status             ENUM('pending','in_progress','done','skipped') NOT NULL DEFAULT 'pending',
  result_json        JSON,
  completed_by       VARCHAR(64),
  completed_at       DATETIME,
  FOREIGN KEY (run_id) REFERENCES pipeline_runs(id) ON DELETE CASCADE,
  KEY ix_task_run (run_id, stage_slug)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS mobile_intents (
  id                 BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  run_id             BIGINT UNSIGNED,
  task_key           VARCHAR(80),
  workflow_action_id INT UNSIGNED,
  action_type        VARCHAR(40) NOT NULL,
  assign_mode        ENUM('user','profile','automatic') NOT NULL DEFAULT 'user',
  assigned_profile   VARCHAR(64),
  config_json        JSON,
  status             ENUM('pending','completed','expired','superseded') NOT NULL DEFAULT 'pending',
  result_json        JSON,
  created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at       DATETIME,
  KEY ix_mi_run (run_id),
  KEY ix_mi_status (status)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS approval_requests (
  id                BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  run_id            BIGINT UNSIGNED NOT NULL,
  task_key          VARCHAR(80),
  approvers_profile VARCHAR(64) NOT NULL,
  template_slug     VARCHAR(80),
  status            ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
  decided_by        INT UNSIGNED,
  reason            VARCHAR(255),
  created_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_at        DATETIME,
  KEY ix_appr_run (run_id, status)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS run_events (
  id     BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  run_id BIGINT UNSIGNED NOT NULL,
  kind   VARCHAR(40) NOT NULL,
  data_json JSON,
  at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_ev_run (run_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS workflow_execution_log (
  id          BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  run_id      BIGINT UNSIGNED,
  action_type VARCHAR(80),
  event       VARCHAR(40),
  status      ENUM('ok','error') NOT NULL DEFAULT 'ok',
  out_json    JSON,
  at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_wel_run (run_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS warehouse_freezes (
  id            BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  location_kind ENUM('deposito','fabrica','reparto') NOT NULL,
  run_id        BIGINT UNSIGNED,
  status        ENUM('frozen','released') NOT NULL DEFAULT 'frozen',
  frozen_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  released_at   DATETIME,
  KEY ix_fz_loc (location_kind, status)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS notifications (
  id            BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  run_id        BIGINT UNSIGNED,
  channel       VARCHAR(64),
  template_slug VARCHAR(80),
  body          VARCHAR(500),
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- ============ Runtime sazanami (automatizaciones) ============
CREATE TABLE IF NOT EXISTS sazanami_runs (
  id             BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  recipe_slug    VARCHAR(64) NOT NULL,
  recipe_version INT NOT NULL DEFAULT 1,
  trigger_payload_json JSON,
  status         ENUM('queued','running','succeeded','failed','aborted') NOT NULL DEFAULT 'queued',
  steps_json     JSON,
  step_outputs_json JSON,
  triggered_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  started_at     DATETIME,
  completed_at   DATETIME,
  duration_ms    INT,
  KEY ix_sr_recipe (recipe_slug, status)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS sazanami_dlq (
  id             BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  recipe_slug    VARCHAR(64) NOT NULL,
  source_run_id  BIGINT UNSIGNED,
  trigger_payload_json JSON,
  error          TEXT,
  status         ENUM('pending','retried','discarded') NOT NULL DEFAULT 'pending',
  failed_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- ============ Branding (configurable por tenant) ============
CREATE TABLE IF NOT EXISTS tenant_branding (
  id           INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  company_name VARCHAR(120) NOT NULL DEFAULT 'Demo ERP',
  logo_url     VARCHAR(255),
  accent_hex   VARCHAR(9) DEFAULT '#c8a24a',
  bg_hex       VARCHAR(9) DEFAULT '#161412',
  surface_hex  VARCHAR(9) DEFAULT '#211d19',
  text_hex     VARCHAR(9) DEFAULT '#f3ead6',
  tokens_json  JSON,
  updated_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;
