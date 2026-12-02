import type { Faction, Kind, Weather } from '../../sim/arenaTypes';
import { WIDTH, HEIGHT, type MapPresetId } from '../../sim/maps';
import { MAP_PRESETS, getMapPresetMeta } from '../../sim/mapPresets';
import {
  createSandboxPreset,
  freshScenario,
  names,
  validSandbox,
  type Control,
  type Placement,
  type SandboxPresetKind,
  type Scenario,
} from '../../sim/scenario';
import { unitTypes } from '../../sim/units/unitTypes';
import { deployableVariants, type Variant } from '../../sim/units/roster';
import type { CommandBridge, SandboxPlacementMode, SandboxPlacementTool } from '../command/commandBridge';
import type { ArenaRenderer3d } from '../renderer3d/arenaRenderer3d';
import {eldritchKeys,getEldritchUnitSpec} from '../../sim/eldritch/eldritchUnits';
import { type Lighting } from '../renderer3d/lightingPresets';
import { flagBadge, svgIcon, unitPortraitUrl, type IconName } from '../ui/icons';

const STORAGE_KEY = '1815-sandbox-layout-v1';

interface CatalogUnitCard {
  key: string;
  group: '步兵' | '骑兵' | '炮兵' | '异界/驱魔';
  kind: Kind;
  variant: Variant | null;
  label: string;
  specText: string;
  detailText: string;
}

const eldritchHints = {
  silver_guard:['银弹 · 圣灯','半径 260 内友军每秒恢复 5.5 理智。银弹命中可削弱敌方恐惧光环。'],
  deep_one_pack:['突击 · 恐惧','高速近战冲锋，近身侵蚀防线理智。'],
  abyssal_tentacle:['横扫 · 击退','鞭笞 180 范围内的队列，击退并打击士气。'],
  shoggoth_titan:['巨兽 · 强酸','每四秒向密集敌群喷吐强酸。弱点为高爆弹与祝圣银弹。'],
};
const SANDBOX_ROSTER: CatalogUnitCard[] = [
  {
    key: 'line_infantry',
    group: '步兵',
    kind: 'line_infantry',
    variant: null,
    label: '战列步兵营',
    specText: '128人·齐射',
    detailText: '128 人（4连编制）· 滑膛枪射程 285 · 可变横队/纵队/方阵/散兵',
  },
  {
    key: 'voltigeur',
    group: '步兵',
    kind: 'line_infantry',
    variant: 'voltigeur',
    label: '轻步兵连',
    specText: '32人·高机动',
    detailText: '32 人 · 移速更快、变阵耗时 -20% · 擅长散兵线骚扰',
  },
  {
    key: 'rifles',
    group: '步兵',
    kind: 'line_infantry',
    variant: 'rifles',
    label: '来复枪连',
    specText: '32人·线膛狙',
    detailText: '32 人 · 线膛来复枪精度更高、休整恢复更快',
  },
  {
    key: 'guard_grenadier',
    group: '步兵',
    kind: 'guard_grenadier',
    variant: null,
    label: '近卫步兵营',
    specText: '120人·精锐',
    detailText: '120 人（4连编制）· 士气 92、变方阵极快、刺刀白刃极强',
  },
  {
    key: 'cuirassier',
    group: '骑兵',
    kind: 'cuirassier',
    variant: null,
    label: '胸甲骑兵连',
    specText: '22骑·重冲锋',
    detailText: '22 骑 · 菱形冲锋毁伤极高，惧怕步兵方阵',
  },
  {
    key: 'lancer',
    group: '骑兵',
    kind: 'cuirassier',
    variant: 'lancer',
    label: '枪骑兵连',
    specText: '22骑·长枪突',
    detailText: '22 骑 · 波兰/同盟长枪冲锋极具威慑力',
  },
  {
    key: 'hussar',
    group: '骑兵',
    kind: 'cuirassier',
    variant: 'hussar',
    label: '骠骑兵连',
    specText: '22骑·疾风骑',
    detailText: '22 骑 · 极高机动（+8% 速度）、疲劳消耗低，擅长绕后斩炮',
  },
  {
    key: 'field_cannon',
    group: '炮兵',
    kind: 'field_cannon',
    variant: null,
    label: '12磅野战炮',
    specText: '5门·跳弹/霰',
    detailText: '5 门重炮（300 发）· 实心弹远距犁地跳弹 + 近距霰弹',
  },
  {
    key: 'howitzer',
    group: '炮兵',
    kind: 'field_cannon',
    variant: 'howitzer',
    label: '榴弹炮连',
    specText: '5门·高爆弹',
    detailText: '5 门榴弹炮 · 曲射榴弹轰炸高坡后与密集方阵',
  },
  {
    key: 'horse_battery',
    group: '炮兵',
    kind: 'field_cannon',
    variant: 'horse_battery',
    label: '骑炮兵连',
    specText: '5门·快解车',
    detailText: '5 门轻炮 · 机动速度 +60%，挂/解车准备时间减半',
  },
];

