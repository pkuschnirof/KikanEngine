-- Yujin ERP - Demo ERP. Habilitacion del read-model relacional 3NF.
-- La persistencia fiel vive en engine_rows (JSON por fila). El proyector
-- (apps/api/src/data/relationalProjector.js) escribe ademas columna-por-columna en
-- las tablas de 0001/0003 para SQL externo + FULLTEXT. Esta migracion reconcilia la
-- unica asimetria NOT NULL que impedia proyectar identidad:
--   users.password_hash: la semilla y el ABM crean usuarios SIN secreto (login por
--   perfil en demo; hash real via /admin). La columna debe admitir NULL (SQ 7).
-- Idempotente sobre una base ya inicializada con 0001 NOT NULL. ASCII puro.
-- Cargar con: mysql < 0004_relational_projection.sql

SET NAMES utf8mb4;

ALTER TABLE users MODIFY COLUMN password_hash VARCHAR(191) NULL;
