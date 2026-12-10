// Aviso de mensaje entrante en el celular (con la app abierta): un tono corto + vibracion, como
// WhatsApp/Telegram. Sin assets ni dependencias: el tono se sintetiza con WebAudio y la vibracion
// usa navigator.vibrate (Android; iOS la ignora sin romper). El push con la app CERRADA
// (service worker / Web Push) es un tramo posterior atado al deploy con dominio + certificado.
// Todo GUARDADO para no romper en tests ni en dispositivos sin soporte. ASCII puro.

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
      gain.gain.exponentialRampToValueAtTime(0.2, ctx.currentTime + start + 0.02);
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

export function vibrate(pattern = [120, 60, 120]) {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(pattern);
  } catch { /* noop */ }
}

// Aviso combinado de mensaje nuevo: tono + vibracion. El llamador decide cuando (el total de no
// leidos subio y el REP no esta en esa conversacion).
export function notifyNewMessages() {
  playChime();
  vibrate();
}
