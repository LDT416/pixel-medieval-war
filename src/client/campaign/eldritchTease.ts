/**
 * 旧日日蚀 · 克苏鲁模式未开启彩蛋：
 * 点击后满屏浮现凝血红密语（“祂苏醒了”等），逗弄玩家但绝不启动战斗。
 */

const FLOOD_PHRASES = [
  '祂苏醒了',
  '祂看见你了',
  '别再点了',
  '不可直视',
  '星辰尚未归位',
  '英吉利海峡下面有东西',
  '你听见海底的钟声了吗',
  '祂在梦中翻了个身',
  '不要回头',
  '理智检定：大失败',
  '1815 · 太阳没有升起',
  '你刚才按了什么？',
  '深渊正在看你的鼠标',
  '火炮打不穿那层膜',
  'SAN -99',
  'PH’NGLUI MGLW’NAFH',
  '快回去打威灵顿吧',
  '封印松动了',
  '别戳祂的眼睛',
  '门后面有人在笑',
  '旧日之门尚未开启',
  '拉莱耶来电未接',
  '雾里多了一排脚印',
  '不要相信罗盘',
  '祂记下你的名字了',
  '快合上这页地图',
];

const CENTER_TIERS = [
  {
    headline: '祂 苏 醒 了',
    latin: 'EXSURGIT ABYSSUS · SAN -1',
    sub: '——逗你的喵。旧日日蚀篇尚在封印施工中，趁祂还没彻底睁眼，快退回比利时战场吧。',
    btn: '贴上封印 · 假装无事发生',
  },
  {
    headline: '你 还 点 ？！',
    latin: 'NOLI TANGERE · SAN -66',
    sub: '——英吉利海峡的海水已经开始倒流了！真的还没开启，别再拿鼠标戳祂眼睛啦。',
    btn: '立刻撤退 · 绝不再点',
  },
  {
    headline: '别 戳 了 要 醒 透 了',
    latin: 'DIES IRAE · SAN -999',
    sub: '——旧日支配者无奈地拉黑了你的鼠标并给你扣了 999 点理智。请先前往第一章比利时战役！',
    btn: '遵命退下 · 回统帅部',
  },
];

let clickCount = 0;
let activeOverlay: HTMLElement | null = null;
let timers: number[] = [];

function clearTimers(): void {
  for (const id of timers) window.clearTimeout(id);
  timers = [];
}

function closeOverlay(): void {
  clearTimers();
  if (activeOverlay) {
    activeOverlay.remove();
    activeOverlay = null;
  }
}

export function triggerEldritchAwakenTease(): void {
  closeOverlay();
  const tier = CENTER_TIERS[Math.min(clickCount, CENTER_TIERS.length - 1)];
  clickCount += 1;

  const overlay = document.createElement('div');
  overlay.className = 'eldritch-tease-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', '旧日日蚀封印警告');

  const flood = document.createElement('div');
  flood.className = 'eldritch-flood-layer';
  flood.setAttribute('aria-hidden', 'true');

  const center = document.createElement('div');
  center.className = 'eldritch-center-card';
  center.innerHTML = `
    <div class="eldritch-latin">${tier.latin}</div>
    <h2 class="eldritch-headline">${tier.headline}</h2>
    <p class="eldritch-sub">${tier.sub}</p>
    <button type="button" class="eldritch-dismiss-btn" id="eldritch-dismiss">${tier.btn}</button>
  `;

  overlay.append(flood, center);
  document.body.append(overlay);
  activeOverlay = overlay;

  // Spawn 48 staggered crimson whispers filling the entire screen
  const totalLines = 48;
  for (let i = 0; i < totalLines; i++) {
    const delay = i < 10 ? i * 32 : 320 + (i - 10) * 26;
    const tid = window.setTimeout(() => {
      if (!activeOverlay) return;
      const span = document.createElement('span');
      span.className = 'eldritch-whisper';
      span.textContent = FLOOD_PHRASES[(i * 7 + clickCount * 3) % FLOOD_PHRASES.length];

      // Spread evenly across a jittered 6x8 screen grid so the whole viewport fills with crimson text
      const col = i % 6;
      const row = Math.floor(i / 6) % 8;
      const leftPct = 3 + col * 16.2 + ((i * 37) % 11) - 5;
      const topPct = 3 + row * 12.2 + ((i * 53) % 9) - 4;
      const rot = (((i * 29 + clickCount * 11) % 27) - 13);
      const sizePx = 18 + ((i * 19) % 34);
      const opacity = (0.58 + ((i * 13) % 40) / 100).toFixed(2);

      span.style.left = `${Math.max(1, Math.min(88, leftPct))}%`;
      span.style.top = `${Math.max(2, Math.min(93, topPct))}%`;
      span.style.fontSize = `${sizePx}px`;
      span.style.setProperty('--rot', `${rot}deg`);
      span.style.setProperty('--op', opacity);
      if (i % 4 === 0) span.classList.add('heavy');
      if (i % 5 === 0) span.classList.add('italic-lat');
      flood.append(span);
    }, delay);
    timers.push(tid);
  }

  // Reveal center punchline card right after the first terrifying burst of red text
  const showCardTimer = window.setTimeout(() => {
    center.classList.add('visible');
  }, 620);
  timers.push(showCardTimer);

  const dismissBtn = center.querySelector<HTMLButtonElement>('#eldritch-dismiss');
  if (dismissBtn) {
    dismissBtn.onclick = e => {
      e.stopPropagation();
      closeOverlay();
    };
  }

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      window.removeEventListener('keydown', onKey);
      closeOverlay();
    }
  };
  window.addEventListener('keydown', onKey);
}
