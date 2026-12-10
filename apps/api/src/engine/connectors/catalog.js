// Catalogo de referencia de integraciones para un ERP/CRM: las dos listas que definen el
// universo de conectores razonables (FUENTES = de donde se obtiene data; DESTINOS = a donde
// se deposita). Es DATO (descubrible por la UI), no codigo: un conector "planned" todavia no
// tiene modulo; uno "stub" ya esta registrado credencial-gated; "builtin" corre solo. Se cruza
// con listConnectors() (lo realmente registrado) en el endpoint de descubrimiento. ASCII puro.

// FUENTES (obtener data hacia el ERP/CRM).
export const SOURCES = [
  { slug: 'csv', name: 'CSV / planilla pegada', category: 'planillas', status: 'builtin' },
  { slug: 'google_sheets', name: 'Google Sheets / Excel (API)', category: 'planillas', status: 'stub' },
  { slug: 'afip', name: 'AFIP / ARCA', category: 'fiscal', status: 'stub' },
  { slug: 'mercadolibre', name: 'Mercado Libre', category: 'marketplace', status: 'stub' },
  { slug: 'tiendanube', name: 'Tienda Nube / Shopify / WooCommerce', category: 'ecommerce', status: 'planned' },
  { slug: 'mercadopago', name: 'Mercado Pago / Stripe', category: 'pagos', status: 'planned' },
  { slug: 'banco', name: 'Extractos bancarios', category: 'finanzas', status: 'planned' },
  { slug: 'whatsapp_waba', name: 'WhatsApp Business (WABA)', category: 'mensajeria', status: 'stub' },
  { slug: 'email', name: 'Email (SMTP/IMAP)', category: 'mensajeria', status: 'stub' },
  { slug: 'crm_externo', name: 'HubSpot / Pipedrive / Zoho', category: 'crm', status: 'planned' },
  { slug: 'logistica', name: 'Andreani / OCA (seguimiento)', category: 'logistica', status: 'planned' },
  { slug: 'contable', name: 'Tango / Xubio / Colppy / SAP', category: 'contable', status: 'planned' },
  { slug: 'rest_generico', name: 'REST / Webhook generico', category: 'generico', status: 'planned' },
];

// DESTINOS (depositar data desde el ERP/CRM).
export const SINKS = [
  { slug: 'afip', name: 'AFIP / ARCA (facturacion)', category: 'fiscal', status: 'stub' },
  { slug: 'mercadolibre', name: 'Mercado Libre (sync stock/precios)', category: 'marketplace', status: 'stub' },
  { slug: 'mercadopago', name: 'Mercado Pago / Stripe (cobros)', category: 'pagos', status: 'planned' },
  { slug: 'whatsapp_waba', name: 'WhatsApp Business (WABA)', category: 'mensajeria', status: 'stub' },
  { slug: 'email', name: 'Email (SMTP / SendGrid)', category: 'mensajeria', status: 'stub' },
  { slug: 'logistica', name: 'Andreani / OCA (envios)', category: 'logistica', status: 'planned' },
  { slug: 'contable', name: 'Xubio / Colppy / QuickBooks', category: 'contable', status: 'planned' },
  { slug: 'bi', name: 'BigQuery / Postgres / S3 (BI)', category: 'bi', status: 'planned' },
  { slug: 'crm_externo', name: 'CRM externo', category: 'crm', status: 'planned' },
  { slug: 'rest_generico', name: 'REST / Webhook generico', category: 'generico', status: 'planned' },
];
