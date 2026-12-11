// Captura de pantallas para el manual de usuario de Mesa Omnicanal + Campanas (escenario de
// renovacion anual), desktop y mobile. Usa Playwright contra la consola web (5173) y la app
// mobile (5174) YA levantadas, con la API real (4000) atras. No es parte del producto -- es
// una herramienta de una sola vez para generar docs/manual-assets/*.png. Se corre en FOREGROUND
// (no background) para sobrevivir al harness. ASCII puro.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = join(__dirname, '..', 'docs', 'manual-assets');
mkdirSync(OUT, { recursive: true });

const WEB = 'http://localhost:5173';
const MOBILE = 'http://localhost:5174';

// La clave de la semilla es igual al nombre de usuario -> el default se deriva del otro
// parametro en vez de repetir el literal.
async function login(page, { username = 'admin', password = username } = {}) {
  await page.locator('[data-nac-id="login.user"]').selectOption(username);
  await page.locator('[data-nac-id="login.password"]').fill(password);
  await page.locator('[data-nac-id="login.submit"]').click();
  await page.waitForTimeout(800);
}

async function shot(page, name, { fullPage = true } = {}) {
  const path = join(OUT, `${name}.png`);
  await page.screenshot({ path, fullPage });
  console.log(`[shot] ${name}.png`);
}

async function run() {
  const browser = await chromium.launch();

  // --- DESKTOP (1440x900) ---
  const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const d = await desktopCtx.newPage();
  await d.goto(WEB, { waitUntil: 'networkidle' });
  await shot(d, '01-desktop-login');

  await login(d);
  await d.waitForSelector('[data-nac-id="nav.mesa"]', { timeout: 15000 });

  // Mesa: bandeja
  await d.locator('[data-nac-id="nav.mesa"]').click();
  await d.waitForTimeout(1200);
  await shot(d, '02-desktop-mesa-bandeja');

  // Mesa: conversacion con respuesta de IA fundada (Contacto 001, beneficios de renovar antes)
  const convRow = d.locator('[data-nac-id^="mesa.conv."]', { hasText: 'Contacto 001' }).first();
  if (await convRow.count()) {
    await convRow.click();
    await d.waitForTimeout(800);
    await shot(d, '03-desktop-mesa-conversacion-ia');
  } else {
    console.warn('[warn] no se encontro la conversacion de Contacto 001 en la bandeja');
  }

  // Metricas de la Mesa
  await d.locator('[data-nac-id="nav.mesa_metricas"]').click();
  await d.waitForTimeout(1200);
  await shot(d, '04-desktop-mesa-metricas-resumen');
  const pasosTab = d.locator('[data-nac-id="mm.tab.pasos"]');
  if (await pasosTab.count()) {
    await pasosTab.click();
    await d.waitForTimeout(600);
    await shot(d, '05-desktop-mesa-metricas-pasos');
  }

  // Campanas
  await d.locator('[data-nac-id="nav.campanias"]').click();
  await d.waitForTimeout(1000);
  await shot(d, '06-desktop-campanias-lista');

  const fnSelect = d.locator('[data-nac-id="campanias.field.function"]');
  if (await fnSelect.count()) {
    await fnSelect.selectOption('informacion');
    const docSelect = d.locator('[data-nac-id="campanias.field.document"]');
    if (await docSelect.count()) {
      const hasOpt = await docSelect.locator('option[value="aviso_renovacion_anual"]').count();
      if (hasOpt) await docSelect.selectOption('aviso_renovacion_anual');
    }
    await d.waitForTimeout(400);
    await shot(d, '07-desktop-campanias-nueva-renovacion');
  }

  await desktopCtx.close();

  // --- MOBILE (390x844, iPhone-like) ---
  const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const m = await mobileCtx.newPage();
  await m.goto(MOBILE, { waitUntil: 'networkidle' });
  await shot(m, '08-mobile-login');

  await login(m);
  await m.waitForSelector('[data-nac-id="nav.mesa"]', { timeout: 15000 });
  await m.locator('[data-nac-id="nav.mesa"]').click();
  await m.waitForTimeout(1200);
  await shot(m, '09-mobile-mesa-lista');

  const mConvRow = m.locator('[data-nac-id^="mesa.conv."]', { hasText: 'Contacto 001' }).first();
  if (await mConvRow.count()) {
    await mConvRow.click();
    await m.waitForTimeout(800);
    await shot(m, '10-mobile-mesa-conversacion-ia');
  } else {
    console.warn('[warn] mobile: no se encontro la conversacion de Contacto 001');
  }

  await mobileCtx.close();
  await browser.close();
  console.log('Listo. Capturas en ' + OUT);
}

run().catch((err) => {
  console.error('[capture-manual-screenshots] fallo:', err);
  process.exit(1);
});