for(const key of eldritchKeys){
  const spec=getEldritchUnitSpec(key)!;
  const [specText,detailText]=eldritchHints[key];
  SANDBOX_ROSTER.push({key,kind:spec.baseKind,variant:key,label:spec.name,group:'异界/驱魔',
    specText,detailText:spec.capacity+' 体 · '+detailText});
}

const CONTROL_LABEL: Record<Control, string> = {
  player: '玩家',
  ai: 'AI',
  none: '靶子',
};

const CONTROL_CYCLE: Control[] = ['player', 'ai', 'none'];

const WEATHER_OPTIONS: { value: Scenario['weather']; label: string; icon: IconName }[] = [
  { value: 'random', label: '天气:随机', icon: 'sun' },
  { value: 'clear', label: '天气:晴', icon: 'sun' },
  { value: 'rain', label: '天气:雨', icon: 'storm' },
  { value: 'fog', label: '天气:雾', icon: 'fog' },
];

const TIME_OPTIONS: { value: NonNullable<Scenario['time']>; label: string; icon: IconName }[] = [
  { value: 'morning', label: '清晨', icon: 'morning' },
  { value: 'noon', label: '正午', icon: 'noon' },
  { value: 'evening', label: '傍晚', icon: 'evening' },
];

const PRESET_OPTIONS: { value: SandboxPresetKind; label: string }[] = [
  { value: 'eldritch_invasion',label:'预设：滑铁卢旧日入侵' },
  { value: 'combined', label: '预设：标准步骑炮' },
  { value: 'line_duel', label: '预设：千人线列决战' },
  { value: 'cavalry_clash', label: '预设：骑兵大冲锋' },
  { value: 'artillery_duel', label: '预设：大炮轰击测试' },
];

export interface SandboxHostCallbacks {
  previewScene: (scenario: Scenario, seed: number) => void;
  launchBattle: (draft: { scenario: Scenario; seed: number }) => void;
  backToMenu: () => void;
}

export class SandboxEditor {
  private root = document.createElement('div');
  private badgesLayer = document.createElement('div');
  private topbar = document.createElement('header');
  private drawer = document.createElement('aside');
  private rosterWrap = document.createElement('div');
  private footTip = document.createElement('div');
  private statusEl = document.createElement('span');

  private active = false;
  private collapsed = false;
  private scenario: Scenario = freshScenario('sandbox');
  private seed = 7919;
  private faction: Faction = 0;
  private mode: SandboxPlacementMode = 'place';
  private selectedUnitKey = 'line_infantry';
  private batchCount = 1;
  private message = '';

  private unsubscribeGround?: () => void;

  constructor(
    private arena: ArenaRenderer3d,
    private bridge: CommandBridge,
    private cb: SandboxHostCallbacks,
  ) {
    this.root.className = 'sandbox-editor-root';
    this.root.hidden = true;

    this.badgesLayer.className = 'sandbox-world-badges';
    this.badgesLayer.hidden = true;

    this.topbar.className = 'sandbox-topbar napoleon-panel';
    this.topbar.setAttribute('aria-label', '真3D沙盒控制栏');

    this.drawer.className = 'sandbox-drawer napoleon-panel';
    this.drawer.setAttribute('aria-label', '沙盒兵种抽屉');

    this.root.append(this.topbar, this.drawer);
    document.body.append(this.badgesLayer, this.root);

    this.unsubscribeGround = this.bridge.onSandboxGroundAction(ev => this.handleGroundAction(ev));
  }

