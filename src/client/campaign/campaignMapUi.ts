import {
  getCampaignMedalStats,
  getCampaignVeteranBonuses,
  KIND_LABEL,
  MEDAL_LABEL,
  type CampaignMedalRank,
  type ChapterData,
  type CampaignNode,
  type NodeStatus,
  type CampaignProgress,
} from './campaignState';
import {
  formatMenCompact,
  formatTheaterClock,
  type ArmyUnit,
  type LiveBattle,
  type LiveTheaterEngine,
  type MarshalDirective,
  type RecruitKind,
  type TheaterFaction,
  type TheaterOutcome,
  type TheaterSubFaction,
  type TheaterTelegraph,
} from './liveTheater';

export interface CampaignViewState {
  cx: number;
  cy: number;
  zoom: number;
  menu: boolean;
  brief: string | null;
  progress: CampaignProgress;
  pitch?: number;
  yaw?: number;
}

export function mountMapSwitch(root: HTMLElement, mode: '2d' | '3d', toggle: () => void) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'chrome-slip-btn campaign-map-switch';
  button.textContent = mode === '3d' ? '2D 图' : '3D 沙盘';
  button.onclick = toggle;
  root.append(button);
}

export function campaignMenuMarkup(conqueredCount: number, totalNodes: number, hasReplay: boolean, inBattle: boolean): string {
  return `
      <div class="empire-menu-stack">
        <header class="empire-title-cartouche">
          <img class="cartouche-bg" src="./campaign/art/cartouche_title.webp" alt="" aria-hidden="true">
          <div class="cartouche-text">
            <span class="cartouche-latin">NAPOLÉON</span>
            <h1 class="cartouche-year">1815</h1>
            <p class="cartouche-cn">法兰西帝国 · 欧洲战略统帅部</p>
          </div>
        </header>

        <nav class="empire-menu-slips" aria-label="统帅部主菜单">
          <button type="button" class="menu-slip primary" id="cm-campaign">
            <span class="slip-pin" aria-hidden="true"></span>
            <span class="slip-body">
              <strong>出征 · 1815 欧陆大战略战役</strong>
              <small>${conqueredCount > 0 ? `继续帝国征程 · 已掌控 ${conqueredCount}/${totalNodes} 座欧洲名城` : '一八一五百日王朝 · 自由行军、名城征兵、决战西欧与中欧'}</small>
            </span>
            <span class="slip-tag">全欧实时</span>
          </button>

          <button type="button" class="menu-slip" id="cm-command">
            <span class="slip-pin" aria-hidden="true"></span>
            <span class="slip-body">
              <strong>指挥会战</strong>
              <small>自选阵营、兵力、天时与地形展开单场会战</small>
            </span>
          </button>

          <button type="button" class="menu-slip" id="cm-sandbox">
            <span class="slip-pin" aria-hidden="true"></span>
            <span class="slip-body">
              <strong>沙盒演兵</strong>
              <small>三维沙盘自由排兵布阵，即时推演阵线交锋</small>
            </span>
          </button>

          <button type="button" class="menu-slip" id="cm-spectator">
            <span class="slip-pin" aria-hidden="true"></span>
            <span class="slip-body">
              <strong>观战押注</strong>
              <small>双 AI 统帅正面对决，沙盘测算胜负赔率</small>
            </span>
          </button>

          <button type="button" class="menu-slip eldritch" id="cm-eldritch">
            <span class="slip-pin" aria-hidden="true"></span>
            <span class="slip-body">
              <strong>旧日日蚀 · 克苏鲁入侵</strong>
              <small>1815 黑火药防线迎击修格斯与深潜者</small>
            </span>
          </button>

          <div class="menu-slip-row">
            <button type="button" class="menu-slip compact" id="cm-settings">
              <strong>设置</strong>
            </button>
            <button type="button" class="menu-slip compact" id="cm-reset">
              <strong>重置战役</strong>
            </button>
            ${hasReplay ? '<button type="button" class="menu-slip compact" id="cm-replay"><strong>重演上局</strong></button>' : ''}
            ${inBattle ? '<button type="button" class="menu-slip compact resume" id="cm-resume"><strong>返回战局</strong></button>' : ''}
          </div>
        </nav>
      </div>
    `;
}

export function campaignChromeMarkup(chapter: ChapterData): string {
  const shortTitle = chapter.title.includes('·')
    ? chapter.title.split('·').pop()!.trim()
    : chapter.title;
  return `
      <div class="campaign-topbar">
        <div class="campaign-chapter-plaque">
          <span class="plaque-fr">${chapter.titleFr}</span>
          <strong class="plaque-title-full">${chapter.title}</strong>
          <strong class="plaque-title-short">${shortTitle}</strong>
          <span class="plaque-progress" id="cm-progress-text">已克复 0 / ${chapter.nodes.length}</span>
          <span class="plaque-medals" id="cm-medal-text" title="已获战役勋章与激活的老兵军团增益">勋章 ★0 · 老兵 0/4</span>
          <span class="plaque-medals-short" id="cm-medal-short" title="已获战役勋章">★0</span>
        </div>
        <div class="campaign-top-actions">
          <button type="button" class="chrome-slip-btn" id="cm-focus-ch1">比利时战区</button>
          <button type="button" class="chrome-slip-btn" id="cm-view-eu"><span class="btn-full">欧洲全图</span><span class="btn-short">全图</span></button>
          <button type="button" class="chrome-slip-btn" id="cm-top-reset">重置战役</button>
          <button type="button" class="chrome-slip-btn primary" id="cm-back-menu"><span class="btn-full">统帅部菜单</span><span class="btn-short">菜单</span></button>
        </div>
      </div>

      <div class="campaign-bottom-right" aria-hidden="true">
        <img class="campaign-compass" src="./campaign/art/compass_rose_empire.webp" alt="">
        <div class="campaign-scale-bar">
          <img src="./campaign/art/scale_bar_frame.webp" alt="">
          <span id="cm-scale-text">100 km</span>
        </div>
      </div>

      <div class="campaign-zoom-controls">
        <button type="button" id="cm-zoom-in" aria-label="放大地图">+</button>
        <button type="button" id="cm-zoom-out" aria-label="缩小地图">−</button>
      </div>

      <div class="campaign-legend" aria-label="图例">
        <span><i class="leg-dot fr"></i>法兰西帝国</span>
        <span><i class="leg-dot gb"></i>反法同盟</span>
        <span><i class="leg-dot neu"></i>中立诸邦</span>
        <span class="leg-hint">拖动平移 · 滚轮/双指缩放</span>
      </div>
    `;
}

