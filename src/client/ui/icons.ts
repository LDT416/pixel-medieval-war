import { FONT_LATIN_DISPLAY } from './fonts';
import type { Faction } from '../../sim/arenaTypes';
export { unitPortraitUrl } from '../portraits';

const SVG_GLYPHS = {
  // ── 拿破仑时代矢量军标（彻底消灭“一横队/目纵队/口方阵”） ──
  line: '<rect x="3" y="9" width="18" height="3.2" rx=".6" fill="currentColor" stroke="none"/><rect x="3" y="13.8" width="18" height="3.2" rx=".6" fill="currentColor" opacity=".72" stroke="none"/><path d="M12 4v4m-2.5-2L12 3.5 14.5 6"/>',
  column: '<rect x="5" y="6" width="3.2" height="14" rx=".6" fill="currentColor" stroke="none"/><rect x="10.4" y="6" width="3.2" height="14" rx=".6" fill="currentColor" opacity=".82" stroke="none"/><rect x="15.8" y="6" width="3.2" height="14" rx=".6" fill="currentColor" opacity=".64" stroke="none"/><path d="M12 2.5v3M9.5 4.2 12 2l2.5 2.2"/>',
  square: '<path d="M5 5h14v14H5Z" stroke-width="2.6"/><path d="M8.5 8.5h7v7h-7Z" stroke-width="1.2" opacity=".75"/><path d="m3 3 2 2m16-2-2 2M3 21l2-2m16 2-2-2" stroke-width="1.5"/>',
  skirmish: '<circle cx="5" cy="9" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="7.5" r="1.5" fill="currentColor" stroke="none"/><circle cx="19" cy="9" r="1.5" fill="currentColor" stroke="none"/><circle cx="8.5" cy="14" r="1.5" fill="currentColor" stroke="none"/><circle cx="15.5" cy="14" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="18.5" r="1.3" fill="currentColor" stroke="none" opacity=".75"/><path d="M5 5.5q7-2.8 14 0" stroke-dasharray="2 2"/>',
  diamond: '<path d="M12 3.2 20.5 12 12 20.8 3.5 12Z" stroke-width="1.9"/><path d="m7.5 16.5 9-9m-9 0 9 9" stroke-width="1.35" opacity=".85"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
  wedge: '<path d="M12 4 20 18.5h-4.2L12 11l-3.8 7.5H4Z" fill="currentColor" opacity=".28" stroke="currentColor" stroke-width="1.7"/><path d="M12 4v6"/>',
  battery: '<circle cx="9.5" cy="15.5" r="3.8" stroke-width="1.7"/><circle cx="9.5" cy="15.5" r="1.2" fill="currentColor" stroke="none"/><path d="M9.5 12.2 20 7.2l1 2.2-9 5.1M5 17.5h3M13 17.5h6"/>',
  limber: '<circle cx="7.5" cy="15" r="3.2"/><circle cx="16.5" cy="15" r="3.2"/><path d="M10.7 15h2.6M4 12.2h16M15.5 7.5 19 10l-3.5 2.5M6 10h12"/>',
  unlimber: '<circle cx="9" cy="15.5" r="3.8"/><path d="M9 12.2 20 7.5l.8 2-9 4.8M4 19h16M12 4v3m-2-1.5L12 3.5l2 2"/>',
  toggleLimber: '<circle cx="8" cy="15.5" r="3.3"/><circle cx="16.5" cy="15.5" r="2.6"/><path d="M11.3 15.5H14M4 11.5h15.5M14.5 6l3 2.5-3 2.5"/>',

  // ── 战术命令军标 ──
  halt: '<path d="M7.5 4.5h9l3 3v9l-3 3h-9l-3-3v-9Z" fill="currentColor" opacity=".2" stroke-width="1.8"/><rect x="9.2" y="9.2" width="5.6" height="5.6" rx=".6" fill="currentColor" stroke="none"/>',
  run: '<path d="m4.5 6.5 6 5.5-6 5.5M11 6.5l6 5.5-6 5.5M17.5 6.5l2.5 5.5-2.5 5.5" stroke-width="2.1"/>',
  charge: '<path d="m4.5 4.5 13 13m-2.2 2.2 4.2-4.2M19.5 4.5l-13 13m2.2 2.2-4.2-4.2"/><path d="m4 7 3-3m13 3-3-3" stroke-width="1.9"/>',
  fire: '<path d="M12 3v4m0 10v4M3 12h4m10 0h4M5.6 5.6l2.8 2.8m7.2 7.2 2.8 2.8m0-12.8-2.8 2.8m-7.2 7.2-2.8 2.8"/><circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none"/>',
  fireAtWill: '<path d="M12 3v4m0 10v4M3 12h4m10 0h4M5.6 5.6l2.8 2.8m7.2 7.2 2.8 2.8m0-12.8-2.8 2.8m-7.2 7.2-2.8 2.8"/><circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none"/>',
  holdFire: '<circle cx="12" cy="12" r="6.5" opacity=".75"/><circle cx="12" cy="12" r="1.8" fill="currentColor" stroke="none"/><path d="M5 19 19 5" stroke-width="2"/>',
  volley: '<path d="M3.5 7.5h11m-11 4.5h13.5m-13.5 4.5h11" stroke-width="1.9"/><path d="m16 5.5 4.5 2-4.5 2m2.5 0.5 3.5 2-3.5 2m-2.5 0.5 4.5 2-4.5 2" stroke-width="1.5"/>',
  platoonFire: '<path d="M3.5 7h8.5m-8.5 3.5h5.5m6 3h7m-10 3.5h10" stroke-width="1.9"/><circle cx="15" cy="7" r="1.5" fill="currentColor" stroke="none"/><circle cx="18.5" cy="17" r="1.5" fill="currentColor" stroke="none"/>',
  ammoAuto: '<circle cx="12" cy="12" r="3.4" fill="currentColor" stroke="none"/><path d="M5.5 10A6.8 6.8 0 0 1 17 7.2M18.5 14A6.8 6.8 0 0 1 7 16.8"/><path d="M16.8 4.2v3.2h-3.2M7.2 19.8v-3.2h3.2"/>',
  ammoRound: '<circle cx="8" cy="13.5" r="4.2" fill="currentColor" opacity=".88" stroke="none"/><path d="M12.5 12.5q3.5-5.5 7.5-1.5" stroke-dasharray="2.2 1.8"/><path d="M4 19h16" opacity=".6"/>',
  ammoScatter: '<path d="M4 12h4.5"/><circle cx="13" cy="7.5" r="1.4" fill="currentColor" stroke="none"/><circle cx="16.5" cy="6" r="1.2" fill="currentColor" stroke="none"/><circle cx="13.5" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="18" cy="11.5" r="1.3" fill="currentColor" stroke="none"/><circle cx="13" cy="16.5" r="1.4" fill="currentColor" stroke="none"/><circle cx="17" cy="17.5" r="1.2" fill="currentColor" stroke="none"/><path d="M8.5 12 18 5.5M8.5 12l10.5 0M8.5 12l9.5 6.5" opacity=".45" stroke-width="1.2"/>',
  ammoShell: '<circle cx="11" cy="14" r="5" fill="currentColor" opacity=".32"/><circle cx="11" cy="14" r="5"/><path d="M14.5 10.5c1.2-1.8 2.8-2.2 4-1.5"/><path d="M18.5 5v2m2 2h-2m-2.8-2.2 1.3 1.3" stroke-width="1.6"/>',
  eagleRally: '<path d="M12 21V9.5"/><path d="M6 21h12" stroke-width="1.4"/><path d="M12 10c-2.6-2-6.2-2.6-8.5-1.4 1.6 2 3.8 3.2 6.4 3.4L12 13l2.1-1c2.6-.2 4.8-1.4 6.4-3.4-2.3-1.2-5.9-.6-8.5 1.4Z" fill="currentColor" opacity=".28"/><path d="M12 10c-2.6-2-6.2-2.6-8.5-1.4 1.6 2 3.8 3.2 6.4 3.4L12 13l2.1-1c2.6-.2 4.8-1.4 6.4-3.4-2.3-1.2-5.9-.6-8.5 1.4Z"/><path d="M12 6.5 10.5 4.2h3Z" fill="currentColor" stroke="none"/>',
  chargeDrum: '<ellipse cx="12" cy="10.5" rx="7" ry="2.6"/><path d="M5 10.5v6.5c0 1.5 3.1 2.6 7 2.6s7-1.1 7-2.6v-6.5"/><path d="m7.5 12.6 2.2 6.2m4.6-6.2-2.2 6.2M5 4.5l6.5 4.2M19 4.5l-6.5 4.2" stroke-width="1.5"/>',
  grandBattery: '<path d="M3.5 17.5h17" opacity=".55"/><path d="M6 15.5 16.5 7l1.8 2.2-10 8"/><circle cx="7.5" cy="16" r="2.6"/><path d="M16.5 3.5v2.6m4.5 1.4-2.4 1m1.4 4-2.2-.8" stroke-width="1.7"/>',
  withdraw: '<path d="M15 7H8.5a4.5 4.5 0 0 0 0 9H18"/><path d="M12 4 8.5 7 12 10"/><path d="M19 12v7" stroke-width="1.8"/>',
  face: '<path d="M4.5 12a7.5 7.5 0 1 1 2.2 5.3"/><path d="M4.5 7.5V12H9"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/>',

  // ── HUD 与系统控制图标 ──
  pause: '<rect x="6.5" y="5" width="3.8" height="14" rx="1" fill="currentColor" stroke="none"/><rect x="13.7" y="5" width="3.8" height="14" rx="1" fill="currentColor" stroke="none"/>',
  play: '<path d="m7.5 4.8 11.5 7.2-11.5 7.2Z" fill="currentColor"/>',
  fastForward: '<path d="m4.5 6 7 6-7 6Zm8 0 7 6-7 6Z" fill="currentColor"/>',
  skipEntry: '<path d="m4 6.5 6.5 5.5L4 17.5Zm7.5 0 6.5 5.5-6.5 5.5Z" fill="currentColor"/><path d="M20 6v12" stroke-width="2"/>',
  restart: '<path d="M4.5 10.5a7.8 7.8 0 1 1 1.3 7.6"/><path d="M4.5 4.5v6h6"/>',
  replay: '<path d="M19.5 12a7.5 7.5 0 1 1-2.8-5.8M19.5 4.5v5h-5"/><path d="m10 9 5 3-5 3Z" fill="currentColor"/>',
  home: '<circle cx="12" cy="12" r="6.8"/><circle cx="12" cy="12" r="2" fill="currentColor" stroke="none"/><path d="M12 2v3.5M12 18.5V22M2 12h3.5M18.5 12H22"/>',
  camera: '<path d="M3.5 8h3.8l1.8-2.8h5.8L16.7 8h3.8v10.5h-17Z"/><circle cx="12" cy="13" r="3.3"/>',
  news: '<path d="M6 4.5h11a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6.5a2 2 0 0 1 2-2Z"/><path d="M8 9h7M8 12.5h7M8 16h4.5"/>',
  settings: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v2.1m0 14.2v2.1M4.9 4.9l1.5 1.5m11.2 11.2 1.5 1.5M2.8 12h2.1m14.2 0h2.1M4.9 19.1l1.5-1.5m11.2-11.2 1.5-1.5"/>',
  menu: '<path d="M4 6.5h16M4 12h16M4 17.5h16" stroke-width="1.9"/>',
  zoomIn: '<path d="M12 6v12M6 12h12" stroke-width="2"/>',
  zoomOut: '<path d="M6 12h12" stroke-width="2"/>',
  map: '<path d="m3.5 6.5 5.5-2 6 2 5.5-2v13l-5.5 2-6-2-5.5 2Z"/><path d="M9 4.5v13M15 6.5v13"/>',
  sandbox: '<path d="m4 17 8 4 8-4-8-4Z"/><path d="m4 12 8 4 8-4"/><path d="m4 7 8 4 8-4-8-4Z"/>',
  place: '<circle cx="12" cy="12" r="7" stroke-dasharray="3 2"/><path d="M12 8.5v7M8.5 12h7"/>',
  eraser: '<path d="m4.5 14.5 6.8-6.8a2 2 0 0 1 2.8 0l4.2 4.2a2 2 0 0 1 0 2.8l-4.5 4.5H7.2Z"/><path d="M4 19.2h16"/>',
  save: '<path d="M5 4h11l3 3v12.5a.5.5 0 0 1-.5.5h-13a.5.5 0 0 1-.5-.5Z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>',
  load: '<path d="M4 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"/><path d="M12 10.5v5.5m-2.5-2.5L12 16l2.5-2.5"/>',
  clear: '<path d="M5 7h14M9 7V4.8h6V7M7.5 7l.8 12h7.4l.8-12"/>',
  undo: '<path d="M9 7H4.5v4.5"/><path d="M5 7.5a7.5 7.5 0 1 1 .5 10"/>',
  preset: '<rect x="4" y="5" width="6.5" height="6.5" rx="1"/><rect x="13.5" y="5" width="6.5" height="6.5" rx="1"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1"/>',
  chevronLeft: '<path d="m14.5 6-6 6 6 6" stroke-width="2"/>',
  chevronRight: '<path d="m9.5 6 6 6-6 6" stroke-width="2"/>',
  swords: '<path d="m4 4 3 1 10 12-2 2L4 7Zm16 0-3 1-4.5 5.4M9.5 14l-4 4.5 2 2 4-4.5M3.5 16.5l5 4.5m7 0 5-4.5"/>',
  shield: '<path d="M12 3.5 5 6.5v5.2c0 4.6 2.9 7.8 7 9.3 4.1-1.5 7-4.7 7-9.3V6.5Z"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
  pan: '<path d="M12 2.5v19M2.5 12h19M8.5 6 12 2.5 15.5 6M8.5 18 12 21.5 15.5 18M6 8.5 2.5 12 6 15.5M18 8.5 21.5 12 18 15.5"/>',

  // ── 天气 / 光照 / 时辰 ──
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2m0 14.6v2.2M2.5 12h2.2m14.6 0h2.2M5.3 5.3l1.6 1.6m10.2 10.2 1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/>',
  storm: '<path d="M6.5 15.5a4.5 4.5 0 0 1 .4-9 5.5 5.5 0 0 1 10.4 1.8 3.6 3.6 0 0 1 .7 7.2H15m-4-2.5-2 4.5h3.5l-1.8 4"/>',
  fog: '<path d="M4 8.5h13M7 12.2h13M3.5 16h12M8.5 5h8"/>',
  morning: '<path d="M4 17h16M7 17a5 5 0 0 1 10 0M12 5v3m-6.4 1.6 2 2m10.8-2-2 2"/>',
  noon: '<circle cx="12" cy="12" r="4.5" fill="currentColor" opacity=".25"/><circle cx="12" cy="12" r="4.5"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/>',
  evening: '<path d="M3.5 17.5h17M7.5 17.5a4.5 4.5 0 0 1 9 0"/><path d="M15.5 6.5a3.5 3.5 0 0 0 3 5.2 3.8 3.8 0 0 1-3-5.2Z" fill="currentColor" stroke="none"/>',

  // ── 兵牌右上角状态微图标 ──
  alert: '<path d="M12 4 3.5 19h17Z"/><path d="M12 10v4m0 2.6v.4"/>',
  flame: '<path d="M12 3.5c2.5 3 4.5 5.4 4.5 8.5a4.5 4.5 0 0 1-9 0c0-2 .9-3.6 2.2-5 .3 1.4 1.2 2.2 2.3 2.5-.4-2.2 0-4.2 0-6Z" fill="currentColor" opacity=".3"/>',
  reload: '<path d="M6 12a6 6 0 0 1 10.2-4.2M18 12a6 6 0 0 1-10.2 4.2"/><path d="M16.5 4.5v3.8h-3.8M7.5 19.5v-3.8h3.8"/>',
} as const;

