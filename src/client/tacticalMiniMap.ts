import { CAPTURE_TICKS } from '../sim/campaignObjectives';
import type { SimWorld } from '../sim/world';
import type { ArenaRenderer3d } from './renderer3d/arenaRenderer3d';
import { svgIcon } from './ui/icons';

export class TacticalMiniMap {
  private canvas = document.createElement('canvas');
  private wrap = document.createElement('aside');
  private button = document.createElement('button');
  private ctx: CanvasRenderingContext2D;
  private objectives = document.createElement('div');
  private mapWidth = 1;
  private mapHeight = 1;

  constructor(root: HTMLElement, private arena: ArenaRenderer3d) {
    // 桌面端 (>=900px) 开局默认展开战区小地图，移动端默认折叠以节省视野
    const startCollapsed = window.innerWidth < 900;
    this.wrap.className = startCollapsed
      ? 'tactical-map napoleon-panel collapsed'
      : 'tactical-map napoleon-panel';
    this.wrap.setAttribute('aria-label', '战区小地图');

    this.button.type = 'button';
    this.button.className = 'map-toggle';
    this.button.title = '展开或收起战区小地图';
    this.button.setAttribute('aria-expanded', String(!startCollapsed));
    const syncLabel = (collapsed: boolean) => {
      this.button.innerHTML = `<span style="display:inline-flex;align-items:center;gap:4px;">${svgIcon('map')}战区图</span><span>${collapsed ? '▴' : '▾'}</span>`;
    };
    syncLabel(startCollapsed);

    this.button.onclick = e => {
      e.stopPropagation();
      const collapsed = this.wrap.classList.toggle('collapsed');
      this.button.setAttribute('aria-expanded', String(!collapsed));
      syncLabel(collapsed);
    };
    const swallow = (e: Event) => e.stopPropagation();
    this.wrap.addEventListener('pointerdown', swallow);
    this.wrap.addEventListener('pointerup', swallow);
    this.wrap.addEventListener('mousedown', swallow);
    this.wrap.addEventListener('click', swallow);

    this.canvas.width = 320;
    this.canvas.height = 160;
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute('aria-label', '点击或拖动小地图移动视野');
    this.ctx = this.canvas.getContext('2d')!;
    this.objectives.className = 'map-vps';

    this.wrap.append(this.button, this.canvas, this.objectives);
    root.append(this.wrap);

    const jump = (x: number, y: number) => {
      const b = this.canvas.getBoundingClientRect();
      this.arena.viewPoint(
        Math.max(0, Math.min(1, (x - b.left) / b.width)) * this.mapWidth,
        Math.max(0, Math.min(1, (y - b.top) / b.height)) * this.mapHeight,
      );
    };

    this.canvas.onpointerdown = e => {
      this.canvas.setPointerCapture(e.pointerId);
      jump(e.clientX, e.clientY);
    };
    this.canvas.onpointermove = e => {
      if (this.canvas.hasPointerCapture(e.pointerId)) jump(e.clientX, e.clientY);
    };
    this.canvas.onkeydown = e => {
      const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft');
      const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp');
      if (dx || dy) {
        e.preventDefault();
        e.stopPropagation();
        const view = arena.cameraInfo;
        arena.viewPoint(view.x + dx * this.mapWidth * 0.07, view.y + dy * this.mapHeight * 0.07);
      }
    };
  }