  get isOpen(): boolean {
    return this.active;
  }

  open(draft: { scenario: Scenario; seed: number }) {
    this.seed = draft.seed;
    if (draft.scenario.mode === 'sandbox') {
      this.scenario = structuredClone(draft.scenario);
    } else {
      this.scenario = freshScenario('sandbox');
      this.scenario.placements = createSandboxPreset('combined');
    }
    if (!this.scenario.placements.length && draft.scenario.mode !== 'sandbox') {
      this.scenario.placements = createSandboxPreset('combined');
    }
    this.scenario.historicalEntry = false;
    this.active = true;
    this.mode = 'place';
    this.message = '';
    document.body.classList.add('sandbox-editing');
    this.root.hidden = false;
    this.badgesLayer.hidden = false;

    this.syncTool();
    this.renderTopbar();
    this.renderDrawer();
    this.applyAtmosphere();
    this.cb.previewScene(structuredClone(this.scenario), this.seed);
  }

  close() {
    if (!this.active) return;
    this.active = false;
    document.body.classList.remove('sandbox-editing');
    this.root.hidden = true;
    this.badgesLayer.hidden = true;
    this.badgesLayer.replaceChildren();
    this.bridge.setSandboxTool(null);
  }

  updateBadges() {
    if (!this.active) return;
    this.badgesLayer.replaceChildren();
    for (const [idx, p] of this.scenario.placements.entries()) {
      const worldX = p.x * WIDTH;
      const worldY = p.y * HEIGHT;
      const isBat = !p.variant && (p.kind === 'line_infantry' || p.kind === 'guard_grenadier');
      const facing = p.facing ?? (p.faction ? Math.PI : 0);
      const halfSpan = isBat ? (p.width ?? 640) * 0.46 : 0;
      const tx = -Math.sin(facing);
      const ty = Math.cos(facing);
      const pts = halfSpan
        ? [
            this.arena.screen(worldX, worldY, 4.4),
            this.arena.screen(worldX + tx * halfSpan, worldY + ty * halfSpan, 4.4),
            this.arena.screen(worldX - tx * halfSpan, worldY - ty * halfSpan, 4.4),
          ]
        : [this.arena.screen(worldX, worldY, 4.4)];
      const ptCenter = pts[0];
      if (ptCenter.z >= 1 || Math.abs(ptCenter.x) > 1.05 || Math.abs(ptCenter.y) > 1.05) continue;
      // 屏幕坐标 y 越大越靠上（NDC [-1, 1]），取所有端点最高点再抬高些许确保在最高军旗之上
      const topNdcY = Math.max(...pts.filter(pt => pt.z < 1).map(pt => pt.y));
      const badge = document.createElement('span');
      badge.className = 'sandbox-badge';
      badge.dataset.faction = String(p.faction);
      const label = p.variant ? deployableVariants[p.variant].name[p.faction] : names[p.kind];
      badge.textContent = `${idx + 1} · ${label.replace(/战列步兵营|步兵营|骑兵连|炮兵连/, s => s.slice(0, 2))}`;
      badge.style.left = `${(ptCenter.x + 1) * 50}%`;
      badge.style.top = `${(1 - topNdcY) * 50}%`;
      this.badgesLayer.append(badge);
    }
  }

  private currentCard(): CatalogUnitCard {
    return SANDBOX_ROSTER.find(u => u.key === this.selectedUnitKey) ?? SANDBOX_ROSTER[0];
  }

  private syncTool() {
    if (!this.active) {
      this.bridge.setSandboxTool(null);
      return;
    }
    const card = this.currentCard();
    const tool: SandboxPlacementTool = {
      mode: this.mode,
      faction: this.faction,
      kind: card.kind,
      variant: card.variant,
      facing: this.faction ? Math.PI : 0,
      count: this.batchCount,
      catalogUnitId: card.key,
    };
    this.bridge.setSandboxTool(tool);
  }

