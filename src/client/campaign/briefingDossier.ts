import { getMapPresetMeta } from '../../sim/mapPresets';
import {
  getCampaignVeteranBonuses,
  getNodeMedal,
  KIND_LABEL,
  loadProgress,
  MEDAL_LABEL,
  registerActiveChapter,
  resolveNodeCommanders,
  TIME_LABEL,
  WEATHER_LABEL,
  type CampaignNode,
  type CampaignProgress,
  type ChapterData,
  type NodeStatus,
} from './campaignState';

export interface BriefingDossierCallbacks {
  onLaunch: (node: CampaignNode) => void;
  onClose: () => void;
}

export class BriefingDossier {
  private root: HTMLElement;
  private activeNode: CampaignNode | null = null;
  private launching = false;

  constructor(parent: HTMLElement, private cb: BriefingDossierCallbacks) {
    this.root = document.createElement('aside');
    this.root.className = 'campaign-dossier';
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-label', '战役简报卷宗');
    parent.append(this.root);
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  get currentNodeId(): string | null {
    return this.activeNode?.id ?? null;
  }

  open(node: CampaignNode, chapter: ChapterData, status: NodeStatus, progress?: CampaignProgress): void {
    registerActiveChapter(chapter);
    this.activeNode = node;
    this.launching = false;

    const effectiveProgress = progress ?? loadProgress(chapter.id);
    const [playerCmd, enemyCmd] = resolveNodeCommanders(node, chapter);

    const mapMeta = getMapPresetMeta(node.scenario.map);
    const routeTagText =
      mapMeta.routeTag === 'Route B 精绘'
        ? '精绘'
        : mapMeta.routeTag === 'Route A 程序'
          ? '险要地貌'
          : '经典';
    const routeTagCls =
      mapMeta.routeTag === 'Route B 精绘'
        ? 'route-b'
        : mapMeta.routeTag === 'Route A 程序'
          ? 'route-a'
          : 'classic';

    const statusBadge =
      status === 'conquered'
        ? '<span class="dossier-stamp conquered">已攻占 · 可重演</span>'
        : status === 'failed'
          ? '<span class="dossier-stamp failed">前次受挫 · 待重战</span>'
          : '<span class="dossier-stamp ready">待命出征</span>';

    const nodeMedal = getNodeMedal(effectiveProgress, node.id);
    const medalBadge = nodeMedal
      ? `<span class="dossier-medal-badge rank-${nodeMedal}" title="本战区已获颁勋章：${MEDAL_LABEL[nodeMedal]}">${'★'.repeat(nodeMedal)} ${MEDAL_LABEL[nodeMedal]}</span>`
      : '';

    const allBonuses = getCampaignVeteranBonuses(effectiveProgress);
    const unlockedBonuses = allBonuses.filter(b => b.unlocked);
    const nextBonus = allBonuses.find(b => !b.unlocked);
    const veteransMarkup = unlockedBonuses.length > 0
      ? `<div class="dossier-veteran-list">${unlockedBonuses.map(b => `
          <span class="dossier-veteran-badge" title="${b.desc}">
            <b>${b.name}</b>
            <small>${b.effectSummary}</small>
          </span>
        `).join('')}</div>${nextBonus ? `<div class="dossier-veteran-next">下一阶解锁：${nextBonus.requirement} → ${nextBonus.name}（${nextBonus.effectSummary}）</div>` : ''}`
      : `<div class="dossier-veteran-empty">尚无激活老兵词条 · ${nextBonus ? `${nextBonus.requirement}即可解锁「${nextBonus.name}：${nextBonus.effectSummary}」` : ''}</div>`;

    const siegeNote =
      node.kind === 'siege'
        ? '<p class="dossier-tactic-note">注：要塞外围高地与石墙农庄已被敌守军占据，须以步炮协同夺取阵地。</p>'
        : '';

    this.root.innerHTML = `
      <div class="dossier-folder-shell">
        <div class="dossier-sheet">
          <header class="dossier-head">
            <div class="dossier-head-meta">
              <span class="dossier-chapter-tag">${chapter.titleFr}</span>
              <div class="dossier-head-badges">
                ${medalBadge}
                ${statusBadge}
              </div>
            </div>
            <div class="dossier-title-row">
              <div>
                <h2 class="dossier-title">${node.name}</h2>
                <div class="dossier-subtitle">${node.nameFr} · ${node.dateLabel} · ${KIND_LABEL[node.kind]}</div>
              </div>
              <button type="button" class="dossier-close-btn" id="dossier-close" aria-label="合上卷宗">✕</button>
            </div>
          </header>

          <figure class="dossier-vignette">
            <img src="./${node.vignette}" alt="${node.name}随军速写">
            <figcaption>${node.date} · ${node.nameFr}</figcaption>
          </figure>

          <section class="dossier-commanders" aria-label="敌我统帅">
            <div class="dossier-commander fr">
              <div class="dossier-portrait-frame">
                <img src="./${playerCmd.portrait}" alt="${playerCmd.name}">
              </div>
              <div class="dossier-cmd-meta">
                <small>我方统帅</small>
                <strong>${playerCmd.name}</strong>
                <span>${playerCmd.title}</span>
              </div>
            </div>
            <div class="dossier-vs" aria-hidden="true">VS</div>
            <div class="dossier-commander gb">
              <div class="dossier-portrait-frame">
                <img src="./${enemyCmd.portrait}" alt="${enemyCmd.name}">
              </div>
              <div class="dossier-cmd-meta">
                <small>敌方指挥</small>
                <strong>${enemyCmd.name}</strong>
                <span>${node.enemyLabel}</span>
              </div>
            </div>
          </section>

          <dl class="dossier-specs" aria-label="作战条件（由战局锁定）">
            <div>
              <dt>参战总兵力</dt>
              <dd class="dossier-num">${node.scenario.scale.toLocaleString('en-US')}</dd>
            </div>
            <div>
              <dt>战区天气</dt>
              <dd>${WEATHER_LABEL[node.scenario.weather]}</dd>
            </div>
            <div>
              <dt>作战时辰</dt>
              <dd>${TIME_LABEL[node.scenario.time]}</dd>
            </div>
            <div>
              <dt>展开方式</dt>
              <dd>${node.scenario.historicalEntry ? '纵队入场' : '前哨接敌'}</dd>
            </div>
            <div class="dossier-spec-terrain">
              <dt>战区地貌</dt>
              <dd>
                <span class="dossier-terrain-name">${mapMeta.shortName}</span>
                <span class="dossier-route-tag ${routeTagCls}">${routeTagText}</span>
              </dd>
            </div>
          </dl>

          <section class="dossier-veterans" aria-label="帝国军团老兵加成">
            <div class="dossier-veterans-head">
              <span>军团老兵增益 · CORPS VÉTÉRANS</span>
              <strong>${unlockedBonuses.length} / ${allBonuses.length} 已激活</strong>
            </div>
            ${veteransMarkup}
          </section>

          <section class="dossier-brief-box">
            <div class="dossier-brief-label">统帅部密令 · ORDRE DU JOUR</div>
            <p class="dossier-brief-text">${node.brief}</p>
            <p class="dossier-tactic-note dossier-terrain-hint"><b>地形战术提示：</b>${mapMeta.tacticalHint}</p>
            ${siegeNote}
          </section>

          <footer class="dossier-foot">
            <button type="button" class="dossier-btn-cancel" id="dossier-cancel">合上卷宗</button>
            <button type="button" class="dossier-btn-launch" id="dossier-launch">
              <img src="./campaign/art/seal_battle_start.webp" alt="" aria-hidden="true">
              <span>率军出征</span>
            </button>
          </footer>
        </div>
      </div>
    `;

    this.root.hidden = false;
    requestAnimationFrame(() => this.root.classList.add('open'));

    const closeBtn = this.root.querySelector<HTMLButtonElement>('#dossier-close');
    const cancelBtn = this.root.querySelector<HTMLButtonElement>('#dossier-cancel');
    const launchBtn = this.root.querySelector<HTMLButtonElement>('#dossier-launch');

    const handleClose = () => {
      if (this.launching) return;
      this.close();
      this.cb.onClose();
    };
    if (closeBtn) closeBtn.onclick = handleClose;
    if (cancelBtn) cancelBtn.onclick = handleClose;
    if (launchBtn) {
      launchBtn.onclick = () => {
        if (this.launching || !this.activeNode) return;
        this.launching = true;
        launchBtn.disabled = true;
        launchBtn.classList.add('stamping');
        this.cb.onLaunch(this.activeNode);
      };
    }
  }

  close(): void {
    this.launching = false;
    this.activeNode = null;
    this.root.classList.remove('open');
    this.root.hidden = true;
  }
}
