import { KIND_LABEL, type ChapterData, type CampaignNode, type NodeStatus, type CampaignProgress } from './campaignState';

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
  return `
      <div class="campaign-topbar">
        <div class="campaign-chapter-plaque">
          <span class="plaque-fr">${chapter.titleFr}</span>
          <strong>${chapter.title}</strong>
          <span class="plaque-progress" id="cm-progress-text">已克复 0 / ${chapter.nodes.length}</span>
        </div>
        <div class="campaign-top-actions">
          <button type="button" class="chrome-slip-btn" id="cm-focus-ch1">比利时战区</button>
          <button type="button" class="chrome-slip-btn" id="cm-view-eu">欧洲全图</button>
          <button type="button" class="chrome-slip-btn" id="cm-top-reset">重置战役</button>
          <button type="button" class="chrome-slip-btn primary" id="cm-back-menu">统帅部菜单</button>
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

export function campaignHoverMarkup(node: CampaignNode, status: NodeStatus): string {
    const statusText: Record<NodeStatus, string> = {
      locked: '尚未打通前置道路',
      available: '可率军进攻',
      conquered: '已归法兰西帝国',
      failed: '前次受挫 · 可再次进攻',
    };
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
        <div class="hover-meta">敌军：${node.enemyLabel} · 兵力 ${node.scenario.scale}</div>
        <div class="hover-status status-${status}">${statusText[status]}</div>
      </div>
    `;
}

