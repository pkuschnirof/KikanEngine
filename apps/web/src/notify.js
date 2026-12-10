// Aviso de mensaje entrante estilo WhatsApp/Telegram, EN-APP (con la consola abierta): un tono
// corto + parpadeo del titulo de la pestana + (si el REP lo habilito) un toast de escritorio.
// Sin dependencias externas ni assets: el tono se sintetiza con WebAudio. El push con la app
// CERRADA (service worker / Web Push) es un tramo posterior atado al deploy con dominio+certificado.
// Todo esta GUARDADO (try/catch + chequeo de soporte) para no romper en tests (jsdom) ni en
// navegadores sin AudioContext/Notification. ASCII puro.

let flashTimer = null;
let baseTitle = null;

// Parpadea el titulo de la pestana entre el texto de aviso y el original, hasta stopFlashTitle().
// Reentrante: si ya esta parpadeando, actualiza el texto sin abrir otro intervalo.
export function flashTitle(text) {
  if (typeof document === 'undefined') return;
  if (baseTitle == null) baseTitle = document.title;
  if (flashTimer) return;
  let on = false;
  try {
    flashTimer = setInterval(() => {
      on = !on;
      document.title = on ? text : (baseTitle || '');
    }, 1000);
  } catch { /* entorno sin timers utilizables */ }
}

// Corta el parpadeo y restaura el titulo original.
export function stopFlashTitle() {
  if (flashTimer) { try { clearInterval(flashTimer); } catch { /* noop */ } flashTimer = null; }
  if (baseTitle != null && typeof document !== 'undefined') document.title = baseTitle;
  baseTitle = null;
}

// Tono corto (dos beeps) sintetizado con WebAudio. Best-effort: si el navegador bloquea el audio
// hasta un gesto del usuario, simplemente no suena (no rompe). No cachea el contexto para no
// dejarlo abierto.
export function playChime() {
  try {
    if (typeof window === 'undefined') return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    const beep = (freq, start, dur) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + start);
      gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + dur);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(ctx.currentTime + start);
      osc.stop(ctx.currentTime + start + dur);
    };
    beep(880, 0, 0.16);
    beep(1174, 0.14, 0.18);
    setTimeout(() => { try { ctx.close(); } catch { /* noop */ } }, 800);
  } catch { /* sin audio disponible */ }
}

// Estado del permiso de notificaciones de escritorio: 'unsupported' | 'default' | 'granted' | 'denied'.
export function notificationPermission() {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

// Pide permiso de notificaciones de escritorio (requiere un gesto del usuario -> se llama desde un
// boton). Devuelve el permiso resultante. No auto-promptea en el arranque (seria intrusivo).
export async function requestNotificationPermission() {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  try { return await Notification.requestPermission(); }
  catch { return Notification.permission; }
}

// Toast de escritorio (solo si el REP habilito el permiso). Con la pestana en foco no molesta:
// el llamador decide cuando mostrarlo. Best-effort.
export function desktopNotify(title, body) {
  try {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;
     
    new Notification(title, { body: body || '', tag: 'yujin-mesa', renotify: true });
  } catch { /* noop */ }
}

// Aviso combinado de "hay N mensajes nuevos": tono + parpadeo del titulo + toast opcional. El
// llamador decide cuando (tipicamente: subio el total de no leidos y el REP no esta mirando).
export function notifyNewMessages(total, { title = 'Mesa de Atencion', body = '' } = {}) {
  playChime();
  const n = Number(total) || 0;
  if (n > 0) flashTitle('(' + n + ') ' + title);
  desktopNotify(title, body || (n > 0 ? n + ' mensaje(s) sin atender' : 'Nuevo mensaje'));
}
