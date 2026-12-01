import type { Faction, Formation, Kind } from '../../sim/arenaTypes';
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
  wedge: '楔形',
  battery: '炮列',
  staff: '参谋',
};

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
}

const PALETTE_FORMATIONS: PaletteButtonSpec[] = [
  {
    id: 'line',
    icon: 'line',
    label: '横队',
    hotkey: 'Alt+1',
    visible: sel => sel.some(u => unitTypes[u.kind].formation.allowed.includes('line')),
    isActive: sel => sel.some(u => u.formation === 'line'),
  },
  {
    id: 'column',
    icon: 'column',
    label: '纵队',
    hotkey: 'Alt+2',
    visible: sel => sel.some(u => unitTypes[u.kind].formation.allowed.includes('column')),
    isActive: sel => sel.some(u => u.formation === 'column'),
  },
  {
    id: 'square',
    icon: 'square',
    label: '方阵',
    hotkey: 'Alt+3',
    visible: sel => sel.some(u => unitTypes[u.kind].formation.allowed.includes('square')),
    isActive: sel => sel.some(u => u.formation === 'square'),
  },
  {
    id: 'skirmish',
    icon: 'skirmish',
    label: '散兵',
    hotkey: 'Alt+4',
    visible: sel => sel.some(u => unitTypes[u.kind].formation.allowed.includes('skirmish')),
    isActive: sel => sel.some(u => u.formation === 'skirmish'),
  },
  {
    id: 'diamond',
    icon: 'diamond',
    label: '菱形',
    hotkey: 'Alt+5',
    visible: sel => sel.some(u => u.kind === 'cuirassier'),
    isActive: sel => sel.some(u => u.kind === 'cuirassier' && u.formation === 'diamond'),
  },
  {
    id: 'wedge',
    icon: 'wedge',
    label: '楔形',
    hotkey: 'Alt+6',
    visible: sel => sel.some(u => u.kind === 'cuirassier'),
    isActive: sel => sel.some(u => u.kind === 'cuirassier' && u.formation === 'wedge'),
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
  },
  {
    id: 'fire',
    icon: 'fire',
    label: '自由开火',
    hotkey: 'F',
    visible: sel => sel.some(u => u.maxAmmo > 0),
    isActive: sel => sel.some(u => u.maxAmmo > 0 && u.fireAtWill),
    dynamicLabel: sel => {
      const firing = sel.some(u => u.maxAmmo > 0 && u.fireAtWill);
      return firing ? { icon: 'fireAtWill', label: '自由开火' } : { icon: 'holdFire', label: '停火待命' };
    },
  },
  {
    id: 'charge',
    icon: 'charge',
    label: '冲锋',
    hotkey: 'C',
    visible: sel => sel.some(u => u.kind !== 'field_cannon' && !u.staff),
    isActive: sel => sel.some(u => u.order === 'charge' || u.order === 'assault'),
  },
  {
    id: 'halt',
    icon: 'halt',
    label: '停止',
    hotkey: 'H',
    visible: sel => sel.length > 0,
    isActive: sel => sel.every(u => u.status === '驻守' || u.order === 'hold') && sel.some(u => u.status === '驻守'),
  },
  {
    id: 'withdraw',
    icon: 'withdraw',
    label: '后撤',
    hotkey: 'Back',
    visible: sel => sel.length > 0,
    isActive: () => false,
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

function unitStatusBadge(u: UnitView): { icon: IconName; label: string; danger: boolean } | null {
  if (u.condition === 'rout') return { icon: 'alert', label: '溃逃', danger: true };
  if (u.underFire) return { icon: 'alert', label: '受击', danger: true };
  if (u.condition === 'shaken') return { icon: 'alert', label: '动摇', danger: true };
  if (u.order === 'charge' || u.order === 'assault') return { icon: 'charge', label: '冲锋', danger: false };
  if (u.formation === 'square') return { icon: 'square', label: '方阵', danger: false };
  if (u.kind === 'field_cannon' && u.limbered) return { icon: 'limber', label: '挂车', danger: false };
  if (u.status === '装填') return { icon: 'reload', label: '装填', danger: false };
  if (u.status === '交战') return { icon: 'flame', label: '交战', danger: false };
  return null;
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
}

export class UnitDock {
  private root = document.createElement('div');
  private detailCard = document.createElement('aside');
  private palette = document.createElement('nav');
  private toast = document.createElement('div');
  private dockWrap = document.createElement('section');
  private sideBtn = document.createElement('button');
  private prevBtn = document.createElement('button');
  private nextBtn = document.createElement('button');
  private cardsViewport = document.createElement('div');

  private cards = new Map<string, HTMLButtonElement>();
  private paletteButtons = new Map<CommandActionId, HTMLButtonElement>();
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

    this.buildPalette();
    this.dockWrap.append(this.sideBtn, this.prevBtn, this.cardsViewport, this.nextBtn);
    this.root.append(this.detailCard, this.toast, this.palette, this.dockWrap);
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
        btn.innerHTML = `${svgIcon(spec.icon)}<span class="cmd-label">${spec.label}</span><span class="cmd-hotkey">${spec.hotkey}</span>`;
        btn.onclick = () => this.bridge.executeAction(spec.id);
        this.paletteButtons.set(spec.id, btn);
        group.append(btn);
      }
      this.palette.append(group);
    };

    appendGroup(PALETTE_FORMATIONS);
    const sep = document.createElement('span');
    sep.className = 'cmd-divider';
    this.palette.append(sep);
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

    const list = this.units
      .filter(u => u.faction === side)
      .sort(
        (a, b) =>
          Number(a.staff) - Number(b.staff) ||
          (ORDER_RANK[a.kind] ?? 9) - (ORDER_RANK[b.kind] ?? 9) ||
          a.id - b.id,
      );

    // 同步编队映射（1..9）
    const groupLookup = new Map<string, number>();
    for (const [groupId, keys] of this.state.groups.entries()) {
      for (const k of keys) {
        if (!groupLookup.has(k)) groupLookup.set(k, groupId);
      }
    }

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

      card.className = `ud-card ${u.condition}${u.underFire ? ' under-fire' : ''}${u.morale < 35 ? ' low-morale' : ''}`;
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
      const st = unitStatusBadge(u);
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
      card.title = `${u.name} · ${u.alive}/${u.peak} 人 · 士气 ${Math.round(u.morale)}${u.ammoDisplay ? ' · 弹药 ' + u.ammoDisplay : ''} · 疲劳 ${Math.round(u.fatigue * 100)}%`;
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

    this.renderDetailAndPalette();
  }

  private renderDetailAndPalette() {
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
      this.detailCard.hidden = false;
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
              <span class="ud-pill${inspected.underFire || inspected.condition === 'shaken' || inspected.condition === 'rout' ? ' warn' : ''}">${esc(inspected.status)}</span>
              ${(this.state.runningMode && this.ownedAndControllable(inspected)) || inspected.running ? '<span class="ud-pill">急行军</span>' : ''}
              ${inspected.underFire ? '<span class="ud-pill warn">受击中</span>' : ''}
            </div>
          </div>
        </div>
        <div class="ud-detail-grid">
          <div class="ud-stat"><span>兵力</span><b>${inspected.alive} / ${inspected.peak}</b></div>
          <div class="ud-stat"><span>士气</span><b>${Math.round(inspected.morale)} / ${Math.round(inspected.maxMorale)}</b></div>
          <div class="ud-stat"><span>弹药</span><b>${esc(ammoText)}</b></div>
          <div class="ud-stat"><span>疲劳</span><b>${Math.round(inspected.fatigue * 100)}%</b></div>
          <div class="ud-stat"><span>开火姿态</span><b>${inspected.fireAtWill ? '自由射击' : '停火待命'}</b></div>
          <div class="ud-stat"><span>歼敌战果</span><b>${inspected.kills}</b></div>
        </div>
      `;
    } else {
      this.detailCard.hidden = true;
    }

    // 2. 居中浮现式 SVG 快捷命令栏
    if (!selectedOwned.length) {
      this.palette.hidden = true;
      return;
    }

    this.palette.hidden = false;
    for (const spec of [...PALETTE_FORMATIONS, ...PALETTE_ORDERS]) {
      const btn = this.paletteButtons.get(spec.id);
      if (!btn) continue;
      const show = spec.visible(selectedOwned);
      btn.hidden = !show;
      if (!show) continue;
      const active = spec.isActive(selectedOwned, this.state);
      btn.setAttribute('aria-pressed', String(active));
      btn.classList.toggle('is-active', active);
      if (spec.dynamicLabel) {
        const dyn = spec.dynamicLabel(selectedOwned, this.state);
        btn.innerHTML = `${svgIcon(dyn.icon)}<span class="cmd-label">${dyn.label}</span><span class="cmd-hotkey">${spec.hotkey}</span>`;
      }
    }
  }
}