export function formatCampaignPlaqueMedals(progress: CampaignProgress): string {
  const stats = getCampaignMedalStats(progress);
  const bonuses = getCampaignVeteranBonuses(progress);
  const unlockedCount = bonuses.filter(b => b.unlocked).length;
  const medalPart = stats.goldEagles > 0
    ? `金鹰 ${stats.goldEagles} · 勋章 ★${stats.totalStars}`
    : `勋章 ★${stats.totalStars}`;
  return `${medalPart} · 老兵 ${unlockedCount}/${bonuses.length}`;
}

export function formatCampaignPlaqueMedalsShort(progress: CampaignProgress): string {
  const stats = getCampaignMedalStats(progress);
  return `★${stats.totalStars}`;
}

export function campaignHoverMarkup(
  node: CampaignNode,
  status: NodeStatus,
  medal: CampaignMedalRank | 0 = 0,
  liveOwner?: TheaterFaction,
  liveOrderHint?: string,
): string {
  const statusText: Record<NodeStatus, string> = {
    locked: '尚未打通前置道路',
    available: '可率军进攻',
    conquered: '已归法兰西帝国',
    failed: '前次受挫 · 可再次进攻',
  };
  const medalSuffix = medal ? ` · ${'★'.repeat(medal)} ${MEDAL_LABEL[medal]}` : '';
  const liveStatusLine = liveOwner
    ? `${liveOwner === 'france' ? '法兰西帝国控制' : '反法同盟控制'}${liveOrderHint ? ' · ' + liveOrderHint : ''}`
    : `${statusText[status]}${medalSuffix}`;
  const statusCls = liveOwner
    ? (liveOwner === 'france' ? 'conquered' : 'available')
    : status;
  return `
      <div class="hover-thumb">
        <img src="./${node.vignette}" alt="">
        <span class="hover-kind">${KIND_LABEL[node.kind]}</span>
      </div>
      <div class="hover-body">
        <div class="hover-title-row">
          <strong>${node.name}</strong>
          <span class="hover-date">${node.dateLabel}</span>
        </div>
        <div class="hover-fr">${node.nameFr}</div>
        <div class="hover-meta">驻防：${node.enemyLabel} · 参考规模 ${node.scenario.scale}</div>
        <div class="hover-status status-${statusCls}">${liveStatusLine}</div>
      </div>
    `;
}

/**
 * Grand Europe 1815 HOI4 × Mount&Blade HUD for 3D Live Grand Strategy Theater:
 * - Top grand strategy bar (frontline ratio + economy strip + clock + speed + actions)
 * - Left inspector card (4-faction armies with HOI4 marshal directives & Mount&Blade city recruitment)
 * - Bottom HOI4 global directive bar + French marshal portrait dock
 * - Collapsible telegraph drawer (collapsed by default so map stays open)
 */
