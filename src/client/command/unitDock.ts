import { COMMANDER_ORDER_SPEC, type AmmoMode, type CommanderOrderId, type Faction, type Formation, type Kind } from '../../sim/arenaTypes';
import type { UnitView } from '../../sim/formationSnapshot';
import { names } from '../../sim/scenario';
import { unitTypes } from '../../sim/units/unitTypes';
import { deployableVariants } from '../../sim/units/roster';
import type { CommandActionId, CommandBridge, CommandSelectionState } from './commandBridge';
import { flagBadge, svgIcon, unitPortraitUrl, type IconName } from '../ui/icons';

const FORMATION_LABELS: Record<Formation, string> = {
  line: '横队',
  column: '纵队',
  square: '方阵',
  skirmish: '散兵',
  diamond: '菱形',
  wedge: '楔阵',
  battery: '炮列',
  staff: '参谋',
};

const FIRE_MODE_LABELS: Record<string, string> = {
  volley: '全营齐射',
  first: '全营齐射',
  platoon: '排轮射',
  rank: '列轮射',
  free: '自由射击',
  holdFire: '停火待命',
};

const AMMO_MODE_LABELS: Record<AmmoMode, string> = {
  auto: '自动选弹',
  round: '实心铁球弹',
  scatter: '葡萄霰弹',
  shell: '爆破榴弹',
};

type UnitFilter = 'all' | 'inf' | 'cav' | 'art' | 'hq';

const UNIT_FILTERS: readonly { id: UnitFilter; label: string; title: string }[] = [
  { id: 'all', label: '全', title: '显示全部兵种' },
  { id: 'inf', label: '步', title: '仅看步兵（线列 / 近卫 / 散兵）' },
  { id: 'cav', label: '骑', title: '仅看骑兵（胸甲 / 枪骑 / 骠骑）' },
  { id: 'art', label: '炮', title: '仅看炮兵（野战炮 / 榴弹炮 / 骑炮）' },
  { id: 'hq', label: '将', title: '仅看统帅部' },
];

interface CommanderOrderBtnSpec {
  id: CommanderOrderId;
  icon: IconName;
  label: string;
  hotkey: string;
  title: string;
}

const COMMANDER_ORDER_SPECS: readonly CommanderOrderBtnSpec[] = [
  {
    id: 'rally_cry',
    icon: 'eagleRally',
    label: '鹰旗重整',
    hotkey: 'Z',
    title: '帝国鹰旗 · 重整军心 (Z)：驱散 950px 友军溃逃/动摇、士气 +28、8秒抗动摇（旧日模式恢复 +25 SAN）｜冷却 45s',
  },
  {
    id: 'grand_charge',
    icon: 'chargeDrum',
    label: '总攻鼓点',
    hotkey: 'X',
    title: '全军总攻 · 刺刀冲锋鼓点 (X)：12秒内步骑移动/冲锋提速 +20%，近战伤害与士气打击 +25%｜冷却 60s',
  },
  {
    id: 'grand_battery',
    icon: 'grandBattery',
    label: '大炮兵阵',
    hotkey: 'G',
    title: '大炮兵集群 · 集中轰击 (G)：15秒内炮兵装填冷却缩减 35%、散布缩小 20%｜冷却 50s',
  },
];

function matchesUnitFilter(u: UnitView, filter: UnitFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'hq') return u.staff;
  if (u.staff) return false;
  if (filter === 'inf') return u.kind === 'line_infantry' || u.kind === 'guard_grenadier' || u.kind === 'bannerman';
  if (filter === 'cav') return u.kind === 'cuirassier';
  if (filter === 'art') return u.kind === 'field_cannon';
  return true;
}

const ORDER_RANK: Record<Kind, number> = {
  line_infantry: 0,
  guard_grenadier: 1,
  cuirassier: 2,
  field_cannon: 3,
  bannerman: 4,
};

interface PaletteButtonSpec {
  id: CommandActionId;
  icon: IconName;
  label: string;
  hotkey: string;
  visible: (selected: UnitView[]) => boolean;
  isActive: (selected: UnitView[], state: Readonly<CommandSelectionState>) => boolean;
  dynamicLabel?: (selected: UnitView[], state: Readonly<CommandSelectionState>) => { icon: IconName; label: string };
  tooltip?: string | ((selected: UnitView[], state: Readonly<CommandSelectionState>) => string);
}

