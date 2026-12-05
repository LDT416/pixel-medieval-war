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
  type TheaterFaction,
  type TheaterOutcome,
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
  button.textContent = mode === '3d' ? '切换 2D 铜版图' : '切换 3D 沙盘';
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
              <strong>出征 · 第一章比利时战役</strong>
              <small>${conqueredCount > 0 ? `继续北伐 · 已克复 ${conqueredCount}/${totalNodes} 处要地` : '一八一五年六月 · 自沙勒罗瓦直取布鲁塞尔'}</small>
            </span>
            <span class="slip-tag">主线</span>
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

export function liveTheaterChromeMarkup(): string {
  return `
    <div class="live-clock-bar" id="lt-clock-bar" hidden aria-label="实时大战略时钟与战线态势">
      <div class="lt-clock-readout">
        <span class="lt-clock-dot" id="lt-clock-dot" aria-hidden="true"></span>
        <strong class="lt-clock-full" id="lt-clock-text">1815年6月15日 · 06:00</strong>
        <strong class="lt-clock-short" id="lt-clock-text-short">6/15 06:00</strong>
      </div>
      <div class="lt-front-ratio" title="比利时战区城镇实时归属比">
        <span class="lt-ratio-fr" id="lt-ratio-fr">法 2</span>
        <div class="lt-ratio-track"><i class="lt-ratio-fill" id="lt-ratio-fill" style="width:25%"></i></div>
        <span class="lt-ratio-co" id="lt-ratio-co">6 联</span>
        <span class="lt-ratio-compact" id="lt-ratio-compact">法2:6联</span>
      </div>
      <div class="lt-speed-group" role="group" aria-label="时间流速控制（空格暂停/继续）">
        <button type="button" class="lt-speed-btn" data-lt-speed="0" title="暂停推演 (Space)">⏸</button>
        <button type="button" class="lt-speed-btn active" data-lt-speed="1" title="1倍实时流速">1×</button>
        <button type="button" class="lt-speed-btn" data-lt-speed="2" title="2倍速推进">2×</button>
        <button type="button" class="lt-speed-btn" data-lt-speed="4" title="4倍速疾行">4×</button>
      </div>
      <button type="button" class="lt-reset-btn" id="lt-reset-theater" title="重置实时比利时战区推演" aria-label="重置战局"><span class="btn-full">重置战局</span><span class="btn-short" aria-hidden="true">↺</span></button>
    </div>

    <div class="live-order-banner" id="lt-order-banner" hidden>
      <span class="lt-order-emblem" aria-hidden="true">🦅</span>
      <span class="lt-order-text" id="lt-order-text">已选中帝国北方军团主力：点击地图任意城镇或战区气泡即可调兵出击！</span>
      <button type="button" class="lt-order-subbtn" id="lt-focus-player" title="定位帝国北方军团主力">定位主力</button>
      <button type="button" class="lt-order-subbtn" id="lt-deselect-player" title="取消选中后点击城镇可查看战役简报">查看模式</button>
    </div>

    <aside class="live-telegraph-panel" id="lt-telegraph-panel" hidden aria-label="实时战地电报卷轴">
      <header class="lt-telegraph-head">
        <div class="lt-telegraph-title">
          <strong>战地电报</strong>
          <span class="lt-telegraph-count" id="lt-telegraph-count">1</span>
        </div>
        <button type="button" class="lt-telegraph-toggle" id="lt-telegraph-toggle" aria-expanded="true">收起</button>
      </header>
      <div class="lt-telegraph-body" id="lt-telegraph-list"></div>
    </aside>

    <div class="live-battle-modal-backdrop" id="lt-battle-modal" hidden role="dialog" aria-modal="true" aria-label="前线实时战局介入令"></div>
    <div class="live-outcome-backdrop" id="lt-outcome-banner" hidden role="dialog" aria-modal="true" aria-label="战区决战结局"></div>
  `;
}

const ARMY_STATE_LABEL: Record<ArmyUnit['state'], string> = {
  idle: '待命',
  marching: '行军',
  fighting: '激战',
  retreating: '撤退',
};