export function liveTheaterChromeMarkup(): string {
  return `
    <header class="hoi-topbar" id="lt-topbar" hidden aria-label="实时大战略统帅栏">
      <div class="hoi-top-left">
        <span class="hoi-theater-badge">
          <span class="badge-full">1815 欧陆大战略</span>
          <span class="badge-short">1815 欧陆</span>
        </span>
        <div class="hoi-front-meter" title="双方实时控制欧洲名城与战线态势">
          <strong class="fr" id="lt-ratio-fr">法军 8</strong>
          <div class="hoi-front-track">
            <i class="hoi-front-fill" id="lt-ratio-fill" style="width:40%"></i>
            <span class="hoi-front-spark"></span>
          </div>
          <strong class="co" id="lt-ratio-co">12 联军</strong>
        </div>
        <div class="hoi-econ-strip" id="lt-econ-strip" aria-label="帝国财政与人力">
          <span class="hoi-econ-chip gold" title="帝国国库金法郎（每日税收增长，用于名城征兵与休整）">
            <span class="econ-ico" aria-hidden="true">💰</span>
            <strong id="lt-treasury">1,200</strong>
            <small id="lt-tax-rate">+855/日</small>
          </span>
          <span class="hoi-econ-chip manpower" title="帝国后备兵源（每日征募增长，用于补充步骑炮与城防）">
            <span class="econ-ico" aria-hidden="true">👥</span>
            <strong id="lt-manpower">2,400</strong>
            <small id="lt-mp-rate">+1,130/日</small>
          </span>
        </div>
      </div>

      <div class="hoi-top-center">
        <div class="hoi-clock">
          <span class="lt-clock-dot" id="lt-clock-dot" aria-hidden="true"></span>
          <strong class="lt-clock-full" id="lt-clock-text">1815年6月15日 · 06:00</strong>
          <strong class="lt-clock-short" id="lt-clock-text-short">6/15 06:00</strong>
        </div>
        <div class="lt-speed-group" role="group" aria-label="时间流速（空格暂停/继续）">
          <button type="button" class="lt-speed-btn" data-lt-speed="0" title="暂停 (Space)">⏸</button>
          <button type="button" class="lt-speed-btn active" data-lt-speed="1" title="1倍速">1×</button>
          <button type="button" class="lt-speed-btn" data-lt-speed="2" title="2倍速">2×</button>
          <button type="button" class="lt-speed-btn" data-lt-speed="4" title="4倍速">4×</button>
        </div>
      </div>

      <div class="hoi-top-actions">
        <button type="button" class="hoi-top-btn" id="cm-focus-ch1" title="聚焦核心战区">战区</button>
        <button type="button" class="hoi-top-btn" id="cm-view-eu" title="查看全欧战略态势">全欧</button>
        <button type="button" class="hoi-top-btn" id="lt-reset-theater" title="重新开始 1815 欧陆大战略">重置</button>
        <button type="button" class="hoi-top-btn primary" id="cm-back-menu" title="返回统帅部主菜单">菜单</button>
      </div>
    </header>

    <div class="hoi-toast" id="lt-toast" hidden role="status" aria-live="polite"></div>

    <aside class="hoi-inspector" id="lt-inspector" hidden aria-label="选中部队与城镇信息卡"></aside>

    <div class="hoi-bottom-dock" id="lt-army-dock" hidden aria-label="我方军团指挥栏">
      <div class="hoi-global-orders" id="lt-global-orders" role="group" aria-label="全军战线指令">
        <span class="hoi-go-label">全军战线</span>
        <div class="hoi-go-btns">
          <button type="button" class="hoi-go-btn" data-global-directive="hold" title="诸元帅全军固守前沿要地">🛡 全军固守</button>
          <button type="button" class="hoi-go-btn is-active" data-global-directive="advance" title="诸元帅全线总攻推进战线">⚔️ 全线总攻</button>
          <button type="button" class="hoi-go-btn" data-global-directive="rally" title="诸元帅向皇帝主力集结护驾">🦅 护驾集结</button>
        </div>
      </div>
      <div class="hoi-army-bar" id="lt-army-bar"></div>
      <button type="button" class="hoi-telegraph-chip" id="lt-telegraph-toggle" aria-expanded="false" title="展开/收起实时战报电报">
        <span>📜 战报</span>
        <b id="lt-telegraph-count">1</b>
      </button>
    </div>

    <aside class="hoi-telegraph-drawer collapsed" id="lt-telegraph-panel" hidden aria-label="实时战地电报">
      <header class="lt-telegraph-head">
        <div class="lt-telegraph-title">
          <strong>前线电报</strong>
        </div>
        <button type="button" class="lt-telegraph-toggle" data-tg-close="1">收起</button>
      </header>
      <div class="lt-telegraph-body" id="lt-telegraph-list"></div>
    </aside>

    <div class="campaign-bottom-right" aria-hidden="true">
      <img class="campaign-compass" src="./campaign/art/compass_rose_empire.webp" alt="">
      <div class="campaign-scale-bar">
        <img src="./campaign/art/scale_bar_frame.webp" alt="">
        <span id="cm-scale-text">100 km</span>
      </div>
    </div>

    <div class="campaign-zoom-controls">
      <button type="button" id="cm-zoom-in" aria-label="放大地图">+</button>
      <button type="button" id="cm-zoom-out" aria-label="缩小地图">−</button>
    </div>

    <div class="live-battle-modal-backdrop" id="lt-battle-modal" hidden role="dialog" aria-modal="true" aria-label="前线实时战局介入令"></div>
    <div class="live-outcome-backdrop" id="lt-outcome-banner" hidden role="dialog" aria-modal="true" aria-label="战区决战结局"></div>
  `;
}

const ARMY_STATE_SHORT: Record<ArmyUnit['state'], string> = {
  idle: '待命',
  marching: '行军',
  fighting: '激战',
  retreating: '撤退',
};

export const SUB_FACTION_NAME: Record<TheaterSubFaction, string> = {
  france: '法兰西帝国',
  britain: '英荷联军',
  prussia: '普鲁士王国',
  austria: '奥地利帝国',
};

const SUB_FACTION_ARMY_BADGE: Record<TheaterSubFaction, string> = {
  france: '法兰西帝国 · 我方',
  britain: '英荷联军 · 敌军',
  prussia: '普鲁士王国 · 敌军',
  austria: '奥地利帝国 · 敌军',
};

const CITY_TIER_LABEL: Record<NonNullable<CampaignNode['cityTier']>, string> = {
  capital: '首都',
  metropolis: '大城',
  fortress: '要塞',
  town: '重镇',
};

export const MARSHAL_DIRECTIVE_LABEL: Record<MarshalDirective, string> = {
  hold: '🛡 固守',
  advance: '⚔️ 推进',
  rally: '🦅 护驾',
  manual: '🖐 直属',
};

const MARSHAL_DIRECTIVE_OPTIONS: {
  id: MarshalDirective;
  label: string;
  title: string;
}[] = [
  { id: 'hold', label: '🛡 固守', title: '固守前沿要地与核心名城' },
  { id: 'advance', label: '⚔️ 推进', title: '沿战线主动进攻敌方名城' },
  { id: 'rally', label: '🦅 护驾', title: '向皇帝主力集结协同作战' },
  { id: 'manual', label: '🖐 直属', title: '取消自动指令，交由玩家手动调遣' },
];

const RECRUIT_OPTIONS: {
  kind: RecruitKind;
  label: string;
  gold: number;
  manpower: number;
  needsArmy: boolean;
  wide?: boolean;
}[] = [
  { kind: 'infantry', label: '💂 步兵 +300', gold: 120, manpower: 300, needsArmy: true },
  { kind: 'cavalry', label: '🐎 骑兵 +180', gold: 160, manpower: 180, needsArmy: true },
  { kind: 'artillery', label: '💣 炮兵 +100', gold: 180, manpower: 100, needsArmy: true },
  { kind: 'rest', label: '🏥 满编休整', gold: 80, manpower: 120, needsArmy: true },
  { kind: 'garrison', label: '🛡 增派城防 +200', gold: 90, manpower: 200, needsArmy: false, wide: true },
];

