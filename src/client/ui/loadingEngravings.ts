// Copperplate ornaments share the same geometry on every exhibition sheet.
export const corner = `<svg viewBox="0 0 64 64" fill="none" aria-hidden="true">
  <g stroke="currentColor"><path d="M2 62V2h60M7 46V7h39M12 35V12h23"/>
  <path d="M3 39c12-1 20-8 21-18 5 2 10 0 13-5-7 2-11-1-14-5-1 8-6 12-12 12 5 5 5 10-1 13"/>
  <path d="M16 16c3-1 6 0 7 4-4 1-6 0-7-4Z" fill="currentColor"/></g>
  <path d="m4 4 6 2-4 4Z" fill="currentColor"/></svg>`;

const laurels = Array.from({ length: 8 }, (_, i) => `
  <g transform="rotate(${i * 10 - 7} 80 80)">
    <path d="M45 105q-8-2-9-10 7 2 9 10Zm0 0q-1-8 4-12 2 7-4 12Z"/>
  </g>`).join('');

export const imperialSeal = `<svg class="hls-seal" viewBox="0 0 160 160" aria-hidden="true">
  <defs>
    <radialGradient id="hls-wax" cx=".36" cy=".26" r=".8"><stop stop-color="#9d4536"/><stop offset=".56" stop-color="#7E1F1B"/><stop offset=".85" stop-color="#511c19"/><stop offset=".94" stop-color="#934135"/><stop offset="1" stop-color="#491e1b"/></radialGradient>
    <path id="hls-wing" d="M75 76C66 76 60 69 54 62l-9-12c0 9 4 17 11 23-6-3-11-9-15-14 1 9 7 16 15 21-6-1-10-4-14-8 2 8 9 14 17 16l-12-3c5 7 14 9 24 7l7-9Z"/>
    <g id="hls-leaves" fill="#b2634b" stroke="#52231e" stroke-width=".7">${laurels}<path d="M67 121Q36 109 40 78" fill="none" stroke="#b2634b" stroke-width="1.8"/></g>
  </defs>
  <g class="hls-astrolabe" fill="none" stroke="#B69557">
    <circle cx="80" cy="80" r="76" stroke-width=".65"/><circle cx="80" cy="80" r="73" stroke-width="3" stroke-dasharray="1 5.37"/>
    <circle cx="80" cy="80" r="69" stroke-width=".65"/>
    ${[0,45,90,135,180,225,270,315].map(a => `<path transform="rotate(${a} 80 80)" d="m80 1 2 5-2 4-2-4Z" fill="#C29F59"/>`).join('')}
  </g>
  <g class="hls-wax">
    <path fill="url(#hls-wax)" stroke="#521e1b" stroke-width="1.8" d="M78 17c9-4 14 4 22 3s12 5 17 9 12 3 16 12 0 10 6 18 4 13 3 20 4 14-2 21-6 7-9 16-9 10-15 14-9 9-17 9-12 7-21 3-12 0-21-4-12-4-17-12-12-8-15-16-2-12-7-21 2-13 0-21 5-14 8-21 8-8 12-15 11-8 19-10 12-6 21-5Z"/>
    <circle cx="80" cy="80" r="52" fill="none" stroke="#ae6048" stroke-width="2.3"/>
    <circle cx="80" cy="81" r="49" fill="none" stroke="#50211c" stroke-width="2"/>
    <circle cx="80" cy="80" r="46.5" fill="none" stroke="#a2523d" stroke-dasharray="1 3"/>
    <use href="#hls-leaves"/><use href="#hls-leaves" transform="translate(160) scale(-1 1)"/>
    <g fill="#b5654a" stroke="#57261e" stroke-width="1.5" stroke-linejoin="round">
      <use href="#hls-wing"/><use href="#hls-wing" transform="translate(160) scale(-1 1)"/>
      <path d="M73 74q0-8 7-13l-6-3 8-2q6-3 9 1l5 3-8 2q-4 2-3 9l4 11-6 12 6 11-7-3-2 8-4-8-6 3 5-12q-8-9-2-19Z"/>
      <path d="m74 92-8 8-7 1m26-9 8 8 7 1" fill="none" stroke-width="2.6"/>
    </g>
    <g fill="none" stroke="#d18869" stroke-width=".9" opacity=".8"><path d="M49 60q11 20 24 20m-25-9q12 14 23 14m40-25q-11 20-24 20m25-9q-12 14-23 14M77 74q-4 10 1 15"/><path d="m75 54-3-8 5 2 3-6 3 6 5-2-3 8Z"/></g>
  </g></svg>`;

export const quill = `<svg viewBox="0 0 32 38" aria-hidden="true">
  <path fill="#D9CEB8" stroke="#9C8A6E" d="M5 31Q8 10 28 2q-1 9-5 14l-5 2 3 1q-5 7-14 10Z"/>
  <path fill="none" stroke="#7A282D" d="M4 33Q12 18 25 6m-9 13 5-2m-9 8 6-3"/>
  <path fill="#7E1F1B" d="M4 31q4 5 1 6-5 1-1-6Z"/></svg>`;
