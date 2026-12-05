import './loading-screen.css';
import { scenes } from './loadingScenes';
import { archiveEntries } from './loadingQuotes';
import { corner, imperialSeal, quill } from './loadingEngravings';

export interface LoadingBeginOptions {
  kind?: 'startup' | 'battle';
  contextKey?: string;
  modeLabel?: string;
  heading?: string;
  subheading?: string;
  campaignTitle?: string;
  campaignSubtitle?: string;
  minDurationMs?: number;
  allowSkip?: boolean;
}

const roman = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export class HistoricalLoadingScreen {
  private root?: HTMLDialogElement;
  private progress = 0;
  private earliestExit = 0;
  private skip = false;
  private allowSkip = true;
  private sceneTimer = 0;
  private quoteTimer = 0;
  private exitTimer = 0;
  private closing = false;
  private completion?: Promise<void>;
  private resolveFinish?: () => void;

  get visible() { return !!this.root; }

  begin(options: LoadingBeginOptions = {}): void {
    this.forceHide();
    document.body.classList.add('hls-active');
    const context = options.contextKey ?? 'default';
    const first = Math.max(0, scenes.findIndex(scene => scene.battleNodeIds.includes(context)));
    const root = document.createElement('dialog');
    this.root = root;
    this.progress = 0;
    this.allowSkip = options.allowSkip !== false;
    this.skip = new URLSearchParams(location.search).get('skipIntro') === '1';
    this.earliestExit = performance.now() + Math.max(0, options.minDurationMs ?? 650);
    root.className = 'historical-loading-screen';
    root.setAttribute('aria-labelledby', 'hls-heading');
    root.innerHTML = `
      <div class="hls-gallery" aria-hidden="true"><img class="hls-bg-img" alt=""><img class="hls-bg-img" alt=""></div>
      <div class="hls-patina" aria-hidden="true"></div>
      <div class="hls-frame" aria-hidden="true">${corner.repeat(4)}</div>
      <div class="hls-sheet">
        <aside class="hls-placard">
          <div class="hls-plate-no"></div><h2></h2><i lang="fr"></i>
          <div class="hls-provenance"></div><p></p>
        </aside>
        <div class="hls-lower">
          <header class="hls-header">${imperialSeal}<div>
            <div class="hls-mode"></div><h1 id="hls-heading"></h1><p class="hls-sub"></p>
          </div></header>
          <button type="button" class="hls-quote" title="翻阅下一则" aria-label="翻阅下一则典藏条目">
            <i></i><span class="hls-translation"></span><small></small>
          </button>
        </div>
        <footer class="hls-foot">
          <div class="hls-loading"><div class="hls-reading"><span role="status"></span><output>0%</output></div>
            <div class="hls-track" role="progressbar" aria-label="加载进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
              <div class="hls-ink"><span class="hls-nib">${quill}</span></div></div>
            <div class="hls-ticks" aria-hidden="true"><span>I</span><span>V</span><span>MDCCCXV · 1815</span><span>X</span><span>C</span></div>
          </div>
          <button type="button" class="hls-skip">跳过展卷 <span lang="fr">· PASSER</span></button>
        </footer>
      </div>`;
    const find = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
    find('.hls-mode').textContent = options.modeLabel ?? (options.kind === 'battle' ? '统帅部作战简令正在展卷' : 'ARCHIVES DE L’EMPIRE');
    find('h1').textContent = options.campaignTitle ?? options.heading ?? '法兰西帝国 · 战略档案馆';
    find('.hls-sub').textContent = options.campaignSubtitle ?? options.subheading ?? '';
    const skipButton = find<HTMLButtonElement>('.hls-skip');
    skipButton.hidden = !this.allowSkip;
    skipButton.onclick = () => this.requestSkip();
    root.oncancel = e => { e.preventDefault(); this.requestSkip(); };
    window.addEventListener('keydown', this.keyboard, true);
    document.body.append(root);
    root.showModal();
    root.focus({ preventScroll: true });
    const plate = find('.hls-placard');
    const images = Array.from(root.querySelectorAll<HTMLImageElement>('.hls-bg-img'));
    let cursor = first;
    let active = -1;
    const caption = (index: number) => {
      const scene = scenes[index];
      find('.hls-plate-no').textContent = `PLANCHE ${roman[index]} · MDCCCXV`;
      find('h2').textContent = scene.title;
      find('.hls-placard i').textContent = scene.titleFr;
      find('.hls-provenance').textContent = scene.date + ' · ' + scene.location;
      find('.hls-placard p').textContent = scene.description;
    };
    const showScene = (index: number) => {
      const next = active === 0 ? 1 : 0;
      const image = images[next];
      image.classList.remove('hls-moving');
      void image.offsetWidth;
      image.onload = () => {
        if (this.root !== root || cursor !== index) return;
        images.forEach((im, i) => im.classList.toggle('hls-on', i === next));
        active = next;
        image.classList.add('hls-moving');
        caption(index);
        this.reveal(plate);
      };
      image.onerror = () => {
        if (this.root !== root || cursor !== index) return;
        // Keep the previous plate (or the gallery background) until the next rotation.
        image.classList.remove('hls-on');
      };
      image.src = './art/scenes/' + scenes[index].file;
    };
    caption(first);
    showScene(first);
    this.sceneTimer = window.setInterval(() => {
      cursor = (cursor + 1) % scenes.length;
      showScene(cursor);
    }, 5200);

    const entries = context === 'eldritch'
      ? [...archiveEntries.filter(e => e.category === '暗线手稿'), ...archiveEntries.filter(e => e.category !== '暗线手稿')]
      : archiveEntries;
    let page = context === 'eldritch' ? 0 : first;
    const card = find<HTMLButtonElement>('.hls-quote');
    const original = find('.hls-quote i');
    const showQuote = () => {
      const item = entries[page];
      original.lang = item.lang;
      original.textContent = item.quoteOrig;
      find('.hls-translation').textContent = item.quoteZh;
      find('.hls-quote small').textContent = item.category + '　·　' + item.attribution;
      this.reveal(card);
    };
    const advance = () => { page = (page + 1) % entries.length; showQuote(); };
    const cycle = () => { clearInterval(this.quoteTimer); this.quoteTimer = window.setInterval(advance, 4800); };
    card.onclick = () => { advance(); cycle(); };
    showQuote();
    cycle();
    this.setProgress(0, '正在调阅卷宗…');
  }

  private reveal(el: HTMLElement) {
    if (!reducedMotion()) {
      el.getAnimations().forEach(animation => animation.cancel());
      el.animate([{ opacity: 0.3 }, { opacity: 1 }], { duration: 420, easing: 'ease-out' });
    }
  }

  private keyboard = (event: KeyboardEvent) => {
    if (event.key === 'Escape' || event.code === 'Space') {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.requestSkip();
    }
  };

  private requestSkip() {
    if (!this.root || !this.allowSkip || this.closing) return;
    this.skip = true;
    const button = this.root.querySelector<HTMLButtonElement>('.hls-skip')!;
    button.textContent = '已请求快速进场 · 即将展开…';
    if (this.completion) this.fade();
  }

  setProgress(fraction: number, stageLabel?: string): void {
    const root = this.root;
    if (!root || !Number.isFinite(fraction) || fraction < this.progress) return;
    this.progress = Math.min(1, Math.max(0, fraction));
    const percent = this.progress === 1 ? 100 : Math.floor(this.progress * 100);
    root.style.setProperty('--hls-progress', this.progress * 100 + '%');
    root.querySelector('output')!.textContent = percent + '%';
    root.querySelector('[role="progressbar"]')!.setAttribute('aria-valuenow', String(percent));
    if (stageLabel) root.querySelector('[role="status"]')!.textContent = stageLabel;
  }

  finish(): Promise<void> {
    if (!this.root) return Promise.resolve();
    if (this.completion) return this.completion;
    this.completion = new Promise(resolve => { this.resolveFinish = resolve; });
    if (this.skip) this.fade();
    else this.exitTimer = window.setTimeout(() => {
      this.setProgress(1, '卷宗已就绪');
      this.exitTimer = window.setTimeout(() => this.fade(), 40);
    }, Math.max(0, this.earliestExit - performance.now()));
    return this.completion;
  }

  private fade() {
    if (!this.root || this.closing) return;
    this.closing = true;
    clearTimeout(this.exitTimer);
    this.setProgress(1, '卷宗已就绪');
    this.root.classList.add('hls-leaving');
    this.exitTimer = window.setTimeout(() => this.forceHide(), reducedMotion() ? 0 : 300);
  }

  forceHide(): void {
    clearInterval(this.sceneTimer);
    clearInterval(this.quoteTimer);
    clearTimeout(this.exitTimer);
    window.removeEventListener('keydown', this.keyboard, true);
    document.body.classList.remove('hls-active');
    if (this.root?.open) this.root.close();
    this.root?.remove();
    this.root = undefined;
    this.closing = false;
    this.resolveFinish?.();
    this.resolveFinish = undefined;
    this.completion = undefined;
  }
}

export const loadingScreen = new HistoricalLoadingScreen();
