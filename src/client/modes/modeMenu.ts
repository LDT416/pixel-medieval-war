import { simulationScales, type Faction, type Scale } from '../../sim/arenaTypes';
import type { Layout, MapPresetId } from '../../sim/maps';
import { MAP_PRESETS, getMapPresetMeta, type MapPresetMeta } from '../../sim/mapPresets';
import { freshScenario, type Scenario } from '../../sim/scenario';
import { artPath } from '../artLoader';
import { flagBadge, LAUREL_CREST_SVG, svgIcon, type IconName } from '../ui/icons';
import { openEldritchSealDossier } from '../campaign/eldritchTease';

type Station = { company: number; faction: Faction; name: string; x: number; y: number; facing?: number; width?: number };
export type Draft = { scenario: Scenario; seed: number };

const BRIEFING_SCALES = [
  { value: 1200, label: '1200', note: '前哨遭遇' },
  { value: 2400, label: '2400', note: '标准军团' },
  { value: 3600, label: '3600', note: '主力决战' },
  { value: 4800, label: '4800', note: '大会战' },
] as const;

function routeBadgeHtml(meta: MapPresetMeta): string {
  if (meta.routeTag === 'Route B 精绘') return '<span class="map-route-badge route-b">精绘</span>';
  if (meta.routeTag === 'Route A 程序') return '<span class="map-route-badge route-a">险要</span>';
  return '<span class="map-route-badge classic">经典</span>';
}