function resolveNodeTier(node: CampaignNode): NonNullable<CampaignNode['cityTier']> {
  if (node.cityTier) return node.cityTier;
  if (node.kind === 'capital') return 'capital';
  if (node.kind === 'siege') return 'fortress';
  if (node.kind === 'city') return 'metropolis';
  return 'town';
}

/** Compact HOI4-style on-map army counter with commander portrait + strength bar */
export function liveArmyTagMarkup(army: ArmyUnit, selected: boolean, destName?: string): string {
  const pct = Math.max(0, Math.min(100, Math.round((army.men / Math.max(1, army.maxMen)) * 100)));
  const statusChip =
    army.state === 'marching' && army.inField && army.freeTarget
      ? '→野战'
      : army.state === 'marching' && destName
        ? `→${destName}`
        : army.state === 'marching'
          ? '→急行'
          : army.state === 'retreating'
            ? '后撤'
            : army.state === 'fighting'
              ? '激战'
              : army.inField
                ? '宿营'
                : '';
  return `
    <span class="hoi-tag-avatar">
      <img src="./${army.portrait}" alt="${army.commander}" loading="lazy">
      ${army.isPlayer ? '<i class="hoi-star-pin" title="玩家主力">★</i>' : ''}
    </span>
    <span class="hoi-tag-body">
      <span class="hoi-tag-top">
        <b>${army.shortName}</b>
        <em>${formatMenCompact(army.men)}</em>
      </span>
      <span class="hoi-tag-bar"><i style="width:${pct}%"></i></span>
      ${statusChip ? `<span class="hoi-tag-sub state-${army.state}">${statusChip}</span>` : ''}
    </span>
    ${selected ? '<span class="hoi-tag-sel-dot" aria-hidden="true"></span>' : ''}
  `;
}

/** Bottom HOI4 General Portrait Bar for all French armies */
export function liveArmyDockMarkup(
  armies: ArmyUnit[],
  selectedArmyId: string | null,
  engine: LiveTheaterEngine,
): string {
  const french = armies.filter(a => a.faction === 'france');
  return french
    .map(a => {
      const selected = a.id === selectedArmyId;
      const pct = Math.max(0, Math.min(100, Math.round((a.men / Math.max(1, a.maxMen)) * 100)));
      const locText =
        a.state === 'fighting'
          ? `⚔ ${engine.getNodeName(a.nodeId)}激战`
          : a.state === 'marching' && a.inField && a.freeTarget
            ? '➤ 野外急行军'
            : a.state === 'marching' && a.targetNodeId
              ? `➤ 赴${engine.getNodeName(a.targetNodeId)}`
              : a.state === 'marching'
                ? '➤ 野外急行军'
                : a.state === 'retreating'
                  ? `↩ 撤往${engine.getNodeName(a.targetNodeId ?? a.nodeId)}`
                  : a.inField
                    ? '⛺ 野外宿营'
                    : `📍 驻${engine.getNodeName(a.nodeId)}`;
      const directive: MarshalDirective = a.directive ?? (a.aiControlled ? 'advance' : 'manual');
      const modeTag = a.isPlayer
        ? '<span class="dock-badge main">主力</span>'
        : `<span class="dock-badge dir-${directive}">${MARSHAL_DIRECTIVE_LABEL[directive]}</span>`;
      return `
        <button type="button" class="hoi-general-card ${selected ? 'is-selected' : ''} state-${a.state}" data-army-id="${a.id}" data-focus-army="${a.id}">
          <span class="hoi-gen-portrait">
            <img src="./${a.portrait}" alt="${a.commander}">
            ${modeTag}
          </span>
          <span class="hoi-gen-meta">
            <span class="hoi-gen-name">${a.shortName}</span>
            <span class="hoi-gen-men">${Math.round(a.men).toLocaleString()} 人</span>
            <span class="hoi-gen-bar"><i style="width:${pct}%"></i></span>
            <span class="hoi-gen-loc">${locText}</span>
          </span>
        </button>
      `;
    })
    .join('');
}

