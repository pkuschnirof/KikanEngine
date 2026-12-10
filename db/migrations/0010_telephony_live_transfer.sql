-- Yujin ERP / CRM - Telefonia IP (Twilio Voice): transferencia EN VIVO a un asesor real.
-- Un usuario (REP/Coordinador de Atencion) puede tener un telefono real (E.164) al que la
-- llamada se conecta EN VIVO (<Dial>) cuando el motor de reglas/pool lo resuelve como
-- destinatario de la derivacion. Sin telefono cargado, la llamada sigue el camino historico
-- (grabar un mensaje y derivar para seguimiento posterior) -- retrocompatible, nace inerte.
-- Espejo de la columna agregada en apps/api/src/data/relationalProjector.js (SPECS.users) ->
-- simetria productor/consumidor (SQ 7). ASCII puro.

SET NAMES utf8mb4;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS phone_number VARCHAR(32) NULL AFTER email;
