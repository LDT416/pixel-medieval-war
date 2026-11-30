/**
 * R5-07 Chrome 1920x1080 real-browser visual capture & performance verification.
 * Captures:
 *   1. docs/shots/R5-07/01-musket-volley-flash.png
 *   2. docs/shots/R5-07/02-lingering-wispy-smoke.png
 *   3. docs/shots/R5-07/03-artillery-salvo-and-burst.png
 * Also verifies 0 console/page/HTTP errors, CC0 VFX atlases HTTP 200, and 3600-6000 unit FPS.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'D:/SFW/mcp-browser/node_modules/playwright');

const ROOT = path.resolve(__dirname, '..');
const SHOTS_DIR = path.resolve(ROOT, 'docs/shots/R5-07');
fs.mkdirSync(SHOTS_DIR, { recursive: true });

async function launchChrome() {
  const attempts = [
    ['--use-gl=angle', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--no-proxy-server'],
    ['--enable-unsafe-swiftshader', '--no-proxy-server'],
  ];
  for (const args of attempts) {
    try {
      const browser = await chromium.launch({ channel: 'chrome', headless: true, args });
      const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
      const p = await ctx.newPage();
      const glInfo = await p.evaluate(() => {
        const c = document.createElement('canvas');
        const gl = c.getContext('webgl2') || c.getContext('webgl');
        if (!gl) return null;
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        return dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      });
      await ctx.close();
      if (glInfo) return { browser, glInfo, args };
      await browser.close();
    } catch {
      // Try next GPU backend
    }
  }
  throw new Error('Failed to launch Chrome with WebGL');
}

async function main() {
  const { preview } = await import('vite');
  const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
  const baseUrl = server.resolvedUrls.local[0];
  const { browser, glInfo } = await launchChrome();

  const consoleErrors = [];
  const httpErrors = [];
  const failedRequests = [];
  const loadedVfx = new Set();

  try {
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(90000);

    page.on('pageerror', e => consoleErrors.push(`pageerror: ${e.message}`));
    page.on('console', msg => {
      if (msg.type() === 'error') consoleErrors.push(`console.error: ${msg.text()}`);
    });
    page.on('response', res => {
      const u = res.url();
      if (res.status() >= 400) httpErrors.push(`${res.status()} ${u}`);
      else if (u.includes('/art/vfx/')) loadedVfx.add(`${res.status()} ${u.split('/').slice(-3).join('/')}`);
    });
    page.on('requestfailed', req => failedRequests.push(`${req.url()} :: ${req.failure()?.errorText}`));

    await page.goto(baseUrl + '?seed=18150618', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.mode-screen[data-page="menu"]:not([hidden])');
    await page.waitForTimeout(450);

    // 1. Command Mode (2400 scale, clear morning) via real UI clicks
    await page.click('.mode-screen button[data-mode="command"]');
    await page.waitForSelector('.briefing-card #begin');
    await page.click('.briefing-card [data-scale="2400"]');
    await page.click('.briefing-card [data-weather="clear"]');
    await page.click('.briefing-card [data-time="morning"]');
    await page.click('.briefing-card #begin');
    await page.waitForSelector('#skip-deploy:not([hidden])');
    await page.click('#skip-deploy');
    await page.waitForTimeout(200);

    await page.evaluate(() => {
      const btn = document.querySelector('#auto');
      if (btn && btn.textContent.includes('开')) btn.click();
    });

    // Scan forward deterministically to find a dense duel volley with BOTH French & Coalition troops in frame
    const musketPlan = await page.evaluate(() => {
      const d = window.__arenaDebug;
      d.replay(18150618);
      d.startBattle();
      d.world.skipDeployment();
      d.setController(0, 'ai');
      d.setController(1, 'ai');
      d.setSpeed(0);
      const w = d.world;
      const fireHistory = [];
      let bestCandidate = null;
      while (!w.ended && w.tick < 6500) {
        w.step();
        const muskets = w.events.filter(e => e.type === 'fire' && !e.explosive);
        const snapUnits = w.units.filter(u => u.hp > 0 && u.kind !== 'field_cannon');
        fireHistory.push({
          tick: w.tick,
          events: muskets.map(e => ({ x: e.x, y: e.y })),
          hasFr: snapUnits.some(u => u.faction === 0),
        });
        if (fireHistory.length > 165) fireHistory.shift();

        if (fireHistory.length >= 100) {
          // Search aftermath around ~3.1s after past volley (when richer directional smoke gracefully thins out)
          const past = fireHistory[fireHistory.length - 94];
          if (past.events.length >= 16) {
            let bestCluster = null;
            for (const ev of past.events) {
              const cluster = past.events.filter(o => Math.hypot(o.x - ev.x, o.y - ev.y) < 380);
              if (!bestCluster || cluster.length > bestCluster.length) bestCluster = cluster;
            }
            if (bestCluster && bestCluster.length >= 14) {
              const fx = bestCluster.reduce((s, e) => s + e.x, 0) / bestCluster.length;
              const fy = bestCluster.reduce((s, e) => s + e.y, 0) / bestCluster.length;
              const f0 = w.units.filter(u => u.hp > 0 && u.faction === 0 && Math.hypot(u.x - fx, u.y - fy) < 620);
              const f1 = w.units.filter(u => u.hp > 0 && u.faction === 1 && Math.hypot(u.x - fx, u.y - fy) < 620);
              if (f0.length >= 25 && f1.length >= 25) {
                const f0x = f0.reduce((s, u) => s + u.x, 0) / f0.length;
                const f0y = f0.reduce((s, u) => s + u.y, 0) / f0.length;
                const f1x = f1.reduce((s, u) => s + u.x, 0) / f1.length;
                const f1y = f1.reduce((s, u) => s + u.y, 0) / f1.length;
                const midX = (f0x + f1x) * 0.5;
                const midY = (f0y + f1y) * 0.5;
                const span = Math.hypot(f0x - f1x, f0y - f1y);
                const nearbyNow = w.events.filter(e => e.type === 'fire' && Math.hypot(e.x - midX, e.y - midY) < 750).length;
                const score = bestCluster.length * 2 - nearbyNow * 8 - Math.max(0, span - 520) * 0.05;
                if (!bestCandidate || score > bestCandidate.score) {
                  bestCandidate = {
                    score,
                    volleyTick: past.tick,
                    aftermathTick: w.tick,
                    volleyCount: bestCluster.length,
                    cx: midX,
                    cy: midY,
                    span,
                    f0Count: f0.length,
                    f1Count: f1.length,
                    nearbyNow,
                    width: w.layout.width,
                    height: w.layout.height,
                  };
                }
                if (bestCluster.length >= 20 && nearbyNow === 0 && span <= 680) break;
              }
            }
          }
        }
      }
      return bestCandidate;
    });
    assert.ok(musketPlan, 'Failed to locate dual-faction musket volley with both armies in view');

    // Replay identically with skipDeployment() and capture volley instant
    const volleyVerified = await page.evaluate(
      async ({ tick, cx, cy, span, wWidth, wHeight }) => {
        const d = window.__arenaDebug;
        d.replay(18150618);
        d.startBattle();
        d.world.skipDeployment();
        d.setController(0, 'ai');
        d.setController(1, 'ai');
        d.setSpeed(0);
        const w = d.world;
        const warmStart = Math.max(w.tick, tick - 200);
        while (!w.ended && w.tick < warmStart) w.step();
        const rem = Math.max(0, tick - w.tick);
        if (rem > 0) d.stepFrames(rem);
        const firesNow = w.events.filter(e => e.type === 'fire' && !e.explosive && Math.hypot(e.x - cx, e.y - cy) < 550).length;
        const frNow = w.units.filter(u => u.hp > 0 && u.faction === 0 && Math.hypot(u.x - cx, u.y - cy) < 650).length;
        const coNow = w.units.filter(u => u.hp > 0 && u.faction === 1 && Math.hypot(u.x - cx, u.y - cy) < 650).length;
        const zoom = Math.max(58, Math.min(70, span * 0.102));
        d.panTo((cx - wWidth * 0.5) * 0.05, (cy - wHeight * 0.5) * 0.05);
        d.zoomTo(zoom);
        for (let i = 0; i < 45; i++) {
          await new Promise(r => requestAnimationFrame(r));
        }
        return { tick: w.tick, zoom, firesNow, frNow, coNow, state: d.getState() };
      },
      {
        tick: musketPlan.volleyTick,
        cx: musketPlan.cx,
        cy: musketPlan.cy,
        span: musketPlan.span,
        wWidth: musketPlan.width,
        wHeight: musketPlan.height,
      },
    );
    assert.ok(volleyVerified.firesNow >= 12, `Expected >= 12 nearby musket fires, got ${volleyVerified.firesNow}`);
    assert.ok(volleyVerified.frNow >= 20 && volleyVerified.coNow >= 20, 'Both French and Coalition forces must be in frame');
    await page.mouse.move(8, 8);
    await page.waitForTimeout(120);
    await page.screenshot({ path: path.join(SHOTS_DIR, '01-musket-volley-flash.png') });

    // Advance 115 ticks (~3.83s post-volley) to capture lingering wispy smoke over both armies
    const aftermathVerified = await page.evaluate(
      async ({ targetTick, cx, cy }) => {
        const d = window.__arenaDebug;
        const rem = Math.max(0, targetTick - d.world.tick);
        if (rem > 0) d.stepFrames(rem);
        d.zoomTo(68);
        for (let i = 0; i < 35; i++) {
          await new Promise(r => requestAnimationFrame(r));
        }
        const frNow = d.world.units.filter(u => u.hp > 0 && u.faction === 0 && Math.hypot(u.x - cx, u.y - cy) < 650).length;
        const coNow = d.world.units.filter(u => u.hp > 0 && u.faction === 1 && Math.hypot(u.x - cx, u.y - cy) < 650).length;
        return { tick: d.world.tick, frNow, coNow, state: d.getState() };
      },
      { targetTick: musketPlan.aftermathTick, cx: musketPlan.cx, cy: musketPlan.cy },
    );
    assert.ok(aftermathVerified.state.activeSmoke > 40, 'Expected lingering smoke particles in aftermath frame');
    await page.mouse.move(8, 8);
    await page.waitForTimeout(120);
    await page.screenshot({ path: path.join(SHOTS_DIR, '02-lingering-wispy-smoke.png') });

    // 2. Sandbox -> artillery_duel preset: scan for simultaneous cannon muzzle flash + shell burst within tight framing
    await page.click('#btn-menu');
    await page.waitForSelector('.mode-screen button[data-mode="sandbox"]');
    await page.click('.mode-screen button[data-mode="sandbox"]');
    await page.waitForSelector('.sandbox-drawer:not([hidden])');
    await page.selectOption('#sb-preset', 'artillery_duel');
    await page.waitForTimeout(250);
    await page.click('#sandbox-begin');
    await page.waitForTimeout(200);

    await page.evaluate(() => {
      const btn = document.querySelector('#auto');
      if (btn && btn.textContent.includes('开')) btn.click();
    });

    const artilleryPlan = await page.evaluate(() => {
      const d = window.__arenaDebug;
      let bestPair = null;
      const seeds = [18150618, 18150621, 18150625, 18150629];
      for (const seed of seeds) {
        d.replay(seed);
        d.startBattle();
        const w = d.world;
        d.setController(0, 'ai');
        d.setController(1, 'ai');
        d.setSpeed(0);
        const recentFires = [];
        const recentBursts = [];
        while (!w.ended && w.tick < 9000) {
          w.step();
          const fires = w.events.filter(e => e.type === 'fire' && e.explosive);
          for (const f of fires) {
            const shooter = w.units[f.unitId];
            recentFires.push({ tick: w.tick, x: f.x, y: f.y, dx: f.dx, dy: f.dy, companyId: shooter ? shooter.company : -1 });
          }
          while (recentFires.length && w.tick - recentFires[0].tick > 1) recentFires.shift();

          const bursts = w.events.filter(e => e.type === 'burst');
          for (const b of bursts) recentBursts.push({ tick: w.tick, x: b.x, y: b.y });
          while (recentBursts.length && w.tick - recentBursts[0].tick > 4) recentBursts.shift();

          for (const b of recentBursts) {
            const burstAgeTicks = w.tick - b.tick;
            if (burstAgeTicks < 2 || burstAgeTicks > 4) continue;
            for (const f of recentFires) {
              const fireAgeTicks = w.tick - f.tick;
              const dist = Math.hypot(b.x - f.x, b.y - f.y);
              const nearUnits = w.units.filter(u => u.hp > 0 && Math.hypot(u.x - b.x, u.y - b.y) < 380).length;
              const compPeers = f.companyId >= 0 ? w.units.filter(u => u.hp > 0 && u.company === f.companyId) : [];
              const compCx = compPeers.length ? compPeers.reduce((s, u) => s + u.x, 0) / compPeers.length : f.x;
              const compCy = compPeers.length ? compPeers.reduce((s, u) => s + u.y, 0) / compPeers.length : f.y;
              const score = -dist - fireAgeTicks * 220 + Math.min(20, nearUnits) * 18;
              if (dist < 1150 && (!bestPair || score > bestPair.score)) {
                bestPair = {
                  seed,
                  score,
                  tick: w.tick,
                  fireTick: f.tick,
                  burstTick: b.tick,
                  fireAgeTicks,
                  burstAgeTicks,
                  bx: b.x,
                  by: b.y,
                  fx: f.x,
                  fy: f.y,
                  fdx: f.dx,
                  fdy: f.dy,
                  companyId: f.companyId,
                  compCx,
                  compCy,
                  dist,
                  nearUnits,
                  width: w.layout.width,
                  height: w.layout.height,
                };
              }
            }
          }
          if (bestPair && bestPair.fireAgeTicks === 0 && bestPair.burstAgeTicks >= 2 && bestPair.burstAgeTicks <= 3 && bestPair.dist < 720) break;
        }
        if (bestPair && bestPair.fireAgeTicks === 0 && bestPair.burstAgeTicks >= 2 && bestPair.burstAgeTicks <= 3 && bestPair.dist < 720) break;
      }
      return bestPair;
    });
    assert.ok(artilleryPlan, 'Failed to locate concurrent cannon fire + rising-smoke burst within 1150px');

    await page.evaluate(
      async ({ seed, targetTick, bx, by, compCx, compCy, dist, wWidth, wHeight }) => {
        const d = window.__arenaDebug;
        d.replay(seed);
        d.startBattle();
        d.setController(0, 'ai');
        d.setController(1, 'ai');
        d.setSpeed(0);
        const warm = Math.max(d.world.tick, targetTick - 150);
        while (!d.world.ended && d.world.tick < warm) d.world.step();
        const rem = Math.max(0, targetTick - d.world.tick);
        if (rem > 0) d.stepFrames(rem);
        const cx = (bx + compCx) * 0.5;
        const cy = (by + compCy) * 0.5;
        const zoom = Math.max(66, Math.min(88, dist * 0.078));
        d.panTo((cx - wWidth * 0.5) * 0.05, (cy - wHeight * 0.5) * 0.05);
        d.zoomTo(zoom);
        for (let i = 0; i < 40; i++) {
          await new Promise(r => requestAnimationFrame(r));
        }
      },
      {
        seed: artilleryPlan.seed,
        targetTick: artilleryPlan.tick,
        bx: artilleryPlan.bx,
        by: artilleryPlan.by,
        compCx: artilleryPlan.compCx,
        compCy: artilleryPlan.compCy,
        dist: artilleryPlan.dist,
        wWidth: artilleryPlan.width,
        wHeight: artilleryPlan.height,
      },
    );

    // Rotate camera naturally via real KeyE until battery center & shell burst align horizontally
    await page.keyboard.down('KeyE');
    for (let step = 0; step < 48; step++) {
      await page.waitForTimeout(70);
      const aligned = await page.evaluate(({ bx, by, compCx, compCy }) => {
        const d = window.__arenaDebug;
        const pf = d.project(compCx, compCy, 1.5);
        const pb = d.project(bx, by, 1.5);
        return pf.visible && pb.visible && Math.abs(pf.y - pb.y) < 0.14;
      }, { bx: artilleryPlan.bx, by: artilleryPlan.by, compCx: artilleryPlan.compCx, compCy: artilleryPlan.compCy });
      if (aligned) break;
    }
    await page.keyboard.up('KeyE');

    const artilleryVerified = await page.evaluate(
      async ({ bx, by, fx, fy, fdx, fdy, companyId, wWidth, wHeight }) => {
        const d = window.__arenaDebug;
        // Include ALL guns in the firing battery, muzzle jet plume extension, and burst halo in bounding-box NDC check
        const batteryUnits = companyId >= 0 ? d.world.units.filter(u => u.hp > 0 && u.company === companyId) : [];
        const pts = [
          { x: fx, y: fy, h: 1.5 },
          { x: fx + fdx * 150, y: fy + fdy * 150, h: 1.8 },
          { x: fx - 70, y: fy - 70, h: 1.5 },
          { x: bx - 90, y: by - 90, h: 1.5 },
          { x: bx + 90, y: by + 90, h: 4.0 },
          ...batteryUnits.map(u => ({ x: u.x, y: u.y, h: 1.5 })),
        ];

        const measureBox = () => {
          const projs = pts.map(p => d.project(p.x, p.y, p.h));
          const xs = projs.map(p => p.x);
          const ys = projs.map(p => p.y);
          return {
            minX: Math.min(...xs),
            maxX: Math.max(...xs),
            minY: Math.min(...ys),
            maxY: Math.max(...ys),
          };
        };

        let zoom = d.getState().camera.desired;
        let cx = d.getState().camera.x;
        let cy = d.getState().camera.y;
        let box = measureBox();
        for (let iter = 0; iter < 6; iter++) {
          for (let i = 0; i < 24; i++) await new Promise(r => requestAnimationFrame(r));
          box = measureBox();
          const midX = (box.minX + box.maxX) * 0.5;
          const midY = (box.minY + box.maxY) * 0.5;
          const spanX = box.maxX - box.minX;
          const spanY = box.maxY - box.minY;
          if (box.minX >= -0.76 && box.maxX <= 0.76 && box.minY >= -0.44 && box.maxY <= 0.60) break;
          if (spanX > 1.38 || spanY > 0.92) zoom = Math.min(124, zoom + 12);
          // Re-center world target along camera-yaw-rotated screen right & up axes
          const yaw = d.getState().camera.yaw;
          const rightX = Math.cos(yaw);
          const rightY = -Math.sin(yaw);
          const upX = -Math.sin(yaw);
          const upY = -Math.cos(yaw);
          const moveR = midX * zoom * 4.5;
          const moveU = (midY - 0.08) * zoom * 4.5;
          cx += rightX * moveR + upX * moveU;
          cy += rightY * moveR + upY * moveU;
          d.panTo((cx - wWidth * 0.5) * 0.05, (cy - wHeight * 0.5) * 0.05);
          d.zoomTo(zoom);
        }
        for (let i = 0; i < 24; i++) await new Promise(r => requestAnimationFrame(r));
        box = measureBox();
        return {
          tick: d.world.tick,
          zoom: d.getState().camera.desired,
          yaw: +d.getState().camera.yaw.toFixed(3),
          bboxNdc: {
            minX: +box.minX.toFixed(3),
            maxX: +box.maxX.toFixed(3),
            minY: +box.minY.toFixed(3),
            maxY: +box.maxY.toFixed(3),
          },
          state: d.getState(),
        };
      },
      {
        bx: artilleryPlan.bx,
        by: artilleryPlan.by,
        fx: artilleryPlan.fx,
        fy: artilleryPlan.fy,
        fdx: artilleryPlan.fdx,
        fdy: artilleryPlan.fdy,
        companyId: artilleryPlan.companyId,
        wWidth: artilleryPlan.width,
        wHeight: artilleryPlan.height,
      },
    );
    assert.ok(
      artilleryVerified.bboxNdc.minX >= -0.84 &&
        artilleryVerified.bboxNdc.maxX <= 0.84 &&
        artilleryVerified.bboxNdc.minY >= -0.50 &&
        artilleryVerified.bboxNdc.maxY <= 0.68,
      'Artillery battery or burst fell outside safe NDC bounds: ' + JSON.stringify(artilleryVerified),
    );
    await page.mouse.move(8, 8);
    await page.waitForTimeout(120);
    await page.screenshot({ path: path.join(SHOTS_DIR, '03-artillery-salvo-and-burst.png') });

    // 3. Performance benchmark at 3600 & 6000 (covers 3600~4800+) via Spectator mode
    await page.click('#btn-menu');
    await page.waitForSelector('.mode-screen button[data-mode="spectator"]');
    await page.click('.mode-screen button[data-mode="spectator"]');
    await page.waitForSelector('.intel-card button.watch[data-side="-1"]');
    await page.click('.intel-card button.watch[data-side="-1"]');
    await page.waitForTimeout(200);

    async function measureScalePerf(scale) {
      await page.evaluate(sc => {
        const d = window.__arenaDebug;
        d.setScale(sc);
        d.replay(18150618);
        d.startBattle();
        d.world.skipDeployment();
        d.setSpeed(0);
        while (!d.world.ended && d.world.tick < 850) d.world.step();
        d.stepFrames(180);
        d.setSpeed(1);
      }, scale);
      await page.waitForTimeout(1600);
      return await page.evaluate(() => {
        return new Promise(resolve => {
          const d = window.__arenaDebug;
          const deltas = [];
          const drawCalls = [];
          const smokes = [];
          let last = 0;
          let n = 0;
          function tick(now) {
            if (last > 0) deltas.push(now - last);
            last = now;
            const st = d.getState();
            drawCalls.push(st.drawCalls);
            smokes.push(st.activeSmoke);
            n++;
            if (n >= 120) {
              const avgMs = deltas.reduce((a, b) => a + b, 0) / deltas.length;
              const sorted = [...deltas].sort((a, b) => a - b);
              resolve({
                scale: d.world.scale,
                totalUnits: d.world.units.length,
                avgFps: +(1000 / avgMs).toFixed(2),
                avgFrameMs: +avgMs.toFixed(2),
                p95FrameMs: +sorted[Math.floor(sorted.length * 0.95)].toFixed(2),
                avgDrawCalls: +(drawCalls.reduce((a, b) => a + b, 0) / drawCalls.length).toFixed(1),
                avgSmoke: Math.round(smokes.reduce((a, b) => a + b, 0) / smokes.length),
                peakSmoke: Math.max(...smokes),
              });
            } else {
              requestAnimationFrame(tick);
            }
          }
          requestAnimationFrame(tick);
        });
      });
    }

    const perf3600 = await measureScalePerf(3600);
    const perf6000 = await measureScalePerf(6000);

    assert.deepEqual(consoleErrors, [], 'Console/page errors: ' + consoleErrors.join(' | '));
    assert.deepEqual(httpErrors, [], 'HTTP 4xx/5xx: ' + httpErrors.join(' | '));
    assert.deepEqual(failedRequests, [], 'Failed requests: ' + failedRequests.join(' | '));
    assert.ok([...loadedVfx].some(s => s.includes('smoke_atlas.png')), 'smoke_atlas.png was not fetched!');
    assert.ok([...loadedVfx].some(s => s.includes('explosion_atlas.png')), 'explosion_atlas.png was not fetched!');
    assert.ok([...loadedVfx].some(s => s.includes('muzzle_atlas.png')), 'muzzle_atlas.png was not fetched!');

    const report = {
      glInfo,
      loadedVfx: [...loadedVfx],
      musketPlan,
      volleyVerified: {
        tick: volleyVerified.tick,
        zoom: volleyVerified.zoom,
        firesNow: volleyVerified.firesNow,
        frNow: volleyVerified.frNow,
        coNow: volleyVerified.coNow,
        activeSmoke: volleyVerified.state.activeSmoke,
      },
      aftermathVerified: {
        tick: aftermathVerified.tick,
        frNow: aftermathVerified.frNow,
        coNow: aftermathVerified.coNow,
        activeSmoke: aftermathVerified.state.activeSmoke,
      },
      artilleryPlan,
      artilleryVerified: { tick: artilleryVerified.tick, zoom: artilleryVerified.zoom, activeSmoke: artilleryVerified.state.activeSmoke },
      perf3600,
      perf6000,
      consoleErrors: consoleErrors.length,
      httpErrors: httpErrors.length,
    };
    fs.writeFileSync(path.join(SHOTS_DIR, 'r5-07-report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
  }
}

main().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