/** Left Inspector Card when an army (friendly or enemy) is selected */
export function liveArmyInspectorMarkup(army: ArmyUnit, engine: LiveTheaterEngine): string {
  const isFr = army.faction === 'france';
  const menNow = Math.round(army.men);
  const pct = Math.max(0, Math.min(100, Math.round((army.men / Math.max(1, army.maxMen)) * 100)));
  const morale = Math.round(army.morale);
  const inf = Math.round(menNow * army.unitMix.infantry);
  const cav = Math.round(menNow * army.unitMix.cavalry);
  const art = Math.max(0, menNow - inf - cav);

  const factionBadge = SUB_FACTION_ARMY_BADGE[army.subFaction] ?? (isFr ? '法兰西帝国 · 我方' : '反法同盟 · 敌军');

  const locLine =
    army.state === 'fighting'
      ? `⚔ 正在 <b>${engine.getNodeName(army.nodeId)}</b> 激战中`
      : army.state === 'marching' && army.inField && army.freeTarget
        ? '➤ 正在欧陆原野自由急行军'
        : army.state === 'marching' && army.targetNodeId
          ? `➤ 正沿官道开赴 <b>${engine.getNodeName(army.targetNodeId)}</b>`
          : army.state === 'marching'
            ? '➤ 正在野外行军机动中'
            : army.state === 'retreating' && army.targetNodeId
              ? `↩ 正撤回 <b>${engine.getNodeName(army.targetNodeId)}</b> 重整`
              : army.inField
                ? '⛺ 正在野外原野宿营待命'
                : `📍 驻守于 <b>${engine.getNodeName(army.nodeId)}</b>（${ARMY_STATE_SHORT[army.state]}）`;

  const atFrenchTown =
    isFr &&
    !army.inField &&
    army.state === 'idle' &&
    engine.isArmyAtTown(army.id, army.nodeId) &&
    engine.owners[army.nodeId] === 'france';

  const currentDirective: MarshalDirective = army.directive ?? (army.aiControlled ? 'advance' : 'manual');
  const directivePanelHtml =
    isFr && !army.isPlayer
      ? `
        <div class="hoi-directive-section">
          <span class="hoi-section-label">元帅战区指令</span>
          <div class="hoi-directive-grid" role="group" aria-label="元帅指令">
            ${MARSHAL_DIRECTIVE_OPTIONS.map(
              opt => `
                <button type="button"
                  class="hoi-dir-btn dir-${opt.id} ${currentDirective === opt.id ? 'is-active' : ''}"
                  data-marshal-directive="${opt.id}"
                  data-directive-army="${army.id}"
                  title="${opt.title}">${opt.label}</button>
              `,
            ).join('')}
          </div>
        </div>
      `
      : '';

  const actionHtml = isFr
    ? army.state === 'fighting' && army.battleId
      ? `
        <button type="button" class="hoi-btn-battle" data-lt-intervene="${army.battleId}">⚔️ 亲临 3D 战场指挥</button>
        ${directivePanelHtml}
      `
      : `
        <div class="hoi-order-tip">👉 <b>点击欧陆任意陆地</b>自由行军 · <b>点击名城</b>进城征兵或攻城</div>
        ${directivePanelHtml}
        <div class="hoi-insp-actions">
          ${atFrenchTown ? `<button type="button" class="hoi-btn-march" data-inspect-town="${army.nodeId}">🏰 进入 ${engine.getNodeName(army.nodeId)} 征兵整编</button>` : ''}
          ${army.state === 'marching' ? `<button type="button" class="hoi-btn-sec" data-army-halt="${army.id}">⏹ 原地停军</button>` : ''}
          <button type="button" class="hoi-btn-sec" data-focus-army="${army.id}">🎯 定位部队</button>
        </div>
      `
    : `
      <div class="hoi-insp-actions">
        ${army.state === 'fighting' && army.battleId
          ? `<button type="button" class="hoi-btn-battle" data-battle-id="${army.battleId}">⚔️ 查看前线战局</button>`
          : `<button type="button" class="hoi-btn-attack" data-intercept-army="${army.id}">⚔️ 派主力迎击</button>`}
        <button type="button" class="hoi-btn-sec" data-focus-army="${army.id}">🎯 定位敌军</button>
      </div>
    `;

  return `
    <div class="hoi-insp-card faction-${army.faction} sub-${army.subFaction}">
      <header class="hoi-insp-head">
        <div class="hoi-insp-portrait">
          <img src="./${army.portrait}" alt="${army.commander}">
        </div>
        <div class="hoi-insp-title">
          <span class="hoi-insp-faction">${factionBadge}</span>
          <h3>${army.name}</h3>
          <p>${army.commander} · ${army.commanderTitle}</p>
        </div>
        <button type="button" class="hoi-insp-close" data-inspector-close="1" aria-label="关闭信息卡">✕</button>
      </header>

      <div class="hoi-insp-status state-${army.state}">${locLine}</div>

      <div class="hoi-insp-bars">
        <div class="hoi-stat-row">
          <span>兵力</span>
          <strong>${menNow.toLocaleString()} / ${army.maxMen.toLocaleString()}</strong>
        </div>
        <div class="hoi-bar-track"><i class="fill-men" style="width:${pct}%"></i></div>

        <div class="hoi-stat-row">
          <span>士气</span>
          <strong>${morale}%</strong>
        </div>
        <div class="hoi-bar-track"><i class="fill-morale" style="width:${morale}%"></i></div>
      </div>

      <div class="hoi-unit-mix" aria-label="军团兵种编成">
        <div><span>步兵</span><b>${inf}</b></div>
        <div><span>骑兵</span><b>${cav}</b></div>
        <div><span>火炮</span><b>${art}</b></div>
      </div>

      ${actionHtml}
    </div>
  `;
}