  private applyAtmosphere() {
    const light: Lighting =
      this.scenario.light !== 'auto'
        ? this.scenario.light
        : this.scenario.weather === 'rain'
          ? 'storm'
          : this.scenario.weather === 'fog'
            ? 'fog'
            : 'golden';
    this.arena.setLighting(light);
    this.arena.lights.setTime(this.scenario.time ?? 'morning');
  }

  private handleGroundAction(ev: Parameters<Parameters<CommandBridge['onSandboxGroundAction']>[0]>[0]) {
    if (!this.active) return;

    // 右键或擦除模式：删除最近部队
    if (ev.button === 2 || this.mode === 'erase') {
      const idx = this.scenario.placements
        .map((m, i) => ({ i, d: Math.hypot((ev.normX - m.x) * 2, ev.normY - m.y) }))
        .sort((a, b) => a.d - b.d)[0];
      if (idx && idx.d < 0.085) {
        this.scenario.placements.splice(idx.i, 1);
        this.message = '已移除选中部队';
        this.refreshScene();
      }
      return;
    }

    if (ev.button !== 0) return;

    // 检查合法部署区
    const inOwnHalf = this.scenario.free || (this.faction === 0 ? ev.normX <= 0.5 : ev.normX >= 0.5);
    if (!inOwnHalf || ev.normX < 0.02 || ev.normX > 0.98 || ev.normY < 0.04 || ev.normY > 0.96) {
      this.message = '请在本方半场内摆兵（或开启自由部署）';
      this.renderTopbarStatus();
      return;
    }

    const card = this.currentCard();
    const count = Math.max(1, Math.min(10, this.batchCount));
    if (this.scenario.placements.length + count > 40) {
      this.message = '全场上限 40 支部队';
      this.renderTopbarStatus();
      return;
    }

    const facing = ev.facing ?? (this.faction ? Math.PI : 0);
    const width = ev.width ? Math.max(26, Math.min(1200, ev.width)) : undefined;
    for (let i = 0; i < count; i++) {
      const yOffset = (i - (count - 1) / 2) * 0.045;
      const ny = Math.max(0.06, Math.min(0.94, ev.normY + yOffset));
      const p: Placement = {
        faction: this.faction,
        kind: card.kind,
        variant: card.variant,
        x: ev.normX,
        y: ny,
        facing,
        width,
      };
      this.scenario.placements.push(p);
    }
    this.message = '';
    this.refreshScene();
  }

  private refreshScene() {
    this.renderTopbarStatus();
    this.cb.previewScene(structuredClone(this.scenario), this.seed);
  }

  private renderTopbarStatus() {
    if (this.message) {
      this.statusEl.textContent = this.message;
      this.statusEl.style.color = '#ffaa9b';
      return;
    }
    const fr = this.scenario.placements.filter(p => p.faction === 0).length;
    const gb = this.scenario.placements.filter(p => p.faction === 1).length;
    this.statusEl.textContent = `法军 ${fr} · 联军 ${gb}`;
    this.statusEl.style.color = '';
  }

