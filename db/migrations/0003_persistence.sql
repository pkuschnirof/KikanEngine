-- Yujin ERP - Demo ERP. Persistencia del motor + cierre de asimetria.
-- (a) engine_rows: store write-through fiel (una fila JSON por registro del motor).
--     Es la fuente de persistencia hoy; el motor rehidrata desde aca al arrancar.
-- (b) mrp_alerts: tabla que el plugin mrp_alert (erpPlugins.js) inserta y que
--     faltaba en 0001 (asimetria productor/consumidor, SQ 7). Se agrega para que
--     la futura proyeccion relacional tenga destino.
-- ASCII puro. Cargar con: mysql < 0003_persistence.sql

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS engine_rows (
  table_name VARCHAR(64) NOT NULL,
  row_id     VARCHAR(64) NOT NULL,
  row_json   JSON NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (table_name, row_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS mrp_alerts (
  id         BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  product_id INT UNSIGNED NOT NULL,
  at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_mrp_prod (product_id)
) ENGINE=InnoDB;
