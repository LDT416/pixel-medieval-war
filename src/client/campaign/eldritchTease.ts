/**
 * 旧日日蚀 · 圣但尼地下圣室封缄密令确认卷宗
 * 以 19 世纪法兰西帝国禁书档案仪式感呈现战前警告与情报，确认揭封后正式投入血月防线战斗。
 */

const ECLIPSE_SEAL_SVG = `
<svg class="eldritch-seal-emblem" viewBox="0 0 88 88" aria-hidden="true">
  <defs>
    <radialGradient id="eldritchWaxGrad" cx="42%" cy="38%" r="62%">
      <stop offset="0%" stop-color="#8C2623" />
      <stop offset="68%" stop-color="#5D1514" />
      <stop offset="100%" stop-color="#360B0B" />
    </radialGradient>
  </defs>
  <circle cx="44" cy="44" r="40" fill="url(#eldritchWaxGrad)" stroke="#B69557" stroke-width="1.4" />
  <circle cx="44" cy="44" r="34" fill="none" stroke="rgba(214, 184, 126, 0.52)" stroke-width="0.9" stroke-dasharray="3 2.5" />
  <circle cx="44" cy="44" r="21" fill="#14090B" stroke="#C49F5C" stroke-width="1.3" />
  <circle cx="49" cy="41" r="17" fill="#5D1514" />
  <path d="M44 10 L46 21 L44 18 L42 21 Z M44 78 L46 67 L44 70 L42 67 Z M10 44 L21 42 L18 44 L21 46 Z M78 44 L67 42 L70 44 L67 46 Z" fill="#C9A86A" opacity="0.88" />
  <circle cx="44" cy="44" r="28" fill="none" stroke="rgba(198, 162, 98, 0.35)" stroke-width="0.8" />
</svg>`;

let activeOverlay: HTMLElement | null = null;
let keyHandler: ((e: KeyboardEvent) => void) | null = null;

function closeOverlay(): void {
  if (keyHandler) {
    window.removeEventListener('keydown', keyHandler);
    keyHandler = null;
  }
  if (activeOverlay) {
    activeOverlay.remove();
    activeOverlay = null;
  }
}

export function openEldritchSealDossier(onConfirm?: () => void): void {
  closeOverlay();

  const overlay = document.createElement('div');
  overlay.className = 'eldritch-seal-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'eldritch-dossier-title');

  const canDeploy = typeof onConfirm === 'function';

  overlay.innerHTML = `
    <article class="eldritch-dossier-card">
      <div class="eldritch-card-corners" aria-hidden="true"></div>
      <header class="eldritch-dossier-head">
        <div class="eldritch-seal-wrap">${ECLIPSE_SEAL_SVG}</div>
        <div class="eldritch-head-copy">
          <div class="eldritch-archive-code">ARCHIVES INTERDITES · SAINT-DENIS · MDCCCXV</div>
          <h2 class="eldritch-dossier-title" id="eldritch-dossier-title">圣但尼地下圣室 · 封缄密令</h2>
          <p class="eldritch-dossier-subtitle">ORDRE SCELLÉ N° IX · 血月蚀日防线作战指令</p>
        </div>
      </header>

      <p class="eldritch-proclamation">
        一八一五年六月晦夜，圣但尼修道院地脉裂隙于血月蚀日下骤然张开。非人之潮正越过浓雾逼近巴黎北郊防线。凡揭开本卷暗红火漆者，须立即接掌帝国特遣防线，以火药、银弹与铁律死守至天明。
      </p>

      <div class="eldritch-intel-grid">
        <section class="eldritch-intel-col threat" aria-label="战区异常威胁">
          <div class="eldritch-col-head">
            <span class="eldritch-col-latin">MENACES ABYSSALES</span>
            <h3>战区异常威胁</h3>
          </div>
          <ul>
            <li>
              <strong>修格斯旧日巨兽</strong>
              <span>巨型原生质聚合体，常规步枪齐射难以迟滞其重压推进。</span>
            </li>
            <li>
              <strong>印斯茅斯深潜者与深渊触手</strong>
              <span>借蚀日浓雾突袭防线两翼，近身撕裂孤立步兵横队。</span>
            </li>
            <li>
              <strong>SAN 理智侵蚀</strong>
              <span>直视旧日造物将持续瓦解官兵神智，理智归零即陷入疯狂溃逃。</span>
            </li>
          </ul>
        </section>

        <section class="eldritch-intel-col counter" aria-label="帝国应对底牌">
          <div class="eldritch-col-head">
            <span class="eldritch-col-latin">CONTRE-MESURES IMPÉRIALES</span>
            <h3>帝国应对底牌</h3>
          </div>
          <ul>
            <li>
              <strong>祝圣银弹近卫营</strong>
              <span>配发圣水银铅弹药与军团鹰旗，稳固周遭理智并重创旧日血肉。</span>
            </li>
            <li>
              <strong>十二磅野战重炮与榴弹炮</strong>
              <span>远程实心弹与炽热霰弹火力覆盖，集中轰击修格斯巨兽躯干。</span>
            </li>
            <li>
              <strong>帝国线列步兵与胸甲骑兵</strong>
              <span>维持火线阵型并机动扫荡两翼深潜者，护卫炮兵阵地不失。</span>
            </li>
          </ul>
        </section>
      </div>

      <footer class="eldritch-dossier-actions">
        <button type="button" class="eldritch-btn-reseal" id="eldritch-reseal">
          重新封缄 · 返回统帅部
        </button>
        <button type="button" class="eldritch-btn-unseal" id="eldritch-unseal" ${canDeploy ? '' : 'disabled'}>
          <span class="eldritch-wax-dot" aria-hidden="true"></span>
          <span>${canDeploy ? '揭开火漆 · 投入血月防线' : '请由战略统帅部启封出征'}</span>
        </button>
      </footer>
    </article>
  `;

  document.body.append(overlay);
  activeOverlay = overlay;
  requestAnimationFrame(() => overlay.classList.add('open'));

  const resealBtn = overlay.querySelector<HTMLButtonElement>('#eldritch-reseal');
  const unsealBtn = overlay.querySelector<HTMLButtonElement>('#eldritch-unseal');

  if (resealBtn) {
    resealBtn.onclick = e => {
      e.stopPropagation();
      closeOverlay();
    };
  }

  if (unsealBtn && canDeploy) {
    unsealBtn.onclick = e => {
      e.stopPropagation();
      closeOverlay();
      onConfirm();
    };
  }

  overlay.addEventListener('click', e => {
    if (e.target === overlay) closeOverlay();
  });

  keyHandler = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      closeOverlay();
    }
  };
  window.addEventListener('keydown', keyHandler);
}

/** 保持向后兼容的导出名，供统帅部与既有菜单入口调用 */
export function triggerEldritchAwakenTease(onConfirm?: () => void): void {
  openEldritchSealDossier(onConfirm);
}
