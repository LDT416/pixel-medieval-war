import './client/ui/fonts.css';
import './client/ui/napoleon-ui.css';
import './client/campaign/campaign.css';
import './client/ui/empire-skin.css';
import { loadingScreen, type LoadingBeginOptions } from './client/ui/loadingScreen';
import type { LoadingProgress } from './client/ui/loadingProgress';
import { waitForFonts } from './client/ui/fonts';
import { createCampaignMapScreen } from './client/campaign/campaignMap3d';
import { nodeToScenario, type CampaignNode } from './client/campaign/campaignState';
import { createEldritchInvasionScenario, createSandboxPreset, freshScenario, type Scenario } from './sim/scenario';

import { CommandController, type UnitOrder } from './client/command/commandController';
import { UnitDock } from './client/command/unitDock';
import { Hud, payout, type Bet, type Purse } from './client/hud';
import { ModeMenu, resolveSimScale, type Draft } from './client/modes/modeMenu';
import { SandboxEditor } from './client/modes/sandboxEditor';
import { ArenaRenderer3d, isBattleInputBlocked } from './client/renderer3d/arenaRenderer3d';
import { lightings, experimentalLightings, type Lighting } from './client/renderer3d/lightingPresets';
import { atlasPreview } from './client/renderer3d/spriteAtlas';
import { TacticalMiniMap } from './client/tacticalMiniMap';
import { BattleSound } from './client/battleSound';
import { simulationScales, TICKS, type Faction, type News, type Scale } from './sim/arenaTypes';
import type { UnitView } from './sim/formationSnapshot';
import { setLayout, type MapPresetId } from './sim/maps';
import { MAP_PRESET_IDS, getMapPresetMeta } from './sim/mapPresets';
import { SimWorld } from './sim/world';

const PURSE_KEY = 'napoleon-1815-purse';

function loadPurse(): Purse {
  try {
    const p = JSON.parse(localStorage.getItem(PURSE_KEY) || '');
    if (p && p.points > 0) return p;
  } catch {
    /* 首次游玩 */
  }
  return { points: 100, wins: 0, losses: 0, streak: 0 };
}

const newSeed = () => (Math.random() * 2 ** 32) >>> 0;