const PALETTE_FORMATIONS: PaletteButtonSpec[] = [
  {
    id: 'line',
    icon: 'line',
    label: '横队',
    hotkey: 'Alt+1',
    visible: sel => sel.some(u => u.kind === 'cuirassier' || unitTypes[u.kind].formation.allowed.includes('line')),
    isActive: sel => sel.some(u => u.formation === 'line'),
    tooltip: sel => {
      const hasCav = sel.some(u => u.kind === 'cuirassier');
      const allCav = sel.every(u => u.kind === 'cuirassier');
      if (allCav) return '横队 (Alt+1) · 史实双排冲锋横队：全正面展开冲击面，拿破仑骑兵标准主力突击阵形';
      if (hasCav) return '横队 (Alt+1) · 步兵线列横队（全正面火力展开）/ 骑兵史实双排冲锋横队';
      return '横队 (Alt+1) · 标准线列横队：全正面展开，发挥最大火枪火力面';
    },
  },
  {
    id: 'column',
    icon: 'column',
    label: '纵队',
    hotkey: 'Alt+2',
    visible: sel => sel.some(u => unitTypes[u.kind].formation.allowed.includes('column')),
    isActive: sel => sel.some(u => u.formation === 'column'),
    tooltip: sel =>
      sel.every(u => u.kind === 'cuirassier')
        ? '纵队 (Alt+2) · 骑兵纵深机动队形：高速行军、绕翼包抄与狭窄通道穿插'
        : '纵队 (Alt+2) · 行军 / 突击纵队：机动灵活、转向迅速，适合快速穿插与刺刀冲击',
  },
  {
    id: 'square',
    icon: 'square',
    label: '方阵',
    hotkey: 'Alt+3',
    visible: sel => sel.some(u => unitTypes[u.kind].formation.allowed.includes('square')),
    isActive: sel => sel.some(u => u.formation === 'square'),
    tooltip: '方阵 (Alt+3) · 空心反骑方阵：四面刺刀枪林免疫骑兵正面冲锋，但极易遭炮火重创',
  },
  {
    id: 'skirmish',
    icon: 'skirmish',
    label: '散兵',
    hotkey: 'Alt+4',
    visible: sel => sel.some(u => unitTypes[u.kind].formation.allowed.includes('skirmish')),
    isActive: sel => sel.some(u => u.formation === 'skirmish'),
    tooltip: '散兵 (Alt+4) · 疏开散兵线：360° 灵活骚扰，显著降低被火枪与炮火命中概率',
  },
  {
    id: 'wedge',
    icon: 'wedge',
    label: '楔阵',
    hotkey: 'Alt+6',
    visible: sel => sel.some(u => u.kind === 'cuirassier'),
    isActive: sel => sel.some(u => u.kind === 'cuirassier' && u.formation === 'wedge'),
    tooltip: '楔阵 (Alt+6) · 突击楔形阵：集中锋尖冲击力，强行楔入撕裂敌方战线',
  },
  {
    id: 'toggleLimber',
    icon: 'limber',
    label: '挂车',
    hotkey: 'L',
    visible: sel => sel.some(u => u.kind === 'field_cannon'),
    isActive: sel => sel.some(u => u.kind === 'field_cannon' && u.limbered),
    dynamicLabel: sel => {
      const limbered = sel.some(u => u.kind === 'field_cannon' && u.limbered);
      return limbered ? { icon: 'unlimber', label: '解车' } : { icon: 'limber', label: '挂车' };
    },
    tooltip: sel => {
      const limbered = sel.some(u => u.kind === 'field_cannon' && u.limbered);
      return limbered
        ? '解车展开 (L) · 卸下前车进入炮位，展开后即可恢复全射界轰击'
        : '挂车转移 (L) · 挂接前车高速转移阵地，挂车期间无法开火';
    },
  },
];

const PALETTE_DOCTRINE: PaletteButtonSpec[] = [
  {
    id: 'fireAtWill',
    icon: 'fireAtWill',
    label: '自由开火',
    hotkey: 'F',
    visible: sel => sel.some(u => u.maxAmmo > 0 && u.kind !== 'field_cannon'),
    isActive: sel => sel.some(u => u.maxAmmo > 0 && u.kind !== 'field_cannon' && u.firing && u.fireMode === 'free'),
    tooltip: '自由开火 (F) · 个体自由开火：每名士兵按个人射界，敌入射程立刻独立开火',
  },
  {
    id: 'volley',
    icon: 'volley',
    label: '齐射',
    hotkey: 'V',
    visible: sel => sel.some(u => u.maxAmmo > 0 && u.kind !== 'field_cannon'),
    isActive: sel => sel.some(u => u.maxAmmo > 0 && u.kind !== 'field_cannon' && u.firing && (u.fireMode === 'volley' || u.fireMode === 'first')),
    tooltip: '全营齐射 (V) · 军官口令齐射：严格听令整排/整列齐射，制造最大瞬间士气震撼',
  },
  {
    id: 'platoonFire',
    icon: 'platoonFire',
    label: '排/轮射',
    hotkey: 'B',
    visible: sel => sel.some(u => u.maxAmmo > 0 && u.kind !== 'field_cannon'),
    isActive: sel => sel.some(u => u.maxAmmo > 0 && u.kind !== 'field_cannon' && u.firing && (u.fireMode === 'platoon' || u.fireMode === 'rank')),
    tooltip: '排射 / 轮射 (B) · 军官口令齐射：严格听令整排/整列齐射，波次衔接保持持续压制',
  },
  {
    id: 'holdFire',
    icon: 'holdFire',
    label: '停火',
    hotkey: 'F',
    visible: sel => sel.some(u => u.maxAmmo > 0 && u.kind !== 'field_cannon'),
    isActive: sel => sel.some(u => u.maxAmmo > 0 && u.kind !== 'field_cannon' && (!u.firing || u.fireMode === 'holdFire')),
    tooltip: '停火待命 (F) · 严禁开火：保留弹药待命',
  },
  {
    id: 'ammoAuto',
    icon: 'ammoAuto',
    label: '自动弹',
    hotkey: 'Alt+0',
    visible: sel => sel.some(u => u.kind === 'field_cannon'),
    isActive: sel => sel.some(u => u.kind === 'field_cannon' && (u.ammoMode ?? 'auto') === 'auto'),
    tooltip: '自动选弹 (Alt+0) · 炮组按目标距离自动切换实心弹 / 榴弹 / 葡萄霰弹',
  },
  {
    id: 'ammoRound',
    icon: 'ammoRound',
    label: '实心弹',
    hotkey: 'Alt+7',
    visible: sel => sel.some(u => u.kind === 'field_cannon'),
    isActive: sel => sel.some(u => u.kind === 'field_cannon' && u.ammoMode === 'round'),
    tooltip: '实心铁球弹 (Alt+7) · 超远射程、高贯穿弹跳，专克纵队与方阵',
  },
  {
    id: 'ammoScatter',
    icon: 'ammoScatter',
    label: '霰弹',
    hotkey: 'Alt+8',
    visible: sel => sel.some(u => u.kind === 'field_cannon'),
    isActive: sel => sel.some(u => u.kind === 'field_cannon' && u.ammoMode === 'scatter'),
    tooltip: '葡萄霰弹 (Alt+8) · 近距扇面致命覆盖，瞬间粉碎冲锋步骑',
  },
  {
    id: 'ammoShell',
    icon: 'ammoShell',
    label: '榴弹',
    hotkey: 'Alt+9',
    visible: sel => sel.some(u => u.kind === 'field_cannon'),
    isActive: sel => sel.some(u => u.kind === 'field_cannon' && u.ammoMode === 'shell'),
    tooltip: '爆破榴弹 (Alt+9) · 中远距曲射破片杀伤，压制掩体与高地集群',
  },
];

