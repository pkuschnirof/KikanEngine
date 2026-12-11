// Marcador de desarrollo. En produccion JWT_SECRET viene del entorno.
const DEV_JWT_PLACEHOLDER = 'dev-only-change-me';
// Configuracion central. Todo por env, cero hardcode de secretos.
// Si no hay DATABASE_URL, el sistema corre con el store en memoria (tests / demo).
export const config = {
  port: Number(process.env.PORT || 4000),
  jwtSecret: process.env.JWT_SECRET || DEV_JWT_PLACEHOLDER,
  databaseUrl: process.env.DATABASE_URL || null, // forma: esquema, usuario, clave, host, puerto y base
  useMemoryStore: !process.env.DATABASE_URL,
  // Perfil de instancia (una instancia por cliente, mismo codigo, distinta config).
  // INSTANCE_PROFILE = slug de instances/<slug>.json (ej. demo_erp, demo_crm).
  // INSTANCE_PROFILE_PATH = ruta a un JSON de perfil (tiene precedencia sobre el slug).
  // Sin ninguno: perfil default embebido (desarrollo/tests). Ver config/instance.js.
  instanceProfile: process.env.INSTANCE_PROFILE || null,
  instanceProfilePath: process.env.INSTANCE_PROFILE_PATH || null,
  // Siembra datos maestros DEMO (catalogo/presentaciones/recetas/stock) al arrancar.
  // Fase demo: activo por defecto para que la consola tenga datos. Con planillas reales
  // cargadas, se apaga con SEED_DEMO=0 para no mezclar demo con datos productivos.
  seedDemo: process.env.SEED_DEMO !== '0',
  // Siembra ademas la ACTIVIDAD demo (pedidos, casos, conversaciones de la Mesa con timestamps
  // esparcidos, precios, campanas) para que TODOS los modulos muestren numeros reales. Es del
  // RUNTIME, nunca de los tests (que arman su propio dataset). Se apaga con SEED_ACTIVITY=0.
  seedActivity: process.env.SEED_ACTIVITY !== '0',
  // Directorio EXTERNO opcional de plugins de accion (drop-in). El motor levanta los
  // *.plugin.js de este directorio ademas de los built-in en cada arranque. Vacio por
  // defecto (nace inerte): sin YERP_PLUGINS_DIR, solo se cargan los plugins del repo.
  pluginsDir: process.env.YERP_PLUGINS_DIR || null,
  sazanami: {
    executeInline: process.env.SAZANAMI_EXECUTE_INLINE === '1',
    slowRecipeThresholdMs: Number(process.env.SAZANAMI_SLOW_MS || 30000),
  },
  workflow: {
    asyncDisabled: process.env.WORKFLOW_ASYNC_DISABLED === '1',
    backpressureDepth: Number(process.env.WORKFLOW_BACKPRESSURE_DEPTH || 10000),
  },
  defaultLang: process.env.DEFAULT_LANG || 'es',
};

// Dominio publico del despliegue (ej. https://crm.equipodemo_crm.com.ar). Fallback generico para
// construir URLs de webhook cuando no hay un override especifico (ver TELEPHONY_PUBLIC_BASE_URL);
// sin ninguno de los dos, cada ruta cae al protocolo/host de la request. Nace vacio (nace inerte).
// Funcion (no valor congelado en `config`) para que los tests puedan togglear la env var en
// caliente, igual que telephony/channels/meta.
export function publicBaseUrl() { return process.env.PUBLIC_BASE_URL || null; }

// Token compartido para el receptor de email entrante (SendGrid Inbound Parse), que no firma sus
// webhooks: la URL trae el token como segmento (/webhooks/email/<token>). Sin token, el receptor
// queda gated (no acepta nada, no finge un servicio andando).
export function emailInboundToken() { return process.env.EMAIL_INBOUND_TOKEN || null; }
