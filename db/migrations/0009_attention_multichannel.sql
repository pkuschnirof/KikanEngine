-- Yujin ERP / CRM - Mesa de Atencion: MULTI-CUENTA por canal (att_accounts).
-- Una cuenta = una instancia configurada de un canal (una linea WABA con su phone_number_id,
-- una casilla de email, un Instagram, etc.). Un canal puede tener VARIAS cuentas. La FUENTE fiel
-- al 100% sigue siendo engine_rows; esta tabla es el read-model 3NF (mismo criterio que att_pools
-- en 0008). Espejo del seed en memoria apps/api/src/data/seedCatalog.js (SEED_ACCOUNTS) -> simetria
-- productor/consumidor (SQ 7): si cambia uno, cambia el otro. Idempotente. ASCII puro.
--
-- Las conversaciones y mensajes (att_conversations / att_messages / att_outbox) viven en
-- engine_rows y ya llevan account_slug estampado por el orquestador (domain/attention.js): la
-- cuenta de origen queda registrada y la respuesta sale por esa misma cuenta.

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS att_accounts (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  slug        VARCHAR(64)  NOT NULL,
  channel     VARCHAR(32)  NOT NULL,   -- whatsapp_waba | instagram | messenger | email | simulacion
  name        VARCHAR(191) NOT NULL,
  identity    VARCHAR(191) NULL,       -- clave de ruteo entrante: phone_number_id / casilla / page id
  active      TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_att_accounts_slug (slug),
  KEY ix_att_accounts_channel (channel),
  KEY ix_att_accounts_identity (channel, identity)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Cuentas demo (idempotente por slug). La simulacion NO se siembra (queda sin cuenta ->
-- retrocompatible). Las credenciales viven aparte (definitions/channels_config.json, gitignored).
INSERT IGNORE INTO att_accounts (slug, channel, name, identity, active) VALUES
  ('waba_demo',     'whatsapp_waba', 'WhatsApp Demo', NULL, 1),
  ('email_soporte', 'email',         'Email soporte', NULL, 1);
