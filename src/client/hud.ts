import { CAPTURE_TICKS } from '../sim/campaignObjectives';
import { sectorOf, terrainText } from '../sim/maps';
import { showDeployment, showDebrief } from './battlePlansView';
import { scales, TRAITS, WEATHER, type Scale, type Faction, type Company } from '../sim/arenaTypes';
import type { Scenario } from '../sim/scenario';
import type { Lighting } from './renderer3d/lightingPresets';
import { ARMY, type SimWorld } from '../sim/world';
import { flagBadge, LAUREL_CREST_SVG, svgIcon, type IconName } from './ui/icons';

const LIGHT_LABEL: Record<Lighting, [IconName, string]> = {
  golden: ['sun', '黄金斜阳'],
  eldritch_eclipse:['sun','旧日日蚀'],
  abyssal_fog:['fog','深海诡雾'],
  storm: ['storm', '阴云血战'],
  fog: ['fog', '晨雾弥漫'],
};

const ELDRITCH_SIGIL_BADGE = `<span class="flag-badge flag-eldritch" title="星渊旧日入侵" aria-hidden="true" style="display:inline-flex;align-items:center;justify-content:center;width:20px;height:14px;border:1px solid #9e3a46;background:radial-gradient(circle at 50% 45%,#58121c,#140a16);border-radius:2px;"><svg viewBox="0 0 20 14" width="18" height="12"><circle cx="10" cy="7" r="4.2" fill="#120710" stroke="#c94b54" stroke-width="1.1"/><circle cx="10" cy="7" r="1.4" fill="#d8685a"/><path d="M3 11 Q6 8 10 9 Q14 8 17 11" fill="none" stroke="#8a3548" stroke-width="1"/></svg></span>`;

const MODE_SUBTITLE: Record<Scenario['mode'], string> = {
  spectator: '千军斗蛐蛐 · 押注观战',
  command: '战术会战 · 实时指挥',
  sandbox: '沙盒演兵 · 全屏推演',
};

export const formatTime = (ticks: number) => {
  const s = Math.floor(ticks / 30);
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
};

const esc = (s: string) =>
  s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export const payout = (p: number) => Math.round(Math.min(5, Math.max(1.1, 0.94 / Math.max(0.01, p))) * 20) / 20;

export interface Purse {
  points: number;
  wins: number;
  losses: number;
  streak: number;
}

export interface Bet {
  side: Faction;
  stake: number;
  payout: number;
}

export interface HudControls {
  next: () => void;
  zoom: (factor: number) => void;
  jump: (x: number, y: number) => void;
  scale: (n: Scale) => void;
  light: () => void;
  pause: () => void;
  speed: (n: number) => void;
  restart: () => void;
  replay: () => void;
  home: () => void;
  auto: () => void;
  bet: (side: Faction | -1, stake: number) => void;
  openMenu: () => void;
  openSettings: () => void;
  skipDeploy: () => void;
  sandboxReset: () => void;
  returnCampaign?: () => void;
}

export interface HudControlState {
  scale: Scale;
  light: Lighting;
  paused: boolean;
  speed: number;
  auto: boolean;
  purse: Purse;
  bet: Bet | null;
  mode: Scenario['mode'];
  hasEntering: boolean;
  inBattle: boolean;
}

function roster(w: SimWorld, f: Faction) {
  const n = { line: 0, guard: 0, cav: 0, guns: 0 };
  for (const c of w.companies) {
    if (c.faction === f && c.line !== 5) {
      if (c.kind === 'field_cannon') n.guns += c.alive;
      else if (c.kind === 'cuirassier') n.cav += c.alive;
      else if (c.kind === 'guard_grenadier') n.guard += c.alive;
      else n.line += c.alive;
    }
  }
  return n;
}

export class Hud {
  private root: HTMLElement;
  private stakeAmount = 25;
  private shownNews = 0;
  private headlineUntil = 0;
  private newsOpened = false;
  private setNewsOpenFn?: (open: boolean) => void;
  private touchTipTriggered = false;

  private maybeShowTouchTip() {
    if (this.touchTipTriggered) return;
    try {
      if (!window.matchMedia?.('(pointer: coarse)').matches) return;
      if (sessionStorage.getItem('1815-touch-tip')) return;
      sessionStorage.setItem('1815-touch-tip', '1');
    } catch {
      return;
    }
    this.touchTipTriggered = true;
    const tip = document.createElement('div');
    tip.className = 'touch-gesture-tip';
    tip.setAttribute('role', 'status');
    tip.setAttribute('aria-live', 'polite');
    tip.textContent = '点兵牌选军 · 点地行军 · 拖拽画阵线 · 双指缩放';
    this.root.append(tip);
    window.setTimeout(() => {
      tip.classList.add('is-fading');
      window.setTimeout(() => tip.remove(), 480);
    }, 3200);
  }

