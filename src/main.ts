import { ModeMenu } from './client/modes/modeMenu';
import { CommandController, type UnitOrder } from './client/command/commandController';
import type { CommandActionId, CommandBridge, CommandSelectionState } from './client/command/commandBridge';
import { artPath, portraitKey } from './client/artLoader';
import { freshScenario, type Scenario } from './sim/scenario';
import { setLayout } from './sim/maps';
import type { UnitView } from './sim/formationSnapshot';
import './style.css';
import './client/mobileHud.css';
import './client/modes/battle.css';

import { BattleSound } from './client/battleSound';
import { TacticalMiniMap } from './client/tacticalMiniMap';
import { atlasPreview } from './client/renderer3d/spriteAtlas';
import type { News } from './sim/arenaTypes';
import { SimWorld } from './sim/world';
import { simulationScales, TICKS, type Scale, type Faction } from './sim/arenaTypes';
import { ArenaRenderer3d, isBattleInputBlocked } from './client/renderer3d/arenaRenderer3d';
import { lightings, type Lighting } from './client/renderer3d/lightingPresets';
import { Hud, payout, type Purse, type Bet } from './client/hud';

const PURSE_KEY = 'napoleon-1815-purse';
function loadPurse(): Purse {
    try { const p = JSON.parse(localStorage.getItem(PURSE_KEY) || ''); if (p && p.points > 0) return p; } catch { /* 首次游玩 */ }
    return { points: 100, wins: 0, losses: 0, streak: 0 };
}
const newSeed = () => (Math.random() * 2 ** 32) >>> 0;

/**
 * Lightweight temporary bottom-bar UI adapter consuming CommandBridge strictly via its public contract.
 * R5-05 will swap this for UnitDock / Napoleon UI without modifying CommandController or 3D overlays.
 */