const PALETTE_ORDERS: PaletteButtonSpec[] = [
  {
    id: 'run',
    icon: 'run',
    label: '跑步',
    hotkey: 'R',
    visible: sel => sel.length > 0,
    isActive: (sel, st) => st.runningMode || sel.some(u => u.running),
    dynamicLabel: (sel, st) =>
      st.runningMode || sel.some(u => u.running) ? { icon: 'run', label: '急行军' } : { icon: 'run', label: '跑步' },
    tooltip: (sel, st) =>
      st.runningMode || sel.some(u => u.running)
        ? '急行军已开启 (R) · 加快行进速度，但会更快累积疲劳'
        : '切换跑步急行军 (R) · 快速抢占高地或侧翼阵位',
  },
  {
    id: 'fire',
    icon: 'fire',
    label: '自由开火',
    hotkey: 'F',
    visible: sel => sel.some(u => u.kind === 'field_cannon' && u.maxAmmo > 0),
    isActive: sel => sel.some(u => u.kind === 'field_cannon' && u.maxAmmo > 0 && u.fireAtWill),
    dynamicLabel: sel => {
      const firing = sel.some(u => u.kind === 'field_cannon' && u.maxAmmo > 0 && u.fireAtWill);
      return firing ? { icon: 'fireAtWill', label: '自由开火' } : { icon: 'holdFire', label: '停火待命' };
    },
    tooltip: sel => {
      const firing = sel.some(u => u.kind === 'field_cannon' && u.maxAmmo > 0 && u.fireAtWill);
      return firing
        ? '自由开火 (F) · 个体自由开火：每门火炮按个人射界，敌入射程立刻独立开火（点击切换停火）'
        : '停火待命 (F) · 严禁开火：保留弹药待命（点击恢复自由开火）';
    },
  },
  {
    id: 'charge',
    icon: 'charge',
    label: '冲锋',
    hotkey: 'C',
    visible: sel => sel.some(u => u.kind !== 'field_cannon' && !u.staff),
    isActive: sel => sel.some(u => u.order === 'charge' || u.order === 'assault'),
    tooltip: '白刃冲锋 (C) · 向锁定或最近敌军发起刺刀 / 骑兵冲锋',
  },
  {
    id: 'halt',
    icon: 'halt',
    label: '停止',
    hotkey: 'H',
    visible: sel => sel.length > 0,
    isActive: sel => sel.every(u => u.status === '驻守' || u.order === 'hold') && sel.some(u => u.status === '驻守'),
    tooltip: '停止待命 (H) · 立即终止当前行军并原地整队驻守',
  },
  {
    id: 'withdraw',
    icon: 'withdraw',
    label: '后撤',
    hotkey: 'Back',
    visible: sel => sel.length > 0,
    isActive: () => false,
    tooltip: '有序后撤 (Backspace) · 保持阵形向己方后方脱离接触',
  },
];

/**
 * 提炼 3~5 字以内的短番号，确保在 76×94px 兵牌中单行完整展现、彻底消灭 “...” 截断。
 */
export function shortUnitName(u: UnitView): string {
  if (u.staff) return '统帅部';
  const raw = u.name.trim();
  const numMatch = raw.match(/(\d+)/);
  const num = numMatch ? numMatch[1] : '';

  if(u.variant==='silver_guard')return '银弹近卫';
  if(u.variant==='shoggoth_titan')return '修格斯';
  if(u.variant==='abyssal_tentacle')return '破土触手';
  if(u.variant==='deep_one_pack')return '深潜者';
  if (u.variant === 'voltigeur') return num ? `${num}轻步` : '轻步连';
  if (u.variant === 'rifles') return num ? `${num}来复` : '来复连';
  if (u.variant === 'lancer') return num ? `枪骑${num}队` : '枪骑队';
  if (u.variant === 'hussar') return num ? `骠骑${num}队` : '骠骑队';
  if (u.variant === 'howitzer') return num ? `榴弹${num}` : '榴弹炮';
  if (u.variant === 'horse_battery') return num ? `骑炮${num}` : '骑炮连';

  switch (u.kind) {
    case 'guard_grenadier':
      return num ? `近卫${num}营` : '近卫营';
    case 'cuirassier':
      return num ? (u.faction ? `龙骑${num}队` : `胸甲${num}队`) : (u.faction ? '龙骑队' : '胸甲队');
    case 'field_cannon':
      return num ? `炮兵${num}连` : '野战炮';
    case 'bannerman':
      return num ? `旗鼓${num}` : '仪仗队';
    case 'line_infantry':
    default:
      if (u.unitKind === 'battalion') return num ? `${num}线列营` : '线列营';
      return num ? `${num}线列连` : '线列连';
  }
}

/**
 * 判断单位是否处于「真正受击」状态：
 * 屏蔽开局 00:00 敌军仅抬枪瞄准（aimLead 前置窗）尚未命中减员或引发士气波动时的误报红三角。
 */
function isTrulyUnderFire(u: UnitView, tick?: number): boolean {
  if (!u.underFire || u.condition === 'gone') return false;
  const hasCasualties = u.alive < u.peak;
  const moraleDropped = u.maxMorale > 0 && u.morale < u.maxMorale - 1.5;
  const inContact =
    u.status === '交战' ||
    Boolean(u.tacticalTags?.some(t => t.label === '侧背受袭' || t.label === '白刃鏖战'));
  if (!hasCasualties && !moraleDropped && !inContact) {
    // 满编满士气且尚未接敌：仅属敌军齐射前置瞄准标记，不算真正受击
    if (tick === undefined || tick < 45) return false;
    return false;
  }
  return true;
}