function installViewportInputShield() {
  const isEditable = (target: EventTarget | null) =>
    target instanceof HTMLElement &&
    (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

  // Globally suppress browser context menu, middle-click autoscroll, native drag, and text selection
  // so right-click / right-drag formation commands NEVER conflict with webpage defaults (even over HUD).
  window.addEventListener('contextmenu', e => {
    if (isEditable(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
  }, { capture: true });

  window.addEventListener('mousedown', e => {
    if (isEditable(e.target)) return;
    if (e.button === 1 || e.button === 2) e.preventDefault();
  }, { capture: true });

  window.addEventListener('auxclick', e => {
    if (isEditable(e.target)) return;
    if (e.button === 1 || e.button === 2) e.preventDefault();
  }, { capture: true });

  window.addEventListener('dragstart', e => {
    if (isEditable(e.target)) return;
    e.preventDefault();
  }, { capture: true });

  window.addEventListener('selectstart', e => {
    if (isEditable(e.target)) return;
    e.preventDefault();
  }, { capture: true });
}

async function start() {
  const noticeEl = document.getElementById('notice')!;
  noticeEl.hidden = true;
  const params = new URLSearchParams(location.search);
  const rawMap = params.get('map');
  const urlMap = rawMap && (MAP_PRESET_IDS as readonly string[]).includes(rawMap) ? (rawMap as MapPresetId) : null;
  const rawMode = params.get('mode');
  const urlMode =
    rawMode === 'command' || rawMode === 'spectator' || rawMode === 'sandbox'
      ? (rawMode as Scenario['mode'])
      : null;
  const validLights: readonly string[] = ['auto', ...lightings, ...experimentalLightings];
  const rawLight = params.get('light');
  const urlLight = rawLight && validLights.includes(rawLight) ? (rawLight as Scenario['light']) : null;
  const rawWeather = params.get('weather');
  const urlWeather =
    rawWeather === 'random' || rawWeather === 'clear' || rawWeather === 'rain' || rawWeather === 'fog'
      ? (rawWeather as Scenario['weather'])
      : null;
  const rawTime = params.get('time');
  const urlTime =
    rawTime === 'morning' || rawTime === 'noon' || rawTime === 'evening'
      ? (rawTime as NonNullable<Scenario['time']>)
      : null;
  const directBattleLaunch = params.get('view') !== 'campaign' && (!!urlMap || !!urlMode);

  loadingScreen.begin({
    kind: directBattleLaunch ? 'battle' : 'startup',
    contextKey: urlMap ?? (directBattleLaunch ? (urlMode ?? 'command') : 'startup'),
    heading: urlMap ? getMapPresetMeta(urlMap).name : '法兰西帝国 · 战略档案馆',
    subheading: urlMap ? getMapPresetMeta(urlMap).summary : 'MDCCCXV · 一八一五年百日王朝战史卷宗',
    minDurationMs: params.get('skipIntro') === '1' || directBattleLaunch ? 0 : 1200,
  });
  installViewportInputShield();
  loadingScreen.setProgress(0, '正在校订档案馆字样…');
  await waitForFonts();
  loadingScreen.setProgress(0.18, '馆藏字样已就绪');
  const canvas = document.querySelector<HTMLCanvasElement>('#battlefield')!;

  let battleReadyPromise: Promise<BattleRuntime> | null = null;
  let battleRt: BattleRuntime | null = null;

  interface BattleRuntime {
    startCampaignBattle: (node: CampaignNode) => () => void;
    startDirectMap: (opts: {
      map: MapPresetId | null;
      mode: Scenario['mode'] | null;
      weather: Scenario['weather'] | null;
      time: NonNullable<Scenario['time']> | null;
      light: Scenario['light'] | null;
    }) => void;
    openMode: (mode: Scenario['mode'] | 'menu' | 'settings') => void;
    startEldritch: () => () => void;
    resumeBattle: () => void;
    replayLast: () => (() => void) | void;
    present: () => void;
    controls: () => void;
  }

  let entering = false;
  type Prepare = (rt: BattleRuntime) => void | (() => void);
  async function runWithBattleLoading(options: LoadingBeginOptions, prepare: Prepare) {
    if (entering) return;
    entering = true;
    try {
      noticeEl.hidden = true;
      loadingScreen.begin({ kind: 'battle', ...options });
      loadingScreen.setProgress(0, '正在展开三维沙盘…');
      // Give the exhibition a paint opportunity before synchronous WebGL/world construction.
      await new Promise<void>(resolve => setTimeout(resolve, 32));
      const rt = await withLoadDeadline(ensureBattle,
        (f, msg) => loadingScreen.setProgress(f * 0.90, msg));
      loadingScreen.setProgress(0.9, '正在核定阵位与天候…');
      const launch = prepare(rt);
      loadingScreen.setProgress(0.96, '正在绘制沙盘首帧…');
      rt.present();
      loadingScreen.setProgress(0.99, '三维沙盘已就绪');
      await loadingScreen.finish();
      launch?.();
    } catch (error) {
      showLoadError(error);
      await campaignMap.open({ showMenu: true, playIntro: false });
    } finally {
      entering = false;
    }
  }

  const campaignMap = createCampaignMapScreen({
    onStartCampaignBattle: node => void runWithBattleLoading({
      contextKey: node.id, heading: node.name, subheading: `${node.nameFr} · ${node.dateLabel} · 率军出征`,
    }, rt => rt.startCampaignBattle(node)),
    onOpenCustomCommand: () => {
      if (battleRt) battleRt.openMode('command');
      else void runWithBattleLoading({ contextKey: 'command', heading: '指挥会战', subheading: 'État-major · 战前配置简报' }, rt => rt.openMode('command'));
    },
    onOpenSandbox: () => void runWithBattleLoading({ contextKey: 'sandbox', heading: '沙盒演兵' }, rt => rt.openMode('sandbox')),
    onOpenSpectator: () => void runWithBattleLoading({ contextKey: 'spectator', heading: '会战观摩' }, rt => rt.openMode('spectator')),
    onStartEldritch: () => void runWithBattleLoading({ contextKey: 'eldritch', heading: '旧日日蚀', subheading: 'Saint-Denis · 地下圣室密录' }, rt => rt.startEldritch()),
    onOpenSettings: () => {
      if (battleRt) battleRt.openMode('settings');
      else void runWithBattleLoading({ contextKey: 'command', heading: '统帅部设置' }, rt => rt.openMode('settings'));
    },
    onResumeBattle: () => {
      campaignMap.close();
      battleRt?.resumeBattle();
    },
    onReplayLast: () => void runWithBattleLoading({ contextKey: 'default', heading: '重展会战卷宗' }, rt => rt.replayLast()),
  });

  if (directBattleLaunch) {
    loadingScreen.setProgress(0.22, '正在展开三维沙盘…');
    const rt = await withLoadDeadline(ensureBattle,
      (f, msg) => loadingScreen.setProgress(0.22 + f * 0.68, msg));
    loadingScreen.setProgress(0.92, '正在核定战区地貌与天候…');
    rt.startDirectMap({
      map: urlMap,
      mode: urlMode,
      weather: urlWeather,
      time: urlTime,
      light: urlLight,
    });
    loadingScreen.setProgress(0.97, '正在绘制沙盘首帧…');
    rt.present();
    loadingScreen.setProgress(1, '三维沙盘已就绪');
    await loadingScreen.finish();
  } else {
    await withLoadDeadline(report => campaignMap.openFromStartup(report),
      (f, msg) => loadingScreen.setProgress(0.18 + f * 0.80, msg));
    await loadingScreen.finish();
  }

  function ensureBattle(onProgress?: LoadingProgress): Promise<BattleRuntime> {
    if (battleRt) {
      onProgress?.(1, '三维沙盘已就绪');
      return Promise.resolve(battleRt);
    }
    battleReadyPromise ??= initBattleSubsystem(onProgress).catch(error => {
      battleReadyPromise = null;
      throw error;
    });
    return battleReadyPromise;
  }

  async function initBattleSubsystem(onProgress?: LoadingProgress): Promise<BattleRuntime> {
    const world = new SimWorld(1200, Number(params.get('seed')) || newSeed());
    const arena = await ArenaRenderer3d.create(canvas, onProgress);
    function resetBattleScenery() {
      arena.reset();
      world.setVisualObstacles(arena.getVisualObstacles());
    }

  let scenario: Scenario = freshScenario();
  let activeCampaignNode: CampaignNode | null = null;
  let lastCampaignWon = false;
  let lastSandboxDraft: Draft | null = null;
  let replaying = false;
  let skipEntry = false;
  let paused = true;
  let speed = 1;
  let accumulator = 0;
  let slowmo = 0;
  let fps = 0;
  let frameCount = 0;
  let fpsTime = 0;
  let hudTime = 0;
  let skipping = false;
  let skipFrom = 0;
  let auto = true;
  let focusUntil = 0;
  let lastFocusNews = 0;
  let hotX = world.frontline().x;
  let hotY = world.frontline().y;
  let settled = false;
  let priority = 0;
  let follow = -1;
  let slowUntil = 0;
  const queue: { n: News; p: number }[] = [];
  let purse = loadPurse();
  let bet: Bet | null = null;

  const hud = new Hud(document.querySelector('#hud')!, {
    zoom: f => arena.zoomBy(f),
    next: () => {
      if (hud.intelOpen || world.ended) return;
      skipFrom = world.news.length;
      setSpeed(4);
      skipping = true;
    },
    jump: (x, y) => {
      arena.userAt = performance.now();
      arena.focus(x, y, 95);
    },
    scale: setScale,
    light: cycleLighting,
    pause: toggle,
    speed: setSpeed,
    restart: () => restartMode(),
    replay: () => replayBattle(),
    home: () => {
      arena.userAt = performance.now();
      arena.home(world);
    },
    auto: () => {
      auto = !auto;
      controls();
    },
    bet: placeBet,
    openMenu: () => openMode('menu'),
    openSettings: () => openMode('settings'),
    skipDeploy: () => {
      if (hud.intelOpen || !hasEntering()) return;
      world.skipDeployment();
      skipEntry = false;
      deploymentPlayback = false;
      paused = false;
      accumulator = 0;
      const fl = world.frontline();
      arena.userAt = performance.now();
      arena.focus(fl.x, fl.y, Math.max(arena.zoom, 195));
      const snap = world.formations;
      commands.update(snap, world);
      unitDock.updateUnits(snap);
      controls();
    },
    sandboxReset: () => {
      if (lastSandboxDraft) {
        openSandbox(structuredClone(lastSandboxDraft));
      } else {
        openSandbox({ scenario: structuredClone(scenario), seed: world.seed });
      }
    },
    returnCampaign: () => {
      hud.hideVictory();
      hud.closeNews();
      paused = true;
      if (activeCampaignNode) {
        const node = activeCampaignNode;
        activeCampaignNode = null;
        void campaignMap.returnFromBattle(node.id, lastCampaignWon);
      } else {
        void campaignMap.open({ showMenu: false, playIntro: false });
      }
      controls();
    },
  });

  const labelsHost = document.getElementById('labels');
  const miniMap = new TacticalMiniMap(document.querySelector('#hud')!, arena);
  arena.tracers.installControl();
  const sound = new BattleSound(arena);

  const preferences = () => {
    const mode = localStorage.getItem('1815-tracers');
    if (mode === 'off' || mode === 'clear' || mode === 'subtle') arena.tracers.mode = mode;
    arena.setQuality(localStorage.getItem('1815-quality') === 'low');
  };
  window.addEventListener('1815-preferences', preferences);
  preferences();

  const commands = new CommandController(
    canvas,
    arena,
    (u: UnitView, cmd: UnitOrder) => {
      const x = cmd.x === undefined ? undefined : Math.max(2, Math.min(world.layout.width - 2, cmd.x));
      const y = cmd.y === undefined ? undefined : Math.max(2, Math.min(world.layout.height - 2, cmd.y));
      return world.issue({ ...cmd, x, y, tick: world.tick + 1, faction: u.faction, unitKind: u.unitKind, units: [u.id] }).ok;
    },
    () => world,
  );
  const unitDock = new UnitDock(document.querySelector('#hud')!, commands);
  commands.onFeedback(fb => {
    if (!fb.ok || !fb.action) return;
    if (fb.action === 'rally_cry' || fb.action === 'grand_charge' || fb.action === 'grand_battery') {
      const side = commands.getState().activeSide;
      const hq = world.companies.find(c => c.faction === side && c.line === 5 && c.alive > 0);
      const anchor = hq ?? world.frontline();
      const color = fb.action === 'rally_cry' ? 0xd9b45c : fb.action === 'grand_charge' ? 0xb53c34 : 0xc98942;
      arena.spawnCommanderPulse(anchor.x, anchor.y, color);
      sound.playCommanderFanfare(fb.action);
    }
  });

  const sandboxEditor = new SandboxEditor(arena, commands, {
    previewScene: (nextScenario, nextSeed) => {
      const prevCam = sandboxEditor.isOpen ? arena.cameraInfo : null;
      scenario = structuredClone(nextScenario);
      world.reset(resolveSimScale(nextScenario.scale ?? 2400), nextSeed, scenario);
      resetBattleScenery();
      if (prevCam) {
        arena.entryCamera(prevCam.x, prevCam.y, prevCam.desired);
        arena.rotateBy(prevCam.yaw);
      }
      arena.setLighting(world.weather === 'rain' ? 'storm' : world.weather === 'fog' ? 'fog' : 'golden');
      arena.lights.setTime(scenario.time ?? 'morning');
      if (scenario.light !== 'auto') arena.setLighting(scenario.light);
      paused = true;
      hud.hideIntel();
      hud.hideVictory();
      commands.update(world.formations, world);
      controls();
    },
    launchBattle: draft => {
      lastSandboxDraft = structuredClone(draft);
      scenario = structuredClone(draft.scenario);
      reset(resolveSimScale(scenario.scale ?? world.scale), draft.seed);
      placeBet(-1, 0);
    },
    backToMenu: () => openMode('menu'),
  });

  const menu = new ModeMenu(
    (seed, setup) => {
      const simScale = resolveSimScale(setup.scale ?? 2400);
      const preview = new SimWorld(world.scale, seed);
      preview.reset(simScale, seed, setup);
      const stations = preview.plans.flatMap(plan =>
        plan.destinations.map(d => ({
          company: d.company,
          faction: plan.faction,
          name: preview.companies[d.company].name,
          x: d.x / preview.layout.width,
          y: d.y / preview.layout.height,
        })),
      );
      setLayout(world.layout);
      return stations;
    },
    draft => {
      scenario = structuredClone(draft.scenario);
      reset(resolveSimScale(scenario.scale ?? world.scale), draft.seed);
      if (scenario.mode !== 'spectator') placeBet(-1, 0);
    },
    () => {
      paused = true;
      controls();
    },
    (s, seed) => {
      const preview = new SimWorld(1200, seed);
      preview.reset(1200, seed, s);
      setLayout(world.layout);
      return preview.layout;
    },
    draft => openSandbox(draft),
    () => {
      try {
        const data = JSON.parse(localStorage.getItem('1815-last-replay') || 'null');
        if (!data) return;
        activeCampaignNode = null;
        scenario = data.scenario;
        reset(data.scale, data.seed);
        world.replay(data.seed, data.scale, data.log);
        world.setVisualObstacles(arena.getVisualObstacles());
        replaying = true;
        commands.reset([], false);
        placeBet(-1, 0);
      } catch {
        /* ignore corrupted replay */
      }
    },
    () => {
      void campaignMap.open({ showMenu: true, playIntro: false });
      controls();
    },
    () => {
      activeCampaignNode = null;
      scenario = createEldritchInvasionScenario();
      reset(resolveSimScale(scenario.scale ?? 2400), world.seed);
      placeBet(-1, 0);
    },
  );

  function openSandbox(draft: Draft) {
    paused = true;
    hud.hideIntel();
    hud.hideVictory();
    hud.closeNews();
    document.body.classList.remove('in-battle');
    commands.reset([], false);
    sandboxEditor.open(draft);
    const p = world.frontline();
    arena.entryCamera(p.x, p.y, 200);
    controls();
  }

  function openMode(mode: Scenario['mode'] | 'menu' | 'settings') {
    sandboxEditor.close();
    hud.closeNews();
    if (mode !== 'spectator') hud.hideIntel();
    if (mode === 'menu') {
      menu.close();
      paused = true;
      void campaignMap.open({ showMenu: true, playIntro: false });
      controls();
      return;
    }
    campaignMap.close();
    menu.open(mode, { scenario, seed: world.seed });
  }

  function restartMode() {
    if (scenario.mode === 'spectator') reset(world.scale, newSeed());
    else if (scenario.mode === 'sandbox') {
      openSandbox(lastSandboxDraft ? structuredClone(lastSandboxDraft) : { scenario: structuredClone(scenario), seed: world.seed });
    } else if (world.hasEldritch) {
      reset(world.scale, world.seed);
      placeBet(-1, 0);
    } else openMode(scenario.mode);
  }

  function replayBattle() {
    const record = structuredClone(world.commandLog);
    reset(world.scale, world.seed);
    world.replay(world.seed, world.scale, record);
    world.setVisualObstacles(arena.getVisualObstacles());
    replaying = true;
    commands.reset([], false);
    placeBet(-1, 0);
  }

  let deploymentPlayback = false;
  const hasEntering = () => world.tick < world.deployEnd || world.companies.some(c => c.entering);

  function controls() {
    const inBattle = !hud.intelOpen && !sandboxEditor.isOpen && !menu.isOpen && !campaignMap.isOpen;
    document.body.classList.toggle('game-paused', paused);
    document.body.classList.toggle('in-battle', inBattle);
    document.body.dataset.mode = scenario.mode;
    hud.controls({
      scale: world.scale,
      light: arena.lighting,
      paused,
      speed,
      auto,
      purse,
      bet,
      mode: scenario.mode,
      hasEntering: hasEntering(),
      inBattle,
    });
  }

  function reset(scale: Scale, seed: number) {
    sandboxEditor.close();
    speed = 1;
    deploymentPlayback = false;
    skipEntry = false;
    replaying = false;
    skipping = false;
    world.reset(scale, seed, scenario);
    resetBattleScenery();
    hud.hideVictory();
    hud.closeNews();

    const controllable = ([0, 1] as const).filter(f => scenario.controls[f] === 'player');
    commands.reset(controllable, scenario.mode !== 'spectator');
    auto = scenario.mode === 'spectator';

    arena.setLighting(world.weather === 'rain' ? 'storm' : world.weather === 'fog' ? 'fog' : 'golden');
    arena.lights.setTime(scenario.time ?? 'morning');
    if (scenario.light !== 'auto') arena.setLighting(scenario.light);

    paused = true;
    slowmo = accumulator = 0;
    settled = false;
    priority = 0;
    follow = -1;
    slowUntil = 0;
    queue.length = 0;
    document.body.classList.remove('commander-down');
    bet = null;
    lastFocusNews = 0;
    focusUntil = 0;

    const p = world.frontline();
    hotX = p.x;
    hotY = p.y;
    arena.focus(p.x, p.y, scenario.mode === 'sandbox' ? 210 : 330);

    const url = new URL(location.href);
    url.searchParams.set('seed', String(seed));
    history.replaceState(null, '', url);

    hud.intel(world, purse);
    if (scenario.mode !== 'spectator') hud.hideIntel();
    controls();
    hud.update(world, performance.now());
    const snap = world.formations;
    commands.update(snap, world);
    unitDock.updateUnits(snap);
  }

  let openingCompany = -1;
  function entryFocus() {
    if (world.deployEnd === 0) {
      const fl = world.frontline();
      arena.entryCamera(fl.x, fl.y, world.hasEldritch ? 108 : 190);
      return;
    }
    const faction: Faction = scenario.controls[1] === 'player' && scenario.controls[0] !== 'player' ? 1 : 0;
    const candidates = world.companies.filter(c => c.faction === faction && c.line !== 5);
    const first = candidates.sort((a, b) => Math.abs(a.y - world.layout.height / 2) - Math.abs(b.y - world.layout.height / 2))[0];
    if (first) {
      openingCompany = first.id;
      if (faction) arena.rotateBy(Math.PI);
      const margin = scenario.historicalEntry ? 680 : 290;
      arena.entryCamera(
        faction ? world.layout.width - margin : margin,
        scenario.historicalEntry ? world.layout.height / 2 : first.y,
        scenario.historicalEntry ? 85 : 130,
      );
    }
  }

  function placeBet(side: Faction | -1, stake: number) {
    if (side !== -1 && stake > 0 && stake <= purse.points) {
      const p = world.openingOdds;
      bet = { side, stake, payout: payout(side ? 1 - p : p) };
    }
    entryFocus();
    launchBattle(side);
  }

  function prepareBattleLaunch() {
    entryFocus();
    return () => launchBattle(-1);
  }

  function launchBattle(side: Faction | -1) {
    hud.hideIntel();
    if (innerWidth <= 600 && innerHeight > innerWidth && !sessionStorage.getItem('1815-orientation')) {
      sessionStorage.setItem('1815-orientation', '1');
      const tip = document.createElement('div');
      tip.className = 'orientation-tip napoleon-panel';
      tip.textContent = '横屏指挥视角更开阔';
      document.body.append(tip);
      setTimeout(() => tip.remove(), 3200);
    }
    sound.onBattleStart(side);
    deploymentPlayback = world.tick < world.deployEnd;
    paused = false;
    const snap = world.formations;
    commands.setBattleActive(true);
    commands.update(snap, world);
    unitDock.updateUnits(snap);
    controls();
  }

  function settle() {
    if (settled || world.winner === null) return;
    settled = true;
    let delta = 0;
    if (bet) {
      const won = bet.side === world.winner;
      delta = won ? Math.round(bet.stake * (bet.payout - 1)) : -bet.stake;
      purse.points += delta;
      purse.streak = won ? purse.streak + 1 : 0;
      if (won) purse.wins++;
      else purse.losses++;
      if (purse.points <= 0) purse = { ...purse, points: 100 };
      localStorage.setItem(PURSE_KEY, JSON.stringify(purse));
    }
    if (!replaying) {
      try {
        localStorage.setItem('1815-last-replay', JSON.stringify({ scenario, seed: world.seed, scale: world.scale, log: world.commandLog }));
      } catch {
        /* 浏览器存储空间满时跳过存档 */
      }
    }
    if (activeCampaignNode) {
      lastCampaignWon = world.winner === activeCampaignNode.scenario.playerSide;
      hud.victory(world, bet, delta, purse, {
        nodeName: activeCampaignNode.name,
        playerWon: lastCampaignWon,
      });
    } else {
      hud.victory(world, bet, delta, purse);
    }
    controls();
  }

  function toggle() {
    if (hud.intelOpen || sandboxEditor.isOpen || menu.isOpen || campaignMap.isOpen) return;
    paused = !paused;
    controls();
  }

  function cycleLighting() {
    const options = world.hasEldritch ? [...lightings, ...experimentalLightings] : lightings;
    arena.setLighting(options[(options.indexOf(arena.lighting) + 1) % options.length]);
    controls();
  }

  function setLighting(mode: Lighting) {
    if (lightings.includes(mode) || experimentalLightings.includes(mode)) {
      arena.setLighting(mode);
      controls();
    }
  }

  function setScale(n: number) {
    if (scenario.mode === 'sandbox' || !simulationScales.includes(n as Scale)) return;
    reset(n as Scale, world.seed);
    if (scenario.mode === 'command') openMode('command');
  }

  function setSpeed(n: number) {
    deploymentPlayback = false;
    skipping = false;
    if (n === 0) {
      paused = true;
      controls();
      return;
    }
    if ([0.25, 0.5, 1, 2, 4].includes(n)) {
      speed = n;
      if (!hud.intelOpen && !sandboxEditor.isOpen && !menu.isOpen && !campaignMap.isOpen) paused = false;
      controls();
    }
  }

  // KeyR intentionally NOT bound here (R is exclusively Toggle Run inside CommandController)
  window.addEventListener('keydown', e => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || isBattleInputBlocked(e.target)) return;
    if (e.code === 'Space') {
      e.preventDefault();
      if (sandboxEditor.isOpen) return;
      if (hud.intelOpen) placeBet(-1, 0);
      else toggle();
    } else if (e.code === 'Home') {
      e.preventDefault();
      arena.userAt = performance.now();
      arena.home(world);
    }
  });

  /** 自动导播：大事件推近镜头，平时跟着伤亡最集中的地方走。 */
  function director(now: number) {
    if (world.tick < world.deployEnd) {
      const c = world.companies[openingCompany];
      if (c && !paused && auto && !scenario.historicalEntry && now - arena.userAt > 8000) arena.focus(c.x, c.y);
      return;
    }
    for (const e of world.events) {
      if (e.type === 'death') {
        hotX += (e.x - hotX) * 0.03;
        hotY += (e.y - hotY) * 0.03;
      }
    }
    while (lastFocusNews < world.news.length) {
      const n = world.news[lastFocusNews++];
      const p = /全军震动|全线崩溃/.test(n.text)
        ? 6
        : /近卫军.*(出击|退却)|预备队从/.test(n.text)
          ? 5
          : /兑现了诺言|终于赶到/.test(n.text)
            ? 4
            : /全面崩溃/.test(n.text)
              ? 3
              : /马刀|撞进|七零八落/.test(n.text)
                ? 2
                : /上刺刀/.test(n.text)
                  ? 1
                  : 0;
      if (p) queue.push({ n, p });
    }
    for (let i = queue.length - 1; i >= 0; i--) {
      if (queue[i].n.tick < world.tick - 300) queue.splice(i, 1);
    }
    if (!auto || paused || now - arena.userAt < 8000) return;
    queue.sort((a, b) => b.p - a.p || a.n.tick - b.n.tick);
    if (queue.length && (now >= focusUntil || queue[0].p > priority)) {
      const { n, p } = queue.shift()!;
      priority = p;
      follow = -1;
      focusUntil = now + (p === 2 ? 4000 : 3500);
      if (/全军震动/.test(n.text)) {
        slowUntil = now + 1200;
        document.body.classList.add('commander-down');
      }
      if (p === 2) follow = world.companies.find(c => n.text.startsWith(c.name))?.id ?? -1;
      arena.focus(n.x, n.y, p === 6 ? 70 : p === 3 ? 160 : p === 2 ? 110 : 125);
      return;
    }
    if (now < focusUntil && follow >= 0) {
      const c = world.companies[follow];
      arena.focus(c.x, c.y);
      return;
    }
    if (now >= focusUntil) {
      follow = -1;
      priority = 0;
    }
    if (now > focusUntil) {
      focusUntil = now + 1200;
      arena.focus(hotX, hotY, Math.max(170, Math.min(260, arena.zoom)));
    }
  }

  const debug = {
    atlas: () => atlasPreview().toDataURL(),
    getState: () => ({
      tick: world.tick,
      jitter: world.jitter,
      camera: arena.cameraInfo,
      fps: Math.round(fps),
      drawCalls: arena.drawCalls,
      tracers: arena.tracers.stats,
      chargeDrums: sound.drums,
      following: -1,
      alive: [...world.alive],
      dead: [...world.dead],
      fled: [...world.fled],
      winner: world.winner,
      ended: world.ended,
      seed: world.seed,
      map: world.layout.preset,
      biome: world.layout.biome,
      title: world.layout.title,
      weather: world.weather,
      scale: world.scale,
      lighting: arena.lighting,
      activeSmoke: arena.smoke.count,
      odds: world.odds(),
      morale: [world.armyMorale(0), world.armyMorale(1)],
      news: world.news.length,
      ...arena.gore.stats,
    }),
    setScale,
    setLighting,
    setSpeed,
    setMap: (preset: MapPresetId, seed?: number) => {
      if (!(MAP_PRESET_IDS as readonly string[]).includes(preset)) return null;
      const meta = getMapPresetMeta(preset);
      activeCampaignNode = null;
      if (scenario.mode === 'sandbox' && sandboxEditor.isOpen) {
        scenario.map = preset;
      } else {
        if (scenario.mode === 'spectator') {
          scenario = freshScenario('command');
          scenario.historicalEntry = false;
        }
        scenario.map = preset;
        scenario.weather = meta.defaultWeather;
        scenario.time = meta.defaultTime;
        scenario.light = meta.defaultLight;
        scenario.orders = [];
      }
      campaignMap.close();
      menu.close();
      reset(world.scale, seed ?? world.seed);
      hud.hideIntel();
      const url = new URL(location.href);
      url.searchParams.set('map', preset);
      history.replaceState(null, '', url);
      controls();
      return { map: world.layout.preset, title: world.layout.title, biome: world.layout.biome, seed: world.seed };
    },
    restart: () => reset(world.scale, newSeed()),
    replay: (seed: number) => reset(world.scale, seed),
    startBattle: () => placeBet(-1, 0),
    issue: (cmd: Parameters<SimWorld['issue']>[0]) => world.issue(cmd),
    setController: (faction: Faction, mode: 'ai' | 'player') => world.setController(faction, mode),
    commandLog: () => structuredClone(world.commandLog),
    world,
    bridge: commands,
    commandBridge: commands,
    openMode,
    focus: (x: number, y: number, d: number) => arena.focus(x, y, d),
    project: (x: number, y: number, height?: number) => arena.screen(x, y, height),
    stepFrames: (n: number) => {
      if (!paused || !Number.isFinite(n)) return;
      for (let i = 0; i < Math.min(15000, n) && !world.ended; i++) {
        world.step();
        arena.events(world);
        arena.advanceEffects(world, 1 / TICKS);
      }
      if (world.ended) settle();
      hud.update(world, performance.now());
      const snap = world.formations;
      commands.update(snap, world);
      unitDock.updateUnits(snap);
    },
    panTo: (x: number, z: number) => {
      arena.userAt = performance.now();
      arena.panTo(x, z);
    },
    zoomTo: (d: number) => {
      arena.userAt = performance.now();
      arena.zoomTo(d);
    },
  };
  Object.assign(window, { __arenaDebug: debug });

  reset(arena.mobileMode ? 1200 : 2400, world.seed);

  let last = performance.now();
  function frame(now: number) {
    const elapsed = Math.max(0, (now - last) / 1000);
    last = now;
    if (campaignMap.isOpen || loadingScreen.visible) {
      sound.update(Math.min(0.2, elapsed), true, world);
      requestAnimationFrame(frame);
      return;
    }
    const real = Math.min(0.2, elapsed);
    let dt = paused ? 0 : real * speed;
    if (world.winner !== null && !world.ended && !paused) {
      slowmo += elapsed;
      if (slowmo < 1.8) dt = real * 0.3;
    }
    if (now < slowUntil && !paused) dt = real * 0.3;
    else document.body.classList.remove('commander-down');

    if (skipEntry && !paused) {
      const until = performance.now() + 12;
      while (world.tick < world.deployEnd && performance.now() < until) world.step();
      if (world.tick >= world.deployEnd) {
        skipEntry = false;
        deploymentPlayback = false;
        controls();
      }
      accumulator = 0;
    } else if (!world.ended && !sandboxEditor.isOpen) {
      accumulator += dt * TICKS;
      const stepLimit = deploymentPlayback ? 8 : Math.min(8, Math.ceil(speed * 2) + 1);
      const catchUpDeadline = performance.now() + 1000 / 60;
      let steps = 0;
      while (accumulator >= 1 && !world.ended && steps < stepLimit) {
        world.step();
        arena.events(world);
        sound.step(world);
        director(now);
        accumulator--;
        steps++;
        if (world.tick === world.deployEnd) {
          deploymentPlayback = false;
          accumulator = 0;
          controls();
          break;
        }
        if (skipping && world.news.length > skipFrom) {
          const event = world.news.slice(skipFrom).find(n => n.weight >= 2);
          skipFrom = world.news.length;
          if (event) {
            setSpeed(1);
            arena.focus(event.x, event.y, 110);
            accumulator = 0;
            break;
          }
        }
        if (accumulator >= 1 && performance.now() >= catchUpDeadline) break;
      }
      if (world.ended) accumulator = 0;
      else if (accumulator >= 1) accumulator %= 1;
    }

    if (world.ended) settle();
    director(now);
    sound.update(real, paused || hud.intelOpen || sandboxEditor.isOpen || menu.isOpen || campaignMap.isOpen || (world.ended && world.winner === null), world);
    commands.edgePan(real);

    const cmdState = commands.getState();
    arena.strategy.setSelectedKeys(cmdState.selectedKeys);
    if (sandboxEditor.isOpen) {
      sandboxEditor.updateBadges();
      commands.syncOverlay(now);
    } else if (!hud.intelOpen && !menu.isOpen && !campaignMap.isOpen && !world.ended) {
      commands.syncOverlay(now);
    } else {
      arena.overlay3d.reset();
    }

    arena.render(world, real, world.ended ? real : dt, accumulator);

    const hideBanners = world.ended || hud.intelOpen || sandboxEditor.isOpen || menu.isOpen || campaignMap.isOpen || isBattleInputBlocked();
    arena.strategy.syncUnitBanners(
      labelsHost,
      commands.getUnits(),
      world.layout.width,
      arena,
      cmdState.selectedKeys,
      cmdState.inspectedKey,
      cmdState.hoveredKey,
      cmdState.groups,
      hideBanners,
    );

    fpsTime += elapsed;
    frameCount++;
    if (fpsTime >= 0.5) {
      fps = frameCount / fpsTime;
      arena.observeFps(fps);
      fpsTime = frameCount = 0;
    }

    hudTime += elapsed;
    if (hudTime > 0.15) {
      hud.update(world, now);
      miniMap.update(world);
      controls();

      if (!replaying && !hud.intelOpen && !sandboxEditor.isOpen && !menu.isOpen && !campaignMap.isOpen) {
        const snap = world.formations;
        commands.update(snap, world);
        unitDock.updateUnits(snap);
      }
      hudTime = 0;
    }

    requestAnimationFrame(frame);
  }

  document.addEventListener('visibilitychange', () => {
    last = performance.now();
  });
  requestAnimationFrame(frame);

  battleRt = {
    startCampaignBattle: node => {
      activeCampaignNode = node;
      lastCampaignWon = false;
      scenario = nodeToScenario(node);
      reset(resolveSimScale(node.scenario.scale), node.scenario.seed);
      return prepareBattleLaunch();
    },
    startDirectMap: opts => {
      activeCampaignNode = null;
      scenario = freshScenario(opts.mode ?? (opts.map ? 'command' : 'spectator'));
      if (scenario.mode === 'sandbox') {
        scenario.placements = createSandboxPreset('combined');
      }
      if (opts.map) {
        const meta = getMapPresetMeta(opts.map);
        scenario.map = opts.map;
        scenario.weather = opts.weather ?? meta.defaultWeather;
        scenario.time = opts.time ?? meta.defaultTime;
        scenario.light = opts.light ?? meta.defaultLight;
        if (scenario.mode === 'command') scenario.historicalEntry = false;
      } else {
        if (opts.weather) scenario.weather = opts.weather;
        if (opts.time) scenario.time = opts.time;
        if (opts.light) scenario.light = opts.light;
      }
      reset(arena.mobileMode ? 1200 : 2400, world.seed);
      if (opts.mode === 'sandbox') {
        openSandbox({ scenario: structuredClone(scenario), seed: world.seed });
      } else if (opts.map) {
        hud.hideIntel();
        controls();
      } else if (opts.mode === 'command') {
        openMode('command');
      }
    },
    openMode: mode => {
      activeCampaignNode = null;
      openMode(mode);
    },
    startEldritch: () => {
      activeCampaignNode = null;
      scenario = createEldritchInvasionScenario();
      reset(resolveSimScale(scenario.scale ?? 2400), world.seed);
      return prepareBattleLaunch();
    },
    resumeBattle: () => {
      controls();
    },
    replayLast: () => {
      try {
        const data = JSON.parse(localStorage.getItem('1815-last-replay') || 'null');
        if (!data) return;
        activeCampaignNode = null;
        scenario = data.scenario;
        reset(data.scale, data.seed);
        world.replay(data.seed, data.scale, data.log);
        world.setVisualObstacles(arena.getVisualObstacles());
        replaying = true;
        commands.reset([], false);
        return prepareBattleLaunch();
      } catch {
        /* ignore corrupted replay */
      }
    },
    present: () => arena.render(world, 0, 0, 0),
    controls,
  };
  return battleRt;
  }
}

// A stalled request may finish later. Ignore its late reports and keep the next exhibition independent.
async function withLoadDeadline<T>(load: (report: LoadingProgress) => Promise<T>, progress: LoadingProgress): Promise<T> {
  let timer = 0;
  let active = true;
  let expire!: () => void;
  const stalled = new Promise<never>((_, reject) => {
    expire = () => reject(new Error('资源传输长时间无响应，请重新载入卷宗'));
  });
  function renew() {
    clearTimeout(timer);
    timer = window.setTimeout(expire, 90000);
  }
  renew();
  try {
    return await Promise.race([load((fraction, label) => {
      if (active) { renew(); progress(fraction, label); }
    }), stalled]);
  } finally {
    active = false;
    clearTimeout(timer);
  }
}

function showLoadError(error: unknown) {
  loadingScreen.forceHide();
  console.error(error);
  const notice = document.getElementById('notice')!;
  notice.hidden = false;
  notice.textContent = '战场加载失败 · ' + (error instanceof Error ? error.message : String(error));
}

start().catch(showLoadError);