  closeNews() {
    this.setNewsOpenFn?.(false);
  }

  private get<T extends HTMLElement = HTMLElement>(id: string): T {
    return this.root.querySelector<T>('#' + id)!;
  }

  constructor(root: HTMLElement, private cb: HudControls) {
    this.root = root;
    root.innerHTML = `
      <header class="hud-mast">
        <div class="hud-mast-crest">${LAUREL_CREST_SVG}</div>
        <div class="hud-mast-text">
          <h1>Napoléon <span>1815</span></h1>
          <p id="mast-sub">战术会战 · 实时指挥</p>
        </div>
      </header>

      <button type="button" id="news-toggle" class="news-toggle" aria-expanded="false" aria-controls="news-drawer">
        ${svgIcon('news')}<span><em class="btn-text-collapse" style="font-style:normal">军情</em>战报</span><i class="news-dot" aria-hidden="true"></i>
      </button>

      <aside id="news-drawer" class="news-drawer napoleon-panel" hidden aria-label="战地军情简报">
        <div class="news-drawer-head">
          <span>战地军情记录</span>
          <div class="news-drawer-actions">
            <button type="button" id="major" class="major-btn" aria-pressed="false">只看大事</button>
            <button type="button" id="news-close" class="major-btn" aria-label="收起战报">收起</button>
          </div>
        </div>
        <ol id="ticker" class="ticker" aria-live="polite"></ol>
      </aside>

      <section class="hud-topbar napoleon-panel" aria-label="双方战局">
        <div class="topbar-row">
          <div class="army">
            ${flagBadge(0)}
            <div class="army-meta"><b>法兰西帝国</b><small id="gen0"></small></div>
            <strong id="fr">0</strong>
          </div>
          <div class="topbar-center">
            <span class="clock">${svgIcon('clock')}<time id="clock">00:00</time></span>
            <span class="topbar-odds"><span id="odds0">50%</span> · <span id="odds1">50%</span></span>
          </div>
          <div class="army east">
            <strong id="gb">0</strong>
            <div class="army-meta"><b>反法同盟</b><small id="gen1"></small></div>
            <span id="flag1-slot">${flagBadge(1)}</span>
          </div>
        </div>
        <div class="topbar-meters">
          <span class="morale-track" title="法军士气"><i id="m0"></i></span>
          <div class="balance-bar" title="有效兵力比例"><i id="ratio"></i></div>
          <span class="morale-track east" title="联军士气"><i id="m1"></i></span>
        </div>
        <div id="defense-san" hidden aria-label="防线理智"><span>防线理智</span><meter min="0" max="100" value="100"></meter><b>100%</b></div>
        <div id="topbar-objectives" class="topbar-objectives" hidden aria-label="战场战略据点"></div>
        <div id="topbar-status" class="topbar-status-pill" hidden></div>
      </section>

      <div class="hud-controls">
        <nav class="controls-bar napoleon-panel" aria-label="战场控制">
          <button type="button" id="btn-menu" title="打开主菜单" aria-label="打开主菜单">${svgIcon('menu')}<span class="btn-text-collapse">菜单</span></button>
          <button type="button" id="btn-settings" title="战场设置" aria-label="战场设置">${svgIcon('settings')}<span class="btn-text-collapse">设置</span></button>
          <span class="ctrl-sep"></span>
          <button type="button" id="skip-deploy" class="btn-accent" hidden title="立即跳过入场行军">${svgIcon('skipEntry')}<span>跳过入场</span></button>
          <button type="button" id="sandbox-reset" class="btn-accent" hidden title="回到全屏 3D 沙盒重新微调">${svgIcon('undo')}<span class="btn-text-full">重置回布阵</span><span class="btn-text-short">重置</span></button>
          <button type="button" id="pause" class="square-btn" aria-label="暂停">${svgIcon('pause')}</button>
          <div class="speeds" role="group" aria-label="倍速控制">
            ${[0.25, 0.5, 1, 2, 4].map(n => `<button type="button" data-speed="${n}" title="${n === 0.25 ? '电影子弹时间慢放 · 欣赏齐射与冲锋' : `${n} 倍速推演`}">${n}×</button>`).join('')}
          </div>
          <span class="ctrl-sep"></span>
          <button type="button" id="restart" title="重新开始">${svgIcon('restart')}<span class="btn-text-collapse">重开</span></button>
          <button type="button" id="home" title="回到战线中心 (Home)" aria-label="回到战线中心">${svgIcon('home')}</button>
        </nav>

        <div id="spectator-sub" class="hud-spectator-sub napoleon-panel" hidden>
          <div class="segments" aria-label="总兵力">
            ${scales.map(n => `<button type="button" data-scale="${n}">${n}</button>`).join('')}
          </div>
          <button type="button" id="light"></button>
          <button type="button" id="next-event">${svgIcon('fastForward')}跳至大事</button>
          <button type="button" id="auto" aria-pressed="true">${svgIcon('camera')}<span>导播开</span></button>
          <span id="purse" class="purse"></span>
        </div>
      </div>

      <div class="zoom-panel napoleon-panel">
        <button type="button" id="zoom-in" title="放大视角" aria-label="放大">${svgIcon('zoomIn')}</button>
        <button type="button" id="zoom-out" title="缩小视角" aria-label="缩小">${svgIcon('zoomOut')}</button>
      </div>

      <div id="headline" class="headline" hidden></div>
      <div id="labels"></div>

      <div id="intel" class="overlay" hidden>
        <section class="intel-card napoleon-panel" role="dialog" aria-labelledby="intel-title"></section>
      </div>

      <div id="victory" class="overlay" hidden>
        <section class="victory-card napoleon-panel" role="dialog" aria-labelledby="victor">
          <img id="victory-wax-seal" class="victory-wax-seal" src="./campaign/art/seal_fr.webp" alt="" hidden>
          <div class="victory-mark victory-crest-parchment">${LAUREL_CREST_SVG}</div>
          <h2 id="victor"></h2>
          <p id="reason" class="reason"></p>
          <p id="betresult" class="betresult"></p>
          <dl>
            <div><dt>交战时长</dt><dd id="duration"></dd></div>
            <div><dt>法军阵亡 / 溃逃</dt><dd id="loss0"></dd></div>
            <div><dt>联军阵亡 / 溃逃</dt><dd id="loss1"></dd></div>
          </dl>
          <section id="analysis" class="battle-analysis"></section>
          <p id="mvp" class="mvp"></p>
          <div class="actions">
            <button type="button" id="return-campaign" class="campaign-return-btn" hidden>返回战略地图</button>
            <button type="button" id="again">${svgIcon('restart')}新战局</button>
            <button type="button" id="replay" class="ghost">${svgIcon('replay')}重演本局</button>
          </div>
        </section>
      </div>
    `;

    this.get('zoom-in').onclick = () => cb.zoom(0.68);
    this.get('zoom-out').onclick = () => cb.zoom(1 / 0.68);
    this.get('next-event').onclick = cb.next;
    this.get('btn-menu').onclick = cb.openMenu;
    this.get('btn-settings').onclick = cb.openSettings;
    this.get('skip-deploy').onclick = cb.skipDeploy;
    this.get('sandbox-reset').onclick = cb.sandboxReset;
    if (cb.returnCampaign) {
      this.get('return-campaign').onclick = cb.returnCampaign;
    }

    const newsToggle = this.get('news-toggle');
    const newsDrawer = this.get('news-drawer');
    const setNewsOpen = (open: boolean) => {
      this.newsOpened = open;
      newsDrawer.hidden = !open;
      newsToggle.setAttribute('aria-expanded', String(open));
      if (open) newsToggle.classList.remove('has-fresh');
      document.body.classList.toggle('news-open', open);
    };
    this.setNewsOpenFn = setNewsOpen;
    newsToggle.onclick = () => setNewsOpen(!this.newsOpened);
    this.get('news-close').onclick = () => setNewsOpen(false);

    this.get('major').onclick = () => {
      const b = this.get('major');
      const on = b.getAttribute('aria-pressed') !== 'true';
      b.setAttribute('aria-pressed', String(on));
      this.get('ticker').classList.toggle('major-only', on);
    };

    root.querySelectorAll<HTMLButtonElement>('[data-scale]').forEach(b => {
      b.onclick = () => cb.scale(Number(b.dataset.scale) as Scale);
    });
    root.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach(b => {
      b.onclick = () => cb.speed(Number(b.dataset.speed));
    });

    for (const [id, fn] of Object.entries({
      light: cb.light,
      pause: cb.pause,
      restart: cb.restart,
      again: cb.restart,
      replay: cb.replay,
      home: cb.home,
      auto: cb.auto,
    })) {
      this.get(id).onclick = fn;
    }
  }