const MAP_THUMB_SVGS: Record<string, string> = {
  waterloo_ridge: `<svg class="map-thumb-svg" viewBox="0 0 64 34" aria-hidden="true">
    <rect width="64" height="34" fill="#23221e"/>
    <polygon points="48,0 64,0 64,8 56,6" fill="#101215" stroke="#5b574e" stroke-width="0.6"/>
    <polygon points="49,34 64,34 64,27 56,28" fill="#101215" stroke="#5b574e" stroke-width="0.6"/>
    <polygon points="36,6 44,8 46,17 44,26 36,27 38,17" fill="rgba(182,148,88,0.22)" stroke="#c9a65b" stroke-width="0.8"/>
    <polygon points="20,9 26,10 27,17 26,25 20,25 21,17" fill="rgba(182,148,88,0.16)" stroke="#a88b52" stroke-width="0.7"/>
    <path d="M0,17 L64,17 M38,0 L36,17 L29,26 L25,34" stroke="#7d6647" stroke-width="0.9" fill="none"/>
    <rect x="35.5" y="6.5" width="3" height="2.4" fill="#d9b976"/>
    <rect x="32.5" y="15.8" width="3.2" height="2.4" fill="#ead093"/>
    <rect x="28" y="24.5" width="3.2" height="2.4" fill="#d9b976"/>
  </svg>`,
  austerlitz_ice: `<svg class="map-thumb-svg" viewBox="0 0 64 34" aria-hidden="true">
    <rect width="64" height="34" fill="#1e2730"/>
    <polygon points="0,0 17,0 13,5 0,8" fill="#101318" stroke="#5c6670" stroke-width="0.6"/>
    <polygon points="33,8 42,16 37,23 28,16" fill="rgba(186,154,96,0.25)" stroke="#d4b36d" stroke-width="0.85"/>
    <polygon points="33,11 39,16 36,20 31,16" fill="none" stroke="rgba(234,208,147,0.45)" stroke-width="0.6"/>
    <path d="M22,0 C24,9 21,18 23,27" stroke="#366278" stroke-width="1.4" fill="none"/>
    <polygon points="17,26 28,24 40,24.5 50,26 52,32 16,32" fill="rgba(155,210,228,0.48)" stroke="#bce6f5" stroke-width="0.75"/>
    <path d="M24,26 L27,29 M36,25 L34,30 M44,26 L46,30" stroke="#e3f6ff" stroke-width="0.55" fill="none"/>
  </svg>`,
  toulon_coast: `<svg class="map-thumb-svg" viewBox="0 0 64 34" aria-hidden="true">
    <rect width="64" height="34" fill="#2c251c"/>
    <polygon points="0,0 13,0 9,3.5 0,4.5" fill="#111214" stroke="#615a4e" stroke-width="0.6"/>
    <polygon points="39,3 53,3 54,13 39,14" fill="rgba(184,150,88,0.2)" stroke="#c9a65b" stroke-width="0.7"/>
    <polygon points="6,34 17,21 24,23 31,26 39,21 47,23.5 56,18 64,13 64,34" fill="#173549" stroke="#a6d2de" stroke-width="0.95"/>
    <path d="M0,17 L24,14 L42,12 L64,8.5" stroke="#7d6748" stroke-width="0.9" fill="none"/>
    <polygon points="46,4.2 47.1,6.4 49.5,6.1 48,8 49.5,9.9 47.1,9.6 46,11.8 44.9,9.6 42.5,9.9 44,8 42.5,6.1 44.9,6.4" fill="#dfc07a" stroke="#fff0c2" stroke-width="0.4"/>
  </svg>`,
  arcole_bend: `<svg class="map-thumb-svg" viewBox="0 0 64 34" aria-hidden="true">
    <rect width="64" height="34" fill="#1d251f"/>
    <polygon points="31,0 50,0 45,6 35,6.5" fill="#131110" stroke="#5e4c41" stroke-width="0.6"/>
    <polygon points="18,34 36,34 32,28 21,28.5" fill="#131110" stroke="#5e4c41" stroke-width="0.6"/>
    <polygon points="22,6 34,7 33,14 22,12.5" fill="rgba(42,74,56,0.72)" stroke="#68926d" stroke-width="0.6"/>
    <polygon points="24,21 36,21.5 37,29 24,28.5" fill="rgba(42,74,56,0.72)" stroke="#68926d" stroke-width="0.6"/>
    <path d="M22,0 C31,11 38,21 45,34" stroke="#2f5f72" stroke-width="2.3" fill="none"/>
    <path d="M0,17 L64,17" stroke="#7a6548" stroke-width="0.9" fill="none"/>
    <rect x="31.5" y="15.3" width="5.5" height="3.2" fill="#d4b36d"/>
    <rect x="39.5" y="25" width="4.5" height="2.6" fill="#9d8559"/>
  </svg>`,
  aspern_town: `<svg class="map-thumb-svg" viewBox="0 0 64 34" aria-hidden="true">
    <rect width="64" height="34" fill="#29201a"/>
    <polygon points="0,0 64,0 64,6.5 48,7.2 32,5.6 16,7 0,6.2" fill="#173549" stroke="#a6d2de" stroke-width="0.85"/>
    <rect x="22" y="11" width="9" height="8" fill="rgba(162,130,86,0.62)" stroke="#dfc082" stroke-width="0.75"/>
    <rect x="35" y="14" width="9.5" height="8.5" fill="rgba(162,130,86,0.62)" stroke="#dfc082" stroke-width="0.75"/>
    <path d="M0,17 L26,15 L40,18 L64,19" stroke="#7f6647" stroke-width="0.9" fill="none"/>
    <circle cx="19" cy="28" r="3" fill="#473422"/>
    <circle cx="33" cy="29.5" r="2.8" fill="#473422"/>
    <circle cx="47" cy="28" r="3" fill="#473422"/>
  </svg>`,
  berezina_bog: `<svg class="map-thumb-svg" viewBox="0 0 64 34" aria-hidden="true">
    <rect width="64" height="34" fill="#211d1c"/>
    <polygon points="0,0 23,0 22,10.5 16,12.5 0,12.5" fill="#120f0e" stroke="#6a5042" stroke-width="0.65"/>
    <polygon points="41,34 64,34 64,21.5 48,21.5 42,23.5" fill="#120f0e" stroke="#6a5042" stroke-width="0.65"/>
    <polygon points="28,24 38,24 39,32 27,32" fill="rgba(40,62,48,0.65)" stroke="#628068" stroke-width="0.55"/>
    <path d="M38,0 C34,12 31,22 27,34" stroke="#2f5a6c" stroke-width="2.1" fill="none"/>
    <path d="M0,22.5 L26,22 L39,11 L64,10.5" stroke="#776148" stroke-width="0.9" fill="none"/>
    <rect x="31.5" y="10.5" width="5" height="2.4" fill="#d4b36d"/>
    <rect x="28.5" y="19.8" width="5" height="2.4" fill="#d4b36d"/>
  </svg>`,
  gilly_gorge: `<svg class="map-thumb-svg" viewBox="0 0 64 34" aria-hidden="true">
    <rect width="64" height="34" fill="#1f2520"/>
    <polygon points="14,0 50,0 44,10 22,11" fill="#101214" stroke="#5f5a50" stroke-width="0.65"/>
    <polygon points="16,34 52,34 45,24 23,23" fill="#101214" stroke="#5f5a50" stroke-width="0.65"/>
    <circle cx="15" cy="11" r="3.4" fill="#233b2d"/>
    <circle cx="49" cy="11" r="3.4" fill="#233b2d"/>
    <circle cx="17" cy="24" r="3.2" fill="#233b2d"/>
    <circle cx="48" cy="24" r="3.2" fill="#233b2d"/>
    <path d="M27,9 C29,14 26,20 29,25" stroke="#2f5a6c" stroke-width="1.5" fill="none"/>
    <path d="M0,17 L28,17 L40,16.5 L64,17" stroke="#80694a" stroke-width="1.05" fill="none"/>
    <polygon points="40,13.8 43.2,17 40,20.2 36.8,17" fill="#5c4a32" stroke="#dfc07a" stroke-width="0.7"/>
  </svg>`,
  quatre_bras: `<svg class="map-thumb-svg" viewBox="0 0 64 34" aria-hidden="true">
    <rect width="64" height="34" fill="#25241e"/>
    <ellipse cx="18" cy="24" rx="9" ry="6" fill="#233a2c" stroke="rgba(104,142,110,0.45)" stroke-width="0.55"/>
    <ellipse cx="48" cy="9" rx="7" ry="4.5" fill="#233a2c" stroke="rgba(104,142,110,0.4)" stroke-width="0.5"/>
    <path d="M0,17 L64,17 M32,0 L32,34" stroke="#856d4c" stroke-width="1.15" fill="none"/>
    <path d="M12,34 L32,17 L52,0" stroke="#6c593e" stroke-width="0.7" fill="none"/>
    <rect x="29.4" y="14.6" width="5.2" height="4.8" fill="rgba(182,148,88,0.34)" stroke="#ead093" stroke-width="0.8"/>
    <rect x="22" y="20" width="3.2" height="2.4" fill="#c9a65b"/>
    <rect x="39" y="11" width="3.2" height="2.4" fill="#c9a65b"/>
  </svg>`,
  hougoumont_estate: `<svg class="map-thumb-svg" viewBox="0 0 64 34" aria-hidden="true">
    <rect width="64" height="34" fill="#26231d"/>
    <ellipse cx="26" cy="25" rx="11" ry="6.5" fill="#22382a"/>
    <ellipse cx="46" cy="24" rx="8" ry="5" fill="#22382a"/>
    <rect x="24" y="9" width="18" height="12" fill="rgba(164,132,86,0.32)" stroke="#e4c886" stroke-width="1.1"/>
    <line x1="33" y1="9" x2="33" y2="21" stroke="#c9a65b" stroke-width="0.7"/>
    <rect x="26.5" y="11.5" width="4.5" height="3.2" fill="#dfc07a"/>
    <rect x="35.5" y="14.5" width="4" height="3.2" fill="#b89656"/>
    <path d="M0,15 L24,15 M42,15 L64,14" stroke="#7d6647" stroke-width="0.9" fill="none"/>
  </svg>`,
  bruxelles_gates: `<svg class="map-thumb-svg" viewBox="0 0 64 34" aria-hidden="true">
    <rect width="64" height="34" fill="#27211b"/>
    <rect x="44" y="3" width="18" height="28" fill="rgba(154,124,82,0.42)" stroke="#d9bc80" stroke-width="0.8"/>
    <path d="M43,2 L38,8 L42,14 L37,17 L42,20 L38,26 L43,32" stroke="#ead093" stroke-width="1.35" fill="none"/>
    <path d="M29,0 C31,11 28,23 30,34" stroke="#2c5364" stroke-width="1.7" fill="none"/>
    <path d="M0,17 L38,17 L64,17 M0,9 L39,10 M0,25 L39,24" stroke="#7e6748" stroke-width="0.95" fill="none"/>
    <rect x="27.2" y="15.4" width="4.6" height="3.2" fill="#d4b36d"/>
    <rect x="49" y="8" width="5" height="4" fill="#8f724d"/>
    <rect x="51" y="21" width="5" height="4" fill="#8f724d"/>
  </svg>`,
  campaign: `<svg class="map-thumb-svg" viewBox="0 0 64 34" aria-hidden="true">
    <rect width="64" height="34" fill="#24231f"/>
    <ellipse cx="44" cy="17" rx="8" ry="12" fill="none" stroke="rgba(201,166,91,0.45)" stroke-width="0.7"/>
    <ellipse cx="44" cy="17" rx="4.5" ry="7.5" fill="none" stroke="rgba(201,166,91,0.65)" stroke-width="0.7"/>
    <path d="M31,0 C34,9 28,23 32,34" stroke="#2f5666" stroke-width="2" fill="none"/>
    <path d="M0,11 L31,10 L64,12 M0,25 L30,24 L64,23" stroke="#705d42" stroke-width="0.85" fill="none"/>
    <rect x="29" y="8.5" width="4.5" height="2.8" fill="#c9a65b"/>
    <rect x="28" y="22.5" width="4.5" height="2.8" fill="#c9a65b"/>
    <circle cx="19" cy="18" r="3" fill="#243a2e"/>
  </svg>`,
  plain: `<svg class="map-thumb-svg" viewBox="0 0 64 34" aria-hidden="true">
    <rect width="64" height="34" fill="#252420"/>
    <ellipse cx="22" cy="17" rx="14" ry="10" fill="none" stroke="rgba(201,166,91,0.32)" stroke-width="0.7"/>
    <ellipse cx="22" cy="17" rx="8" ry="5.5" fill="none" stroke="rgba(201,166,91,0.52)" stroke-width="0.7"/>
    <ellipse cx="45" cy="16" rx="12" ry="9" fill="none" stroke="rgba(201,166,91,0.34)" stroke-width="0.7"/>
    <ellipse cx="45" cy="16" rx="6.5" ry="4.5" fill="none" stroke="rgba(201,166,91,0.56)" stroke-width="0.7"/>
    <line x1="32" y1="2" x2="32" y2="32" stroke="rgba(201,166,91,0.45)" stroke-width="0.8" stroke-dasharray="2.5 2"/>
  </svg>`,
};