  private renderTopbar() {
    const s = this.scenario;
    const wSpec = WEATHER_OPTIONS.find(w => w.value === s.weather) ?? WEATHER_OPTIONS[0];
    const tSpec = TIME_OPTIONS.find(t => t.value === (s.time ?? 'morning')) ?? TIME_OPTIONS[0];

    this.topbar.innerHTML = `
      <div class="sb-seg" role="group" aria-label="当前放置阵营">
        <button type="button" class="faction-fr" data-sb-faction="0" aria-pressed="${this.faction === 0}">${flagBadge(0)}法兰西</button>
        <button type="button" class="faction-gb" data-sb-faction="1" aria-pressed="${this.faction === 1}">${flagBadge(1)}反法同盟</button>
      </div>
      <button type="button" class="sb-ctrl-chip" id="sb-ctrl-0" title="切换法军控制权">法:<em>${CONTROL_LABEL[s.controls[0]]}</em></button>
      <button type="button" class="sb-ctrl-chip" id="sb-ctrl-1" title="切换联军控制权">联:<em>${CONTROL_LABEL[s.controls[1]]}</em></button>
      <select class="sb-select" id="sb-map" title="切换战场地图" aria-label="切换战场地图">
        ${MAP_PRESETS.map(m => {
          const tag = m.routeTag === 'Route B 精绘' ? ' [精绘]' : '';
          return `<option value="${m.id}" ${s.map === m.id ? 'selected' : ''}>${m.shortName}${tag}</option>`;
        }).join('')}
      </select>
      <button type="button" class="sb-pill-btn" id="sb-weather" title="切换天气">${svgIcon(wSpec.icon)}<span>${wSpec.label}</span></button>
      <button type="button" class="sb-pill-btn" id="sb-time" title="切换时辰与光照">${svgIcon(tSpec.icon)}<span>${tSpec.label}</span></button>
      <select class="sb-preset-select" id="sb-light" aria-label="光照天象">
        ${Object.entries({auto:'自动天象',golden:'黄金斜阳',storm:'阴云血战',fog:'晨雾',eldritch_eclipse:'旧日日蚀',abyssal_fog:'深海诡雾'}).map(([key,label])=>`<option value="${key}" ${s.light===key?'selected':''}>${label}</option>`).join('')}
      </select>
      <select class="sb-preset-select" id="sb-preset" aria-label="快速对阵预设">
        <option value="">快速预设…</option>
        ${PRESET_OPTIONS.map(o => `<option value="${o.value}">${o.label}</option>`).join('')}
      </select>
      <button type="button" class="sb-pill-btn" id="sb-undo" title="撤销最后放置">${svgIcon('undo')}撤销</button>
      <button type="button" class="sb-pill-btn" id="sb-clear" title="清空全部部队">${svgIcon('clear')}清空</button>
      <button type="button" class="sb-pill-btn" id="sb-save" title="保存当前布局">${svgIcon('save')}保存</button>
      <button type="button" class="sb-pill-btn" id="sb-load" title="读取上次保存布局">${svgIcon('load')}读取</button>
      <span class="sb-status-text" id="sb-status"></span>
      <button type="button" class="sb-pill-btn" id="sb-back">菜单</button>
      <button type="button" class="sb-launch-btn" id="sandbox-begin">${svgIcon('swords')}立即开战</button>
    `;

    this.statusEl = this.topbar.querySelector<HTMLSpanElement>('#sb-status')!;
    this.renderTopbarStatus();

    this.topbar.querySelectorAll<HTMLButtonElement>('[data-sb-faction]').forEach(btn => {
      btn.onclick = () => {
        this.faction = Number(btn.dataset.sbFaction) as Faction;
        this.mode = 'place';
        this.syncTool();
        this.renderTopbar();
        this.renderDrawer();
      };
    });

    for (const f of [0, 1] as const) {
      this.topbar.querySelector<HTMLButtonElement>(`#sb-ctrl-${f}`)!.onclick = () => {
        const cur = this.scenario.controls[f];
        this.scenario.controls[f] = CONTROL_CYCLE[(CONTROL_CYCLE.indexOf(cur) + 1) % CONTROL_CYCLE.length];
        this.renderTopbar();
      };
    }

    const mapSelect = this.topbar.querySelector<HTMLSelectElement>('#sb-map')!;
    mapSelect.onchange = () => {
      const nextMap = mapSelect.value as MapPresetId;
      if (this.scenario.map === nextMap) return;
      this.scenario.map = nextMap;
      const meta = getMapPresetMeta(nextMap);
      this.message = `战场已切换：${meta.shortName}`;
      this.refreshScene();
    };

    this.topbar.querySelector<HTMLButtonElement>('#sb-weather')!.onclick = () => {
      const idx = WEATHER_OPTIONS.findIndex(w => w.value === this.scenario.weather);
      this.scenario.weather = WEATHER_OPTIONS[(idx + 1) % WEATHER_OPTIONS.length].value;
      this.scenario.light = 'auto';
      this.applyAtmosphere();
      this.renderTopbar();
      this.refreshScene();
    };

    this.topbar.querySelector<HTMLButtonElement>('#sb-time')!.onclick = () => {
      const idx = TIME_OPTIONS.findIndex(t => t.value === (this.scenario.time ?? 'morning'));
      this.scenario.time = TIME_OPTIONS[(idx + 1) % TIME_OPTIONS.length].value;
      this.applyAtmosphere();
      this.renderTopbar();
    };

    const lightSelect=this.topbar.querySelector<HTMLSelectElement>('#sb-light')!;
    lightSelect.onchange=()=>{
      this.scenario.light=lightSelect.value as Scenario['light'];
      this.applyAtmosphere();
    };
    const presetSelect = this.topbar.querySelector<HTMLSelectElement>('#sb-preset')!;
    presetSelect.onchange = () => {
      const kind = presetSelect.value as SandboxPresetKind;
      if (!kind) return;
      this.scenario.placements = createSandboxPreset(kind);
      if(kind==='eldritch_invasion'){
        Object.assign(this.scenario,{light:'eldritch_eclipse',weather:'fog',controls:['player','ai'],free:false,historicalEntry:false});
        this.renderDrawer();this.renderTopbar();
      }
      this.message = `已载入：${PRESET_OPTIONS.find(p => p.value === kind)?.label.replace('预设：', '') ?? kind}`;
      presetSelect.value = '';
      this.refreshScene();
    };

    this.topbar.querySelector<HTMLButtonElement>('#sb-undo')!.onclick = () => {
      this.scenario.placements.pop();
      this.message = '';
      this.refreshScene();
    };

    this.topbar.querySelector<HTMLButtonElement>('#sb-clear')!.onclick = () => {
      this.scenario.placements = [];
      this.message = '';
      this.refreshScene();
    };

    this.topbar.querySelector<HTMLButtonElement>('#sb-save')!.onclick = () => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, seed: this.seed, scenario: this.scenario }));
        this.message = '沙盒布置已保存';
      } catch {
        this.message = '浏览器存储不可用';
      }
      this.renderTopbarStatus();
    };

    this.topbar.querySelector<HTMLButtonElement>('#sb-load')!.onclick = () => {
      try {
        const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
        if (parsed?.version !== 1 || !validSandbox(parsed.scenario) || !Number.isInteger(parsed.seed)) {
          throw new Error('invalid');
        }
        this.scenario = parsed.scenario;
        this.seed = parsed.seed;
        this.message = '已读取沙盒布置';
        this.applyAtmosphere();
        this.renderTopbar();
        this.renderDrawer();
        this.refreshScene();
      } catch {
        this.message = '未找到有效沙盒存档';
        this.renderTopbarStatus();
      }
    };

    this.topbar.querySelector<HTMLButtonElement>('#sb-back')!.onclick = () => {
      this.close();
      this.cb.backToMenu();
    };

    this.topbar.querySelector<HTMLButtonElement>('#sandbox-begin')!.onclick = () => {
      const hasFr = this.scenario.placements.some(p => p.faction === 0);
      const hasGb = this.scenario.placements.some(p => p.faction === 1);
      if (!hasFr || !hasGb) {
        this.message = '双方均需至少部署 1 支部队才可开战';
        this.renderTopbarStatus();
        return;
      }
      const launchDraft = { scenario: structuredClone(this.scenario), seed: this.seed };
      this.close();
      this.cb.launchBattle(launchDraft);
    };
  }

  private renderDrawer() {
    this.drawer.classList.toggle('is-collapsed', this.collapsed);
    this.drawer.innerHTML = `
      <button type="button" class="sb-drawer-handle" id="sb-collapse" title="${this.collapsed ? '展开兵种抽屉' : '收起兵种抽屉'}" aria-expanded="${!this.collapsed}">
        ${svgIcon(this.collapsed ? 'chevronRight' : 'chevronLeft')}
      </button>
      <div class="sb-drawer-head">
        <div class="sb-drawer-title">
          <span>${this.faction ? '反法同盟兵牌库' : '法兰西帝国兵牌库'}</span>
          ${flagBadge(this.faction)}
        </div>
        <div class="sb-tool-row">
          <div class="sb-seg">
            <button type="button" data-sb-mode="place" aria-pressed="${this.mode === 'place'}">${svgIcon('place')}摆兵</button>
            <button type="button" data-sb-mode="erase" aria-pressed="${this.mode === 'erase'}">${svgIcon('eraser')}删兵</button>
          </div>
          <label class="sb-count-wrap" title="每次点击批量放置数量">
            <span>×</span>
            <input type="number" id="sb-count" min="1" max="10" value="${this.batchCount}">
          </label>
        </div>
        <label class="sb-free-toggle">
          <input type="checkbox" id="sb-free" ${this.scenario.free ? 'checked' : ''}>
          <span>允许越过中线自由放置</span>
        </label>
      </div>
      <div class="sb-roster-scroll" id="sb-roster"></div>
      <div class="sb-drawer-foot" id="sb-foot"></div>
    `;

    this.rosterWrap = this.drawer.querySelector<HTMLDivElement>('#sb-roster')!;
    this.footTip = this.drawer.querySelector<HTMLDivElement>('#sb-foot')!;

    this.drawer.querySelector<HTMLButtonElement>('#sb-collapse')!.onclick = () => {
      this.collapsed = !this.collapsed;
      this.drawer.classList.toggle('is-collapsed', this.collapsed);
      const btn = this.drawer.querySelector<HTMLButtonElement>('#sb-collapse')!;
      btn.setAttribute('aria-expanded', String(!this.collapsed));
      btn.innerHTML = svgIcon(this.collapsed ? 'chevronRight' : 'chevronLeft');
    };

    this.drawer.querySelectorAll<HTMLButtonElement>('[data-sb-mode]').forEach(btn => {
      btn.onclick = () => {
        this.mode = btn.dataset.sbMode as SandboxPlacementMode;
        this.syncTool();
        this.renderDrawer();
      };
    });

    const countInput = this.drawer.querySelector<HTMLInputElement>('#sb-count')!;
    countInput.oninput = () => {
      const n = Math.max(1, Math.min(10, Number(countInput.value) || 1));
      this.batchCount = n;
      this.syncTool();
    };

    const freeInput = this.drawer.querySelector<HTMLInputElement>('#sb-free')!;
    freeInput.onchange = () => {
      this.scenario.free = freeInput.checked;
    };

    for (const group of ['步兵', '骑兵', '炮兵', '异界/驱魔'] as const) {
      const section = document.createElement('div');
      const title = document.createElement('div');
      title.className = 'sb-group-title';
      title.textContent = group + '编制';
      const grid = document.createElement('div');
      grid.className = 'sb-unit-list';

      for (const card of SANDBOX_ROSTER.filter(c => c.group === group)) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `sb-unit-btn${this.selectedUnitKey === card.key ? ' chosen' : ''}`;
        btn.dataset.unitKey = card.key;
        btn.title = card.detailText;
        btn.innerHTML = `
          <img src="${unitPortraitUrl(card.kind, this.faction, card.variant)}" alt="${card.label}">
          <strong>${card.label}</strong>
          <small>${card.specText}</small>
        `;
        btn.onmouseenter = () => this.showFoot(card);
        btn.onmouseleave = () => this.showFoot(this.currentCard());
        btn.onclick = () => {
          this.selectedUnitKey = card.key;
          this.mode = 'place';
          this.syncTool();
          this.drawer.querySelectorAll('.sb-unit-btn').forEach(el => {
            el.classList.toggle('chosen', (el as HTMLElement).dataset.unitKey === card.key);
          });
          this.drawer.querySelectorAll<HTMLButtonElement>('[data-sb-mode]').forEach(b => {
            b.setAttribute('aria-pressed', String(b.dataset.sbMode === 'place'));
          });
          this.showFoot(card);
        };
        grid.append(btn);
      }

      section.append(title, grid);
      this.rosterWrap.append(section);
    }

    this.showFoot(this.currentCard());
  }

  private showFoot(card: CatalogUnitCard) {
    const spec = getEldritchUnitSpec(card.variant)??unitTypes[card.kind];
    this.footTip.innerHTML = `
      <b>${card.label}</b> · 士气 ${spec.morale} · 血量 ${spec.hp}<br>
      ${card.detailText}<br>
      <span style="color:var(--brass)">左键点放 / 拖线定朝向 · 右键删兵 · 中键平移</span>
    `;
  }

  dispose() {
    this.unsubscribeGround?.();
  }
}