  controls(state: HudControlState) {
    const { scale, light, paused, speed, auto, purse, bet, mode, hasEntering, inBattle } = state;

    this.get('mast-sub').textContent = MODE_SUBTITLE[mode];
    this.get('spectator-sub').hidden = mode !== 'spectator';

    // 1. 严格互斥暂停与倍速状态：暂停时仅播放/暂停键亮起并明确提示“继续”，所有倍速键取消高亮
    const pauseBtn = this.get('pause');
    pauseBtn.innerHTML = paused ? `${svgIcon('play')}<span class="pause-txt">继续</span>` : svgIcon('pause');
    pauseBtn.setAttribute('aria-label', paused ? '继续战斗' : '战术暂停');
    pauseBtn.setAttribute('aria-pressed', String(paused));
    pauseBtn.title = paused ? '点击继续战斗 (Space)' : '战术暂停 (Space)';

    this.root.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach(b => {
      const active = !paused && Number(b.dataset.speed) === speed;
      b.setAttribute('aria-pressed', String(active));
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-scale]').forEach(b => {
      b.setAttribute('aria-pressed', String(Number(b.dataset.scale) === scale));
    });

    // 2. 顶部状态吊牌：暂停时清晰提示“战术暂停 · 可下达指令”（移动端精简为“⏸ 暂停”）
    const statusPill = this.get('topbar-status');
    if (inBattle && paused) {
      statusPill.hidden = false;
      statusPill.innerHTML = '<span class="status-full">⏸ 战术暂停 · 可下达指令</span><span class="status-short">⏸ 暂停</span>';
    } else if (inBattle && hasEntering && mode !== 'sandbox') {
      statusPill.hidden = false;
      statusPill.innerHTML = '<span class="status-full">行军入场中 · 可直接下令接管</span><span class="status-short">行军入场中</span>';
    } else {
      statusPill.hidden = true;
    }