function mapThumbSvg(id: string): string {
  return MAP_THUMB_SVGS[id] ?? MAP_THUMB_SVGS.plain;
}

export function resolveSimScale(requested: number): Scale {
  if ((simulationScales as readonly number[]).includes(requested)) {
    return requested as Scale;
  }
  return requested >= 4800 ? 6000 : 2400;
}

export class ModeMenu {
  private screen = document.createElement('section');
  private scenario: Scenario = freshScenario();
  private seed = 0;
  private stations: Station[] = [];
  private selected = -1;
  private currentPage: 'menu' | 'command' | 'settings' = 'menu';

  private get<T extends HTMLElement = HTMLElement>(id: string): T {
    return this.screen.querySelector<T>('#' + id)!;
  }

  constructor(
    private preview: (seed: number, scenario: Scenario) => Station[],
    private launch: (draft: Draft) => void,
    private pause: () => void,
    _terrain: (s: Scenario, seed: number) => Layout,
    private enterSandbox?: (draft: Draft) => void,
    private loadLastReplay?: () => void,
    private onBackToMap?: () => void,
    private onStartEldritch?: () => void,
  ) {
    this.screen.className = 'mode-screen';
    this.screen.hidden = true;
    this.screen.setAttribute('aria-label', '主菜单与战役配置');
    document.body.append(this.screen);
  }