export type IconName = keyof typeof SVG_GLYPHS;

export function svgIcon(name: IconName, className = 'ui-ico'): string {
  return `<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SVG_GLYPHS[name]}</svg>`;
}

export const LAUREL_CREST_SVG = `<svg class="crest-svg" viewBox="0 0 64 60" aria-hidden="true">
  <defs>
    <g id="nb-sprig">
      <path d="M29 52C12 49 6 35 8 18" fill="none" stroke="currentColor" stroke-width="1.6"/>
      <path d="M14 42Q6 42 4 34Q11 34 14 42M10 33Q3 30 4 23Q10 26 10 33M9 25Q5 19 8 13Q12 19 9 25M11 19Q10 13 15 9Q15 16 11 19M18 47Q10 49 6 44Q12 42 18 47M24 50Q17 55 11 51Q17 47 24 50M12 36Q11 29 16 26Q17 32 12 36M17 44Q14 37 19 34Q21 40 17 44M22 48Q20 42 24 39Q27 44 22 48"/>
    </g>
  </defs>
  <g fill="currentColor">
    <use href="#nb-sprig"/>
    <use href="#nb-sprig" transform="translate(64 0) scale(-1 1)"/>
    <path d="m25 11 2.2 4.4h9.6L39 11l-4.2 2.1L32 7.5l-2.8 5.6Z"/>
    <text x="32" y="39" text-anchor="middle" font-size="28" font-family="${FONT_LATIN_DISPLAY}" font-style="italic" font-weight="700">N</text>
  </g>
</svg>`;

export function flagBadge(faction: Faction | number): string {
  return `<i aria-hidden="true" class="flag ${faction ? 'british' : 'french'}"></i>`;
}