function lightInfantryBadgeLabel(u: UnitView): { short: string; full: string } | null {
  if (u.variant === 'voltigeur') {
    return { short: '轻步骚扰', full: '轻步骚扰 · 高速/远射/抗弹' };
  }
  if (u.variant === 'rifles') {
    return { short: '来复狙击', full: '来复狙击 · 超远射程/散兵抗弹' };
  }
  return null;
}

function unitStatusBadge(u: UnitView, tick?: number): { icon: IconName; label: string; danger: boolean } | null {
  if (u.condition === 'rout') return { icon: 'alert', label: '溃逃', danger: true };
  if (u.condition === 'shaken') return { icon: 'alert', label: '动摇', danger: true };
  if (isTrulyUnderFire(u, tick)) return { icon: 'alert', label: '受击', danger: true };
  if (u.maxAmmo > 0 && u.ammo / u.maxAmmo < 0.25) {
    return { icon: 'alert', label: u.ammo <= 0 ? '弹药耗尽' : '弹药告急', danger: true };
  }
  if (u.fatigue >= 0.85) return { icon: 'alert', label: '极度疲惫', danger: true };
  if (u.order === 'charge' || u.order === 'assault') return { icon: 'charge', label: '冲锋', danger: false };
  if (u.formation === 'square') return { icon: 'square', label: '方阵', danger: false };
  if (u.kind === 'field_cannon' && u.limbered) return { icon: 'limber', label: '挂车', danger: false };
  if (u.status === '装填') return { icon: 'reload', label: '装填', danger: false };
  if (u.status === '交战') return { icon: 'flame', label: '交战', danger: false };
  const lightBadge = lightInfantryBadgeLabel(u);
  if (lightBadge) return { icon: 'skirmish', label: lightBadge.full, danger: false };
  return null;
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
}

export class UnitDock {
  private root = document.createElement('div');
  private detailCard = document.createElement('aside');
  private mobileBrief = document.createElement('div');
  private hudStack = document.createElement('div');
  private commanderBar = document.createElement('section');
  private palette = document.createElement('nav');
  private toast = document.createElement('div');
  private dockWrap = document.createElement('section');
  private sideBtn = document.createElement('button');
  private filterStrip = document.createElement('div');
  private prevBtn = document.createElement('button');
  private nextBtn = document.createElement('button');
  private cardsViewport = document.createElement('div');

  private cards = new Map<string, HTMLButtonElement>();
  private paletteButtons = new Map<CommandActionId, HTMLButtonElement>();
  private commanderButtons = new Map<CommanderOrderId, HTMLButtonElement>();
  private filterButtons = new Map<UnitFilter, HTMLButtonElement>();
  private doctrineGroup?: HTMLDivElement;
  private doctrineSep?: HTMLSpanElement;
  private unitFilter: UnitFilter = 'all';
  private units: UnitView[] = [];
  private state: CommandSelectionState;
  private toastTimer = 0;

  constructor(host: HTMLElement, private bridge: CommandBridge) {
    this.state = bridge.getState();

    this.root.className = 'unit-dock-root';
    this.root.setAttribute('aria-label', '战术部队指挥栏');

    this.detailCard.className = 'ud-detail napoleon-panel';
    this.detailCard.hidden = true;
    this.detailCard.setAttribute('aria-label', '选中部队详情');

    this.mobileBrief.className = 'ud-mobile-brief napoleon-panel';
    this.mobileBrief.hidden = true;
    this.mobileBrief.setAttribute('aria-label', '选中部队简报');

    this.hudStack.className = 'cmd-hud-stack';

    this.commanderBar.className = 'commander-orders-bar napoleon-panel';
    this.commanderBar.hidden = true;
    this.commanderBar.setAttribute('aria-label', '统帅敕令');

    this.palette.className = 'cmd-palette napoleon-panel';
    this.palette.hidden = true;
    this.palette.setAttribute('aria-label', '快捷战术命令');

    this.toast.className = 'ud-toast';
    this.toast.hidden = true;
    this.toast.setAttribute('role', 'status');

    this.dockWrap.className = 'unit-dock-wrap napoleon-panel';
    this.dockWrap.setAttribute('aria-label', '全军兵牌栏');

    this.sideBtn.type = 'button';
    this.sideBtn.className = 'ud-side-switch';
    this.sideBtn.title = '切换查看或指挥阵营';
    this.sideBtn.onclick = () => {
      const next: Faction = this.state.activeSide ? 0 : 1;
      this.bridge.setActiveSide(next);
    };

    this.filterStrip.className = 'ud-filter-strip';
    this.filterStrip.setAttribute('role', 'group');
    this.filterStrip.setAttribute('aria-label', '兵种筛选');
    for (const f of UNIT_FILTERS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ud-filter-btn';
      btn.dataset.filter = f.id;
      btn.textContent = f.label;
      btn.title = f.title;
      btn.setAttribute('aria-pressed', String(f.id === this.unitFilter));
      btn.onclick = () => {
        if (this.unitFilter === f.id) return;
        this.unitFilter = f.id;
        this.cardsViewport.scrollLeft = 0;
        this.render();
      };
      this.filterButtons.set(f.id, btn);
      this.filterStrip.append(btn);
    }

    this.prevBtn.type = 'button';
    this.prevBtn.className = 'ud-scroll-btn prev';
    this.prevBtn.innerHTML = svgIcon('chevronLeft');
    this.prevBtn.setAttribute('aria-label', '向左滚动兵牌');
    this.prevBtn.onclick = () => this.cardsViewport.scrollBy({ left: -240, behavior: 'smooth' });

    this.nextBtn.type = 'button';
    this.nextBtn.className = 'ud-scroll-btn next';
    this.nextBtn.innerHTML = svgIcon('chevronRight');
    this.nextBtn.setAttribute('aria-label', '向右滚动兵牌');
    this.nextBtn.onclick = () => this.cardsViewport.scrollBy({ left: 240, behavior: 'smooth' });

    this.cardsViewport.className = 'ud-cards-viewport';
    this.cardsViewport.addEventListener(
      'wheel',
      e => {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
          this.cardsViewport.scrollLeft += e.deltaY;
          e.preventDefault();
        }
      },
      { passive: false },
    );