  get isOpen(): boolean {
    return !this.screen.hidden;
  }

  close() {
    this.screen.hidden = true;
    document.body.classList.remove('menu-open');
  }

  open(mode: Scenario['mode'] | 'menu' | 'settings', draft: Draft) {
    this.pause();
    this.seed = draft.seed;
    this.selected = -1;

    if (mode === 'sandbox') {
      this.close();
      if (this.enterSandbox) {
        this.enterSandbox({ scenario: structuredClone(draft.scenario), seed: this.seed });
      }
      return;
    }

    if (mode === 'spectator') {
      this.close();
      this.scenario = freshScenario('spectator');
      this.launch({ scenario: structuredClone(this.scenario), seed: this.seed });
      return;
    }

    this.currentPage = mode;
    this.scenario =
      draft.scenario.mode === mode && !(mode==='command' && draft.scenario.placements.length)
        ? structuredClone(draft.scenario)
        : freshScenario(mode === 'command' ? 'command' : 'spectator');
    if (mode === 'command') {
      this.scenario.scale = this.scenario.scale ?? 2400;
    }

    this.screen.dataset.page = mode;
    this.screen.hidden = false;
    document.body.classList.add('menu-open');

    if (mode === 'menu') {
      this.renderMainMenu(draft);
      return;
    }
    if (mode === 'settings') {
      this.renderSettings(draft);
      return;
    }
    this.stations = this.preview(this.seed, this.scenario);
    this.renderCommandBriefing(draft);
  }