function mountCommandDock(bridge: CommandBridge, isActive: () => boolean) {
    const bar = document.createElement('div');
    bar.className = 'command-bar';
    bar.hidden = true;
    bar.innerHTML = '<section aria-label="单位卡片"></section><nav aria-label="指挥命令"></nav><small aria-live="polite"></small>';

    const sideButton = document.createElement('button');
    sideButton.className = 'side-switch';
    sideButton.onclick = () => bridge.setActiveSide(bridge.getState().activeSide ? 0 : 1);
    bar.prepend(sideButton);

    const details = document.createElement('aside');
    details.className = 'unit-detail';
    details.hidden = true;
    details.innerHTML = '<img alt=""><div><b></b><p></p><meter min="0" max="100"></meter></div>';
    bar.append(details);
    document.body.append(bar);

    const actions: Array<[CommandActionId, string, string, string]> = [
        ['line', '横队', '━', 'Alt+1'],
        ['column', '纵队', '▥', 'Alt+2'],
        ['square', '方阵', '□', 'Alt+3'],
        ['skirmish', '散兵', '⁙', 'Alt+4'],
        ['diamond', '骑阵', '◇', ''],
        ['limber', '炮车', '⚙', ''],
        ['halt', '停止', '■', 'H'],
        ['run', '跑步', '»', 'R'],
        ['charge', '冲锋', '⚔', 'C'],
        ['fire', '自主射击', '✷', 'F'],
        ['withdraw', '后撤', '↶', 'Backspace'],
    ];

    const nav = bar.querySelector('nav')!;
    for (const [id, label, glyph, hotkey] of actions) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = `${glyph} ${label}`;
        b.title = hotkey ? `${label} (${hotkey})` : label;
        b.dataset.action = id;
        let touchStart: { x: number; y: number } | undefined;
        let lastTap = -Infinity;
        b.onpointerdown = e => { if (e.pointerType === 'touch') touchStart = { x: e.clientX, y: e.clientY }; };
        b.onpointercancel = () => { touchStart = undefined; };
        b.onpointerup = e => {
            if (e.pointerType === 'touch' && touchStart && Math.hypot(e.clientX - touchStart.x, e.clientY - touchStart.y) < 8) {
                lastTap = performance.now();
                bridge.executeAction(id);
            }
            touchStart = undefined;
        };
        b.onclick = e => { if (e.detail === 0 || performance.now() - lastTap > 600) bridge.executeAction(id); };
        nav.append(b);
    }

    const cards = new Map<string, HTMLButtonElement>();
    const section = bar.querySelector('section')!;
    const feedbackEl = bar.querySelector('small')!;
    let feedbackMsg = '';

    const variantPortraits: Record<string, string> = {
        voltigeur: 'rifleman',
        rifles: 'rifleman',
        horse_battery: 'horse_artillery',
        hussar: 'hussar',
        howitzer: 'howitzer',
        lancer: 'lancer',
    };

    const sync = (state: Readonly<CommandSelectionState>) => {
        const units = bridge.getUnits?.() ?? [];
        const active = isActive();
        bar.hidden = !active;
        if (!active) return;

        sideButton.textContent = state.activeSide ? '联军 ▸' : '法军 ▸';
        sideButton.disabled = state.controllableSides.length === 1;

        const order = ['line_infantry', 'guard_grenadier', 'cuirassier', 'field_cannon', 'bannerman'];
        const ownedCards = units
            .filter(u => u.faction === state.activeSide)
            .sort((a, b) => Number(a.staff) - Number(b.staff) || order.indexOf(a.kind) - order.indexOf(b.kind) || a.id - b.id);

        for (const u of ownedCards) {
            let b = cards.get(u.key);
            if (!b) {
                b = document.createElement('button');
                b.type = 'button';
                b.dataset.unit = u.key;
                b.innerHTML = '<img alt=""><span></span><em></em><i></i><i></i><i class="ammo-meter"></i><sup></sup>';
                const pKey = u.variant && variantPortraits[u.variant]
                    ? `portrait_${variantPortraits[u.variant]}`
                    : portraitKey(u.kind, u.faction);
                b.querySelector('img')!.src = artPath(pKey);
                b.onmouseenter = () => bridge.setHoveredKey(u.key);
                b.onmouseleave = () => bridge.setHoveredKey('');
                b.onclick = e => bridge.selectKeys([u.key], { additive: e.shiftKey, toggle: e.ctrlKey, inspect: u.key });
                b.ondblclick = () => bridge.focusUnit(u.key);
                section.append(b);
                cards.set(u.key, b);
            }
            b.querySelector('span')!.textContent = u.name;
            b.querySelector('em')!.textContent = `${u.alive}/${u.peak} · ${u.status}` + (u.ammoDisplay ? ` · ${u.ammoDisplay}` : '');
            b.querySelector('sup')!.textContent = [...state.groups].filter(([, keys]) => keys.includes(u.key)).map(([id]) => id).join(' ');
            b.className = 'unit-card ' + u.condition + (u.underFire ? ' under-fire' : '');
            b.style.setProperty('--strength', `${(100 * u.alive) / Math.max(1, u.peak)}%`);
            b.style.setProperty('--morale', `${Math.min(100, (100 * u.morale) / Math.max(1, u.maxMorale))}%`);
            b.dataset.faction = String(u.faction);
            b.classList.toggle('low-morale', u.morale < 35);
            b.style.setProperty('--ammo', `${(100 * u.ammo) / Math.max(1, u.maxAmmo)}%`);
            b.title = `士气 ${Math.round(u.morale)} · 弹药 ${u.ammoDisplay || u.ammo} · 疲劳 ${Math.round(u.fatigue * 100)}%`;
            b.setAttribute('aria-pressed', String(state.selectedKeys.has(u.key)));
            b.style.backgroundImage = `linear-gradient(90deg,#547c6e ${(100 * u.alive) / u.peak}%,transparent 0),linear-gradient(90deg,#bfa25e ${u.morale}%,transparent 0)`;
            b.style.backgroundSize = '100% 3px,100% 3px';
            b.style.backgroundPosition = 'left bottom,left 4px bottom';
            b.style.backgroundRepeat = 'no-repeat';
        }

        for (const [key, card] of cards) {
            if (!ownedCards.some(u => u.key === key)) {
                card.remove();
                cards.delete(key);
            }
        }

        const inspected = units.find(u => u.key === state.inspectedKey);
        details.hidden = !inspected;
        if (inspected) {
            const pKey = inspected.variant && variantPortraits[inspected.variant]
                ? `portrait_${variantPortraits[inspected.variant]}`
                : portraitKey(inspected.kind, inspected.faction);
            details.querySelector('img')!.src = artPath(pKey);
            details.querySelector('b')!.textContent = `${inspected.faction ? '反法同盟' : '法兰西帝国'} · ${inspected.name}`;
            details.querySelector('meter')!.value = (100 * inspected.morale) / Math.max(1, inspected.maxMorale);
            const formLabels: Record<string, string> = {
                line: '横队', square: '方阵', column: '纵队', skirmish: '散兵',
                diamond: '菱形', wedge: '楔形', staff: '参谋', battery: '炮列',
            };
            const ammoText = inspected.ammoDisplay ? `弹药 ${inspected.ammoDisplay}` : `弹药 ${inspected.ammo}/${inspected.maxAmmo}`;
            details.querySelector('p')!.textContent =
                `${inspected.status}　${formLabels[inspected.formation] ?? inspected.formation}　兵力 ${inspected.alive}/${inspected.peak}　士气 ${Math.round(inspected.morale)}/${Math.round(inspected.maxMorale)}　${ammoText}　疲劳 ${Math.round(inspected.fatigue * 100)}%　击败 ${inspected.kills}　${inspected.firing ? '自主射击' : '停止射击'}${inspected.underFire ? '　正在受击' : ''}`;
        }

        const selectedOwned = units.filter(u => state.selectedKeys.has(u.key) && state.controllableSides.includes(u.faction) && u.faction === state.activeSide);
        nav.hidden = !selectedOwned.length;
        for (const b of nav.querySelectorAll<HTMLButtonElement>('[data-action]')) {
            const act = b.dataset.action as CommandActionId;
            b.hidden = act === 'diamond'
                ? !selectedOwned.some(u => u.kind === 'cuirassier')
                : act === 'limber'
                    ? !selectedOwned.some(u => u.kind === 'field_cannon')
                    : false;
            const pressed = act === 'run'
                ? state.runningMode
                : act === 'fire'
                    ? selectedOwned.some(u => u.firing)
                    : selectedOwned.length > 0 && selectedOwned.every(u => u.formation === act);
            b.setAttribute('aria-pressed', String(pressed));
        }

        feedbackEl.textContent = feedbackMsg || (state.selectedKeys.size ? `已选 ${state.selectedKeys.size} 支 · 右键移动/拖线排阵/点敌进攻` : '左键点选/框选 · 右键空闲可拖屏');
    };

    bridge.onFeedback(fb => {
        feedbackMsg = fb.message;
        feedbackEl.textContent = fb.message;
    });
    bridge.onStateChange(sync);

    return { refresh: () => sync(bridge.getState()), clearFeedback: () => { feedbackMsg = ''; } };
}