/** Left Inspector Card when a Town is inspected (Mount & Blade City Management) */
export function liveTownInspectorMarkup(
  node: CampaignNode,
  regionName: string,
  engine: LiveTheaterEngine,
  activeCommandArmyId: string | null,
): string {
  const cityState = engine.getCityState(node.id);
  const owner: TheaterFaction = cityState?.owner ?? engine.owners[node.id] ?? 'coalition';
  const subFaction: TheaterSubFaction =
    cityState?.subFaction ??
    engine.subOwners?.[node.id] ??
    (owner === 'france' ? 'france' : (node.initialSubFaction ?? 'britain'));
  const isFr = owner === 'france';
  const tier = resolveNodeTier(node);
  const tierLabel = CITY_TIER_LABEL[tier];

  const taxPerDay = Math.round(cityState?.taxPerDay ?? node.taxPerDay ?? 95);
  const mpPerDay = Math.round(cityState?.manpowerPerDay ?? node.manpowerPerDay ?? 125);
  const garrison = Math.round(cityState?.garrison ?? engine.garrisons?.[node.id] ?? node.baseGarrison ?? 420);
  const maxGarrison = Math.round(cityState?.maxGarrison ?? Math.max(garrison, Math.round((node.baseGarrison ?? 420) * 1.5)));

  const activeBattle = engine.getBattleAtNode(node.id);
  const armiesHere = engine.armies.filter(
    a => engine.isArmyAtTown(a.id, node.id) || (a.state === 'fighting' && a.nodeId === node.id),
  );
  const frenchHere = armiesHere.filter(
    a => a.faction === 'france' && a.state !== 'fighting' && a.state !== 'retreating',
  );
  const recipientArmy =
    (activeCommandArmyId ? frenchHere.find(a => a.id === activeCommandArmyId) : undefined) ??
    frenchHere.find(a => a.isPlayer) ??
    frenchHere[0] ??
    null;

  const activeArmy = activeCommandArmyId ? engine.getArmy(activeCommandArmyId) : engine.getPlayerArmy();
  const canOrder =
    activeArmy &&
    activeArmy.faction === 'france' &&
    activeArmy.state !== 'fighting' &&
    activeArmy.state !== 'retreating';
  const preview = canOrder ? engine.previewRoute(activeArmy!.id, node.id) : null;

  const garrisonHtml = armiesHere.length
    ? armiesHere
        .map(
          a => `
          <button type="button" class="hoi-mini-unit faction-${a.faction} sub-${a.subFaction}" data-army-id="${a.id}">
            <img src="./${a.portrait}" alt="${a.commander}">
            <span><b>${a.shortName}</b><small>${Math.round(a.men).toLocaleString()}人 · ${ARMY_STATE_SHORT[a.state]}</small></span>
          </button>
        `,
        )
        .join('')
    : `<div class="hoi-mini-empty">仅有${SUB_FACTION_NAME[subFaction]}城防守备队（${garrison.toLocaleString()} 人）</div>`;

  const recruitHtml =
    isFr && !activeBattle
      ? `
        <div class="mb-recruit-box" aria-label="名城征兵与整编">
          <div class="mb-recruit-head">
            <span class="hoi-section-label">骑砍名城征兵与整编</span>
          </div>
          ${
            recipientArmy
              ? `<div class="mb-recruit-note">🎖 城内整编军团：<b>${recipientArmy.shortName}</b>（${Math.round(recipientArmy.men).toLocaleString()} / ${recipientArmy.maxMen.toLocaleString()}）</div>`
              : `
                <div class="mb-recruit-note is-empty">
                  <span>城内暂无野战军团，可先增派城防或调主力入城</span>
                  <button type="button" class="mb-summon-btn" data-dispatch-node="${node.id}">➤ 调主力入城整编</button>
                </div>
              `
          }
          <div class="mb-recruit-grid">
            ${RECRUIT_OPTIONS.map(opt => {
              const lackRes = engine.treasury < opt.gold || engine.manpower < opt.manpower;
              const lackArmy = opt.needsArmy && !recipientArmy;
              const fullGarrison = opt.kind === 'garrison' && garrison >= maxGarrison;
              const disabled = lackRes || lackArmy || fullGarrison;
              const reasonHint = fullGarrison
                ? '城防已达上限'
                : lackArmy
                  ? '需先将我方军团调入城内'
                  : lackRes
                    ? '国库或兵源不足'
                    : `${opt.gold}金 · ${opt.manpower}人`;
              return `
                <button type="button"
                  class="mb-recruit-btn ${opt.wide ? 'is-wide' : ''} ${disabled ? 'is-disabled' : ''}"
                  data-recruit-node="${node.id}"
                  data-recruit-kind="${opt.kind}"
                  aria-disabled="${disabled ? 'true' : 'false'}"
                  title="${reasonHint}">
                  <strong>${opt.label}</strong>
                  <small>${opt.gold}金 · ${opt.manpower}人</small>
                </button>
              `;
            }).join('')}
          </div>
        </div>
      `
      : '';

  const actionsHtml = activeBattle
    ? `
      <div class="hoi-insp-actions">
        <button type="button" class="hoi-btn-battle" data-lt-intervene="${activeBattle.id}">⚔️ 亲临 3D 攻城战场</button>
        <button type="button" class="hoi-btn-sec" data-node-info="${node.id}">📜 历史简报</button>
      </div>
    `
    : isFr
      ? `
        <div class="hoi-insp-actions">
          ${preview && !recipientArmy ? `<button type="button" class="hoi-btn-march" data-dispatch-node="${node.id}">🛡 调兵入城协防（${preview.etaHours.toFixed(1)}h）</button>` : ''}
          <button type="button" class="hoi-btn-sec" data-node-info="${node.id}">📜 历史简报</button>
        </div>
      `
      : `
        <div class="hoi-insp-actions">
          <button type="button" class="hoi-btn-attack" data-dispatch-node="${node.id}">⚔️ 率军攻城${preview ? `（${preview.etaHours.toFixed(1)}h）` : ''}</button>
          <button type="button" class="hoi-btn-sec" data-node-info="${node.id}">📜 历史简报</button>
        </div>
      `;

  return `
    <div class="hoi-insp-card town-card owner-${owner} sub-${subFaction} tier-${tier}">
      <header class="hoi-insp-head">
        <div class="hoi-insp-portrait town-thumb">
          <img src="./${node.vignette}" alt="${node.name}">
        </div>
        <div class="hoi-insp-title">
          <span class="hoi-insp-faction">
            <i class="hoi-tier-badge tier-${tier}">${tierLabel}</i>
            ${SUB_FACTION_NAME[subFaction]}
          </span>
          <h3>${node.name}</h3>
          <p>${regionName}</p>
        </div>
        <button type="button" class="hoi-insp-close" data-inspector-close="1" aria-label="关闭城镇卡">✕</button>
      </header>

      <div class="mb-city-pills" aria-label="城市日产与城防">
        <span class="mb-pill gold" title="每日税收 +${taxPerDay} 金法郎">💰 +${taxPerDay}/日</span>
        <span class="mb-pill manpower" title="每日兵源 +${mpPerDay}">👥 +${mpPerDay}/日</span>
        <span class="mb-pill garrison" title="当前城防兵力 ${garrison} / 上限 ${maxGarrison}">🛡 ${garrison}/${maxGarrison}</span>
      </div>

      <div class="hoi-town-garrison">
        <span class="hoi-section-label">当前驻军 / 参战部队</span>
        <div class="hoi-mini-list">${garrisonHtml}</div>
      </div>

      ${recruitHtml}
      ${actionsHtml}
    </div>
  `;
}