  private renderMainMenu(draft: Draft) {
    const inBattle = document.body.classList.contains('in-battle');
    const hasReplay = !!localStorage.getItem('1815-last-replay') && !!this.loadLastReplay;

    this.screen.innerHTML = `
      <div class="menu-order-card">
        <div class="menu-crest">
          ${LAUREL_CREST_SVG}
          <div class="menu-title-text">
            <small>NAPOLÉON</small>
            <h2>1815</h2>
            <p>帝国军令状 · 战术推演沙盘</p>
          </div>
        </div>
        <div class="mode-options">
          <button type="button" class="menu-cmd-btn primary" data-mode="command">
            ${svgIcon('swords')}
            <span><b>指挥会战</b><small>统筹步骑炮营阵线，即时定鼎胜负</small></span>
          </button>
          <button type="button" class="menu-cmd-btn eclipse-entry" id="eldritch-invasion">
            <i aria-hidden="true" class="eclipse-seal"></i>
            <span><b>旧日日蚀 · 克苏鲁入侵</b><small>1815 黑火药防线迎击修格斯与深潜者 · 理智与祝圣银弹</small></span>
          </button>
          <button type="button" class="menu-cmd-btn" data-mode="sandbox">
            ${svgIcon('sandbox')}
            <span><b>沙盒演兵</b><small>全屏真 3D 地形自由排兵，零秒开战</small></span>
          </button>
          <button type="button" class="menu-cmd-btn" data-mode="spectator">
            ${svgIcon('camera')}
            <span><b>观战押注</b><small>AI 统帅正面对决，沙盘推演胜率</small></span>
          </button>
          <button type="button" class="menu-cmd-btn" data-mode="settings">
            ${svgIcon('settings')}
            <span><b>战场设置</b><small>音效、弹道显示、画质与镜头偏好</small></span>
          </button>
          ${
            hasReplay
              ? `<button type="button" class="menu-cmd-btn" id="menu-replay">
                  ${svgIcon('replay')}
                  <span><b>重演上局</b><small>回放最近一场保留的战局录影</small></span>
                </button>`
              : ''
          }
          ${
            inBattle
              ? `<button type="button" class="menu-cmd-btn resume-btn" id="menu-resume">
                  ${svgIcon('play')}
                  <span><b>返回当前战局</b><small>合上军令状继续当前战斗</small></span>
                </button>`
              : ''
          }
        </div>
      </div>
    `;

    this.screen.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach(btn => {
      btn.onclick = () => this.open(btn.dataset.mode as Scenario['mode'] | 'settings', draft);
    });

    this.get('eldritch-invasion').onclick = () => {
      openEldritchSealDossier(() => {
        this.close();
        this.onStartEldritch?.();
      });
    };
    const replayBtn = this.screen.querySelector<HTMLButtonElement>('#menu-replay');
    if (replayBtn && this.loadLastReplay) {
      replayBtn.onclick = () => {
        this.close();
        this.loadLastReplay!();
      };
    }

    const resumeBtn = this.screen.querySelector<HTMLButtonElement>('#menu-resume');
    if (resumeBtn) {
      resumeBtn.onclick = () => this.close();
    }
  }

