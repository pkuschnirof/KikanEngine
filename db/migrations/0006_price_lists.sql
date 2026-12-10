-- Yujin ERP - Demo ERP. Listas de precio MULTIVERSION (por producto y presentacion).
-- Read-model relacional 3NF de las tablas del motor price_lists / price_list_versions /
-- price_list_items (la fuente fiel sigue en engine_rows; el proyector las escribe ademas
-- columna-por-columna para SQL externo / BI). Cada transaccion del ERP/CRM se asocia a la
-- VERSION vigente -> el precio de una venta pasada no cambia al publicar una lista nueva.
-- Ventana de vigencia: effective_from INCLUSIVE, effective_to EXCLUSIVE (NULL = abierta).
-- Idempotente (CREATE TABLE IF NOT EXISTS). ASCII puro. Cargar con: mysql < 0006_price_lists.sql

SET NAMES utf8mb4;

-- Lista de precios (minorista, mayorista, por canal). Reutilizable a lo largo de versiones.
CREATE TABLE IF NOT EXISTS price_lists (
  id         INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  code       VARCHAR(64) NOT NULL UNIQUE,          -- slug estable (minorista, mayorista)
  name       VARCHAR(191) NOT NULL,
  currency   VARCHAR(8) NOT NULL DEFAULT 'ARS',
  active     TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- Version de una lista, con ventana de vigencia. draft (editable) -> published (inmutable)
-- -> archived. Publicar supersede a la version abierta anterior (le cierra la ventana).
CREATE TABLE IF NOT EXISTS price_list_versions (
  id             INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  price_list_id  INT UNSIGNED NOT NULL,
  version        INT UNSIGNED NOT NULL,
  status         VARCHAR(16) NOT NULL DEFAULT 'draft', -- draft | published | archived
  effective_from DATE,                                 -- inclusive (NULL mientras es draft)
  effective_to   DATE,                                 -- exclusive (NULL = ventana abierta)
  notes          VARCHAR(255),
  created_by     INT UNSIGNED,
  published_at   DATETIME,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_plv (price_list_id, version),
  FOREIGN KEY (price_list_id) REFERENCES price_lists(id) ON DELETE CASCADE,
  KEY ix_plv_status (price_list_id, status, effective_from)
) ENGINE=InnoDB;

-- Precio de un producto en una version, opcionalmente por presentacion (NULL = precio base).
CREATE TABLE IF NOT EXISTS price_list_items (
  id              INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  version_id      INT UNSIGNED NOT NULL,
  product_id      INT UNSIGNED NOT NULL,
  presentation_id INT UNSIGNED,                        -- NULL = precio en base_uom del producto
  unit_price      DECIMAL(14,4) NOT NULL DEFAULT 0,
  UNIQUE KEY uq_pli (version_id, product_id, presentation_id),
  FOREIGN KEY (version_id) REFERENCES price_list_versions(id) ON DELETE CASCADE,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
  FOREIGN KEY (presentation_id) REFERENCES product_presentations(id) ON DELETE CASCADE,
  KEY ix_pli_product (product_id)
) ENGINE=InnoDB;
