import { simulationScales, type Faction, type Scale } from '../../sim/arenaTypes';
import type { Layout } from '../../sim/maps';
import { createEldritchInvasionScenario, freshScenario, type Scenario } from '../../sim/scenario';
import { artPath } from '../artLoader';
import { flagBadge, LAUREL_CREST_SVG, svgIcon, type IconName } from '../ui/icons';
import { triggerEldritchAwakenTease } from '../campaign/eldritchTease';

type Station = { company: number; faction: Faction; name: string; x: number; y: number; facing?: number; width?: number };
export type Draft = { scenario: Scenario; seed: number };

const BRIEFING_SCALES = [
  { value: 1200, label: '1200', note: '前哨遭遇' },
  { value: 2400, label: '2400', note: '标准军团' },
  { value: 3600, label: '3600', note: '主力决战' },
  { value: 4800, label: '4800', note: '大会战' },
] as const;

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
      triggerEldritchAwakenTease();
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
          <button type="button" class="btn-secondary" id="cmd-back">返回主菜单</button>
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

          <div class="briefing-grid">
            <div class="briefing-field">
              <span class="briefing-field-label">战场地理</span>
              <div class="seg-pills">
                <button type="button" class="seg-pill" data-map="campaign" aria-pressed="${s.map === 'campaign'}">历史会战地形（农庄/河流/山脊）</button>
                <button type="button" class="seg-pill" data-map="plain" aria-pressed="${s.map === 'plain'}">起伏大平原</button>
              </div>
            </div>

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
            阵营：${playerSide ? '反法同盟' : '法兰西帝国'} · 规模 ${activeScale} · ${s.historicalEntry ? '左路历史入场' : '即时开阵'}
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
        s.map = btn.dataset.map as Scenario['map'];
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