  update(w: SimWorld) {
    this.mapWidth = w.layout.width;
    this.mapHeight = w.layout.height;
    if (this.wrap.classList.contains('collapsed')) return;

    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const sx = W / this.mapWidth;
    const sy = H / this.mapHeight;

    ctx.drawImage(this.arena.mapSheet, 0, 0, W, H);

    // 1. 铜版画石桥与浅滩渡口标记
    for (const br of w.layout.bridges) {
      const bx = br.x * sx;
      const by = br.y * sy;
      const bw = Math.max(8, br.w * sx);
      const bh = Math.max(4, br.h * sy);
      ctx.save();
      ctx.translate(bx, by);
      if (br.kind === 'bridge') {
        // 石桥主体：暖羊皮纸金桥面 + 深古铜双侧桥栏
        ctx.fillStyle = '#c8b282';
        ctx.strokeStyle = '#332717';
        ctx.lineWidth = 1.2;
        ctx.fillRect(-bw * 0.5, -bh * 0.5, bw, bh);
        ctx.strokeRect(-bw * 0.5, -bh * 0.5, bw, bh);
        // 桥翼折角小耳
        ctx.beginPath();
        ctx.moveTo(-bw * 0.62, -bh * 0.78);
        ctx.lineTo(-bw * 0.48, -bh * 0.5);
        ctx.moveTo(bw * 0.62, -bh * 0.78);
        ctx.lineTo(bw * 0.48, -bh * 0.5);
        ctx.moveTo(-bw * 0.62, bh * 0.78);
        ctx.lineTo(-bw * 0.48, bh * 0.5);
        ctx.moveTo(bw * 0.62, bh * 0.78);
        ctx.lineTo(bw * 0.48, bh * 0.5);
        ctx.stroke();
      } else {
        // 浅滩渡口：柔和暗土棕虚线标记
        ctx.strokeStyle = '#8b7752';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([2, 2]);
        ctx.beginPath();
        ctx.moveTo(-bw * 0.5, 0);
        ctx.lineTo(bw * 0.5, 0);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 2. 战略据点清晰标记（圆圈 + 阵营色填充 + 争夺中金色脉冲闪烁描边与进度弧）
    const nowSec = performance.now() * 0.001;
    const objectives = w.layout.objectives;
    for (const o of objectives) {
      const ox = o.x * sx;
      const oy = o.y * sy;
      const claim = w.objectives.claim(o.id);
      const ownerColor = o.owner === 0 ? '#2b4e8c' : o.owner === 1 ? '#8c2824' : '#7a6b52';

      ctx.save();
      // 外围淡雅占领区晕环
      ctx.beginPath();
      ctx.arc(ox, oy, 7.5, 0, Math.PI * 2);
      ctx.fillStyle = o.owner === 0 ? 'rgba(43, 78, 140, 0.24)' : o.owner === 1 ? 'rgba(140, 40, 36, 0.24)' : 'rgba(122, 107, 82, 0.22)';
      ctx.fill();

      // 据点主体圆圈（深褐暗底托边 + 阵营色填充 + 复古黄铜圈）
      ctx.beginPath();
      ctx.arc(ox, oy, 4.6, 0, Math.PI * 2);
      ctx.fillStyle = ownerColor;
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = '#d4b876';
      ctx.stroke();

      // 中心精致亮点
      ctx.beginPath();
      ctx.arc(ox, oy, 1.3, 0, Math.PI * 2);
      ctx.fillStyle = '#efe2be';
      ctx.fill();

      // 正在争夺时：争夺方进度弧 + 金色闪烁呼吸描边
      if (claim && claim.ticks > 0) {
        const pulse = 0.5 + 0.5 * Math.sin(nowSec * 6.2 + o.id * 1.4);
        const frac = Math.max(0.04, Math.min(1, claim.ticks / CAPTURE_TICKS));
        const claimColor = claim.faction === 0 ? '#3f6eb8' : '#b83c34';

        // 进度弧
        ctx.beginPath();
        ctx.arc(ox, oy, 6.8, -Math.PI * 0.5, -Math.PI * 0.5 + frac * Math.PI * 2);
        ctx.strokeStyle = claimColor;
        ctx.lineWidth = 2.0;
        ctx.stroke();

        // 金色脉冲闪烁外描边
        ctx.beginPath();
        ctx.arc(ox, oy, 8.2 + pulse * 2.4, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(229, 193, 104, ${(0.42 + pulse * 0.55).toFixed(2)})`;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
      ctx.restore();
    }

    for (const c of w.companies) {
      if (!c.alive || c.status === 'gone' || c.x < 0 || c.x > w.layout.width) continue;
      ctx.fillStyle = c.faction ? '#d0544b' : '#4a85c4';
      ctx.fillRect(Math.round(c.x * sx) - 1, Math.round(c.y * sy) - 1, 3, 3);
    }

    for (const v of w.logistics.wagons) {
      if (w.tick >= w.deployEnd && !v.destroyed) {
        ctx.fillStyle = v.faction ? '#823a32' : '#324e73';
        ctx.fillRect(v.x * sx - 3, v.y * sy - 2, 6, 4);
        ctx.fillStyle = '#eadfab';
        ctx.fillRect(v.x * sx - 2, v.y * sy - 0.5, 4, 1);
      }
    }

    for (const rider of w.logistics.couriers) {
      if (w.tick >= w.deployEnd) {
        const x = rider.x * sx;
        const y = rider.y * sy;
        ctx.fillStyle = '#fff1bb';
        ctx.strokeStyle = rider.faction ? '#823a32' : '#324e73';
        ctx.beginPath();
        ctx.moveTo(x, y - 3);
        ctx.lineTo(x + 3, y + 2);
        ctx.lineTo(x - 3, y + 2);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }

    ctx.save();
    ctx.strokeStyle = '#fff5ce';
    ctx.lineWidth = 2;
    ctx.shadowColor = '#161b18';
    ctx.shadowBlur = 2;
    ctx.beginPath();
    this.arena.visiblePolygon.forEach((p, i) => (i ? ctx.lineTo(p.x * sx, p.y * sy) : ctx.moveTo(p.x * sx, p.y * sy)));
    ctx.closePath();
    ctx.stroke();
    ctx.restore();

    const claims = objectives.flatMap(p => {
      const claim = w.objectives.claim(p.id);
      return claim ? [`${p.name} ${claim.faction ? '联' : '法'} ${Math.ceil((CAPTURE_TICKS - claim.ticks) / 30)}s`] : [];
    });
    const totals = ([0, 1] as const)
      .map(f => {
        const controlled = objectives.filter(p => p.owner === f).length;
        const ticks = objectives.reduce((s, p) => s + (p.heldTicks[f] || 0), 0);
        return `${f ? '联' : '法'} ${controlled}◇ · ${Math.floor(ticks / 30)}s`;
      })
      .join('　');

    this.objectives.textContent = claims.length ? claims.join('　') : totals;
    this.objectives.title = objectives
      .map(p => `${p.name} · 法 ${Math.floor(p.heldTicks[0] / 30)}s / 联 ${Math.floor(p.heldTicks[1] / 30)}s`)
      .join('\n');
  }
}