  private renderSettings(draft: Draft) {
    const inBattle = document.body.classList.contains('in-battle');
    const vol = localStorage.getItem('1815-volume') ?? '80';
    const voice = localStorage.getItem('1815-voice') === '1';
    const tracers = localStorage.getItem('1815-tracers') ?? 'subtle';
    const quality = localStorage.getItem('1815-quality') ?? 'high';
    const edge = localStorage.getItem('1815-edge-pan') === '1';

    this.screen.innerHTML = `
      <div class="settings-card napoleon-panel">
        <div class="briefing-head">
          <div class="briefing-head-title">
            ${svgIcon('settings')}
            <h2>战场偏好设置</h2>
          </div>
          <button type="button" class="btn-secondary" id="settings-close">${inBattle ? '返回战局' : '返回主菜单'}</button>
        </div>
        <div class="settings-list">
          <label class="settings-row">
            <span>总音量 (<b id="vol-val">${vol}%</b>)</span>
            <input type="range" min="0" max="100" value="${vol}" id="set-volume">
          </label>
          <label class="settings-row">
            <span>口令提示与语音播报</span>
            <input type="checkbox" id="set-voice" ${voice ? 'checked' : ''}>
          </label>
          <label class="settings-row">
            <span>炮弹与火枪弹道线</span>
            <select id="set-tracers">
              <option value="clear" ${tracers === 'clear' ? 'selected' : ''}>清晰战术线</option>
              <option value="subtle" ${tracers === 'subtle' ? 'selected' : ''}>写实硝烟线</option>
              <option value="off" ${tracers === 'off' ? 'selected' : ''}>完全隐藏</option>
            </select>
          </label>
          <label class="settings-row">
            <span>三维战场画质</span>
            <select id="set-quality">
              <option value="high" ${quality === 'high' ? 'selected' : ''}>标准高画质</option>
              <option value="low" ${quality === 'low' ? 'selected' : ''}>省电流畅</option>
            </select>
          </label>
          <label class="settings-row">
            <span>鼠标贴近屏幕边缘平移镜头</span>
            <input type="checkbox" id="set-edge" ${edge ? 'checked' : ''}>
          </label>
        </div>
        <div class="briefing-foot" style="justify-content:flex-end;">
          <button type="button" class="btn-primary-brass" id="settings-done">确认保存</button>
        </div>
      </div>
    `;

    const volInput = this.get<HTMLInputElement>('set-volume');
    volInput.oninput = () => {
      this.get('vol-val').textContent = `${volInput.value}%`;
      localStorage.setItem('1815-volume', volInput.value);
      window.dispatchEvent(new Event('1815-preferences'));
    };

    const voiceInput = this.get<HTMLInputElement>('set-voice');
    voiceInput.onchange = () => {
      localStorage.setItem('1815-voice', voiceInput.checked ? '1' : '0');
      window.dispatchEvent(new Event('1815-preferences'));
    };

    const tracersSelect = this.get<HTMLSelectElement>('set-tracers');
    tracersSelect.onchange = () => {
      localStorage.setItem('1815-tracers', tracersSelect.value);
      window.dispatchEvent(new Event('1815-preferences'));
    };

    const qualitySelect = this.get<HTMLSelectElement>('set-quality');
    qualitySelect.onchange = () => {
      localStorage.setItem('1815-quality', qualitySelect.value);
      window.dispatchEvent(new Event('1815-preferences'));
    };

    const edgeInput = this.get<HTMLInputElement>('set-edge');
    edgeInput.onchange = () => {
      localStorage.setItem('1815-edge-pan', edgeInput.checked ? '1' : '0');
    };

    const finish = () => {
      if (inBattle) this.close();
      else if (this.onBackToMap) {
        this.close();
        this.onBackToMap();
      } else this.open('menu', draft);
    };
    this.get('settings-close').onclick = finish;
    this.get('settings-done').onclick = finish;
  }

