/// <reference path="./d3-geo-projection.d.ts" />
import { geoBonne } from 'd3-geo-projection';
import type { GeoProjection } from 'd3-geo';
import { BriefingDossier } from './briefingDossier';
import { triggerEldritchAwakenTease } from './eldritchTease';
import type { LoadingProgress } from '../ui/loadingProgress';
import {
  getNodeStatus,
  KIND_LABEL,
  loadProgress,
  parseCampaignUrlParams,
  recordCampaignBattle,
  resetProgress,
  type BordersGeoJSON,
  type CampaignNode,
  type CampaignProgress,
  type CampaignRoad,
  type CampaignUrlParams,
  type CampaignVictoryDelta,
  type ChapterData,
  type NodeStatus,
  type ProjectionSpec,
} from './campaignState';

export interface CampaignMapCallbacks {
  onStartCampaignBattle: (node: CampaignNode) => void;
  onOpenCustomCommand: () => void;
  onOpenSandbox: () => void;
  onOpenSpectator: () => void;
  onStartEldritch: () => void;
  onOpenSettings: () => void;
  onResumeBattle?: () => void;
  onReplayLast?: () => void;
}

interface CameraState {
  /** World map center X in 4096x2560 map coordinates */
  cx: number;
  /** World map center Y in 4096x2560 map coordinates */
  cy: number;
  /** Zoom multiplier relative to fit-cover scale (1.0 .. 4.0) */
  zoom: number;
}

interface CameraTween {
  from: CameraState;
  to: CameraState;
  start: number;
  duration: number;
  onComplete?: () => void;
}

interface VictoryAnimState {
  nodeId: string;
  regionId: string;
  originPx: [number, number];
  roads: CampaignRoad[];
  unlockedNodes: string[];
  startTime: number;
}

