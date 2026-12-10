-- Yujin ERP - Demo ERP. BD RAG (read-model derivado, consultable).
-- El corpus se ingesta desde el estado del ERP (productos, recetas, presentaciones,
-- ubicaciones y fichas kawa/sazanami) por apps/api/src/domain/rag.js. La fuente fiel
-- de cada doc vive en engine_rows (JSON); esta tabla es la proyeccion relacional que
-- habilita recuperacion por SQL + FULLTEXT y consultas externas. `ref` es la clave de
-- negocio estable (product:ID, recipe:ID, pipeline:slug, ...) -> reindexar es idempotente.
-- Derivada y reconstruible: se puede TRUNCATE y reindexar sin perder nada (SQ 0.3).
-- Idempotente. ASCII puro. Cargar con: mysql < 0005_rag.sql

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS rag_documents (
  id          BIGINT NOT NULL AUTO_INCREMENT,
  ref         VARCHAR(128) NOT NULL,
  kind        VARCHAR(32) NOT NULL,
  title       VARCHAR(255) NOT NULL,
  `text`      TEXT NOT NULL,
  tokens      INT NOT NULL DEFAULT 0,
  indexed_at  DATETIME NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_rag_ref (ref),
  KEY idx_rag_kind (kind),
  FULLTEXT KEY ft_rag (title, `text`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