    this.buildCommanderBar();
    this.buildPalette();
    this.hudStack.append(this.toast, this.mobileBrief, this.commanderBar, this.palette);
    this.dockWrap.append(this.sideBtn, this.filterStrip, this.prevBtn, this.cardsViewport, this.nextBtn);
    this.root.append(this.detailCard, this.hudStack, this.dockWrap);
    const swallow = (e: Event) => e.stopPropagation();
    this.root.addEventListener('pointerdown', swallow);
    this.root.addEventListener('pointerup', swallow);
    this.root.addEventListener('mousedown', swallow);
    host.append(this.root);

    bridge.onStateChange(next => {
      this.state = next;
      this.render();
    });
    bridge.onFeedback(fb => this.showToast(fb.message));
  }

  private buildCommanderBar() {
    const tag = document.createElement('span');
    tag.className = 'co-bar-title';
    tag.textContent = '统帅敕令';
    this.commanderBar.append(tag);

    for (const spec of COMMANDER_ORDER_SPECS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'co-btn';
      btn.dataset.order = spec.id;
      btn.title = spec.title;
      btn.innerHTML = `
        <span class="co-medallion">
          ${svgIcon(spec.icon)}
          <span class="co-cd-mask" aria-hidden="true"></span>
          <span class="co-cd-text" hidden></span>
          <span class="co-active-text" hidden></span>
        </span>
        <span class="co-meta">
          <span class="co-label">${spec.label}</span>
          <kbd class="co-hotkey">${spec.hotkey}</kbd>
        </span>
      `;
      btn.onclick = () => this.bridge.issueCommanderOrder?.(spec.id);
      this.commanderButtons.set(spec.id, btn);
      this.commanderBar.append(btn);
    }
  }

  private buildPalette() {
    const appendGroup = (specs: PaletteButtonSpec[]) => {
      const group = document.createElement('div');
      group.className = 'cmd-group';
      for (const spec of specs) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'cmd-btn';
        btn.dataset.action = spec.id;
        btn.title = `${spec.label} (${spec.hotkey})`;
        btn.innerHTML = `<span class="cmd-hotkey">${spec.hotkey}</span>${svgIcon(spec.icon)}<span class="cmd-label">${spec.label}</span>`;
        btn.onclick = () => this.bridge.executeAction(spec.id);
        this.paletteButtons.set(spec.id, btn);
        group.append(btn);
      }
      this.palette.append(group);
      return group;
    };

    appendGroup(PALETTE_FORMATIONS);
    const sep1 = document.createElement('span');
    sep1.className = 'cmd-divider';
    this.palette.append(sep1);
    this.doctrineSep = sep1;
    this.doctrineGroup = appendGroup(PALETTE_DOCTRINE);
    const sep2 = document.createElement('span');
    sep2.className = 'cmd-divider';
    this.palette.append(sep2);
    appendGroup(PALETTE_ORDERS);
  }

  private showToast(msg: string) {
    if (!msg) return;
    this.toast.textContent = msg;
    this.toast.hidden = false;
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toast.hidden = true;
    }, 2400);
  }

  updateUnits(units: UnitView[]) {
    this.units = units;
    this.render();
  }

  private ownedAndControllable(u: UnitView): boolean {
    return (
      this.state.controllableSides.includes(u.faction) &&
      this.state.activeSide === u.faction &&
      u.condition !== 'gone' &&
      u.condition !== 'rout'
    );
  }

  private render() {
    this.state = this.bridge.getState();
    const bridgedUnits = this.bridge.getUnits?.();
    if (bridgedUnits && bridgedUnits.length) {
      this.units = [...bridgedUnits];
    }
    const battleActive = this.state.battleActive ?? (this.bridge.isActive?.() ?? this.state.runningMode);
    const visible = battleActive && !this.state.sandboxEditing;
    this.root.hidden = !visible;
    if (!visible) return;

    const side = this.state.activeSide;
    const canSwitch = this.state.controllableSides.length > 1 || this.state.controllableSides.length === 0;
    this.sideBtn.textContent = side ? '联军' : '法军';
    this.sideBtn.disabled = !canSwitch;
    this.sideBtn.title = canSwitch ? '点击切换显示法军 / 联军兵牌' : side ? '当前指挥：反法同盟' : '当前指挥：法兰西帝国';

    const sideUnits = this.units
      .filter(u => u.faction === side)
      .sort(
        (a, b) =>
          Number(a.staff) - Number(b.staff) ||
          (ORDER_RANK[a.kind] ?? 9) - (ORDER_RANK[b.kind] ?? 9) ||
          a.id - b.id,
      );

    for (const f of UNIT_FILTERS) {
      const fBtn = this.filterButtons.get(f.id);
      if (!fBtn) continue;
      const count = f.id === 'all' ? sideUnits.length : sideUnits.filter(u => matchesUnitFilter(u, f.id)).length;
      fBtn.setAttribute('aria-pressed', String(this.unitFilter === f.id));
      fBtn.classList.toggle('is-empty', f.id !== 'all' && count === 0);
      fBtn.title = `${f.title}（${count}）`;
    }

    const list = sideUnits.filter(u => matchesUnitFilter(u, this.unitFilter));

    // 同步编队映射（1..9）
    const groupLookup = new Map<string, number>();
    for (const [groupId, keys] of this.state.groups.entries()) {
      for (const k of keys) {
        if (!groupLookup.has(k)) groupLookup.set(k, groupId);
      }
    }

    const currentTick = this.bridge.getCommanderOrderSnapshot?.()?.tick;
    const activeKeys = new Set<string>();
    for (const u of list) {
      activeKeys.add(u.key);
      let card = this.cards.get(u.key);
      if (!card) {
        card = document.createElement('button');
        card.type = 'button';
        card.dataset.unit = u.key;
        card.innerHTML = `
          <div class="ud-card-art">
            <img alt="">
            <span class="ud-group-badge"></span>
            <span class="ud-state-badge"></span>
          </div>
          <div class="ud-card-metrics">
            <span class="ud-alive">0</span>
            <div class="ud-bars">
              <div class="ud-bar hp"><i></i></div>
              <div class="ud-bar morale"><i></i></div>
              <div class="ud-bar san" hidden aria-label="SAN 理智"><i></i></div>
              <div class="ud-bar ammo"><i></i></div>
            </div>
          </div>
          <span class="ud-card-name"></span>
        `;
        const img = card.querySelector('img')!;

        img.onerror = () => {
          img.hidden = true;
        };
        card.onmouseenter = () => this.bridge.setHoveredKey(u.key);
        card.onmouseleave = () => this.bridge.setHoveredKey('');
        card.onclick = e => {
          this.bridge.selectKeys([u.key], {
            additive: e.shiftKey,
            toggle: e.ctrlKey || e.metaKey,
            inspect: u.key,
          });
        };
        card.ondblclick = () => this.bridge.focusUnit(u.key);
        this.cards.set(u.key, card);
      }

      // 按当前阵营顺序维护 DOM 次序
      this.cardsViewport.append(card);

      const trulyUnderFire = isTrulyUnderFire(u, currentTick);
      card.className = `ud-card ${u.condition}${trulyUnderFire ? ' under-fire' : ''}${u.morale < 35 ? ' low-morale' : ''}`;
      const portrait=card.querySelector('img')!;
      const url=unitPortraitUrl(u.kind,u.faction,u.variant);
      if(portrait.getAttribute('src')!==url){portrait.src=url;portrait.hidden=false;}
      portrait.alt=u.name;
      const san=card.querySelector<HTMLElement>('.ud-bar.san')!;
      san.hidden=u.sanityRatio===undefined;
      if(u.sanityRatio!==undefined){
        const percent=Math.round(u.sanityRatio*100)+'%';
        san.firstElementChild!.setAttribute('style','width:'+percent);
        san.title='SAN 理智 '+percent;
      }
      card.dataset.faction = String(u.faction);
      card.setAttribute('aria-pressed', String(this.state.selectedKeys.has(u.key)));

      const groupId = groupLookup.get(u.key);
      card.querySelector('.ud-group-badge')!.textContent = groupId ? String(groupId) : '';

      const badgeEl = card.querySelector<HTMLElement>('.ud-state-badge')!;
      const st = unitStatusBadge(u, currentTick);
      if (st) {
        badgeEl.className = `ud-state-badge${st.danger ? ' danger' : ''}`;
        badgeEl.innerHTML = svgIcon(st.icon);
        badgeEl.title = st.label;
      } else {
        badgeEl.className = 'ud-state-badge';
        badgeEl.innerHTML = '';
        badgeEl.title = '';
      }

      const monster=u.variant==='shoggoth_titan'?'Boss 巨兽':u.variant==='deep_one_pack'||u.variant==='abyssal_tentacle'?'不可名状':'';
      card.querySelector('.ud-alive')!.textContent = (monster?monster+' · ':'')+u.alive;
      if(u.sanityRatio!==undefined){
        const caption=document.createElement('small');
        caption.className='ud-san-caption';caption.textContent='SAN '+Math.round(u.sanityRatio*100);
        card.querySelector('.ud-alive')!.append(caption);
      }
      card.classList.toggle('ud-horror',!!monster);
      const hpPct = Math.max(0, Math.min(100, (100 * u.alive) / Math.max(1, u.peak)));
      const moralePct = Math.max(0, Math.min(100, (100 * u.morale) / Math.max(1, u.maxMorale)));
      const ammoBar = card.querySelector<HTMLElement>('.ud-bar.ammo')!;
      (card.querySelector('.ud-bar.hp i') as HTMLElement).style.width = `${hpPct}%`;
      (card.querySelector('.ud-bar.morale i') as HTMLElement).style.width = `${moralePct}%`;
      if (u.maxAmmo > 0) {
        ammoBar.hidden = false;
        const ammoPct = Math.max(0, Math.min(100, (100 * u.ammo) / Math.max(1, u.maxAmmo)));
        (ammoBar.querySelector('i') as HTMLElement).style.width = `${ammoPct}%`;
      } else {
        ammoBar.hidden = true;
      }

      card.querySelector('.ud-card-name')!.textContent = shortUnitName(u);
      const lightBadge = lightInfantryBadgeLabel(u);
      card.title = `${u.name} · ${u.alive}/${u.peak} 人 · 士气 ${Math.round(u.morale)}${u.ammoDisplay ? ' · 弹药 ' + u.ammoDisplay : ''} · 疲劳 ${Math.round(u.fatigue * 100)}%${lightBadge ? ' · ' + lightBadge.full : ''}`;
    }

    for (const [key, card] of this.cards.entries()) {
      if (!activeKeys.has(key)) {
        card.remove();
        this.cards.delete(key);
      }
    }

    const overflow = this.cardsViewport.scrollWidth > this.cardsViewport.clientWidth + 4;
    this.prevBtn.hidden = !overflow;
    this.nextBtn.hidden = !overflow;

    this.renderCommanderBar();
    this.renderDetailAndPalette();
  }

  private renderCommanderBar() {
    const snap = this.bridge.getCommanderOrderSnapshot?.();
    if (!snap || !snap.canIssue) {
      this.commanderBar.hidden = true;
      return;
    }
    this.commanderBar.hidden = false;
    for (const spec of COMMANDER_ORDER_SPECS) {
      const btn = this.commanderButtons.get(spec.id);
      if (!btn) continue;
      const slot = snap.orders[spec.id];
      const totalCd = COMMANDER_ORDER_SPEC[spec.id].cooldownTicks;
      const cdRemain = Math.max(0, slot.cooldownUntil - snap.tick);
      const activeRemain = Math.max(0, slot.activeUntil - snap.tick);
      const isActive = activeRemain > 0;
      const isCooling = cdRemain > 0;
      const disabled = isCooling || snap.broken || snap.ended;

      btn.disabled = disabled;
      btn.classList.toggle('is-active', isActive);
      btn.classList.toggle('is-cooling', isCooling && !isActive);

      const mask = btn.querySelector<HTMLElement>('.co-cd-mask')!;
      const cdText = btn.querySelector<HTMLElement>('.co-cd-text')!;
      const activeText = btn.querySelector<HTMLElement>('.co-active-text')!;

      if (isActive) {
        mask.style.height = '0%';
        cdText.hidden = true;
        activeText.hidden = false;
        activeText.textContent = `${Math.max(1, Math.ceil(activeRemain / 30))}s`;
      } else if (isCooling) {
        const pct = Math.min(100, Math.round((cdRemain / Math.max(1, totalCd)) * 100));
        mask.style.height = `${pct}%`;
        cdText.hidden = false;
        cdText.textContent = `${Math.max(1, Math.ceil(cdRemain / 30))}s`;
        activeText.hidden = true;
      } else {
        mask.style.height = '0%';
        cdText.hidden = true;
        activeText.hidden = true;
      }
    }
  }

  private renderDetailAndPalette() {
    const currentTick = this.bridge.getCommanderOrderSnapshot?.()?.tick;
    const selectedAll = this.units.filter(u => this.state.selectedKeys.has(u.key) && u.condition !== 'gone');
    const selectedOwned = selectedAll.filter(u => this.ownedAndControllable(u));
    const inspected = this.units.find(u => u.key === this.state.inspectedKey) ?? selectedAll[0];

    // 1. 左下角详情 / 多选汇总卡
    if (selectedAll.length >= 2) {
      const totalAlive = selectedAll.reduce((s, u) => s + u.alive, 0);
      const totalPeak = selectedAll.reduce((s, u) => s + u.peak, 0);
      const avgMorale = Math.round(selectedAll.reduce((s, u) => s + u.morale, 0) / selectedAll.length);
      const totalKills = selectedAll.reduce((s, u) => s + u.kills, 0);
      const kindCounts = new Map<string, number>();
      for (const u of selectedAll) {
        const label = u.variant ? deployableVariants[u.variant].name[u.faction] : names[u.kind];
        kindCounts.set(label, (kindCounts.get(label) ?? 0) + 1);
      }
      const chips = [...kindCounts.entries()]
        .map(([label, n]) => `<span class="ud-summary-chip">${esc(label)} ×${n}</span>`)
        .join('');
      const primary = selectedAll[0];
      this.detailCard.hidden = false;
      this.mobileBrief.hidden = false;
      this.mobileBrief.innerHTML = `
        <span class="umb-dot f${primary.faction}" aria-hidden="true"></span>
        <strong class="umb-name">已选 ${selectedAll.length} 支</strong>
        <span class="umb-sep">·</span>
        <span class="umb-stat">${totalAlive}/${totalPeak}</span>
        <span class="umb-sep">·</span>
        <span class="umb-stat">士气${avgMorale}</span>
        <span class="umb-sep">·</span>
        <span class="umb-state">歼敌 ${totalKills}</span>
      `;
      this.detailCard.innerHTML = `
        <div class="ud-detail-head">
          <div class="ud-detail-art" data-faction="${primary.faction}">
            <img src="${unitPortraitUrl(primary.kind, primary.faction, primary.variant)}" alt="">
          </div>
          <div class="ud-detail-title">
            <div class="ud-detail-side">${flagBadge(primary.faction)}<span>${primary.faction ? '反法同盟' : '法兰西帝国'} · 联合编队</span></div>
            <div class="ud-detail-name">已选 ${selectedAll.length} 支 · 合计 ${totalAlive} 人</div>
          </div>
        </div>
        <div class="ud-detail-grid">
          <div class="ud-stat"><span>总编制</span><b>${totalAlive} / ${totalPeak}</b></div>
          <div class="ud-stat"><span>平均士气</span><b>${avgMorale}</b></div>
          <div class="ud-stat"><span>合计歼敌</span><b>${totalKills}</b></div>
          <div class="ud-stat"><span>单位数</span><b>${selectedAll.length} 支</b></div>
        </div>
        <div class="ud-summary-chips">${chips}</div>
        <div class="ud-detail-tip">提示：右键点击敌军进攻，或按住右键在地面拖线展开阵形</div>
      `;
    } else if (inspected) {
      const formName = FORMATION_LABELS[inspected.formation] ?? inspected.formation;
      const ammoText = inspected.ammoDisplay || (inspected.maxAmmo > 0 ? String(inspected.ammo) : '冷兵器');
      const fireLabel = inspected.maxAmmo > 0
        ? (inspected.kind === 'field_cannon'
            ? (inspected.fireAtWill ? (AMMO_MODE_LABELS[inspected.ammoMode ?? 'auto'] ?? '自动选弹') : '停火待命')
            : (FIRE_MODE_LABELS[inspected.fireMode] ?? (inspected.fireAtWill ? '自由射击' : '停火待命')))
        : '冷兵器冲锋';
      const reloadPct = Math.max(0, Math.min(100, Math.round((inspected.reloadProgress ?? 1) * 100)));
      const reloadReady = inspected.ammo > 0 && reloadPct >= 99;
      const reloadStatusText = inspected.ammo <= 0
        ? '弹药耗尽'
        : reloadReady
          ? (inspected.kind === 'field_cannon' ? '炮击就绪！' : '齐射就绪！')
          : `装填中 ${reloadPct}%`;
      const reloadHtml = inspected.maxAmmo > 0
        ? `
          <div class="ud-reload-wrap${reloadReady ? ' is-ready' : ''}${inspected.ammo <= 0 ? ' is-empty' : ''}">
            <div class="ud-reload-head">
              <span>${inspected.kind === 'field_cannon' ? '炮膛装填' : '通条装弹'}</span>
              <b>${reloadStatusText}</b>
            </div>
            <div class="ud-reload-bar"><i style="width:${inspected.ammo <= 0 ? 0 : reloadPct}%"></i></div>
          </div>
        `
        : '';
      const lightBadge = lightInfantryBadgeLabel(inspected);
      const rawTags = inspected.tacticalTags ?? [];
      const tags = lightBadge && !rawTags.some(t => t.label.includes(lightBadge.short))
        ? [{ label: lightBadge.full, tone: 'good' as const }, ...rawTags]
        : rawTags;
      const tagsHtml = tags.length
        ? `<div class="ud-tactical-tags">${tags.map(t => `<span class="ud-tag tone-${t.tone}">${esc(t.label)}</span>`).join('')}</div>`
        : '';
      const inspectedUnderFire = isTrulyUnderFire(inspected, currentTick);
      this.detailCard.hidden = false;
      this.mobileBrief.hidden = false;
      const briefStateText = inspectedUnderFire
        ? '受击中！'
        : inspected.maxAmmo > 0
          ? reloadStatusText
          : `${formName}·${inspected.status}`;
      const briefStateCls = inspectedUnderFire || inspected.ammo <= 0
        ? 'umb-state is-warn'
        : inspected.maxAmmo > 0 && reloadReady
          ? 'umb-state is-ready'
          : 'umb-state';
      this.mobileBrief.innerHTML = `
        <span class="umb-dot f${inspected.faction}" aria-hidden="true"></span>
        <strong class="umb-name">${esc(shortUnitName(inspected))}</strong>
        <span class="umb-sep">·</span>
        <span class="umb-stat">${inspected.alive}/${inspected.peak}</span>
        <span class="umb-sep">·</span>
        <span class="umb-stat">士气${Math.round(inspected.morale)}</span>
        <span class="umb-sep">·</span>
        <span class="${briefStateCls}">${esc(briefStateText)}</span>
      `;
      this.detailCard.innerHTML = `
        <div class="ud-detail-head">
          <div class="ud-detail-art" data-faction="${inspected.faction}">
            <img src="${unitPortraitUrl(inspected.kind, inspected.faction, inspected.variant)}" alt="${esc(inspected.name)}">
          </div>
          <div class="ud-detail-title">
            <div class="ud-detail-side">${flagBadge(inspected.faction)}<span>${inspected.faction ? '反法同盟' : '法兰西帝国'}</span></div>
            <div class="ud-detail-name">${esc(inspected.name)}</div>
            <div class="ud-detail-badges">
              <span class="ud-pill">${esc(formName)}</span>
              ${lightBadge ? `<span class="ud-pill">${esc(lightBadge.short)}</span>` : ''}
              <span class="ud-pill${inspectedUnderFire || inspected.condition === 'shaken' || inspected.condition === 'rout' ? ' warn' : ''}">${esc(inspected.status)}</span>
              ${(this.state.runningMode && this.ownedAndControllable(inspected)) || inspected.running ? '<span class="ud-pill">急行军</span>' : ''}
              ${inspectedUnderFire ? '<span class="ud-pill warn">受击中</span>' : ''}
            </div>
          </div>
        </div>
        ${reloadHtml}
        ${tagsHtml}
        <div class="ud-detail-grid">
          <div class="ud-stat"><span>兵力</span><b>${inspected.alive} / ${inspected.peak}</b></div>
          <div class="ud-stat"><span>士气</span><b>${Math.round(inspected.morale)} / ${Math.round(inspected.maxMorale)}</b></div>
          <div class="ud-stat"><span>弹药</span><b>${esc(ammoText)}</b></div>
          <div class="ud-stat"><span>疲劳</span><b>${Math.round(inspected.fatigue * 100)}%</b></div>
          <div class="ud-stat"><span>${inspected.kind === 'field_cannon' ? '当前弹种' : '射击操典'}</span><b>${esc(fireLabel)}</b></div>
          <div class="ud-stat"><span>歼敌战果</span><b>${inspected.kills}</b></div>
        </div>
      `;
    } else {
      this.detailCard.hidden = true;
      this.mobileBrief.hidden = true;
    }

    // 2. 居中浮现式 SVG 快捷命令栏
    if (!selectedOwned.length) {
      this.palette.hidden = true;
      return;
    }

    this.palette.hidden = false;
    let anyDoctrineVisible = false;
    for (const spec of [...PALETTE_FORMATIONS, ...PALETTE_DOCTRINE, ...PALETTE_ORDERS]) {
      const btn = this.paletteButtons.get(spec.id);
      if (!btn) continue;
      const show = spec.visible(selectedOwned);
      btn.hidden = !show;
      if (!show) continue;
      if (PALETTE_DOCTRINE.includes(spec)) anyDoctrineVisible = true;
      const active = spec.isActive(selectedOwned, this.state);
      btn.setAttribute('aria-pressed', String(active));
      btn.classList.toggle('is-active', active);
      if (spec.dynamicLabel) {
        const dyn = spec.dynamicLabel(selectedOwned, this.state);
        btn.innerHTML = `<span class="cmd-hotkey">${spec.hotkey}</span>${svgIcon(dyn.icon)}<span class="cmd-label">${dyn.label}</span>`;
      }
      if (spec.tooltip) {
        btn.title = typeof spec.tooltip === 'function' ? spec.tooltip(selectedOwned, this.state) : spec.tooltip;
      } else {
        btn.title = `${spec.label} (${spec.hotkey})`;
      }
    }
    if (this.doctrineGroup) this.doctrineGroup.hidden = !anyDoctrineVisible;
    if (this.doctrineSep) this.doctrineSep.hidden = !anyDoctrineVisible;
  }
}