export function liveArmyTagMarkup(army: ArmyUnit, selected: boolean): string {
  const pct = Math.max(0, Math.min(100, Math.round((army.men / Math.max(1, army.maxMen)) * 100)));
  const crest = army.isPlayer
    ? '🦅'
    : army.subFaction === 'france'
      ? '⚜'
      : army.subFaction === 'prussia'
        ? '✚'
        : '♛';
  const stateLabel = army.isPlayer && selected && army.state === 'idle' ? '已选中' : ARMY_STATE_LABEL[army.state];
  return `
    <span class="lt-army-crest" aria-hidden="true">${crest}</span>
    <span class="lt-army-info">
      <span class="lt-army-top">
        <b>${army.shortName}</b>
        <em>${Math.round(army.men).toLocaleString()}</em>
      </span>
      <span class="lt-army-bar"><i style="width:${pct}%"></i></span>
    </span>
    <span class="lt-army-state state-${army.state}">${stateLabel}</span>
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
      <span class="lt-bubble-cta">${townName} · 激战中 · 点击介入</span>
    </span>
  `;
}

export function liveTelegraphListMarkup(telegraphs: TheaterTelegraph[]): string {
  if (!telegraphs.length) {
    return '<div class="lt-telegraph-empty">前线暂无新战报</div>';
  }
  return telegraphs
    .slice(0, 24)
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
      <div class="lt-mu-head">
        <strong>${a.isPlayer ? '🦅 ' : ''}${a.name}</strong>
        <span>${Math.round(a.men).toLocaleString()} 人</span>
      </div>
      <div class="lt-mu-sub">
        <span>${a.commander}</span>
        <span>士气 ${Math.round(a.morale)}%</span>
      </div>
    </li>
  `;

  const frListHtml =
    frArmies.map(renderArmyRow).join('') +
    (battle.frGarrison > 5
      ? `<li class="lt-modal-unit garrison"><div class="lt-mu-head"><strong>${townName}法军守备队</strong><span>${Math.round(battle.frGarrison)} 人</span></div><div class="lt-mu-sub"><span>城防营</span><span>依托工事</span></div></li>`
      : '');
  const coListHtml =
    coArmies.map(renderArmyRow).join('') +
    (battle.coGarrison > 5
      ? `<li class="lt-modal-unit garrison"><div class="lt-mu-head"><strong>${townName}联军守备队</strong><span>${Math.round(battle.coGarrison)} 人</span></div><div class="lt-mu-sub"><span>要塞驻军</span><span>依托工事</span></div></li>`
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
        若您不亲自介入，双方前线将领将继续实时交火直至决出胜负并动态改写城池归属；若您亲临前线，将以当前实时兵力进入 3D 战场手操指挥，战果将立即回写欧陆大战略沙盘！
      </p>

      <footer class="lt-modal-actions">
        <button type="button" class="lt-btn-auto" data-lt-modal-close>📜 授权前线将领 · 继续自动推演</button>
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
      <!-- 月桂枝左右环抱 -->
      <g fill="none" stroke="${brassMain}" stroke-width="1.8" stroke-linecap="round">
        <path d="M48 62 C28 56 16 42 18 22 C19 16 23 11 29 8"/>
        <path d="M100 62 C120 56 132 42 130 22 C129 16 125 11 119 8"/>
      </g>
      <g fill="${brassMain}" stroke="${brassDeep}" stroke-width="0.65">
        <ellipse cx="22" cy="48" rx="5.5" ry="2.4" transform="rotate(-34 22 48)"/>
        <ellipse cx="17" cy="37" rx="5.6" ry="2.4" transform="rotate(-12 17 37)"/>
        <ellipse cx="18" cy="25" rx="5.4" ry="2.3" transform="rotate(14 18 25)"/>
        <ellipse cx="24" cy="14" rx="5.0" ry="2.2" transform="rotate(36 24 14)"/>
        <ellipse cx="32" cy="54" rx="5.2" ry="2.3" transform="rotate(-52 32 54)"/>
        <ellipse cx="126" cy="48" rx="5.5" ry="2.4" transform="rotate(34 126 48)"/>
        <ellipse cx="131" cy="37" rx="5.6" ry="2.4" transform="rotate(12 131 37)"/>
        <ellipse cx="130" cy="25" rx="5.4" ry="2.3" transform="rotate(-14 130 25)"/>
        <ellipse cx="124" cy="14" rx="5.0" ry="2.2" transform="rotate(-36 124 14)"/>
        <ellipse cx="116" cy="54" rx="5.2" ry="2.3" transform="rotate(52 116 54)"/>
      </g>
      <!-- 中央铜章底盘 -->
      <circle cx="74" cy="36" r="25" fill="${medallionFill}" stroke="${brassMain}" stroke-width="2.2"/>
      <circle cx="74" cy="36" r="21.5" fill="none" stroke="${brassLight}" stroke-width="0.7" stroke-dasharray="2 2" opacity="0.75"/>
      <!-- 帝国皇冠微徽 -->
      <path d="M66 11 L69 6 L74 9 L79 6 L82 11 Z" fill="${brassLight}" stroke="${brassDeep}" stroke-width="0.8"/>
      <!-- 1815 法兰西帝国展翅金鹰 -->
      <path d="M74 19 C71 19 69 21 69 24 L67 27 C61 23 54 22 49 25 C53 28 55 31 54 34 C59 33 63 34 66 36 L68 41 L64 47 L74 44 L84 47 L80 41 L82 36 C85 34 89 33 94 34 C93 31 95 28 99 25 C94 22 87 23 81 27 L79 24 C79 21 77 19 74 19 Z"
        fill="${brassLight}" stroke="${brassDeep}" stroke-width="1"/>
      <!-- 鹰爪下雷霆束棒 -->
      <path d="M56 49 L92 49" stroke="${brassMain}" stroke-width="2.2" stroke-linecap="round"/>
      <path d="M52 47 L57 49 L52 51 M96 47 L91 49 L96 51" fill="none" stroke="${brassLight}" stroke-width="1.2"/>
      <!-- 下方 1815 勋带 -->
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
  const totalTowns = stats?.totalTowns ?? Math.max(frTowns + coTowns, 8);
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
      <span class="lt-outcome-latin">${isWin ? 'VICTOIRE IMPÉRIALE · CAMPAGNE DE BELGIQUE' : 'DÉBÂCLE DE LA FRONTIÈRE · 1815'}</span>
      <h2>${isWin ? '帝国雄鹰横扫比利时！' : '北方桥头堡全面失守'}</h2>
      <p class="lt-outcome-desc">
        ${isWin
          ? `截至 ${clockText}，法兰西帝国已掌控 ${frTowns} 处战略重镇（联军仅余 ${coTowns} 处），威灵顿与布吕歇尔联军全面崩溃，布鲁塞尔与低地大道已向帝国洞开！`
          : `截至 ${clockText}，英普联军已攻陷全部法军前线桥头堡，比利时战局暂告失利。重整旗鼓，再战百日王朝！`}
      </p>

      <div class="lt-outcome-stats" aria-label="比利时战局战绩总览">
        <div class="lt-outcome-stat">
          <span>历时天数</span>
          <strong>${daysText}</strong>
        </div>
        <div class="lt-outcome-stat">
          <span>控制重镇</span>
          <strong>${frTowns} / ${totalTowns}</strong>
        </div>
        <div class="lt-outcome-stat">
          <span>累计激战</span>
          <strong>${battleCount} 场</strong>
        </div>
        <div class="lt-outcome-stat">
          <span>帝国剩余兵力</span>
          <strong>${remainingMen.toLocaleString()} 人</strong>
        </div>
      </div>

      <div class="lt-outcome-medals">
        <span>已获帝国金鹰勋章：<strong>🦅 × ${goldEagles}</strong></span>
        <span class="lt-medal-sep" aria-hidden="true">|</span>
        <span>战役累计星数：<strong>★ ${totalStars}</strong></span>
      </div>

      <blockquote class="lt-outcome-epilogue">
        ${isWin
          ? '“一八一五年六月，帝国鹰旗再一次高悬于布鲁塞尔尖塔之上。自桑布尔河渡口至滑铁卢高地，大军团以疾风骤雨之势击碎反法同盟的铁壁——百日王朝的荣光，就此重燃于欧陆大地。”'
          : '“桑布尔河畔的硝烟尚未散尽，联军的赤蓝战旗已逼近北方门户。然大军团的铁血威仪犹在，重整旗鼓、再砺十二磅铜炮，欧陆棋局仍待来日重定。”'}
      </blockquote>

      <div class="lt-outcome-actions">
        <button type="button" class="lt-btn-auto" id="lt-outcome-continue">继续自由推演</button>
        <button type="button" class="lt-btn-command" id="lt-outcome-restart">重新开始 1815 战局</button>
      </div>
    </div>
  `;
}