    if (inBattle && !this.intelOpen && !document.body.classList.contains('sandbox-editing')) {
      this.maybeShowTouchTip();
    }

    // 3. 入场完毕后立即隐藏跳过入场；沙盒开战后显示重置回布阵
    this.get('skip-deploy').hidden = !inBattle || !hasEntering || mode === 'sandbox';
    this.get('sandbox-reset').hidden = !inBattle || mode !== 'sandbox';

    const restartBtn = this.get('restart');
    const restartText = mode === 'spectator' ? '新战局' : '重新部署';
    restartBtn.innerHTML = `${svgIcon('restart')}<span class="btn-text-collapse">${restartText}</span>`;
    restartBtn.title = restartText;

    const [ic, label] = LIGHT_LABEL[light];
    this.get('light').innerHTML = `${svgIcon(ic)}<span>${label}</span>`;

    const autoBtn = this.get('auto');
    autoBtn.setAttribute('aria-pressed', String(auto));
    autoBtn.querySelector('span')!.textContent = auto ? '导播开' : '导播关';

    this.get('purse').innerHTML = `军饷 <b>${purse.points}</b>` + (bet ? ` · 押${bet.side ? '联军' : '法军'} ${bet.stake}` : '');
  }

  /** 开战前的情报卡（观战模式押注与阵前简报）。 */
  intel(w: SimWorld, purse: Purse) {
    const card = this.root.querySelector<HTMLElement>('.intel-card')!;
    const p0 = w.openingOdds;
    const odds = [payout(p0), payout(1 - p0)];

    const side = (f: Faction) => {
      const g = w.generals[f];
      const r = roster(w, f);
      const t = TRAITS[g.trait];
      return `
        <div class="side ${f ? 'east' : ''}">
          <h3>${flagBadge(f)}${ARMY[f]}</h3>
          <p class="general"><b>${g.title}${g.name}</b><span class="trait">${t.label}</span></p>
          <p class="trait-text">${t.text}</p>
          <ul>
            <li><span>战列步兵</span><b>${r.line}</b></li>
            <li><span>近卫军</span><b>${r.guard}</b></li>
            <li><span>骑兵</span><b>${r.cav}</b></li>
            <li><span>火炮</span><b>${r.guns} 门</b></li>
          </ul>
          <p class="stance">${w.posture[f] === 'attack' ? '⚔ 主动进攻' : '🛡 据守待敌'}</p>
          <button type="button" class="bet" data-side="${f}">押${f ? '联军' : '法军'} <b>×${odds[f].toFixed(2)}</b></button>
        </div>
      `;
    };

    const stakes = [10, 25, 50, 100].filter(s => s <= purse.points);
    if (!stakes.includes(this.stakeAmount)) {
      this.stakeAmount = stakes[Math.min(1, stakes.length - 1)] ?? purse.points;
    }

    card.innerHTML = `
      <h2 id="intel-title">战前军情简报</h2>
      <p class="conditions"><span>${WEATHER[w.weather].label}</span>${esc(WEATHER[w.weather].text)}</p>
      <p class="conditions"><span>地形</span>${esc(terrainText(w.layout, ['法军', '联军']))}</p>
      <p class="conditions"><span>态势</span>开战后可随时点选任何部队或开启自动导播观战。</p>
      <div class="sides-intel">${side(0)}<div class="vs">VS</div>${side(1)}</div>
      <div class="stake">
        <span>军饷 <b>${purse.points}</b> · 战绩 ${purse.wins} 胜 ${purse.losses} 负${purse.streak > 1 ? ` · 连胜 ${purse.streak}` : ''}</span>
        <span class="chips">下注 ${(stakes.length ? stakes : [purse.points]).map(s => `<button type="button" data-stake="${s}" aria-pressed="${s === this.stakeAmount}">${s}</button>`).join('')}</span>
      </div>
      <button type="button" class="watch" data-side="-1">不押注，直接观战</button>
    `;

    showDeployment(card, w);

    card.querySelectorAll<HTMLButtonElement>('[data-stake]').forEach(b => {
      b.onclick = () => {
        this.stakeAmount = Number(b.dataset.stake);
        card.querySelectorAll('[data-stake]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      };
    });
    card.querySelectorAll<HTMLButtonElement>('[data-side]').forEach(b => {
      b.onclick = () => this.cb.bet(Number(b.dataset.side) as Faction | -1, this.stakeAmount);
    });

    this.get('intel').hidden = false;
    this.get('victory').hidden = true;
    document.body.classList.add('intel-open');
    document.body.classList.remove('victory-open');
    this.shownNews = 0;
    this.get('ticker').innerHTML = '';
    this.get('headline').hidden = true;
  }

  hideIntel() {
    this.get('intel').hidden = true;
    document.body.classList.remove('intel-open');
    if (document.body.classList.contains('in-battle') && !document.body.classList.contains('sandbox-editing')) {
      this.maybeShowTouchTip();
    }
  }

  get intelOpen() {
    return !this.get('intel').hidden;
  }

  update(w: SimWorld, now: number) {
    const badge=this.get('defense-san');
    badge.hidden=!w.hasEldritch;
    document.body.classList.toggle('eldritch-battle', Boolean(w.hasEldritch));
    if(w.hasEldritch){
      const percent=Math.round(w.defenseSanity*100);
      badge.querySelector('meter')!.value=percent;
      badge.querySelector('b')!.textContent=percent+'%';
    }
    const invasion=w.hasEldritch && w.scenario.mode==='command';
    const flag1Slot = this.root.querySelector<HTMLElement>('#flag1-slot');
    if (flag1Slot && flag1Slot.dataset.eldritch !== String(invasion)) {
      flag1Slot.dataset.eldritch = String(invasion);
      flag1Slot.innerHTML = invasion ? ELDRITCH_SIGIL_BADGE : flagBadge(1);
    }
    const alive = [this.get('fr'), this.get('gb')];
    alive.forEach((e, i) => {
      e.textContent = String(w.effective(i as Faction));
    });

    for (const f of [0, 1] as const) {
      const g = w.generals[f];
      const name=this.get('gen'+f);
      name.previousElementSibling!.textContent=w.armyName(f);
      name.textContent=invasion?(f?'修格斯与深潜者':'黑火药防线'):(g.alive ? '' : '✝ ') + g.title + g.name;
      const m = w.armyMorale(f);
      const bar = this.get('m' + f);
      bar.style.width = `${Math.max(0, Math.min(100, m))}%`;
      bar.className = m < 30 ? 'low' : m < 45 ? 'mid' : '';
    }

    const e0 = w.effective(0);
    const e1 = w.effective(1);
    this.get('ratio').style.width = `${(100 * e0) / Math.max(1, e0 + e1)}%`;
    const p = w.odds();
    this.get('odds0').textContent = Math.round(p * 100) + '%';
    this.get('odds1').textContent = Math.round((1 - p) * 100) + '%';
    this.get('clock').textContent = formatTime(w.winner !== null && w.endTick >= 0 ? w.endTick : w.tick);

    // 战略据点实时态势徽章条（点击直飞对应桥头堡/农庄/高地）
    const objHost = this.get('topbar-objectives');
    const objs = w.layout.objectives;
    if (!objs.length || w.hasEldritch) {
      objHost.hidden = true;
    } else {
      objHost.hidden = false;
      if (objHost.childElementCount !== objs.length) {
        objHost.replaceChildren();
        for (const o of objs) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'obj-chip';
          btn.dataset.objId = String(o.id);
          btn.innerHTML = `<i class="obj-dot"></i><span class="obj-name">${esc(o.name)}</span><span class="obj-prog"><i></i></span>`;
          btn.onclick = () => this.cb.jump(o.x, o.y);
          objHost.append(btn);
        }
      }
      for (let i = 0; i < objs.length; i++) {
        const o = objs[i];
        const btn = objHost.children[i] as HTMLButtonElement | undefined;
        if (!btn) continue;
        const claim = w.objectives.claim(o.id);
        const ownerCls = o.owner === 0 ? 'owner-fr' : o.owner === 1 ? 'owner-gb' : 'owner-neu';
        const claimCls = claim ? (claim.faction === 0 ? 'claiming-fr' : 'claiming-gb') : '';
        btn.className = `obj-chip ${ownerCls} ${claimCls}`.trim();
        const pct = claim ? Math.min(100, Math.round((claim.ticks / CAPTURE_TICKS) * 100)) : 0;
        const progEl = btn.querySelector<HTMLElement>('.obj-prog')!;
        progEl.hidden = !claim;
        if (claim) (progEl.firstElementChild as HTMLElement).style.width = `${pct}%`;
        btn.title = `${o.name}（${o.owner === 0 ? '法军控制' : o.owner === 1 ? '联军控制' : '中立争夺'}${claim ? ` · 夺取中 ${pct}%` : ''}）点击跳转视角`;
      }
    }

    if (w.news.length < this.shownNews) this.shownNews = 0;
    if (w.news.length > this.shownNews) {
      const list = this.get('ticker');
      let added = false;
      for (const n of w.news.slice(this.shownNews)) {
        if (n.weight < 1) continue;
        added = true;
        const sector = ['左翼', '中央', '右翼'][sectorOf(n.y, w.layout)];
        const category =
          sector + n.text.replace(/^.*?(?=拔出马刀|上刺刀|掉转马头|丢下火枪|在.*喝令下重整)/, '').split('，')[0];
        const prior = Array.from(list.children).find(
          el =>
            (el as HTMLElement).dataset.key === category &&
            Number((el as HTMLElement).dataset.tick) >= n.tick - 90 &&
            el.classList.contains('f' + n.faction),
        ) as HTMLElement | undefined;

        const li = prior ?? document.createElement('li');
        li.dataset.key = category;
        li.dataset.tick = String(n.tick);
        li.dataset.count = String(Number(li.dataset.count || 0) + 1);
        li.className = 'f' + n.faction + ' w' + n.weight;
        li.innerHTML = `<time>${formatTime(n.tick)}</time><small class="sector-name">${sector}</small>${esc(n.text)}${Number(li.dataset.count) > 1 ? ' ×' + li.dataset.count : ''}`;
        li.tabIndex = 0;
        li.onclick = () => this.cb.jump(n.x, n.y);
        li.onkeydown = e => {
          if (e.key === 'Enter') li.click();
        };
        list.prepend(li);

        if (n.weight >= 3) {
          const h = this.get('headline');
          h.textContent = n.text;
          h.className = 'headline f' + n.faction;
          h.hidden = false;
          this.headlineUntil = now + 4200;
        }
      }
      if (added && !this.newsOpened) {
        this.get('news-toggle').classList.add('has-fresh');
      }
      while (list.children.length > 32) list.lastElementChild!.remove();
      this.shownNews = w.news.length;
    }

    if (now > this.headlineUntil) this.get('headline').hidden = true;
  }

  victory(
    w: SimWorld,
    bet: Bet | null,
    delta: number,
    purse: Purse,
    campaignInfo?: { nodeName: string; playerWon: boolean; medalRank?: 1 | 2 | 3 },
  ) {
    const f = w.winner as Faction;
    const sides=w.hasEldritch && w.scenario.mode==='command'?['人类联军','旧日入侵军']:['法军','联军'];
    for(const side of [0,1])this.get('loss'+side).previousElementSibling!.textContent=sides[side]+'阵亡 / 溃逃';
    const prefix = campaignInfo ? `${campaignInfo.nodeName} · ` : '';
    this.get('victor').textContent = prefix + w.armyName(f) + '胜利';
    const sealEl = this.get<HTMLImageElement>('victory-wax-seal');
    const playerSide: Faction = w.controller[1] === 'player' && w.controller[0] !== 'player' ? 1 : 0;
    const playerWon = campaignInfo ? campaignInfo.playerWon : f === playerSide;
    if (sealEl) {
      sealEl.hidden = !playerWon;
    }
    const returnBtn = this.get<HTMLButtonElement>('return-campaign');
    if (returnBtn) {
      returnBtn.hidden = false;
      if (w.scenario.mode === 'sandbox') {
        returnBtn.textContent = '返回沙盒布阵';
        returnBtn.onclick = () => {
          this.hideVictory();
          this.cb.sandboxReset();
        };
      } else {
        returnBtn.textContent = '返回战略地图';
        returnBtn.onclick = this.cb.returnCampaign ? () => this.cb.returnCampaign!() : null;
      }
    }
    this.get('reason').textContent = w.reason;
    this.get('duration').textContent = formatTime(w.endTick);
    this.get('loss0').textContent = `${w.dead[0]} / ${w.fled[0] + w.routing(0)}`;
    this.get('loss1').textContent = `${w.dead[1] + ' / ' + (w.fled[1] + w.routing(1))}`;

    // 计算博物馆级战功星级与陆军部历史评语
    const ownPeak = w.companies.filter(c => c.faction === playerSide && c.line !== 5).reduce((s, c) => s + c.peak, 0) || 1;
    const ownLossRatio = (w.dead[playerSide] + w.fled[playerSide]) / ownPeak;
    const enemyGunsDown = w.units.filter(u => u.faction !== playerSide && u.kind === 'field_cannon' && u.hp <= 0).length;
    const enemyFlagsTaken = w.companies.filter(c => c.faction !== playerSide && (c.status === 'gone' || c.status === 'rout')).length;
    const rank: 0 | 1 | 2 | 3 = !playerWon ? 0 : campaignInfo?.medalRank ?? (ownLossRatio <= 0.25 ? 3 : ownLossRatio <= 0.48 ? 2 : 1);
    const citation =
      rank === 3
        ? { title: '★★★ 帝国金鹰大捷', quote: '“以雷霆阵线与精妙炮火摧枯拉朽，足堪媲美奥斯特里茨之旭日。”' }
        : rank === 2
          ? { title: '★★ 荣誉军团银星', quote: '“阵脚沉稳、步骑协同得当，全军将士皆堪授勋。”' }
          : rank === 1
            ? { title: '★ 铁十字血战克敌', quote: '“虽历经酷烈拉锯，终凭顽强意志夺取战场控制权。”' }
            : { title: '战局失利 · 整军再战', quote: '“胜败乃兵家常事，重整旗鼓以图来日。”' };

    let best: Company | null = null;
    for (const c of w.companies) {
      if (c.line !== 5 && (!best || c.kills > best.kills)) best = c;
    }
    this.get('mvp').innerHTML = best
      ? `头号战功：<b>${esc(best.name)}</b>（${sides[best.faction]}）歼敌 ${best.kills} 人 · 击毁敌炮 ${enemyGunsDown} 门 · 击溃敌团 ${enemyFlagsTaken} 支`
      : '';
    const betEl = this.get('betresult');
    if (w.scenario.mode === 'spectator') {
      betEl.hidden = false;
      betEl.innerHTML = bet
        ? (delta > 0 ? `<span class="won">押中了！赢得 ${delta} 军饷</span>` : `<span class="lost">押错了，输掉 ${-delta} 军饷</span>`) +
          `　余额 ${purse.points}`
        : '本局未押注';
    } else {
      betEl.hidden = false;
      betEl.innerHTML = `<div class="victory-citation rank-${rank}"><strong>${citation.title}</strong><span>${citation.quote}</span></div>`;
    }

    const pct = (v: number) => Math.round(v * 100) + '%';
    const end = Math.max(1, w.tick);
    const sx = (tick: number) => (tick / end) * 360;
    const sy = (v: number) => 84 - v * 80;
    const points = w.timeline.map(p => `${sx(p.tick)},${sy(p.odds)}`).join(' ');
    const name = (k: string) => (k === 'decisive' ? '决定性转折' : '最大逆转');
    const causes = (p: (typeof w.turningPoints)[number]) => p.causes.map(n => esc(n.text)).join(' · ') || '附近无重大战报';
    const uniqueTurningPoints: (typeof w.turningPoints)[number][] = [];
    for (const p of w.turningPoints) {
      const text = causes(p);
      const time = formatTime(p.tick);
      const fromPct = pct(p.from);
      const toPct = pct(p.to);
      if (fromPct === toPct && text === '附近无重大战报') continue;
      const isDuplicate = uniqueTurningPoints.some(q => {
        const qText = causes(q);
        if (qText !== text) return false;
        return (
          q.tick === p.tick ||
          (formatTime(q.tick) === time && pct(q.from) === fromPct && pct(q.to) === toPct) ||
          (text !== '附近无重大战报' && Math.abs(q.tick - p.tick) <= 60)
        );
      });
      if (!isDuplicate) uniqueTurningPoints.push(p);
    }
    const marks = uniqueTurningPoints
      .map(
        p =>
          `<g><title>${causes(p)}</title><path d="M${sx(p.tick)} 4v80" stroke="#b69c69"/><circle cx="${sx(p.tick)}" cy="${sy(p.to)}" r="3" fill="#ffcf77"/></g>`,
      )
      .join('');

    const ranked = [...w.companies].filter(c => c.line !== 5).sort((a, b) => b.kills - a.kills || a.id - b.id);
    const worst = ranked.reduce((a, b) => (b.losses / Math.max(1, b.peak) > a.losses / Math.max(1, a.peak) ? b : a));
    const rows = ranked
      .slice(0, 3)
      .map(c => `<tr><td>${sides[c.faction]} · ${esc(c.name)}</td><td>${c.kills}</td><td>${c.losses}</td><td>${c.routs}/${c.rallies}</td></tr>`)
      .join('');
    const losses = ['line_infantry', 'guard_grenadier', 'cuirassier', 'field_cannon',...(w.hasEldritch?['horror']:[])]
      .map((kind, i) => {
        const sides = [0, 1].map(sideIdx => {
          const units = w.units.filter(u => u.faction === sideIdx && (u.scaleTier==='monster'||u.scaleTier==='titan'?kind==='horror':u.kind===kind||(i===0&&u.kind==='bannerman')));
          return (
            units.filter(u => u.hp <= 0 && !u.escaped).length +
            ' / ' +
            units.filter(u => u.escaped || (u.hp > 0 && w.companies[u.company].status === 'rout')).length
          );
        });
        return `<tr><td>${['步兵', '近卫', '骑兵', '炮兵','旧日生物'][i]}</td><td>${sides.join('</td><td>')}</td></tr>`;
      })
      .join('');

    this.get('analysis').innerHTML = `
      <h3>${sides[0]}胜率走势</h3>
      <svg viewBox="0 0 360 90" aria-label="${sides[0]}胜率随时间变化">
        <path d="M0 44h360" stroke="#aaa" stroke-dasharray="3 3"/>
        <polyline fill="none" stroke="#84aed6" stroke-width="2" points="${points}"/>
        ${marks}
      </svg>
      ${uniqueTurningPoints.map(p => `<p><b>${formatTime(p.tick)} · ${name(p.kind)}</b>　${pct(p.from)} → ${pct(p.to)}<br>${causes(p)}</p>`).join('')}
      <h3>战功榜</h3>
      <table><thead><tr><th>连队</th><th>歼敌</th><th>阵亡</th><th>溃散/重整</th></tr></thead><tbody>${rows}</tbody></table>
      <p>伤亡率最高 · ${esc(worst.name)}（${worst.losses}/${worst.peak}）</p>
      <h3>阵亡 / 溃逃</h3>
      <table><thead><tr><th>兵种</th><th>${sides[0]}</th><th>${sides[1]}</th></tr></thead><tbody>${losses}</tbody></table>
    `;

    showDebrief(this.get('analysis'), w);
    this.get('victory').hidden = false;
    document.body.classList.add('victory-open');
  }

  hideVictory() {
    this.get('victory').hidden = true;
    document.body.classList.remove('victory-open');
  }
}