export function liveBattleBubbleMarkup(battle: LiveBattle, townName: string): string {
  const prog = Math.max(0, Math.min(100, Math.round(battle.progress)));
  return `
    <span class="lt-bubble-ring" style="--battle-prog:${prog}%">
      <span class="lt-bubble-core">⚔</span>
    </span>
    <span class="lt-bubble-meta">
      <span class="lt-bubble-men">
        <b class="fr">${formatMenCompact(battle.frMen)}</b>
        <small>vs</small>
        <b class="co">${formatMenCompact(battle.coMen)}</b>
      </span>
      <span class="lt-bubble-cta">${townName}激战 · 点我手操</span>
    </span>
  `;
}

export function liveTelegraphListMarkup(telegraphs: TheaterTelegraph[]): string {
  if (!telegraphs.length) {
    return '<div class="lt-telegraph-empty">前线暂无新战报</div>';
  }
  return telegraphs
    .slice(0, 20)
    .map(
      t => `
        <button type="button" class="lt-telegraph-item kind-${t.kind}" data-telegraph-node="${t.nodeId}">
          <span class="lt-tg-time">${t.timeLabel}</span>
          <span class="lt-tg-text">${t.text}</span>
        </button>
      `,
    )
    .join('');
}

export function liveBattleModalMarkup(battle: LiveBattle, engine: LiveTheaterEngine): string {
  const townName = engine.getNodeName(battle.nodeId);
  const prog = Math.max(0, Math.min(100, Math.round(battle.progress)));
  const clock = formatTheaterClock(engine.elapsedHours);
  const durationH = Math.max(0.1, engine.elapsedHours - battle.startedHour).toFixed(1);
  const frArmies = battle.frArmies
    .map(id => engine.getArmy(id))
    .filter((a): a is ArmyUnit => !!a);
  const coArmies = battle.coArmies
    .map(id => engine.getArmy(id))
    .filter((a): a is ArmyUnit => !!a);

  const advantageText =
    prog >= 58 ? `法军占优 (${prog}%)` : prog <= 42 ? `联军占优 (${100 - prog}%)` : `僵持拉锯 (${prog}%)`;

  const renderArmyRow = (a: ArmyUnit) => `
    <li class="lt-modal-unit ${a.isPlayer ? 'is-player' : ''}">
      <img class="lt-mu-avatar" src="./${a.portrait}" alt="${a.commander}">
      <div class="lt-mu-body">
        <div class="lt-mu-head">
          <strong>${a.isPlayer ? '★ ' : ''}${a.name}</strong>
          <span>${Math.round(a.men).toLocaleString()} 人</span>
        </div>
        <div class="lt-mu-sub">
          <span>${a.commander}</span>
          <span>士气 ${Math.round(a.morale)}%</span>
        </div>
      </div>
    </li>
  `;

  const frListHtml =
    frArmies.map(renderArmyRow).join('') +
    (battle.frGarrison > 5
      ? `<li class="lt-modal-unit garrison"><div class="lt-mu-body"><div class="lt-mu-head"><strong>${townName}法军守备队</strong><span>${Math.round(battle.frGarrison)} 人</span></div><div class="lt-mu-sub"><span>城防营</span><span>依托工事</span></div></div></li>`
      : '');
  const coListHtml =
    coArmies.map(renderArmyRow).join('') +
    (battle.coGarrison > 5
      ? `<li class="lt-modal-unit garrison"><div class="lt-mu-body"><div class="lt-mu-head"><strong>${townName}联军守备队</strong><span>${Math.round(battle.coGarrison)} 人</span></div><div class="lt-mu-sub"><span>要塞驻军</span><span>依托工事</span></div></div></li>`
      : '');

  return `
    <div class="live-battle-modal-card">
      <header class="lt-modal-head">
        <div>
          <span class="lt-modal-latin">ORDRE D’INTERVENTION · ${clock.clockText}</span>
          <h2>${townName}${battle.isRoadClash ? '官道遭遇战' : '前线会战'} · 介入令</h2>
        </div>
        <button type="button" class="lt-modal-close" data-lt-modal-close aria-label="关闭介入令">✕</button>
      </header>

      <div class="lt-modal-gauge">
        <div class="lt-gauge-labels">
          <span class="fr">法兰西 · ${Math.round(battle.frMen).toLocaleString()} 人 <small>(伤亡 ${Math.round(battle.frLosses)})</small></span>
          <span class="mid">${advantageText} · 激战 ${durationH} 小时</span>
          <span class="co"><small>(伤亡 ${Math.round(battle.coLosses)})</small> ${Math.round(battle.coMen).toLocaleString()} 人 · 反法同盟</span>
        </div>
        <div class="lt-gauge-track">
          <div class="lt-gauge-fr" style="width:${prog}%"></div>
          <div class="lt-gauge-co" style="width:${100 - prog}%"></div>
        </div>
      </div>

      <div class="lt-modal-columns">
        <section class="lt-modal-col fr">
          <h3>法兰西帝国参战部队</h3>
          <ul>${frListHtml || '<li class="lt-modal-empty">无野战主力</li>'}</ul>
        </section>
        <section class="lt-modal-col co">
          <h3>反法同盟参战部队</h3>
          <ul>${coListHtml || '<li class="lt-modal-empty">无野战主力</li>'}</ul>
        </section>
      </div>

      <p class="lt-modal-note">
        授权前线将领可继续在大地图实时推演；点击「亲临前线」将带当前兵力进入 3D 战场亲自指挥，胜负立即推进战略战线！
      </p>

      <footer class="lt-modal-actions">
        <button type="button" class="lt-btn-auto" data-lt-modal-close>📜 继续大地图自动推演</button>
        <button type="button" class="lt-btn-command" data-lt-intervene="${battle.id}">⚔️ 亲临前线 · 3D 实时指挥</button>
      </footer>
    </div>
  `;
}

