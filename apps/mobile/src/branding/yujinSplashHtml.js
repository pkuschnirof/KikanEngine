/**
 * Yujin animated logo splash -- the self-contained HTML rendered in a
 * WebView on app boot (the sumi-e branch draws, sakura bloom in the
 * brand palette, then "Yujin" + the kanji fade up). Same asset as the
 * CRM login + the desktop panel splash.
 *
 * React Native / Hermes cannot run CSS keyframe animations on SVG, so
 * the faithful approach is a WebView showing this markup.
 *
 * ASCII-only (the kanji is the single brand exception).
 */
export const SPLASH_HTML = `<!DOCTYPE html>
<html lang="es"><head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<link href="https://fonts.googleapis.com/css2?family=Noto+Serif+JP:wght@300&display=swap" rel="stylesheet">
<style>
html,body{margin:0;height:100%;overflow:hidden;
  background:radial-gradient(ellipse at 50% 44%, #FBFAF7 0%, #F2EEE4 68%, #E8E1D2 100%)}
body{display:flex;align-items:center;justify-content:center}
#yujin-logo{width:78vw;max-width:440px;height:auto}
.branch{stroke-dasharray:600;stroke-dashoffset:600;animation:draw 1.2s cubic-bezier(0.4,0,0.2,1) forwards}
.branch-sec{stroke-dasharray:200;stroke-dashoffset:200;animation:draw 0.7s cubic-bezier(0.4,0,0.2,1) forwards}
.branch-ghost{stroke-dasharray:300;stroke-dashoffset:300;animation:draw 1.0s cubic-bezier(0.4,0,0.2,1) forwards}
.branch-short{stroke-dasharray:100;stroke-dashoffset:100;animation:draw 0.5s cubic-bezier(0.4,0,0.2,1) forwards}
@keyframes draw{to{stroke-dashoffset:0}}
@keyframes bloom{0%{opacity:0;transform:scale(0) rotate(var(--r,0deg))}60%{opacity:1;transform:scale(1.15) rotate(var(--r,0deg))}100%{opacity:var(--op,1);transform:scale(1) rotate(var(--r,0deg))}}
@keyframes petalFade{from{opacity:0}to{opacity:var(--op,1)}}
@keyframes fadeUp{from{opacity:0;transform:translateY(8px)}to{opacity:var(--op,1);transform:translateY(0)}}
@keyframes drawLine{from{stroke-dashoffset:210}to{stroke-dashoffset:0}}
.petal{animation:bloom 0.5s cubic-bezier(0.34,1.56,0.64,1) forwards;opacity:0;transform-origin:0 0}
.flower-center{animation:petalFade 0.3s ease forwards;opacity:0}
.text-main{animation:fadeUp 0.8s cubic-bezier(0.16,1,0.3,1) forwards;opacity:0}
.deco-line{stroke-dasharray:210;stroke-dashoffset:210;animation:drawLine 0.6s cubic-bezier(0.4,0,0.2,1) forwards}
.kanji-text{animation:fadeUp 0.6s cubic-bezier(0.16,1,0.3,1) forwards;opacity:0}
.ghost-stroke{stroke-dasharray:80;stroke-dashoffset:80;animation:draw 0.4s ease forwards}
.petal-fallen{animation:petalFade 0.4s ease forwards;opacity:0}
</style></head>
<body>
<svg id="yujin-logo" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 320">
<g transform="scale(0.85) translate(18,14)">
<path class="branch" d="M 60 240 Q 110 200,155 168 Q 195 138,235 112 Q 268 88,300 68 Q 325 52,348 40" fill="none" stroke="#1A1815" stroke-width="5.5" stroke-linecap="round" opacity="0.85" style="animation-delay:0.1s"/>
<path class="branch-ghost" d="M 62 242 Q 112 202,157 170 Q 197 140,237 114" fill="none" stroke="#1A1815" stroke-width="1.8" stroke-linecap="round" opacity="0.10" style="animation-delay:0.2s"/>
<path class="branch-sec" d="M 155 168 Q 138 148,126 130 Q 115 114,108 98" fill="none" stroke="#2C2927" stroke-width="3" stroke-linecap="round" opacity="0.72" style="animation-delay:1.0s"/>
<path class="branch-sec" d="M 268 88 Q 276 68,274 50 Q 272 36,266 24" fill="none" stroke="#2C2927" stroke-width="2.5" stroke-linecap="round" opacity="0.65" style="animation-delay:1.1s"/>
<path class="branch-short" d="M 300 68 Q 316 56,326 42" fill="none" stroke="#2C2927" stroke-width="2" stroke-linecap="round" opacity="0.58" style="animation-delay:1.2s"/>
<path class="branch-short" d="M 235 112 Q 222 94,215 78" fill="none" stroke="#2C2927" stroke-width="1.8" stroke-linecap="round" opacity="0.52" style="animation-delay:1.15s"/>
<g transform="translate(108,98) rotate(-18)">
  <ellipse class="petal" cx="0" cy="-13" rx="6.5" ry="12" fill="#2D3A8C" style="--op:0.83;--r:0deg;animation-delay:1.4s"/>
  <ellipse class="petal" cx="0" cy="-13" rx="6.5" ry="12" fill="#2D3A8C" transform="rotate(72)" style="--op:0.83;--r:72deg;animation-delay:1.5s"/>
  <ellipse class="petal" cx="0" cy="-13" rx="6.5" ry="12" fill="#3D4DAA" transform="rotate(144)" style="--op:0.71;--r:144deg;animation-delay:1.6s"/>
  <ellipse class="petal" cx="0" cy="-13" rx="6.5" ry="12" fill="#2D3A8C" transform="rotate(216)" style="--op:0.76;--r:216deg;animation-delay:1.7s"/>
  <ellipse class="petal" cx="0" cy="-13" rx="6.5" ry="12" fill="#3D4DAA" transform="rotate(288)" style="--op:0.73;--r:288deg;animation-delay:1.8s"/>
  <circle class="flower-center" cx="0" cy="0" r="3.8" fill="#F8F7F4" style="--op:0.92;animation-delay:1.85s"/>
  <circle class="flower-center" cx="0" cy="0" r="1.9" fill="#C2893A" style="--op:0.82;animation-delay:1.9s"/>
</g>
<g transform="translate(168,155) rotate(14)">
  <ellipse class="petal" cx="0" cy="-11" rx="5.8" ry="10.5" fill="#943020" style="--op:0.79;--r:0deg;animation-delay:1.7s"/>
  <ellipse class="petal" cx="0" cy="-11" rx="5.8" ry="10.5" fill="#B34030" transform="rotate(72)" style="--op:0.71;--r:72deg;animation-delay:1.8s"/>
  <ellipse class="petal" cx="0" cy="-11" rx="5.8" ry="10.5" fill="#943020" transform="rotate(144)" style="--op:0.76;--r:144deg;animation-delay:1.9s"/>
  <ellipse class="petal" cx="0" cy="-11" rx="5.8" ry="10.5" fill="#B34030" transform="rotate(216)" style="--op:0.69;--r:216deg;animation-delay:2.0s"/>
  <ellipse class="petal" cx="0" cy="-11" rx="5.8" ry="10.5" fill="#943020" transform="rotate(288)" style="--op:0.73;--r:288deg;animation-delay:2.1s"/>
  <circle class="flower-center" cx="0" cy="0" r="3.3" fill="#F8F7F4" style="--op:0.92;animation-delay:2.15s"/>
  <circle class="flower-center" cx="0" cy="0" r="1.7" fill="#2D3A8C" style="--op:0.76;animation-delay:2.2s"/>
</g>
<g transform="translate(215,78) rotate(-33)">
  <ellipse class="petal" cx="0" cy="-9.5" rx="4.8" ry="9" fill="#5A66E8" style="--op:0.66;--r:0deg;animation-delay:2.0s"/>
  <ellipse class="petal" cx="0" cy="-9.5" rx="4.8" ry="9" fill="#4A56D8" transform="rotate(72)" style="--op:0.61;--r:72deg;animation-delay:2.1s"/>
  <ellipse class="petal" cx="0" cy="-9.5" rx="4.8" ry="9" fill="#5A66E8" transform="rotate(144)" style="--op:0.63;--r:144deg;animation-delay:2.2s"/>
  <ellipse class="petal" cx="0" cy="-9.5" rx="4.8" ry="9" fill="#4A56D8" transform="rotate(216)" style="--op:0.59;--r:216deg;animation-delay:2.3s"/>
  <ellipse class="petal" cx="0" cy="-9.5" rx="4.8" ry="9" fill="#5A66E8" transform="rotate(288)" style="--op:0.63;--r:288deg;animation-delay:2.4s"/>
  <circle class="flower-center" cx="0" cy="0" r="2.8" fill="#F8F7F4" style="--op:0.9;animation-delay:2.45s"/>
  <circle class="flower-center" cx="0" cy="0" r="1.4" fill="#C2893A" style="--op:0.72;animation-delay:2.5s"/>
</g>
<g transform="translate(266,24) rotate(8)">
  <ellipse class="petal" cx="0" cy="-12" rx="6" ry="11" fill="#C2893A" style="--op:0.81;--r:0deg;animation-delay:2.2s"/>
  <ellipse class="petal" cx="0" cy="-12" rx="6" ry="11" fill="#D4993A" transform="rotate(72)" style="--op:0.73;--r:72deg;animation-delay:2.3s"/>
  <ellipse class="petal" cx="0" cy="-12" rx="6" ry="11" fill="#C2893A" transform="rotate(144)" style="--op:0.77;--r:144deg;animation-delay:2.4s"/>
  <ellipse class="petal" cx="0" cy="-12" rx="6" ry="11" fill="#D4993A" transform="rotate(216)" style="--op:0.71;--r:216deg;animation-delay:2.5s"/>
  <ellipse class="petal" cx="0" cy="-12" rx="6" ry="11" fill="#C2893A" transform="rotate(288)" style="--op:0.75;--r:288deg;animation-delay:2.6s"/>
  <circle class="flower-center" cx="0" cy="0" r="3.6" fill="#F8F7F4" style="--op:0.92;animation-delay:2.65s"/>
  <circle class="flower-center" cx="0" cy="0" r="1.8" fill="#943020" style="--op:0.72;animation-delay:2.7s"/>
</g>
<g transform="translate(326,42) rotate(-12)">
  <ellipse class="petal" cx="0" cy="-8.5" rx="4.3" ry="8" fill="#0F6E66" style="--op:0.73;--r:0deg;animation-delay:2.4s"/>
  <ellipse class="petal" cx="0" cy="-8.5" rx="4.3" ry="8" fill="#1D9E75" transform="rotate(72)" style="--op:0.66;--r:72deg;animation-delay:2.5s"/>
  <ellipse class="petal" cx="0" cy="-8.5" rx="4.3" ry="8" fill="#0F6E66" transform="rotate(144)" style="--op:0.69;--r:144deg;animation-delay:2.6s"/>
  <ellipse class="petal" cx="0" cy="-8.5" rx="4.3" ry="8" fill="#1D9E75" transform="rotate(216)" style="--op:0.63;--r:216deg;animation-delay:2.7s"/>
  <ellipse class="petal" cx="0" cy="-8.5" rx="4.3" ry="8" fill="#0F6E66" transform="rotate(288)" style="--op:0.67;--r:288deg;animation-delay:2.8s"/>
  <circle class="flower-center" cx="0" cy="0" r="2.6" fill="#F8F7F4" style="--op:0.9;animation-delay:2.85s"/>
  <circle class="flower-center" cx="0" cy="0" r="1.3" fill="#2D3A8C" style="--op:0.67;animation-delay:2.9s"/>
</g>
<g transform="translate(348,40) rotate(-6)">
  <ellipse class="petal" cx="0" cy="-10.5" rx="5.2" ry="9.5" fill="#2D3A8C" style="--op:0.71;--r:0deg;animation-delay:2.6s"/>
  <ellipse class="petal" cx="0" cy="-10.5" rx="5.2" ry="9.5" fill="#3D4DAA" transform="rotate(72)" style="--op:0.63;--r:72deg;animation-delay:2.7s"/>
  <ellipse class="petal" cx="0" cy="-10.5" rx="5.2" ry="9.5" fill="#2D3A8C" transform="rotate(144)" style="--op:0.68;--r:144deg;animation-delay:2.8s"/>
  <ellipse class="petal" cx="0" cy="-10.5" rx="5.2" ry="9.5" fill="#3D4DAA" transform="rotate(216)" style="--op:0.61;--r:216deg;animation-delay:2.9s"/>
  <ellipse class="petal" cx="0" cy="-10.5" rx="5.2" ry="9.5" fill="#2D3A8C" transform="rotate(288)" style="--op:0.66;--r:288deg;animation-delay:3.0s"/>
  <circle class="flower-center" cx="0" cy="0" r="3.2" fill="#F8F7F4" style="--op:0.9;animation-delay:3.05s"/>
  <circle class="flower-center" cx="0" cy="0" r="1.6" fill="#C2893A" style="--op:0.72;animation-delay:3.1s"/>
</g>
<g transform="translate(128,130) rotate(-38)">
  <ellipse class="petal" cx="0" cy="-6.5" rx="3.2" ry="6.5" fill="#5A66E8" style="--op:0.52;--r:0deg;animation-delay:1.6s"/>
  <ellipse class="petal" cx="0" cy="-6.5" rx="3.2" ry="6.5" fill="#4A56D8" transform="rotate(90)" style="--op:0.46;--r:90deg;animation-delay:1.65s"/>
  <circle class="flower-center" cx="0" cy="0" r="1.9" fill="#F8F7F4" style="--op:0.80;animation-delay:1.7s"/>
</g>
<g transform="translate(310,60) rotate(18)">
  <ellipse class="petal" cx="0" cy="-5.5" rx="2.8" ry="5.5" fill="#C2893A" style="--op:0.48;--r:0deg;animation-delay:2.35s"/>
  <ellipse class="petal" cx="0" cy="-5.5" rx="2.8" ry="5.5" fill="#D4993A" transform="rotate(90)" style="--op:0.42;--r:90deg;animation-delay:2.4s"/>
  <circle class="flower-center" cx="0" cy="0" r="1.7" fill="#F8F7F4" style="--op:0.75;animation-delay:2.45s"/>
</g>
<ellipse class="petal-fallen" cx="90" cy="222" rx="4.5" ry="8.5" fill="#2D3A8C" transform="rotate(-28 90 222)" style="--op:0.17;animation-delay:3.0s"/>
<ellipse class="petal-fallen" cx="128" cy="236" rx="3.8" ry="7.5" fill="#943020" transform="rotate(16 128 236)" style="--op:0.14;animation-delay:3.1s"/>
<ellipse class="petal-fallen" cx="192" cy="228" rx="3.2" ry="6.5" fill="#C2893A" transform="rotate(-22 192 228)" style="--op:0.11;animation-delay:3.2s"/>
<path class="ghost-stroke" d="M 72 252 Q 88 242,105 238" fill="none" stroke="#1A1815" stroke-width="0.7" stroke-linecap="round" opacity="0.09" style="animation-delay:1.3s"/>
</g>
<text class="text-main" x="253" y="259" font-family="'Noto Serif JP',Georgia,serif" font-size="90" font-weight="300" fill="#1A1815" opacity="0.88" text-anchor="middle" letter-spacing="-1" style="--op:0.88;animation-delay:3.3s">Yujin</text>
<line class="deco-line" x1="148" y1="270" x2="358" y2="270" stroke="#2D3A8C" stroke-width="0.6" style="opacity:0.28;animation-delay:3.9s"/>
<text class="kanji-text" x="253" y="308" font-family="'Noto Serif JP',Georgia,serif" font-size="15" font-weight="300" fill="#615E58" text-anchor="middle" letter-spacing="7" style="--op:0.65;animation-delay:4.1s">友人</text>
</svg>
</body></html>`;