const NODE_ICON_FILE: Record<CampaignNode['kind'], string> = {
  battle: './campaign/art/node_battle.webp',
  siege: './campaign/art/node_siege.webp',
  city: './campaign/art/node_city.webp',
  crossing: './campaign/art/node_crossing.webp',
  capital: './campaign/art/node_capital.webp',
};

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${src}`));
    img.src = src;
  });
}

function easeOutCubic(t: number): number {
  const u = 1 - Math.max(0, Math.min(1, t));
  return 1 - u * u * u;
}

function easeInOutCubic(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export class CampaignMapScreen {
  private root: HTMLElement;
  private viewport: HTMLElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private overlayLayer: HTMLElement;
  private menuLayer: HTMLElement;
  private chromeLayer: HTMLElement;
  private hoverCard: HTMLElement;
  private scaleLabelEl!: HTMLElement;
  private progressCounterEl!: HTMLElement;
  private dossier: BriefingDossier;

  private spec!: ProjectionSpec;
  private projection!: GeoProjection;
  private borders!: BordersGeoJSON;
  private chapter!: ChapterData;
  private progress!: CampaignProgress;
  private urlParams: CampaignUrlParams;

  private imgs: Record<string, HTMLImageElement | null> = {};
  private ch1DetailLoading = false;
  private washCanvas: HTMLCanvasElement;
  private washCtx: CanvasRenderingContext2D;
  private compositeCanvas: HTMLCanvasElement;
  private compositeCtx: CanvasRenderingContext2D;
  private revealTempCanvas: HTMLCanvasElement;
  private revealTempCtx: CanvasRenderingContext2D;
  private washDirty = true;
  private compositeDirty = true;

  private cam: CameraState = { cx: 2048, cy: 1280, zoom: 1.0 };
  private tween: CameraTween | null = null;
  private introActive = false;
  private menuVisible = true;
  private visible = false;
  private ready = false;
  private rafId = 0;

  private dragging = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragCamX = 0;
  private dragCamY = 0;
  private pointers = new Map<number, { x: number; y: number }>();
  private pinchStartDist = 0;
  private pinchStartZoom = 1;

  private hoveredNodeId: string | null = null;
  private lockedHoverFromUrl = false;
  private stampingNodeId: string | null = null;
  private victoryAnim: VictoryAnimState | null = null;

  private nodeEls = new Map<string, HTMLButtonElement>();
  private labelEls: { el: HTMLElement; x: number; y: number; minZoom: number; maxZoom: number }[] = [];
  private nodePx = new Map<string, [number, number]>();
  private roadPx: { road: CampaignRoad; pts: [number, number][]; len: number }[] = [];

  private viewW = window.innerWidth;
  private viewH = window.innerHeight;
  private dpr = Math.min(window.devicePixelRatio || 1, 2);
  private resizeObserver: ResizeObserver;

  constructor(private cb: CampaignMapCallbacks) {
    this.urlParams = parseCampaignUrlParams();

    this.root = document.createElement('section');
    this.root.id = 'campaign-screen';
    this.root.className = 'campaign-screen';
    this.root.hidden = true;
    this.root.setAttribute('aria-label', '1815 欧洲战略作战地图');

    this.viewport = document.createElement('div');
    this.viewport.className = 'campaign-viewport';

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'campaign-canvas';
    this.ctx = this.canvas.getContext('2d')!;

    this.overlayLayer = document.createElement('div');
    this.overlayLayer.className = 'campaign-overlay-layer';

    this.hoverCard = document.createElement('div');
    this.hoverCard.className = 'campaign-hover-card';
    this.hoverCard.hidden = true;

    this.menuLayer = document.createElement('div');
    this.menuLayer.className = 'campaign-menu-layer';

    this.chromeLayer = document.createElement('div');
    this.chromeLayer.className = 'campaign-chrome-layer';

    this.viewport.append(this.canvas, this.overlayLayer, this.hoverCard);
    this.root.append(this.viewport, this.chromeLayer, this.menuLayer);

    // Desk walnut frame overlay (9-slice / stretched border frame)
    const deskFrame = document.createElement('div');
    deskFrame.className = 'campaign-desk-frame';
    deskFrame.setAttribute('aria-hidden', 'true');
    this.root.append(deskFrame);

    this.dossier = new BriefingDossier(this.root, {
      onLaunch: node => this.triggerNodeLaunch(node),
      onClose: () => {
        this.renderChromeState();
      },
    });

    document.body.append(this.root);

    // Offscreen wash & pre-composited static Europe map at 2048x1280 for <=8ms 60fps panning
    this.washCanvas = document.createElement('canvas');
    this.washCanvas.width = 2048;
    this.washCanvas.height = 1280;
    this.washCtx = this.washCanvas.getContext('2d')!;

    this.compositeCanvas = document.createElement('canvas');
    this.compositeCanvas.width = 2048;
    this.compositeCanvas.height = 1280;
    this.compositeCtx = this.compositeCanvas.getContext('2d')!;

    this.revealTempCanvas = document.createElement('canvas');
    this.revealTempCanvas.width = 1024;
    this.revealTempCanvas.height = 640;
    this.revealTempCtx = this.revealTempCanvas.getContext('2d')!;

    this.bindInteractions();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.viewport);

    this.installDebugApi();
  }

  get isOpen(): boolean {
    return this.visible;
  }

  get currentChapter(): ChapterData | null {
    return this.chapter ?? null;
  }

  async init(onProgress?: LoadingProgress): Promise<void> {
    if (this.ready) {
      onProgress?.(1, '战略地图已就绪');
      return;
    }
    let documents = 0;
    async function read<T>(url: string, label: string): Promise<T> {
      const response = await fetch(url);
      if (!response.ok) throw new Error(label + ' · HTTP ' + response.status);
      const data = await response.json();
      onProgress?.(++documents / 3 * 0.25, label);
      return data;
    }
    [this.spec, this.borders, this.chapter] = await Promise.all([
      read<ProjectionSpec>('./campaign/map/projection.json', '投影底稿已校准'),
      read<BordersGeoJSON>('./campaign/borders_1815.geojson', '欧洲国境档案已校读'),
      read<ChapterData>('./campaign/chapters/ch1_belgium_1815.json', '比利时战区卷宗已校读'),
    ]);

    this.projection = geoBonne()
      .parallel(this.spec.parallel)
      .rotate(this.spec.rotate)
      .scale(this.spec.scale)
      .translate(this.spec.translate);

    this.progress = loadProgress(this.chapter.id, this.urlParams);

    // Load essential first-screen assets in parallel (all lightweight WebP to keep first-screen <= 6MB)
    const assetPairs: [string, string][] = [
      ['L1_sea', './campaign/map/L1_sea.webp'],
      ['L2_land', './campaign/map/L2_land_relief.webp'],
      ['L3_water', './campaign/map/L3_water.webp'],
      ['L4_grat', './campaign/map/L4_graticule.webp'],
      ['paper_laid', './campaign/art/paper_laid_tile.webp'],
      ['paper_foxing', './campaign/art/paper_foxing_overlay.webp'],
      ['ship1', './campaign/art/sea_vignette_ship_1.webp'],
      ['ship2', './campaign/art/sea_vignette_ship_2.webp'],
      ['brush_arrow', './campaign/art/brush_arrow_tile.webp'],
      ['wash_mask', './campaign/art/wash_reveal_mask.webp'],
      ['seal_fr', './campaign/art/seal_fr.webp'],
      ['seal_start', './campaign/art/seal_battle_start.webp'],
    ];

    let layers = 0;
    await Promise.all(assetPairs.map(async ([key, url]) => {
      // Decorative layers already have a canvas fallback.
      this.imgs[key] = await loadImage(url).catch(() => null);
      layers++;
      const stage = this.imgs[key] ? '正在裱装铜版地图图层' : '已采用备用地图底纹';
      onProgress?.(0.25 + 0.65 * layers / assetPairs.length, `${stage} (${layers}/${assetPairs.length})`);
    }));

    // Pre-project nodes and roads
    this.nodePx.clear();
    for (const n of this.chapter.nodes) {
      const p = this.project(n.lon, n.lat);
      this.nodePx.set(n.id, p);
    }
    this.roadPx = this.chapter.roads.map(road => {
      const pts = road.points.map(([lon, lat]) => this.project(lon, lat));
      let len = 0;
      for (let i = 1; i < pts.length; i++) {
        len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      }
      return { road, pts, len };
    });

    this.buildStaticDomLabels();
    this.buildNodeElements();
    this.buildChromeDom();
    this.buildMenuDom();
    this.washDirty = true;
    this.compositeDirty = true;
    this.ready = true;
    this.handleResize();
    onProgress?.(1, '战区节点与行军路线已投影');
  }

  project(lon: number, lat: number): [number, number] {
    const pt = this.projection([lon, lat]);
    return pt ? [pt[0], pt[1]] : [this.spec.width / 2, this.spec.height / 2];
  }

  /** Open campaign map (optionally with menu overlay or focused on chapter 1). */
  async open(options: { showMenu?: boolean; playIntro?: boolean; focusNodeId?: string | null } = {}): Promise<void> {
    await this.init();
    this.visible = true;
    this.root.hidden = false;
    document.body.classList.add('campaign-open');
    this.handleResize();

    const wantMenu = options.showMenu ?? true;
    this.setMenuVisible(wantMenu);
    this.refreshNodesVisual();
    this.renderChromeState();
    this.washDirty = true;

    const euFocus = this.project(9.5, 49.2);
    const ch1Center = this.project(this.chapter.defaultFocus.lon, this.chapter.defaultFocus.lat);

    if (options.focusNodeId) {
      const p = this.nodePx.get(options.focusNodeId) ?? ch1Center;
      this.cam = { cx: p[0], cy: p[1], zoom: 3.4 };
      this.ensureDetailLoaded();
    } else if (options.playIntro && !this.urlParams.skipIntro) {
      // 3-second gentle push-in over Europe on initial entry (click anywhere skips)
      this.cam = { cx: this.spec.width * 0.5, cy: this.spec.height * 0.5, zoom: 1.0 };
      this.introActive = true;
      this.tween = {
        from: { ...this.cam },
        to: { cx: euFocus[0], cy: euFocus[1], zoom: 1.38 },
        start: performance.now(),
        duration: 3000,
        onComplete: () => {
          this.introActive = false;
        },
      };
    } else if (wantMenu) {
      this.cam = { cx: euFocus[0], cy: euFocus[1], zoom: 1.28 };
    } else {
      this.cam = { cx: ch1Center[0], cy: ch1Center[1], zoom: this.chapter.defaultFocus.zoom };
      this.ensureDetailLoaded();
    }

    this.clampCamera();
    this.startLoop();
  }

  /** Apply URL query parameters (?view=campaign&focus=...&hover=...&brief=...&progress=...&skipIntro=1) */
  async openFromStartup(onProgress?: LoadingProgress): Promise<void> {
    await this.init(onProgress);
    const u = this.urlParams;
    const directCampaign = u.viewCampaign || !!u.focus || !!u.hover || !!u.brief || !!u.progress;
    if (directCampaign) {
      await this.open({
        showMenu: false,
        playIntro: false,
        focusNodeId: u.focus ?? u.brief ?? u.hover ?? null,
      });
      if (!u.focus && !u.brief && !u.hover) {
        const c = this.project(this.chapter.defaultFocus.lon, this.chapter.defaultFocus.lat);
        this.cam = { cx: c[0], cy: c[1], zoom: this.chapter.defaultFocus.zoom };
        this.ensureDetailLoaded();
      }
      if (u.hover) {
        const node = this.chapter.nodes.find(n => n.id === u.hover);
        if (node) {
          this.lockedHoverFromUrl = true;
          this.showHoverCard(node);
        }
      }
      if (u.brief) {
        const node = this.chapter.nodes.find(n => n.id === u.brief);
        if (node) {
          this.dossier.open(node, this.chapter, getNodeStatus(node, this.progress));
        }
      }
    } else {
      await this.open({ showMenu: true, playIntro: !u.skipIntro });
    }
  }

  close(): void {
    this.visible = false;
    this.dossier.close();
    this.hideHoverCard();
    this.root.hidden = true;
    document.body.classList.remove('campaign-open');
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  /** Record battle outcome and return to map with full victory celebration animation if won. */
  async returnFromBattle(nodeId: string, won: boolean): Promise<CampaignVictoryDelta> {
    await this.init();
    const delta = recordCampaignBattle(nodeId, won, this.chapter, this.progress);
    this.progress = delta.progress;

    await this.open({ showMenu: false, playIntro: false, focusNodeId: nodeId });
    this.dossier.close();
    this.stampingNodeId = null;

    if (won) {
      const node = this.chapter.nodes.find(n => n.id === nodeId);
      const origin = this.nodePx.get(nodeId) ?? [this.spec.width / 2, this.spec.height / 2];
      this.victoryAnim = {
        nodeId,
        regionId: node?.region ?? '',
        originPx: origin,
        roads: delta.newlyOpenedRoads,
        unlockedNodes: delta.newlyUnlockedNodes,
        startTime: performance.now(),
      };
      // Trigger wax stamp bounce on the conquered node
      const el = this.nodeEls.get(nodeId);
      if (el) {
        el.classList.add('just-conquered');
        setTimeout(() => el.classList.remove('just-conquered'), 1600);
      }
      for (const uid of delta.newlyUnlockedNodes) {
        const uel = this.nodeEls.get(uid);
        if (uel) {
          uel.classList.add('just-unlocked');
          setTimeout(() => uel.classList.remove('just-unlocked'), 2200);
        }
      }
    }

    this.washDirty = true;
    this.refreshNodesVisual();
    this.renderChromeState();
    return delta;
  }

  /** Enter Chapter 1 campaign view from the main menu with smooth camera push-in. */
  enterChapter1(): void {
    this.introActive = false;
    this.setMenuVisible(false);
    this.ensureDetailLoaded();
    const target = this.project(this.chapter.defaultFocus.lon, this.chapter.defaultFocus.lat);
    this.tween = {
      from: { ...this.cam },
      to: { cx: target[0], cy: target[1], zoom: this.chapter.defaultFocus.zoom },
      start: performance.now(),
      duration: 1150,
    };
    this.renderChromeState();
  }

  showMenuOverlay(): void {
    this.dossier.close();
    this.hideHoverCard();
    this.setMenuVisible(true);
    const euFocus = this.project(9.5, 49.2);
    this.tween = {
      from: { ...this.cam },
      to: { cx: euFocus[0], cy: euFocus[1], zoom: 1.28 },
      start: performance.now(),
      duration: 850,
    };
    this.buildMenuDom();
    this.renderChromeState();
  }

  resetCampaignProgress(): void {
    if (!this.chapter) return;
    this.progress = resetProgress(this.chapter.id);
    this.victoryAnim = null;
    this.dossier.close();
    this.washDirty = true;
    this.refreshNodesVisual();
    this.renderChromeState();
  }

  private setMenuVisible(show: boolean): void {
    this.menuVisible = show;
    this.menuLayer.hidden = !show;
    this.root.classList.toggle('menu-overlay-active', show);
    if (show) {
      this.dossier.close();
      this.hideHoverCard();
    }
  }

  private ensureDetailLoaded(): void {
    if (this.imgs.ch1_detail || this.ch1DetailLoading) return;
    this.ch1DetailLoading = true;
    loadImage('./campaign/map/ch1_detail.webp')
      .then(img => {
        this.imgs.ch1_detail = img;
      })
      .catch(() => {
        this.ch1DetailLoading = false;
      });
  }

  private buildMenuDom(): void {
    const inBattle = document.body.classList.contains('in-battle');
    const hasReplay = !!localStorage.getItem('1815-last-replay') && !!this.cb.onReplayLast;
    const conqueredCount = this.progress?.conquered.length ?? 0;
    const totalNodes = this.chapter?.nodes.length ?? 8;

    this.menuLayer.innerHTML = `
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

    this.menuLayer.querySelector<HTMLButtonElement>('#cm-campaign')!.onclick = () => this.enterChapter1();
    this.menuLayer.querySelector<HTMLButtonElement>('#cm-command')!.onclick = () => {
      this.close();
      this.cb.onOpenCustomCommand();
    };
    this.menuLayer.querySelector<HTMLButtonElement>('#cm-sandbox')!.onclick = () => {
      this.close();
      this.cb.onOpenSandbox();
    };
    this.menuLayer.querySelector<HTMLButtonElement>('#cm-spectator')!.onclick = () => {
      this.close();
      this.cb.onOpenSpectator();
    };
    this.menuLayer.querySelector<HTMLButtonElement>('#cm-eldritch')!.onclick = () => {
      triggerEldritchAwakenTease();
    };
    this.menuLayer.querySelector<HTMLButtonElement>('#cm-settings')!.onclick = () => {
      this.close();
      this.cb.onOpenSettings();
    };
    this.menuLayer.querySelector<HTMLButtonElement>('#cm-reset')!.onclick = () => {
      this.resetCampaignProgress();
      this.buildMenuDom();
    };
    const replayBtn = this.menuLayer.querySelector<HTMLButtonElement>('#cm-replay');
    if (replayBtn && this.cb.onReplayLast) {
      replayBtn.onclick = () => {
        this.close();
        this.cb.onReplayLast!();
      };
    }
    const resumeBtn = this.menuLayer.querySelector<HTMLButtonElement>('#cm-resume');
    if (resumeBtn && this.cb.onResumeBattle) {
      resumeBtn.onclick = () => {
        this.close();
        this.cb.onResumeBattle!();
      };
    }
  }

  private buildChromeDom(): void {
    this.chromeLayer.innerHTML = `
      <div class="campaign-topbar">
        <div class="campaign-chapter-plaque">
          <span class="plaque-fr">${this.chapter.titleFr}</span>
          <strong>${this.chapter.title}</strong>
          <span class="plaque-progress" id="cm-progress-text">已克复 0 / ${this.chapter.nodes.length}</span>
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

    this.scaleLabelEl = this.chromeLayer.querySelector('#cm-scale-text')!;
    this.progressCounterEl = this.chromeLayer.querySelector('#cm-progress-text')!;

    this.chromeLayer.querySelector<HTMLButtonElement>('#cm-focus-ch1')!.onclick = () => this.enterChapter1();
    this.chromeLayer.querySelector<HTMLButtonElement>('#cm-view-eu')!.onclick = () => {
      const eu = this.project(12.0, 49.0);
      this.tween = {
        from: { ...this.cam },
        to: { cx: eu[0], cy: eu[1], zoom: 1.05 },
        start: performance.now(),
        duration: 800,
      };
    };
    this.chromeLayer.querySelector<HTMLButtonElement>('#cm-top-reset')!.onclick = () => this.resetCampaignProgress();
    this.chromeLayer.querySelector<HTMLButtonElement>('#cm-back-menu')!.onclick = () => this.showMenuOverlay();
    this.chromeLayer.querySelector<HTMLButtonElement>('#cm-zoom-in')!.onclick = () => this.zoomBy(1.35);
    this.chromeLayer.querySelector<HTMLButtonElement>('#cm-zoom-out')!.onclick = () => this.zoomBy(1 / 1.35);
  }

  private renderChromeState(): void {
    const topbar = this.chromeLayer.querySelector<HTMLElement>('.campaign-topbar');
    if (topbar) topbar.hidden = this.menuVisible;
    const legend = this.chromeLayer.querySelector<HTMLElement>('.campaign-legend');
    if (legend) legend.hidden = this.menuVisible;
    if (this.progressCounterEl && this.chapter) {
      this.progressCounterEl.textContent = `已克复 ${this.progress.conquered.length} / ${this.chapter.nodes.length}`;
    }
  }

  private buildStaticDomLabels(): void {
    this.overlayLayer.replaceChildren();
    this.labelEls = [];

    // 1. Country names (large spaced Latin uppercase + Chinese)
    for (const f of this.borders.features) {
      const p = this.project(f.properties.labelLon, f.properties.labelLat);
      const el = document.createElement('div');
      el.className = `map-geo-label country faction-${f.properties.faction}`;
      el.innerHTML = `<span class="geo-cn">${f.properties.name}</span><span class="geo-lat">${f.properties.nameFr}</span>`;
      this.overlayLayer.append(el);
      this.labelEls.push({ el, x: p[0], y: p[1], minZoom: 0.8, maxZoom: 2.35 });
    }

    // 2. Seas (Bodoni italic)
    for (const s of this.chapter.seaLabels) {
      const p = this.project(s.lon, s.lat);
      const el = document.createElement('div');
      el.className = 'map-geo-label sea';
      el.innerHTML = `<span class="geo-cn">${s.name}</span><span class="geo-lat">${s.nameFr}</span>`;
      this.overlayLayer.append(el);
      this.labelEls.push({ el, x: p[0], y: p[1], minZoom: 0.8, maxZoom: 2.8 });
    }

    // 3. Rivers (Bodoni italic)
    for (const r of this.chapter.riverLabels) {
      const p = this.project(r.lon, r.lat);
      const el = document.createElement('div');
      el.className = 'map-geo-label river';
      el.innerHTML = `<span class="geo-cn">${r.name}</span><span class="geo-lat">${r.nameFr}</span>`;
      this.overlayLayer.append(el);
      this.labelEls.push({ el, x: p[0], y: p[1], minZoom: 1.2, maxZoom: 4.5 });
    }

    // 4. Future chapters (non-clickable faint pencil notes)
    for (const fc of this.chapter.futureChapters) {
      const p = this.project(fc.lon, fc.lat);
      const el = document.createElement('div');
      el.className = 'map-geo-label future-chapter';
      el.innerHTML = `<span class="geo-cn">${fc.name}</span><span class="geo-lat">${fc.nameFr}</span>`;
      this.overlayLayer.append(el);
      this.labelEls.push({ el, x: p[0], y: p[1], minZoom: 0.9, maxZoom: 2.2 });
    }
  }

  private buildNodeElements(): void {
    this.nodeEls.clear();
    for (const node of this.chapter.nodes) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'campaign-node';
      btn.dataset.nodeId = node.id;
      btn.dataset.kind = node.kind;
      btn.setAttribute('aria-label', `${node.name} (${node.nameFr}) - ${KIND_LABEL[node.kind]}`);

      const ox = node.labelOffset?.[0] ?? 0;
      const oy = node.labelOffset?.[1] ?? 26;

      btn.innerHTML = `
        <span class="node-pulse-ring" aria-hidden="true"></span>
        <span class="node-icon-mask" style="--node-mask:url('${NODE_ICON_FILE[node.kind]}')" aria-hidden="true"></span>
        <img class="node-wax-seal" src="./campaign/art/seal_fr.webp" alt="" aria-hidden="true">
        <img class="node-start-seal" src="./campaign/art/seal_battle_start.webp" alt="" aria-hidden="true">
        <img class="node-token-mini" src="./${node.token}" alt="" aria-hidden="true">
        <svg class="node-scratch" viewBox="0 0 48 48" aria-hidden="true">
          <path d="M9 39 L39 9 M13 41 L41 14" stroke="#7E1F1B" stroke-width="3.2" stroke-linecap="round" fill="none"/>
        </svg>
        <span class="node-label" style="--lbl-ox:${ox}px;--lbl-oy:${oy}px">
          <b>${node.name}</b>
          <small>${node.nameFr}</small>
        </span>
      `;

      btn.addEventListener('pointerenter', () => {
        if (this.menuVisible || this.dragging) return;
        this.lockedHoverFromUrl = false;
        this.showHoverCard(node);
      });
      btn.addEventListener('pointerleave', () => {
        if (!this.lockedHoverFromUrl && this.hoveredNodeId === node.id) {
          this.hideHoverCard();
        }
      });
      btn.addEventListener('click', e => {
        e.stopPropagation();
        if (this.menuVisible) {
          this.enterChapter1();
          return;
        }
        const status = getNodeStatus(node, this.progress);
        if (status === 'locked') return;
        this.hideHoverCard();
        const p = this.nodePx.get(node.id);
        if (p) {
          this.tween = {
            from: { ...this.cam },
            to: { cx: p[0] + 65, cy: p[1], zoom: Math.max(this.cam.zoom, 3.2) },
            start: performance.now(),
            duration: 500,
          };
        }
        this.dossier.open(node, this.chapter, status);
      });

      this.overlayLayer.append(btn);
      this.nodeEls.set(node.id, btn);
    }
    this.refreshNodesVisual();
  }

  private refreshNodesVisual(): void {
    if (!this.chapter) return;
    for (const node of this.chapter.nodes) {
      const btn = this.nodeEls.get(node.id);
      if (!btn) continue;
      const status = getNodeStatus(node, this.progress);
      btn.dataset.status = status;
      btn.classList.toggle('stamping-launch', this.stampingNodeId === node.id);
      btn.disabled = status === 'locked';
    }
  }

  private showHoverCard(node: CampaignNode): void {
    this.hoveredNodeId = node.id;
    const status = getNodeStatus(node, this.progress);
    const statusText: Record<NodeStatus, string> = {
      locked: '尚未打通前置道路',
      available: '可率军进攻',
      conquered: '已归法兰西帝国',
      failed: '前次受挫 · 可再次进攻',
    };
    this.hoverCard.innerHTML = `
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
    this.hoverCard.hidden = false;
    this.positionHoverCard();
  }

  private hideHoverCard(): void {
    this.hoveredNodeId = null;
    this.hoverCard.hidden = true;
  }

  private positionHoverCard(): void {
    if (!this.hoveredNodeId || this.hoverCard.hidden) return;
    const p = this.nodePx.get(this.hoveredNodeId);
    if (!p) return;
    const sp = this.worldToScreen(p[0], p[1]);
    const cardW = 248;
    const cardH = 224;
    let left = sp[0] + 28;
    let top = sp[1] - cardH * 0.5;
    if (left + cardW > this.viewW - 24) left = sp[0] - cardW - 28;
    if (left < 18) left = 18;
    if (top < 64) top = 64;
    if (top + cardH > this.viewH - 24) top = this.viewH - cardH - 24;
    this.hoverCard.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
  }

  private triggerNodeLaunch(node: CampaignNode): void {
    this.stampingNodeId = node.id;
    this.refreshNodesVisual();
    setTimeout(() => {
      this.stampingNodeId = null;
      this.close();
      this.cb.onStartCampaignBattle(node);
    }, 520);
  }

  // --- Camera & coordinate transforms ---

  private baseFitScale(): number {
    if (!this.spec) return 0.5;
    // Cover viewport nicely at zoom = 1.0
    return Math.max(this.viewW / this.spec.width, this.viewH / this.spec.height);
  }

  private effectiveZoomScale(zoom: number): number {
    // 1x..2x: pan-European overview (1.0x..2.6x); 2x..4x: smooth push into high-res Chapter 1 Belgium detail (2.6x..22x)
    const z = Math.max(1.0, Math.min(4.0, zoom));
    if (z <= 2.0) return 1.0 + (z - 1.0) * 1.6;
    const u = (z - 2.0) / 2.0; // 0..1
    return 2.6 + 19.4 * Math.pow(u, 1.55);
  }

  private worldScale(): number {
    return this.baseFitScale() * this.effectiveZoomScale(this.cam.zoom);
  }

  private worldToScreen(wx: number, wy: number): [number, number] {
    const s = this.worldScale();
    return [
      (wx - this.cam.cx) * s + this.viewW * 0.5,
      (wy - this.cam.cy) * s + this.viewH * 0.5,
    ];
  }

  private screenToWorld(sx: number, sy: number): [number, number] {
    const s = this.worldScale();
    return [
      (sx - this.viewW * 0.5) / s + this.cam.cx,
      (sy - this.viewH * 0.5) / s + this.cam.cy,
    ];
  }

  private clampCamera(): void {
    if (!this.spec) return;
    this.cam.zoom = Math.max(1.0, Math.min(4.0, this.cam.zoom));
    const s = this.worldScale();
    const halfW = this.viewW / (2 * s);
    const halfH = this.viewH / (2 * s);
    const minX = Math.min(this.spec.width / 2, halfW);
    const maxX = Math.max(this.spec.width / 2, this.spec.width - halfW);
    const minY = Math.min(this.spec.height / 2, halfH);
    const maxY = Math.max(this.spec.height / 2, this.spec.height - halfH);
    this.cam.cx = Math.max(minX, Math.min(maxX, this.cam.cx));
    this.cam.cy = Math.max(minY, Math.min(maxY, this.cam.cy));
    if (this.cam.zoom > 1.85) this.ensureDetailLoaded();
  }

  private zoomBy(factor: number, anchorScreenX = this.viewW * 0.5, anchorScreenY = this.viewH * 0.5): void {
    this.tween = null;
    this.introActive = false;
    const [wx, wy] = this.screenToWorld(anchorScreenX, anchorScreenY);
    this.cam.zoom = Math.max(1.0, Math.min(4.0, this.cam.zoom * factor));
    const s = this.worldScale();
    this.cam.cx = wx - (anchorScreenX - this.viewW * 0.5) / s;
    this.cam.cy = wy - (anchorScreenY - this.viewH * 0.5) / s;
    this.clampCamera();
  }

  private handleResize(): void {
    const rect = this.viewport.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    this.viewW = rect.width;
    this.viewH = rect.height;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.viewW * this.dpr);
    this.canvas.height = Math.round(this.viewH * this.dpr);
    this.clampCamera();
  }

  private bindInteractions(): void {
    const skipIntroIfActive = () => {
      if (this.introActive) {
        this.introActive = false;
        this.tween = null;
      }
    };

    this.viewport.addEventListener('pointerdown', e => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if ((e.target as HTMLElement).closest('.campaign-node, .campaign-hover-card')) return;
      skipIntroIfActive();
      this.tween = null;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.viewport.setPointerCapture(e.pointerId);

      if (this.pointers.size === 1) {
        this.dragging = true;
        this.dragStartX = e.clientX;
        this.dragStartY = e.clientY;
        this.dragCamX = this.cam.cx;
        this.dragCamY = this.cam.cy;
        this.viewport.classList.add('dragging');
      } else if (this.pointers.size === 2) {
        this.dragging = false;
        const pts = [...this.pointers.values()];
        this.pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        this.pinchStartZoom = this.cam.zoom;
      }
    });

    this.viewport.addEventListener('pointermove', e => {
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.pointers.size === 2 && this.pinchStartDist > 8) {
        const pts = [...this.pointers.values()];
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const midX = (pts[0].x + pts[1].x) * 0.5;
        const midY = (pts[0].y + pts[1].y) * 0.5;
        const [wx, wy] = this.screenToWorld(midX, midY);
        this.cam.zoom = Math.max(1.0, Math.min(4.0, this.pinchStartZoom * (dist / this.pinchStartDist)));
        const s = this.worldScale();
        this.cam.cx = wx - (midX - this.viewW * 0.5) / s;
        this.cam.cy = wy - (midY - this.viewH * 0.5) / s;
        this.clampCamera();
        return;
      }

      if (this.dragging) {
        const s = this.worldScale();
        this.cam.cx = this.dragCamX - (e.clientX - this.dragStartX) / s;
        this.cam.cy = this.dragCamY - (e.clientY - this.dragStartY) / s;
        this.clampCamera();
      }
    });

    const releasePointer = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.pinchStartDist = 0;
      if (this.pointers.size === 0) {
        this.dragging = false;
        this.viewport.classList.remove('dragging');
      }
    };
    this.viewport.addEventListener('pointerup', releasePointer);
    this.viewport.addEventListener('pointercancel', releasePointer);

    this.viewport.addEventListener(
      'wheel',
      e => {
        if (!this.visible) return;
        e.preventDefault();
        skipIntroIfActive();
        const rect = this.viewport.getBoundingClientRect();
        const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
        this.zoomBy(factor, e.clientX - rect.left, e.clientY - rect.top);
      },
      { passive: false },
    );

    // Click anywhere on menu backdrop skips intro
    this.menuLayer.addEventListener('pointerdown', skipIntroIfActive);
  }

  // --- Offscreen hand-tinted watercolor political wash layer (Section 4.4) ---

  private traceGeoRing(ctx: CanvasRenderingContext2D, ring: number[][], scale: number): void {
    for (let i = 0; i < ring.length; i++) {
      const [wx, wy] = this.project(ring[i][0], ring[i][1]);
      if (i === 0) ctx.moveTo(wx * scale, wy * scale);
      else ctx.lineTo(wx * scale, wy * scale);
    }
    ctx.closePath();
  }

  private paintPolygonInnerWash(
    ctx: CanvasRenderingContext2D,
    rings: number[][][],
    color: string,
    bandWidthPx: number,
    scale: number,
    alpha: number,
  ): void {
    ctx.save();
    ctx.beginPath();
    for (const r of rings) this.traceGeoRing(ctx, r, scale);
    ctx.clip();

    // Even, complete antique watercolor base fill so zero interior gaps appear, while terrain hachures stay legible
    ctx.globalAlpha = alpha * 0.50;
    ctx.fillStyle = color;
    ctx.fill();

    // Classic 19th-century hand-tinted inner border wash (22-28px feathered band deeper along borders)
    ctx.filter = `blur(${Math.max(2, Math.round(bandWidthPx * scale * 0.28))}px)`;
    ctx.globalAlpha = alpha * 0.85;
    ctx.strokeStyle = color;
    ctx.lineWidth = bandWidthPx * 2 * scale;
    ctx.lineJoin = 'round';
    ctx.stroke();

    ctx.filter = 'none';
    ctx.restore();
  }

  private rebuildWashLayer(excludeRegionId?: string): void {
    const ctx = this.washCtx;
    const W = this.washCanvas.width;
    const H = this.washCanvas.height;
    const scale = W / this.spec.width; // 0.5

    ctx.clearRect(0, 0, W, H);

    const factionColor = {
      france: '#4A709C',
      coalition: '#A74D44',
      neutral: '#B89B5E',
    } as const;

    // 1. 1815 Europe political borders watercolor wash (coastal polygons extend offshore & get clipped cleanly below)
    for (const f of this.borders.features) {
      const col = factionColor[f.properties.faction] ?? '#B89B5E';
      if (f.geometry.type === 'Polygon') {
        this.paintPolygonInnerWash(ctx, f.geometry.coordinates as number[][][], col, 26, scale, 0.58);
      } else {
        for (const poly of f.geometry.coordinates as number[][][][]) {
          this.paintPolygonInnerWash(ctx, poly, col, 26, scale, 0.58);
        }
      }
    }

    // 2. Chapter 1 Belgian conquered sub-regions painted in Imperial French blue (#4A709C)
    const conqueredSet = new Set(this.progress.conquered);
    for (const node of this.chapter.nodes) {
      if (!conqueredSet.has(node.id)) continue;
      if (excludeRegionId && node.region === excludeRegionId) continue;
      const reg = this.chapter.regions[node.region];
      if (!reg) continue;
      this.paintPolygonInnerWash(ctx, [reg.polygon], '#4A709C', 18, scale, 0.78);
    }

    // 3. Multiply subtle laid paper grain over watercolor wash so it feels painted into the cotton paper
    if (this.imgs.paper_laid) {
      ctx.save();
      ctx.globalCompositeOperation = 'source-atop';
      ctx.globalAlpha = 0.20;
      const pat = ctx.createPattern(this.imgs.paper_laid, 'repeat');
      if (pat) {
        ctx.fillStyle = pat;
        ctx.fillRect(0, 0, W, H);
      }
      ctx.restore();
    }

    // 4. Crisp antique dash-dot 1815 ink inland borders
    ctx.save();
    ctx.strokeStyle = 'rgba(59, 42, 30, 0.65)';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([7, 3.5, 1.5, 3.5]);
    for (const f of this.borders.features) {
      ctx.beginPath();
      if (f.geometry.type === 'Polygon') {
        for (const r of f.geometry.coordinates as number[][][]) this.traceGeoRing(ctx, r, scale);
      } else {
        for (const poly of f.geometry.coordinates as number[][][][]) {
          for (const r of poly) this.traceGeoRing(ctx, r, scale);
        }
      }
      ctx.stroke();
    }
    ctx.restore();

    // 5. Pixel-exact clip against Natural Earth 1:10m land alpha (L2_land_relief) -> 0 sea bleed, 0 coastal gaps!
    if (this.imgs.L2_land) {
      ctx.save();
      ctx.globalCompositeOperation = 'destination-in';
      ctx.drawImage(this.imgs.L2_land, 0, 0, W, H);
      ctx.restore();
    }

    this.washDirty = false;
    this.compositeDirty = true;
  }

  private rebuildCompositeLayer(): void {
    const ctx = this.compositeCtx;
    const W = this.compositeCanvas.width;
    const H = this.compositeCanvas.height;
    const sc = W / this.spec.width;

    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#C5CCBE';
    ctx.fillRect(0, 0, W, H);

    if (this.imgs.L1_sea) ctx.drawImage(this.imgs.L1_sea, 0, 0, W, H);
    if (this.imgs.L2_land) ctx.drawImage(this.imgs.L2_land, 0, 0, W, H);
    ctx.drawImage(this.washCanvas, 0, 0, W, H);
    if (this.imgs.L3_water) ctx.drawImage(this.imgs.L3_water, 0, 0, W, H);

    // Sea vignette sailing ships
    if (this.imgs.ship1) {
      const sp1 = this.project(-4.8, 45.8);
      ctx.save();
      ctx.globalAlpha = 0.85;
      ctx.drawImage(this.imgs.ship1, (sp1[0] - 88) * sc, (sp1[1] - 66) * sc, 176 * sc, 132 * sc);
      ctx.restore();
    }
    if (this.imgs.ship2) {
      const sp2 = this.project(3.6, 56.2);
      ctx.save();
      ctx.globalAlpha = 0.85;
      ctx.drawImage(this.imgs.ship2, (sp2[0] - 86) * sc, (sp2[1] - 64) * sc, 172 * sc, 128 * sc);
      ctx.restore();
    }

    // Subtle runtime paper laid grain & edge aging (baked only into offscreen cache, never into source layers)
    if (this.imgs.paper_laid) {
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = 0.16;
      const pat = ctx.createPattern(this.imgs.paper_laid, 'repeat');
      if (pat) {
        ctx.fillStyle = pat;
        ctx.fillRect(0, 0, W, H);
      }
      ctx.restore();
    }
    if (this.imgs.paper_foxing) {
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = 0.18;
      ctx.drawImage(this.imgs.paper_foxing, 0, 0, W, H);
      ctx.restore();
    }

    if (this.imgs.L4_grat) ctx.drawImage(this.imgs.L4_grat, 0, 0, W, H);
    this.compositeDirty = false;
  }

  private drawDetailVectorPoliticalLayer(ctx: CanvasRenderingContext2D, excludeRegionId?: string): void {
    const inv = Math.max(0.14, 2.2 / this.effectiveZoomScale(this.cam.zoom));
    // Soft complete watercolor tint for France, Netherlands-Belgium, Prussia Rhineland at crisp vector resolution
    const relevant = ['france', 'netherlands-belgium', 'prussia-west'];
    for (const f of this.borders.features) {
      if (!relevant.includes(f.properties.id)) continue;
      const col = f.properties.faction === 'france' ? '#4A709C' : '#A74D44';
      const rings = f.geometry.type === 'Polygon'
        ? (f.geometry.coordinates as number[][][])
        : (f.geometry.coordinates as number[][][][])[0];
      ctx.save();
      ctx.beginPath();
      for (const r of rings) this.traceGeoRing(ctx, r, 1);
      ctx.clip();
      ctx.globalAlpha = 0.16;
      ctx.fillStyle = col;
      ctx.fill();
      ctx.globalAlpha = 0.34;
      ctx.strokeStyle = col;
      ctx.lineWidth = 11 * inv;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.restore();
    }

    // Conquered Chapter 1 Belgian regions painted seamlessly in Imperial blue (replacing red tint cleanly)
    const conqueredSet = new Set(this.progress.conquered);
    for (const node of this.chapter.nodes) {
      if (!conqueredSet.has(node.id)) continue;
      if (excludeRegionId && node.region === excludeRegionId) continue;
      const reg = this.chapter.regions[node.region];
      if (!reg) continue;
      ctx.save();
      ctx.beginPath();
      this.traceGeoRing(ctx, reg.polygon, 1);
      ctx.clip();
      // First gently lift underlying coalition tint back toward ivory paper, then paint clean Imperial blue watercolor
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = '#EFE4CC';
      ctx.fill();
      ctx.globalAlpha = 0.30;
      ctx.fillStyle = '#4A709C';
      ctx.fill();
      ctx.globalAlpha = 0.52;
      ctx.strokeStyle = '#4A709C';
      ctx.lineWidth = 6.5 * inv;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.restore();
    }

    // Crisp 1815 dash-dot ink border lines
    ctx.save();
    ctx.strokeStyle = 'rgba(59, 42, 30, 0.72)';
    ctx.lineWidth = 1.6 * inv;
    ctx.setLineDash([7 * inv, 3.5 * inv, 1.5 * inv, 3.5 * inv]);
    for (const f of this.borders.features) {
      if (!relevant.includes(f.properties.id)) continue;
      const rings = f.geometry.type === 'Polygon'
        ? (f.geometry.coordinates as number[][][])
        : (f.geometry.coordinates as number[][][][])[0];
      ctx.beginPath();
      for (const r of rings) this.traceGeoRing(ctx, r, 1);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawVictoryWashBloom(ctx: CanvasRenderingContext2D, anim: VictoryAnimState, elapsedMs: number): void {
    const reg = this.chapter.regions[anim.regionId];
    if (!reg) return;
    const t = easeOutCubic(Math.min(1, elapsedMs / 1500));
    if (t <= 0.01) return;

    const tw = this.revealTempCanvas.width;
    const th = this.revealTempCanvas.height;
    const sc = tw / this.spec.width; // 0.25
    const rctx = this.revealTempCtx;

    rctx.clearRect(0, 0, tw, th);
    // Paint region blue watercolor wash into temp canvas
    this.paintPolygonInnerWash(rctx, [reg.polygon], '#4A709C', 22, sc, 0.85);

    // Mask outward from node origin with soft watercolor bloom
    rctx.save();
    rctx.globalCompositeOperation = 'destination-in';
    const ox = anim.originPx[0] * sc;
    const oy = anim.originPx[1] * sc;
    const maxRadius = 115 * sc;
    const rad = Math.max(4, maxRadius * t);

    const grad = rctx.createRadialGradient(ox, oy, rad * 0.45, ox, oy, rad);
    grad.addColorStop(0, 'rgba(0,0,0,1)');
    grad.addColorStop(0.75, 'rgba(0,0,0,0.88)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    rctx.fillStyle = grad;
    rctx.beginPath();
    rctx.arc(ox, oy, rad, 0, Math.PI * 2);
    rctx.fill();
    rctx.restore();

    ctx.drawImage(this.revealTempCanvas, 0, 0, this.spec.width, this.spec.height);
  }

  // --- Roads & brush marching arrows (Section 4.4) ---

  private drawDoubleRoad(ctx: CanvasRenderingContext2D, pts: [number, number][], frac: number, active: boolean, wScale = 1): void {
    if (pts.length < 2 || frac <= 0.005) return;
    const totalLen = pts.reduce(
      (acc, p, i) => (i === 0 ? 0 : acc + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1])),
      0,
    );
    const targetLen = totalLen * Math.min(1, frac);

    const traceSubPath = () => {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      let rem = targetLen;
      for (let i = 1; i < pts.length && rem > 0; i++) {
        const dx = pts[i][0] - pts[i - 1][0];
        const dy = pts[i][1] - pts[i - 1][1];
        const seg = Math.hypot(dx, dy);
        if (seg <= rem) {
          ctx.lineTo(pts[i][0], pts[i][1]);
          rem -= seg;
        } else {
          const u = rem / seg;
          ctx.lineTo(pts[i - 1][0] + dx * u, pts[i - 1][1] + dy * u);
          rem = 0;
        }
      }
    };

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    traceSubPath();
    ctx.strokeStyle = active ? 'rgba(59, 42, 30, 0.90)' : 'rgba(107, 86, 64, 0.42)';
    ctx.lineWidth = (active ? 3.2 : 2.1) * wScale;
    ctx.stroke();

    traceSubPath();
    ctx.strokeStyle = active ? '#EFE4CC' : 'rgba(239, 228, 204, 0.72)';
    ctx.lineWidth = (active ? 1.5 : 1.0) * wScale;
    ctx.stroke();
    ctx.restore();
  }

  private drawMarchArrow(ctx: CanvasRenderingContext2D, from: [number, number], to: [number, number], faction: 'fr' | 'gb', now: number, wScale = 1): void {
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const dist = Math.hypot(dx, dy);
    if (dist < 2) return;

    const angle = Math.atan2(dy, dx);
    const pulse = 0.82 + 0.18 * Math.sin(now * 0.003);
    const len = Math.min(dist * 0.56, 36 * wScale);
    const startOff = dist * 0.2;
    const mx = from[0] + (dx / dist) * (startOff + len * 0.5);
    const my = from[1] + (dy / dist) * (startOff + len * 0.5);

    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(angle);
    ctx.globalAlpha = 0.82 * pulse;

    ctx.strokeStyle = faction === 'fr' ? '#4A709C' : '#A74D44';
    ctx.fillStyle = faction === 'fr' ? '#4A709C' : '#A74D44';
    ctx.lineWidth = 3.2 * wScale;
    ctx.lineCap = 'round';

    ctx.beginPath();
    ctx.moveTo(-len * 0.5, 0);
    ctx.quadraticCurveTo(0, -2.2 * wScale, len * 0.34, 0);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(len * 0.5, 0);
    ctx.lineTo(len * 0.16, -4.4 * wScale);
    ctx.lineTo(len * 0.26, 0);
    ctx.lineTo(len * 0.16, 4.4 * wScale);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // --- Main Render Loop ---

  private startLoop(): void {
    if (this.rafId) return;
    const tick = (now: number) => {
      if (!this.visible) {
        this.rafId = 0;
        return;
      }
      this.renderFrame(now);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private renderFrame(now: number): void {
    if (!this.ready) return;

    // 1. Update camera tween
    if (this.tween) {
      const elapsed = now - this.tween.start;
      const t = Math.min(1, elapsed / this.tween.duration);
      const e = this.introActive ? easeOutCubic(t) : easeInOutCubic(t);
      this.cam.cx = this.tween.from.cx + (this.tween.to.cx - this.tween.from.cx) * e;
      this.cam.cy = this.tween.from.cy + (this.tween.to.cy - this.tween.from.cy) * e;
      this.cam.zoom = this.tween.from.zoom + (this.tween.to.zoom - this.tween.from.zoom) * e;
      this.clampCamera();
      if (t >= 1) {
        const done = this.tween.onComplete;
        this.tween = null;
        if (done) done();
      }
    }

    // 2. Victory animation lifecycle
    let animatingRegionId: string | undefined;
    let victoryElapsed = 0;
    if (this.victoryAnim) {
      victoryElapsed = now - this.victoryAnim.startTime;
      if (victoryElapsed < 1550) {
        animatingRegionId = this.victoryAnim.regionId;
      }
      if (victoryElapsed > 2700) {
        this.victoryAnim = null;
        this.washDirty = true;
      }
    }

    if (this.washDirty) {
      this.rebuildWashLayer(animatingRegionId);
    }
    if (this.compositeDirty) {
      this.rebuildCompositeLayer();
    }

    // 3. Draw map world on canvas (single GPU blit of pre-composited Europe + clipped ch1_detail when zoom > 2x)
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#C5CCBE';
    ctx.fillRect(0, 0, this.viewW, this.viewH);

    const s = this.worldScale();
    ctx.translate(this.viewW * 0.5 - this.cam.cx * s, this.viewH * 0.5 - this.cam.cy * s);
    ctx.scale(s, s);

    const W = this.spec.width;
    const H = this.spec.height;

    // Seamless switch to high-res ch1_detail.webp when zoom > 2.0 (viewport-clipped for 60fps)
    const showingDetail = this.cam.zoom > 2.0 && !!this.imgs.ch1_detail;
    if (!showingDetail || this.cam.zoom < 2.35) {
      ctx.drawImage(this.compositeCanvas, 0, 0, W, H);
    }

    if (showingDetail && this.imgs.ch1_detail) {
      const detailAlpha = Math.min(1, (this.cam.zoom - 2.0) / 0.35);
      const r = this.spec.ch1Detail.rect;
      const [vx0, vy0] = this.screenToWorld(0, 0);
      const [vx1, vy1] = this.screenToWorld(this.viewW, this.viewH);
      const ix0 = Math.max(r.x, vx0);
      const iy0 = Math.max(r.y, vy0);
      const ix1 = Math.min(r.x + r.width, vx1);
      const iy1 = Math.min(r.y + r.height, vy1);
      if (ix1 > ix0 && iy1 > iy0) {
        const iw = this.imgs.ch1_detail.naturalWidth;
        const ih = this.imgs.ch1_detail.naturalHeight;
        const sx = ((ix0 - r.x) / r.width) * iw;
        const sy = ((iy0 - r.y) / r.height) * ih;
        const sw = ((ix1 - ix0) / r.width) * iw;
        const sh = ((iy1 - iy0) / r.height) * ih;
        ctx.save();
        ctx.globalAlpha = detailAlpha;
        ctx.drawImage(this.imgs.ch1_detail, sx, sy, sw, sh, ix0, iy0, ix1 - ix0, iy1 - iy0);
        // Draw crisp vector watercolor washes & 1815 borders at native high-zoom sharpness (zero upscale blur!)
        this.drawDetailVectorPoliticalLayer(ctx, animatingRegionId);
        ctx.restore();
      }
    }

    // Active 1.5s watercolor reveal bloom on newly conquered region
    if (this.victoryAnim && victoryElapsed < 1550) {
      this.drawVictoryWashBloom(ctx, this.victoryAnim, victoryElapsed);
    }

    // Roads (double-line 19th-century military chaussées) — width scales smoothly inversely with zoom
    const conqueredSet = new Set(this.progress.conquered);
    const animRoadKeys = new Set(
      this.victoryAnim ? this.victoryAnim.roads.map(r => `${r.from}->${r.to}`) : [],
    );

    const roadInvScale = Math.max(0.18, Math.min(1.0, 2.6 / this.effectiveZoomScale(this.cam.zoom)));
    for (const item of this.roadPx) {
      const key = `${item.road.from}->${item.road.to}`;
      const fromConq = conqueredSet.has(item.road.from);
      const isAnimatingRoad = animRoadKeys.has(key) && this.victoryAnim;
      if (isAnimatingRoad) {
        const roadT = Math.max(0, Math.min(1, (victoryElapsed - 1100) / 950));
        this.drawDoubleRoad(ctx, item.pts, roadT, true, roadInvScale);
      } else {
        this.drawDoubleRoad(ctx, item.pts, 1, fromConq, roadInvScale);
      }
    }

    // Marching brush arrows from conquered hubs toward available frontier targets
    for (const item of this.roadPx) {
      const toNode = this.chapter.nodes.find(n => n.id === item.road.to);
      if (!toNode) continue;
      const toStatus = getNodeStatus(toNode, this.progress);
      if (conqueredSet.has(item.road.from) && (toStatus === 'available' || toStatus === 'failed')) {
        this.drawMarchArrow(ctx, item.pts[0], item.pts[item.pts.length - 1], 'fr', now, roadInvScale);
      }
    }
    if (!conqueredSet.has('charleroi')) {
      const startBorder = this.project(4.25, 50.22);
      const charleroiPx = this.nodePx.get('charleroi');
      if (charleroiPx) this.drawMarchArrow(ctx, startBorder, charleroiPx, 'fr', now, roadInvScale);
    }

    ctx.restore();

    // 4. Sync DOM labels & campaign node screen coordinates
    this.syncDomOverlay();
    this.updateScaleBar();
    this.positionHoverCard();
  }

  private syncDomOverlay(): void {
    const z = this.cam.zoom;
    for (const lbl of this.labelEls) {
      const show = z >= lbl.minZoom && z <= lbl.maxZoom;
      lbl.el.style.display = show ? '' : 'none';
      if (!show) continue;
      const [sx, sy] = this.worldToScreen(lbl.x, lbl.y);
      lbl.el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`;
    }

    const showLabels = z >= 2.0;
    for (const node of this.chapter.nodes) {
      const btn = this.nodeEls.get(node.id);
      const p = this.nodePx.get(node.id);
      if (!btn || !p) continue;
      const [sx, sy] = this.worldToScreen(p[0], p[1]);
      btn.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`;
      btn.classList.toggle('compact-node', !showLabels);
    }
  }

  private updateScaleBar(): void {
    if (!this.scaleLabelEl) return;
    // Measure real km spanned by 120px on screen around map center using Bonne projection
    const p1 = this.project(4.0, 50.5);
    const p2 = this.project(5.0, 50.5); // 1 deg lon at 50.5N ~= 70.72 km
    const worldPxPerKm = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 70.72;
    const kmFor120ScreenPx = 120 / (worldPxPerKm * this.worldScale());
    const niceSteps = [5, 10, 20, 25, 50, 100, 200, 300, 500];
    const nearest = niceSteps.reduce((a, b) =>
      Math.abs(b - kmFor120ScreenPx) < Math.abs(a - kmFor120ScreenPx) ? b : a,
    );
    this.scaleLabelEl.textContent = `${nearest} km`;
  }

  private installDebugApi(): void {
    Object.assign(window, {
      __campaignDebug: {
        isOpen: () => this.visible,
        isMenuVisible: () => this.menuVisible,
        getCamera: () => ({ ...this.cam }),
        setCamera: (cx: number, cy: number, zoom: number) => {
          this.tween = null;
          this.introActive = false;
          this.cam = { cx, cy, zoom };
          this.clampCamera();
        },
        project: (lon: number, lat: number) => this.project(lon, lat),
        getNodeCoords: () =>
          this.chapter?.nodes.map(n => {
            const p = this.nodePx.get(n.id) ?? [0, 0];
            return { id: n.id, lon: n.lon, lat: n.lat, px: p, status: getNodeStatus(n, this.progress) };
          }) ?? [],
        getProgress: () => structuredClone(this.progress),
        triggerVictoryAnimPreview: (nodeId: string, progressFrac = 0.5) => {
          const node = this.chapter.nodes.find(n => n.id === nodeId);
          if (!node) return;
          if (!this.progress.conquered.includes(nodeId)) {
            this.progress.conquered.push(nodeId);
          }
          const origin = this.nodePx.get(nodeId) ?? [2048, 1280];
          this.victoryAnim = {
            nodeId,
            regionId: node.region,
            originPx: origin,
            roads: this.chapter.roads.filter(r => r.from === nodeId),
            unlockedNodes: [],
            startTime: performance.now() - Math.round(progressFrac * 1500),
          };
          this.washDirty = true;
          this.refreshNodesVisual();
        },
        openBriefing: (nodeId: string) => {
          const node = this.chapter.nodes.find(n => n.id === nodeId);
          if (node) this.dossier.open(node, this.chapter, getNodeStatus(node, this.progress));
        },
        enterChapter1: () => this.enterChapter1(),
        showMenu: () => this.showMenuOverlay(),
      },
    });
  }
}