export interface LiveOutcomeStats {
  elapsedHours: number;
  totalTowns: number;
  battleCount: number;
  remainingFrenchMen: number;
  goldEagles: number;
  totalStars: number;
}

function imperialOutcomeCrestSvg(isWin: boolean): string {
  const medallionFill = isWin ? '#1E3F6B' : '#6F211D';
  const brassMain = isWin ? '#C9A44C' : '#9E825E';
  const brassDeep = isWin ? '#7A591F' : '#5B452F';
  const brassLight = isWin ? '#F0D992' : '#CBB38E';
  return `
    <svg viewBox="0 0 148 78" aria-hidden="true" focusable="false">
      <g fill="none" stroke="${brassMain}" stroke-width="1.8" stroke-linecap="round">
        <path d="M48 62 C28 56 16 42 18 22 C19 16 23 11 29 8"/>
        <path d="M100 62 C120 56 132 42 130 22 C129 16 125 11 119 8"/>
      </g>
      <circle cx="74" cy="36" r="25" fill="${medallionFill}" stroke="${brassMain}" stroke-width="2.2"/>
      <circle cx="74" cy="36" r="21.5" fill="none" stroke="${brassLight}" stroke-width="0.7" stroke-dasharray="2 2" opacity="0.75"/>
      <path d="M66 11 L69 6 L74 9 L79 6 L82 11 Z" fill="${brassLight}" stroke="${brassDeep}" stroke-width="0.8"/>
      <path d="M74 19 C71 19 69 21 69 24 L67 27 C61 23 54 22 49 25 C53 28 55 31 54 34 C59 33 63 34 66 36 L68 41 L64 47 L74 44 L84 47 L80 41 L82 36 C85 34 89 33 94 34 C93 31 95 28 99 25 C94 22 87 23 81 27 L79 24 C79 21 77 19 74 19 Z"
        fill="${brassLight}" stroke="${brassDeep}" stroke-width="1"/>
      <path d="M46 61 L102 61 L97 72 L51 72 Z" fill="${medallionFill}" stroke="${brassMain}" stroke-width="1.4"/>
      <text x="74" y="69.5" text-anchor="middle" fill="${brassLight}" font-size="8.5" font-weight="700" letter-spacing="2.4" font-family="serif">1815</text>
    </svg>
  `;
}

export function liveOutcomeBannerMarkup(
  outcome: TheaterOutcome,
  frTowns: number,
  coTowns: number,
  clockText: string,
  stats?: LiveOutcomeStats,
): string {
  const isWin = outcome === 'france_victory';
  const totalTowns = stats?.totalTowns ?? Math.max(frTowns + coTowns, 20);
  const elapsedHours = Math.max(0, stats?.elapsedHours ?? 0);
  const daysText = elapsedHours >= 24
    ? `${(elapsedHours / 24).toFixed(1)} 天`
    : `${Math.max(1, Math.round(elapsedHours))} 小时`;
  const battleCount = stats?.battleCount ?? 0;
  const remainingMen = Math.max(0, Math.round(stats?.remainingFrenchMen ?? 0));
  const goldEagles = stats?.goldEagles ?? 0;
  const totalStars = stats?.totalStars ?? 0;

  return `
    <div class="live-outcome-card ${isWin ? 'victory' : 'defeat'}">
      <div class="lt-outcome-crest">${imperialOutcomeCrestSvg(isWin)}</div>
      <span class="lt-outcome-latin">${isWin ? 'VICTOIRE IMPÉRIALE · GRANDE CAMPAGNE D’EUROPE 1815' : 'DÉBÂCLE DE L’EMPIRE · EUROPE 1815'}</span>
      <h2>${isWin ? '帝国雄鹰主宰欧陆！' : '法兰西战线崩盘'}</h2>
      <p class="lt-outcome-desc">
        ${isWin
          ? `截至 ${clockText}，法兰西帝国已掌控全欧 ${frTowns} / ${totalTowns} 座战略名城（联军仅余 ${coTowns} 座），反法同盟的欧陆霸权彻底倾覆！`
          : `截至 ${clockText}，反法同盟已攻陷法兰西核心战线（我方仅余 ${frTowns} / ${totalTowns} 座名城），帝国大战略暂告失利。重整旗鼓，再战 1815 欧陆！`}
      </p>

      <div class="lt-outcome-stats" aria-label="欧陆战局战绩总览">
        <div class="lt-outcome-stat"><span>历时</span><strong>${daysText}</strong></div>
        <div class="lt-outcome-stat"><span>控制名城</span><strong>${frTowns} / ${totalTowns}</strong></div>
        <div class="lt-outcome-stat"><span>累计激战</span><strong>${battleCount} 场</strong></div>
        <div class="lt-outcome-stat"><span>帝国剩余兵力</span><strong>${remainingMen.toLocaleString()} 人</strong></div>
      </div>

      <div class="lt-outcome-medals">
        <span>帝国金鹰勋章：<strong>🦅 × ${goldEagles}</strong></span>
        <span class="lt-medal-sep" aria-hidden="true">|</span>
        <span>累计星数：<strong>★ ${totalStars}</strong></span>
      </div>

      <div class="lt-outcome-actions">
        <button type="button" class="lt-btn-auto" id="lt-outcome-continue">继续自由推演</button>
        <button type="button" class="lt-btn-command" id="lt-outcome-restart">重新开始 1815 欧陆战局</button>
      </div>
    </div>
  `;
}