async function start() {
    const params = new URLSearchParams(location.search);
    const world = new SimWorld(1200, Number(params.get('seed')) || newSeed()), canvas = document.querySelector<HTMLCanvasElement>('#battlefield')!;
    const arena = await ArenaRenderer3d.create(canvas);
    let scenario: Scenario = freshScenario(), replaying = false;
    let paused = true, speed = 1, accumulator = 0, slowmo = 0, fps = 0, frameCount = 0, fpsTime = 0, hudTime = 0;
    let skipping = false, skipFrom = 0;
    let auto = true, focusUntil = 0, lastFocusNews = 0, hotX = world.frontline().x, hotY = world.frontline().y, settled = false;
    let priority = 0, follow = -1, slowUntil = 0;
    const queue: { n: News; p: number }[] = [];
    let purse = loadPurse(), bet: Bet | null = null;
    const hud = new Hud(document.querySelector('#hud')!, {
        zoom: f => arena.zoomBy(f),
        next: () => {
            if (hud.intelOpen || world.ended) return;
            skipFrom = world.news.length; setSpeed(4); skipping = true;
        },
        jump: (x, y) => { arena.userAt = performance.now(); arena.focus(x, y, 95); },
        scale: setScale,
        light: cycleLighting,
        pause: toggle,
        speed: setSpeed,
        restart: () => restartMode(),
        replay: () => replayBattle(),
        home: () => { arena.userAt = performance.now(); arena.home(world); },
        auto: () => { auto = !auto; controls(); },
        bet: placeBet,
    });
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

    const commands = new CommandController(canvas, arena, (u: UnitView, cmd: UnitOrder) => {
        const x = cmd.x === undefined ? undefined : Math.max(2, Math.min(world.layout.width - 2, cmd.x));
        const y = cmd.y === undefined ? undefined : Math.max(2, Math.min(world.layout.height - 2, cmd.y));
        return world.issue({ ...cmd, x, y, tick: world.tick + 1, faction: u.faction, unitKind: u.unitKind, units: [u.id] }).ok;
    }, () => world);
    const dock = mountCommandDock(commands, () => commands.isActive());

    const menu = new ModeMenu((seed, setup) => {
        const preview = new SimWorld(world.scale, seed); preview.reset((setup.scale ?? 2400) as Scale, seed, setup);
        const stations = preview.plans.flatMap(plan => plan.destinations.map(d => ({ company: d.company, faction: plan.faction, name: preview.companies[d.company].name, x: d.x / preview.layout.width, y: d.y / preview.layout.height })));
        setLayout(world.layout);
        return stations;
    }, draft => {
        scenario = draft.scenario;
        reset((scenario.scale ?? world.scale) as Scale, draft.seed);
        if (scenario.mode !== 'spectator') placeBet(-1, 0);
    }, () => { paused = true; controls(); }, (s, seed) => {
        const preview = new SimWorld(1200, seed); preview.reset(1200, seed, s); setLayout(world.layout); return preview.layout;
    });

    function openMode(mode: Scenario['mode'] | 'menu' | 'settings') { menu.open(mode, { scenario, seed: world.seed }); }
    function restartMode() { if (scenario.mode === 'spectator') reset(world.scale, newSeed()); else openMode(scenario.mode); }
    function replayBattle() {
        const record = structuredClone(world.commandLog);
        reset(world.scale, world.seed); world.replay(world.seed, world.scale, record); replaying = true; commands.reset([], false); dock.refresh(); placeBet(-1, 0);
    }

    const news = document.createElement('button');
    news.className = 'news-toggle'; news.textContent = '战报';
    news.onclick = () => document.body.classList.toggle('news-open');
    document.querySelector('#hud')!.append(news);

    const settings = document.createElement('button');
    settings.textContent = '设置';
    settings.onclick = () => openMode('settings');
    document.querySelector('#hud nav.controls')!.append(settings);

    const modesButton = document.createElement('button');
    modesButton.className = 'labeled'; modesButton.textContent = '模式';
    modesButton.onclick = () => openMode('menu');
    document.querySelector('#hud nav.controls')?.prepend(modesButton);

    function menuLinks() {
        const host = document.querySelector('.intel-card');
        if (!host) return;
        const links = document.createElement('nav');
        links.className = 'mode-links';
        links.setAttribute('aria-label', '游戏模式');
        for (const [label, mode] of [['指挥会战', 'command'], ['沙盒', 'sandbox'], ['设置', 'settings']] as const) {
            const b = document.createElement('button');
            b.className = 'mode-trigger'; b.textContent = label; b.onclick = () => openMode(mode);
            links.append(b);
        }
        if (localStorage.getItem('1815-last-replay')) {
            const replay = document.createElement('button');
            replay.className = 'mode-trigger'; replay.textContent = '重演上局';
            replay.onclick = () => {
                try {
                    const data = JSON.parse(localStorage.getItem('1815-last-replay')!);
                    scenario = data.scenario; reset(data.scale, data.seed); world.replay(data.seed, data.scale, data.log);
                    replaying = true; commands.reset([], false); dock.refresh(); placeBet(-1, 0);
                } catch { replay.textContent = '存档无法读取'; }
            };
            links.append(replay);
        }
        host.prepend(links);
    }

    const skipDeployment = document.createElement('button');
    skipDeployment.type = 'button'; skipDeployment.className = 'labeled'; skipDeployment.textContent = '跳过部署';
    document.querySelector('#hud nav.controls')?.append(skipDeployment);
    let deploymentPlayback = false;

    const hasEntering = () => world.companies.some(c => c.entering) || world.tick < world.deployEnd;

    skipDeployment.onclick = () => {
        if (hud.intelOpen || !hasEntering()) return;
        world.skipDeployment();
        deploymentPlayback = false;
        accumulator = 0;
        const fl = world.frontline();
        arena.userAt = performance.now();
        arena.focus(fl.x, fl.y, Math.max(arena.zoom, 195));
        commands.update(world.formations, world);
        dock.refresh();
        controls();
    };

    function controls() {
        const hideSkip = hud.intelOpen || !hasEntering();
        skipDeployment.hidden = hideSkip;
        skipDeployment.style.display = hideSkip ? 'none' : '';
        document.body.classList.toggle('game-paused', paused);
        document.body.classList.toggle('in-battle', !hud.intelOpen);
        hud.controls(world.scale, arena.lighting, paused, speed, auto, purse, bet);
    }

    function reset(scale: Scale, seed: number) {
        speed = 1; deploymentPlayback = false; replaying = false; skipping = false;
        world.reset(scale, seed, scenario);
        arena.reset();
        hud.hideVictory();
        const controllable = ([0, 1] as const).filter(f => scenario.controls[f] === 'player');
        commands.reset(controllable, true);
        dock.clearFeedback();
        auto = scenario.mode === 'spectator';
        arena.setLighting(world.weather === 'rain' ? 'storm' : world.weather === 'fog' ? 'fog' : 'golden');
        arena.lights.setTime(scenario.time ?? 'morning');
        if (scenario.light !== 'auto') arena.setLighting(scenario.light);
        document.body.dataset.mode = scenario.mode;
        const subtitle = document.querySelector('.mast p');
        if (subtitle) subtitle.textContent = { spectator: '千军斗蛐蛐 · 押注观战', command: '指挥会战', sandbox: '沙盒会战' }[scenario.mode];
        const restart = document.querySelector<HTMLButtonElement>('#restart');
        if (restart) { restart.textContent = scenario.mode === 'spectator' ? '新战局' : '重新部署'; restart.title = restart.textContent; }
        paused = true; slowmo = accumulator = 0; settled = false; priority = 0; follow = -1; slowUntil = 0; queue.length = 0;
        document.body.classList.remove('commander-down');
        bet = null; lastFocusNews = 0; focusUntil = 0;
        const p = world.frontline(); hotX = p.x; hotY = p.y; arena.focus(p.x, p.y, 330);
        const url = new URL(location.href); url.searchParams.set('seed', String(seed)); history.replaceState(null, '', url);
        hud.intel(world, purse);
        if (scenario.mode !== 'spectator') hud.hideIntel();
        menuLinks();
        controls();
        hud.update(world, performance.now());
        commands.update(world.formations, world);
        dock.refresh();
    }

    let openingCompany = -1;
    function entryFocus() {
        const faction: Faction = scenario.controls[1] === 'player' && scenario.controls[0] !== 'player' ? 1 : 0;
        const candidates = world.companies.filter(c => c.faction === faction && c.line !== 5);
        const first = candidates.sort((a, b) => Math.abs(a.y - world.layout.height / 2) - Math.abs(b.y - world.layout.height / 2))[0];
        if (first) {
            openingCompany = first.id;
            if (faction) arena.rotateBy(Math.PI);
            if (scenario.mode === 'sandbox' && world.deployEnd === 0) {
                const fl = world.frontline();
                arena.entryCamera(fl.x, fl.y, 175);
                return;
            }
            const margin = scenario.historicalEntry ? 680 : 290;
            arena.entryCamera(faction ? world.layout.width - margin : margin, scenario.historicalEntry ? world.layout.height / 2 : first.y, scenario.historicalEntry ? 85 : 130);
        }
    }

    function placeBet(side: Faction | -1, stake: number) {
        if (side !== -1 && stake > 0 && stake <= purse.points) {
            const p = world.openingOdds; bet = { side, stake, payout: payout(side ? 1 - p : p) };
        }
        hud.hideIntel();
        if (innerWidth <= 600 && innerHeight > innerWidth && !sessionStorage.getItem('1815-orientation')) {
            sessionStorage.setItem('1815-orientation', '1');
            const tip = document.createElement('div'); tip.className = 'orientation-tip glass'; tip.textContent = '横屏观战效果更佳';
            document.body.append(tip); setTimeout(() => tip.remove(), 3200);
        }
        sound.onBattleStart(side);
        deploymentPlayback = world.tick < world.deployEnd;
        paused = false;
        entryFocus();
        commands.update(world.formations, world);
        dock.refresh();
        controls();
    }

    function settle() {
        if (settled || world.winner === null) return;
        settled = true;
        let delta = 0;
        if (bet) {
            const won = bet.side === world.winner;
            delta = won ? Math.round(bet.stake * (bet.payout - 1)) : -bet.stake;
            purse.points += delta; purse.streak = won ? purse.streak + 1 : 0; if (won) purse.wins++; else purse.losses++;
            if (purse.points <= 0) purse = { ...purse, points: 100 };
            localStorage.setItem(PURSE_KEY, JSON.stringify(purse));
        }
        if (!replaying) {
            try { localStorage.setItem('1815-last-replay', JSON.stringify({ scenario, seed: world.seed, scale: world.scale, log: world.commandLog })); }
            catch { /* The current battle remains replayable when browser storage is full. */ }
        }
        hud.victory(world, bet, delta, purse);
        controls();
    }

    function toggle() { if (hud.intelOpen) return; paused = !paused; controls(); }
    function cycleLighting() { arena.setLighting(lightings[(lightings.indexOf(arena.lighting) + 1) % lightings.length]); controls(); }
    function setLighting(mode: Lighting) { if (lightings.includes(mode)) { arena.setLighting(mode); controls(); } }
    function setScale(n: number) { if (scenario.mode === 'sandbox' || !simulationScales.includes(n as Scale)) return; reset(n as Scale, world.seed); if (scenario.mode === 'command') openMode('command'); }
    function setSpeed(n: number) { deploymentPlayback = false; skipping = false; if (n === 0) { paused = true; controls(); return; } if ([.5, 1, 2, 4].includes(n)) { speed = n; if (!hud.intelOpen) paused = false; controls(); } }

    // KeyR intentionally NOT bound here (R is exclusively Toggle Run inside CommandController!)
    window.addEventListener('keydown', e => {
        if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || isBattleInputBlocked(e.target)) return;
        if (e.code === 'Space') {
            e.preventDefault();
            if (hud.intelOpen) placeBet(-1, 0); else toggle();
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
        for (const e of world.events) if (e.type === 'death') { hotX += (e.x - hotX) * .03; hotY += (e.y - hotY) * .03; }
        while (lastFocusNews < world.news.length) {
            const n = world.news[lastFocusNews++];
            const p = /全军震动|全线崩溃/.test(n.text) ? 6 : /近卫军.*(出击|退却)|预备队从/.test(n.text) ? 5 : /兑现了诺言|终于赶到/.test(n.text) ? 4 : /全面崩溃/.test(n.text) ? 3 : /马刀|撞进|七零八落/.test(n.text) ? 2 : /上刺刀/.test(n.text) ? 1 : 0;
            if (p) queue.push({ n, p });
        }
        for (let i = queue.length - 1; i >= 0; i--) if (queue[i].n.tick < world.tick - 300) queue.splice(i, 1);
        if (!auto || paused || now - arena.userAt < 8000) return;
        queue.sort((a, b) => b.p - a.p || a.n.tick - b.n.tick);
        if (queue.length && (now >= focusUntil || queue[0].p > priority)) {
            const { n, p } = queue.shift()!; priority = p; follow = -1;
            focusUntil = now + (p === 2 ? 4000 : 3500);
            if (/全军震动/.test(n.text)) { slowUntil = now + 1200; document.body.classList.add('commander-down'); }
            if (p === 2) follow = world.companies.find(c => n.text.startsWith(c.name))?.id ?? -1;
            arena.focus(n.x, n.y, p === 6 ? 70 : p === 3 ? 160 : p === 2 ? 110 : 125);
            return;
        }
        if (now < focusUntil && follow >= 0) { const c = world.companies[follow]; arena.focus(c.x, c.y); return; }
        if (now >= focusUntil) { follow = -1; priority = 0; }
        if (now > focusUntil) { focusUntil = now + 1200; arena.focus(hotX, hotY, Math.max(170, Math.min(260, arena.zoom))); }
    }

    const debug = {
        atlas: () => atlasPreview().toDataURL(),
        getState: () => ({
            tick: world.tick, jitter: world.jitter, camera: arena.cameraInfo, fps: Math.round(fps), drawCalls: arena.drawCalls, tracers: arena.tracers.stats,
            chargeDrums: sound.drums, following: -1, alive: [...world.alive], dead: [...world.dead], fled: [...world.fled],
            winner: world.winner, ended: world.ended, seed: world.seed, weather: world.weather, scale: world.scale, lighting: arena.lighting, activeSmoke: arena.smoke.count,
            odds: world.odds(), morale: [world.armyMorale(0), world.armyMorale(1)], news: world.news.length, ...arena.gore.stats,
        }),
        setScale, setLighting, setSpeed,
        restart: () => reset(world.scale, newSeed()),
        replay: (seed: number) => reset(world.scale, seed),
        startBattle: () => placeBet(-1, 0),
        issue: (cmd: Parameters<SimWorld['issue']>[0]) => world.issue(cmd),
        setController: (faction: Faction, mode: 'ai' | 'player') => world.setController(faction, mode),
        commandLog: () => structuredClone(world.commandLog),
        world, openMode, commandBridge: commands,
        focus: (x: number, y: number, d: number) => arena.focus(x, y, d),
        project: (x: number, y: number, height?: number) => arena.screen(x, y, height),
        stepFrames: (n: number) => {
            if (!paused || !Number.isFinite(n)) return;
            for (let i = 0; i < Math.min(15000, n) && !world.ended; i++) { world.step(); arena.events(world); arena.advanceEffects(world, 1 / TICKS); }
            if (world.ended) settle();
            hud.update(world, performance.now());
            commands.update(world.formations, world);
            dock.refresh();
        },
        panTo: (x: number, z: number) => { arena.userAt = performance.now(); arena.panTo(x, z); },
        zoomTo: (d: number) => { arena.userAt = performance.now(); arena.zoomTo(d); },
    };
    Object.assign(window, { __arenaDebug: debug });

    reset(arena.mobileMode ? 1200 : 2400, world.seed);
    document.getElementById('notice')!.hidden = true;
    openMode('menu');
    let last = performance.now();
    const labelsHost = document.getElementById('labels');

    function frame(now: number) {
        const elapsed = Math.max(0, (now - last) / 1000); last = now;
        const real = Math.min(.2, elapsed); let dt = paused ? 0 : real * (speed);
        if (world.winner !== null && !world.ended && !paused) { slowmo += elapsed; if (slowmo < 1.8) dt = real * .3; }
        if (now < slowUntil && !paused) dt = real * .3; else document.body.classList.remove('commander-down');

        if (!world.ended) {
            accumulator += dt * TICKS;
            const stepLimit = deploymentPlayback ? 8 : Math.min(8, Math.ceil(speed * 2) + 1);
            const catchUpDeadline = performance.now() + 1000 / 60;
            let steps = 0;
            while (accumulator >= 1 && !world.ended && steps < stepLimit) {
                world.step(); arena.events(world); sound.step(world); director(now); accumulator--; steps++;
                if (world.tick === world.deployEnd) { deploymentPlayback = false; accumulator = 0; controls(); break; }
                if (skipping && world.news.length > skipFrom) {
                    const event = world.news.slice(skipFrom).find(n => n.weight >= 2); skipFrom = world.news.length;
                    if (event) { setSpeed(1); arena.focus(event.x, event.y, 110); accumulator = 0; break; }
                }
                if (accumulator >= 1 && performance.now() >= catchUpDeadline) break;
            }
            if (world.ended) accumulator = 0;
            else if (accumulator >= 1) accumulator %= 1;
        }

        if (world.ended) settle();
        director(now);
        sound.update(real, paused || hud.intelOpen || (world.ended && world.winner === null), world);
        commands.edgePan(real);

        // Update 3D ground tactical overlay and 3D flag selection highlight right before arena.render()
        const cmdState = commands.getState();
        arena.strategy.setSelectedKeys(cmdState.selectedKeys);
        if (!hud.intelOpen) commands.syncOverlay(now);
        else arena.overlay3d.reset();

        arena.render(world, real, world.ended ? real : dt, accumulator);

        // Smooth 60fps battalion banner overlay synced 1:1 with unit dock names & group numbers
        const hideBanners = world.ended || hud.intelOpen || isBattleInputBlocked();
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

        fpsTime += elapsed; frameCount++;
        if (fpsTime >= .5) { fps = frameCount / fpsTime; arena.observeFps(fps); fpsTime = frameCount = 0; }
        hudTime += elapsed;
        if (hudTime > .15) {
            hud.update(world, now);
            miniMap.update(world);
            if (!replaying && !hud.intelOpen) {
                commands.update(world.formations, world);
                dock.refresh();
                const hideSkip = hud.intelOpen || !hasEntering();
                skipDeployment.hidden = hideSkip;
                skipDeployment.style.display = hideSkip ? 'none' : '';
            }
            hudTime = 0;
        }
        requestAnimationFrame(frame);
    }

    document.addEventListener('visibilitychange', () => { last = performance.now(); });
    requestAnimationFrame(frame);
}

start().catch((error: unknown) => {
    console.error(error);
    const notice = document.getElementById('notice')!;
    notice.hidden = false;
    notice.textContent = '战场加载失败 · ' + (error instanceof Error ? error.message : String(error));
});