  private renderCommandBriefing(draft: Draft) {
    const s = this.scenario;
    const playerSide: Faction = s.controls[1] === 'player' && s.controls[0] !== 'player' ? 1 : 0;
    const activeScale = s.scale ?? 2400;
    const activeTime = s.time ?? 'morning';
    const activeMap = getMapPresetMeta(s.map);

    const weathers: { id: Scenario['weather']; label: string; icon: IconName }[] = [
      { id: 'random', label: '随机', icon: 'sun' },
      { id: 'clear', label: '晴朗', icon: 'sun' },
      { id: 'rain', label: '雨战', icon: 'storm' },
      { id: 'fog', label: '晨雾', icon: 'fog' },
    ];
    const times: { id: NonNullable<Scenario['time']>; label: string; icon: IconName }[] = [
      { id: 'morning', label: '清晨斜阳', icon: 'morning' },
      { id: 'noon', label: '正午炽日', icon: 'noon' },
      { id: 'evening', label: '暮色黄昏', icon: 'evening' },
    ];

    this.screen.innerHTML = `
      <section class="briefing-card napoleon-panel">
        <div class="briefing-head">
          <div class="briefing-head-title">
            ${svgIcon('swords')}
            <h2>战役出征简报</h2>
          </div>
          <button type="button" class="btn-secondary" id="cmd-back">${this.onBackToMap ? '返回欧洲战役' : '返回主菜单'}</button>
        </div>

        <div class="briefing-body">
          <div class="faction-cards">
            <button type="button" class="faction-pick-card" data-side="0" aria-pressed="${playerSide === 0}">
              <img src="${artPath('portrait_line_fr')}" alt="法兰西帝国">
              <div>
                <strong>${flagBadge(0)}法兰西帝国</strong>
                <p>三列横队猛攻 · 近卫掷弹与胸甲重骑主宰突破</p>
              </div>
            </button>
            <button type="button" class="faction-pick-card" data-side="1" aria-pressed="${playerSide === 1}">
              <img src="${artPath('portrait_line_gb')}" alt="反法同盟">
              <div>
                <strong>${flagBadge(1)}反法同盟</strong>
                <p>双列齐射火力网 · 反斜面阵地与来复枪阻击</p>
              </div>
            </button>
          </div>

          <div class="briefing-field map-preset-section">
            <span class="briefing-field-label">战区地理抉择（${MAP_PRESETS.length} 大历史与异形战场）</span>
            <div class="map-preset-grid" role="group" aria-label="战区地理选择">
              ${MAP_PRESETS.map(
                m => `
                  <button type="button" class="map-preset-card" data-map="${m.id}" aria-pressed="${s.map === m.id}" title="${m.name}：${m.summary}">
                    ${mapThumbSvg(m.id)}
                    <div class="map-card-meta">
                      <strong class="map-card-title">${m.shortName}</strong>
                      ${routeBadgeHtml(m)}
                    </div>
                  </button>
                `,
              ).join('')}
            </div>
            <div class="map-intel-strip" id="map-intel-strip">
              <div class="map-intel-head">
                <strong>${activeMap.name}</strong>
                ${routeBadgeHtml(activeMap)}
              </div>
              <p class="map-intel-summary">${activeMap.summary}</p>
              <p class="map-intel-hint"><b>战术提示：</b>${activeMap.tacticalHint}</p>
            </div>
          </div>

          <div class="briefing-grid briefing-grid-compact">
            <div class="briefing-field">
              <span class="briefing-field-label">参战总兵力档位</span>
              <div class="seg-pills">
                ${BRIEFING_SCALES.map(
                  sc => `<button type="button" class="seg-pill" data-scale="${sc.value}" aria-pressed="${activeScale === sc.value}" title="${sc.note}">${sc.label}</button>`,
                ).join('')}
              </div>
            </div>

            <div class="briefing-field">
              <span class="briefing-field-label">战区天气</span>
              <div class="seg-pills">
                ${weathers
                  .map(
                    w => `<button type="button" class="seg-pill" data-weather="${w.id}" aria-pressed="${s.weather === w.id}">${svgIcon(w.icon)}${w.label}</button>`,
                  )
                  .join('')}
              </div>
            </div>

            <div class="briefing-field">
              <span class="briefing-field-label">天时与光照</span>
              <div class="seg-pills">
                ${times
                  .map(
                    t => `<button type="button" class="seg-pill" data-time="${t.id}" aria-pressed="${activeTime === t.id}">${svgIcon(t.icon)}${t.label}</button>`,
                  )
                  .join('')}
              </div>
            </div>
          </div>

          <label class="briefing-check">
            <input type="checkbox" id="cmd-historical" ${s.historicalEntry ? 'checked' : ''}>
            <span>启用左路历史入场</span>
            <small>勾线则各营分波沿道路展开入场；取消则在阵前直接列阵</small>
          </label>

          <details class="briefing-preview-details">
            <summary>阵前微调预览（可选：点击己方方块微调出击阵位 · 已调整 ${s.orders.length} 处）</summary>
            <div class="briefing-preview-board" id="cmd-board" aria-label="出征前站位预览图"></div>
            <div style="display:flex;gap:10px;align-items:center;margin-top:6px;font-size:11px;color:var(--ink-muted);">
              <label>朝向(°) <input type="number" id="cmd-heading" step="5" value="0" style="width:58px;background:var(--bg-ink-deep);color:var(--ink-text);border:1px solid var(--brass-border-soft);padding:2px 4px;"></label>
              <label>正面(px) <input type="number" id="cmd-width" min="26" max="1200" value="130" style="width:66px;background:var(--bg-ink-deep);color:var(--ink-text);border:1px solid var(--brass-border-soft);padding:2px 4px;"></label>
              <span id="cmd-board-note" style="margin-left:auto;">点击己方标记并拖放调整起点</span>
            </div>
          </details>
        </div>

        <div class="briefing-foot">
          <span style="font-size:11.5px;color:var(--ink-muted);">
            战场：${activeMap.shortName} · 阵营：${playerSide ? '反法同盟' : '法兰西帝国'} · 规模 ${activeScale} · ${s.historicalEntry ? '左路历史入场' : '即时开阵'}
          </span>
          <button type="button" class="btn-primary-brass" id="begin">${svgIcon('swords')}率军出征</button>
        </div>
      </section>
    `;

    this.get('cmd-back').onclick = () => {
      if (this.onBackToMap) {
        this.close();
        this.onBackToMap();
      } else {
        this.open('menu', draft);
      }
    };

    this.screen.querySelectorAll<HTMLButtonElement>('[data-side]').forEach(btn => {
      btn.onclick = () => {
        const chosen = Number(btn.dataset.side) as Faction;
        s.controls = chosen ? ['ai', 'player'] : ['player', 'ai'];
        s.orders = [];
        this.selected = -1;
        this.renderCommandBriefing(draft);
      };
    });

    this.screen.querySelectorAll<HTMLButtonElement>('[data-map]').forEach(btn => {
      btn.onclick = () => {
        const nextId = btn.dataset.map as MapPresetId;
        if (s.map === nextId) return;
        const meta = getMapPresetMeta(nextId);
        s.map = nextId;
        s.weather = meta.defaultWeather;
        s.time = meta.defaultTime;
        s.light = meta.defaultLight;
        s.orders = [];
        this.selected = -1;
        this.stations = this.preview(this.seed, s);
        this.renderCommandBriefing(draft);
      };
    });

    this.screen.querySelectorAll<HTMLButtonElement>('[data-scale]').forEach(btn => {
      btn.onclick = () => {
        s.scale = Number(btn.dataset.scale);
        s.orders = [];
        this.selected = -1;
        this.stations = this.preview(this.seed, s);
        this.renderCommandBriefing(draft);
      };
    });

    this.screen.querySelectorAll<HTMLButtonElement>('[data-weather]').forEach(btn => {
      btn.onclick = () => {
        s.weather = btn.dataset.weather as Scenario['weather'];
        s.light = 'auto';
        this.stations = this.preview(this.seed, s);
        this.renderCommandBriefing(draft);
      };
    });

    this.screen.querySelectorAll<HTMLButtonElement>('[data-time]').forEach(btn => {
      btn.onclick = () => {
        s.time = btn.dataset.time as Scenario['time'];
        this.renderCommandBriefing(draft);
      };
    });

    this.get<HTMLInputElement>('cmd-historical').onchange = e => {
      s.historicalEntry = (e.target as HTMLInputElement).checked;
      this.stations = this.preview(this.seed, s);
      this.renderCommandBriefing(draft);
    };

    const board = this.get('cmd-board');
    const headingInput = this.get<HTMLInputElement>('cmd-heading');
    const widthInput = this.get<HTMLInputElement>('cmd-width');
    const noteEl = this.get('cmd-board-note');

    const paintBoard = () => {
      board.replaceChildren();
      for (const st of this.stations) {
        const order = s.orders.find(o => o.company === st.company);
        const x = order?.x ?? st.x;
        const y = order?.y ?? st.y;
        const marker = document.createElement('i');
        marker.className = `side-${st.faction}${st.company === this.selected ? ' chosen' : ''}`;
        marker.dataset.company = String(st.company);
        marker.title = st.name;
        marker.style.left = `${x * 100}%`;
        marker.style.top = `${y * 100}%`;
        board.append(marker);
      }
    };

    const updateOrder = (pt?: { x: number; y: number }) => {
      const st = this.stations.find(p => p.company === this.selected);
      if (!st) return;
      let o = s.orders.find(item => item.company === st.company);
      if (!o) {
        o = { company: st.company, x: st.x, y: st.y };
        s.orders.push(o);
      }
      Object.assign(o, pt, {
        facing: (Number(headingInput.value) * Math.PI) / 180,
        width: Math.max(26, Math.min(1200, Number(widthInput.value) || 130)),
      });
      paintBoard();
    };

    let dragging = false;
    board.onpointerdown = e => {
      const id = Number((e.target as HTMLElement).dataset.company);
      const st = this.stations.find(p => p.company === id && p.faction === playerSide);
      if (!st) return;
      this.selected = st.company;
      const o = s.orders.find(item => item.company === st.company);
      headingInput.value = String(Math.round(((o?.facing ?? (playerSide ? Math.PI : 0)) * 180) / Math.PI));
      widthInput.value = String(o?.width ?? 130);
      noteEl.textContent = st.name;
      dragging = true;
      board.setPointerCapture(e.pointerId);
      paintBoard();
    };

    board.onpointerup = e => {
      if (!dragging) return;
      dragging = false;
      const r = board.getBoundingClientRect();
      const x = Math.max(0.02, Math.min(0.98, (e.clientX - r.left) / r.width));
      const y = Math.max(0.06, Math.min(0.94, (e.clientY - r.top) / r.height));
      if (playerSide ? x >= 0.5 : x <= 0.5) {
        updateOrder({ x, y });
      } else {
        noteEl.textContent = '请放在本方半场内';
      }
    };
    board.onpointercancel = () => {
      dragging = false;
    };
    headingInput.onchange = () => updateOrder();
    widthInput.onchange = () => updateOrder();
    paintBoard();

    this.get('begin').onclick = () => {
      this.close();
      this.launch({ scenario: structuredClone(s), seed: this.seed });
    };
  }
}
