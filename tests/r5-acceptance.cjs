/**
 * R5-06 Batch 3 Anti-Cheat End-to-End Acceptance, Performance & Packaging Suite.
 *
 * STRICT ANTI-CHEAT RULES:
 * - ZERO simulation-skipping debug shortcuts
 * - ZERO camera-teleportation debug shortcuts
 * - All camera motion, mode switching, unit picking, formation dragging, and sandbox edits
 *   are executed through real DOM clicks, real keyboard presses, mouse wheel, and mouse drags.
 */

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { build } = require('esbuild');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'D:/SFW/mcp-browser/node_modules/playwright');

const ROOT = process.cwd();
const SHOTS_DIR = path.resolve(ROOT, 'docs/shots/R5');
const TMP_VIDEO_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'r5-06-video-'));
fs.mkdirSync(SHOTS_DIR, { recursive: true });

function dot2(a, b) {
  return a.x * b.x + a.y * b.y;
}

function normAngleDiffDeg(a, b) {
  const diff = Math.atan2(Math.sin(a - b), Math.cos(a - b));
  return Math.abs(diff) * (180 / Math.PI);
}

function rectsOverlap(a, b, pad = 0) {
  return !(
    a.right + pad <= b.left ||
    a.left >= b.right + pad ||
    a.bottom + pad <= b.top ||
    a.top >= b.bottom + pad
  );
}

async function verifyFutureWindowsAndPurity() {
  // 1. Purity scan in src/sim/
  const simFiles = [];
  const walk = dir => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(abs);
      else if (ent.isFile() && /\.(ts|tsx|js|mjs)$/.test(ent.name)) simFiles.push(abs);
    }
  };
  walk(path.resolve(ROOT, 'src/sim'));
  const forbidden = [];
  for (const f of simFiles) {
    const src = fs.readFileSync(f, 'utf8');
    // Ignore comments when scanning for runtime globals
    const stripped = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    if (/\b(window|document|Math\.random|Date)\b/.test(stripped)) {
      forbidden.push(path.relative(ROOT, f));
    }
  }
  assert.deepEqual(forbidden, [], `src/sim/ must have zero browser/RNG/clock references, found: ${forbidden.join(', ')}`);

  // 2. Bundle & validate worldWindows + catalogLoader + catalog.json
  const compiled = await build({
    stdin: {
      contents: `
        export * from './src/sim/schema/worldWindows';
        export * from './src/sim/data/catalogLoader';
        import catalog from './src/sim/data/catalog.json';
        export { catalog };
      `,
      resolveDir: ROOT,
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
  });
  const mod = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text, 'utf8').toString('base64'));
  const validation = mod.validateCatalog(mod.catalog);
  assert.ok(validation.ok, 'catalog.json schema check failed: ' + validation.errors.join('; '));

  const coreRegistry = mod.createCatalogRegistry({ includeExperimental: false });
  assert.equal(coreRegistry.listUnits(true).filter(u => u.experimental).length, 0, 'experimental units not injected by default');
  assert.ok(coreRegistry.getFaction('france_1815') && coreRegistry.getFaction('coalition_1815'));

  const expRegistry = mod.createCatalogRegistry({ includeExperimental: true });
  const shoggoth = expRegistry.getUnit('shoggoth_titan');
  const deepOne = expRegistry.getUnit('deep_one_pack');
  const frigate = expRegistry.getUnit('hms_74gun_frigate');
  const bastion = expRegistry.getStructure('vauban_bastion');
  const eclipse = expRegistry.getAtmosphere('eldritch_eclipse');

  assert.ok(shoggoth && shoggoth.entityScale.scaleTier === 'titan' && shoggoth.entityScale.fearAuraRadius > 0 && shoggoth.sanity?.horrorResist === 1);
  assert.ok(deepOne && deepOne.entityScale.scaleTier === 'monster' && deepOne.damageResistances?.silver_blessed < 0);
  assert.ok(frigate && frigate.navalHull?.surface === 'water' && frigate.navalHull.broadsidePorts.length === 4);
  assert.ok(bastion && bastion.maxHp > 0 && typeof bastion.breached === 'boolean' && bastion.breachable === true);
  assert.ok(eclipse && eclipse.sanityDistortion > 0 && eclipse.experimental === true);

  return {
    simFilesScanned: simFiles.length,
    purityViolations: forbidden.length,
    catalogValid: validation.ok,
    coreFactions: coreRegistry.listFactions(true).length,
    coreUnits: coreRegistry.listUnits(true).length,
    coreWeapons: coreRegistry.listWeapons(true).length,
    expFactions: expRegistry.listFactions(true).filter(f => f.experimental).length,
    expUnits: expRegistry.listUnits(true).filter(u => u.experimental).length,
    expStructures: expRegistry.listStructures().length,
    expAtmospheres: expRegistry.listAtmospheres(true).filter(a => a.experimental).length,
  };
}

function verifyEnginePackOnDisk() {
  const packPath = path.resolve(ROOT, 'export/napoleon-engine-pack.json');
  assert.ok(fs.existsSync(packPath), 'export/napoleon-engine-pack.json must exist');
  const pack = JSON.parse(fs.readFileSync(packPath, 'utf8'));
  assert.equal(pack.schemaVersion, '1.0.0');
  assert.equal(pack.engineTarget, 'godot-4');
  assert.ok(pack.coordinateConvention && pack.coordinateConvention.pixelsPerMeter === 16);
  assert.ok(Array.isArray(pack.units) && pack.units.length >= 11);
  assert.ok(Array.isArray(pack.weapons) && pack.weapons.length >= 7);
  assert.ok(Array.isArray(pack.formations) && pack.formations.length >= 8);
  assert.ok(Array.isArray(pack.scenarios) && pack.scenarios.length >= 3);
  assert.equal(pack.replayBenchmark?.replayVerified, true);
  assert.ok(pack.replayBenchmark?.checkpoints?.length >= 2);
  assert.match(String(pack.replayBenchmark?.finalStateHash), /^[0-9a-f]{8}$/);
  return {
    fileSizeBytes: fs.statSync(packPath).size,
    schemaVersion: pack.schemaVersion,
    units: pack.units.length,
    weapons: pack.weapons.length,
    formations: pack.formations.length,
    scenarios: pack.scenarios.length,
    replayVerified: pack.replayBenchmark.replayVerified,
    checkpoints: pack.replayBenchmark.checkpoints.length,
    finalStateHash: pack.replayBenchmark.finalStateHash,
  };
}

function startReleaseStaticServer(releaseDir) {
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.glb': 'model/gltf-binary',
    '.wav': 'audio/wav',
    '.mp3': 'audio/mpeg',
  };
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    const cleanPath = path.normalize(urlPath === '/' ? '/index.html' : urlPath).replace(/^([/\\]*\.\.[\\/])+/, '');
    const fullPath = path.join(releaseDir, cleanPath);
    if (!fullPath.startsWith(releaseDir) || !fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const type = mime[path.extname(fullPath).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
    fs.createReadStream(fullPath).pipe(res);
  });
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        server,
        url: `http://127.0.0.1:${server.address().port}/`,
      });
    });
  });
}

async function verifyOfflinePackageInBrowser(browser) {
  const releaseDir = path.resolve(ROOT, 'release/napoleon-1815-web');
  const zipPath = path.resolve(ROOT, 'release/napoleon-1815-web.zip');
  assert.ok(fs.existsSync(path.join(releaseDir, 'index.html')), 'release/napoleon-1815-web/index.html missing');
  assert.ok(fs.existsSync(path.join(releaseDir, 'manifest.json')), 'manifest.json missing');
  assert.ok(fs.existsSync(path.join(releaseDir, 'serve.mjs')), 'serve.mjs missing');
  assert.ok(fs.existsSync(path.join(releaseDir, '启动试玩.bat')), '启动试玩.bat missing');
  assert.ok(fs.existsSync(zipPath), 'release/napoleon-1815-web.zip missing');

  const manifest = JSON.parse(fs.readFileSync(path.join(releaseDir, 'manifest.json'), 'utf8'));
  const { server, url } = await startReleaseStaticServer(releaseDir);
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const httpErrors = [];
  const failedRequests = [];
  const consoleErrors = [];
  const requestedAssets = new Set();

  page.on('response', res => {
    const u = res.url();
    if (res.status() >= 400) httpErrors.push(`${res.status()} ${u}`);
    else requestedAssets.add(u);
  });
  page.on('requestfailed', req => failedRequests.push(`${req.url()} :: ${req.failure()?.errorText}`));
  page.on('pageerror', err => consoleErrors.push(`pageerror: ${err.message}`));
  page.on('console', msg => {
    if (msg.type() === 'error') consoleErrors.push(`console.error: ${msg.text()}`);
  });

  try {
    await page.goto(url + '?seed=18150618', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.mode-screen[data-page="menu"]:not([hidden])');
    await page.waitForTimeout(400);

    // Check cover art background image fetched and decoded cleanly
    const coverOk = await page.evaluate(async () => {
      const style = getComputedStyle(document.querySelector('.mode-screen'));
      const m = /url\("([^"]+)"\)/.exec(style.getPropertyValue('--menu-cover-url'));
      if (!m) return { ok: false, url: '' };
      const img = new Image();
      img.src = m[1];
      await new Promise(res => { img.onload = res; img.onerror = res; });
      return { ok: img.complete && img.naturalWidth > 0, width: img.naturalWidth, url: m[1] };
    });
    assert.ok(coverOk.ok, 'Offline cover image failed to load: ' + JSON.stringify(coverOk));

    // Check command briefing portraits
    await page.click('.mode-screen button[data-mode="command"]');
    await page.waitForSelector('.briefing-card .faction-pick-card img');
    const briefingImgs = await page.evaluate(() =>
      [...document.querySelectorAll('.briefing-card .faction-pick-card img')].map(img => ({
        src: img.getAttribute('src'),
        ok: img.complete && img.naturalWidth > 0,
      })),
    );
    assert.ok(briefingImgs.length === 2 && briefingImgs.every(i => i.ok), 'Briefing portraits failed: ' + JSON.stringify(briefingImgs));

    // Start command battle & verify dock portraits + soldier atlas
    await page.click('.briefing-card #begin');
    await page.waitForSelector('#skip-deploy:not([hidden])');
    await page.click('#skip-deploy');
    await page.waitForTimeout(1000);
    const dockPortraits = await page.evaluate(() =>
      [...document.querySelectorAll('.ud-card img')].slice(0, 8).map(img => ({
        alt: img.alt,
        ok: img.complete && img.naturalWidth > 0,
      })),
    );
    assert.ok(dockPortraits.length >= 4 && dockPortraits.every(i => i.ok), 'UnitDock portraits failed: ' + JSON.stringify(dockPortraits));

    // Switch to sandbox and launch instant battle
    await page.click('#btn-menu');
    await page.waitForSelector('button[data-mode="sandbox"]');
    await page.click('button[data-mode="sandbox"]');
    await page.waitForSelector('.sandbox-drawer:not([hidden])');
    const sandboxImgs = await page.evaluate(() =>
      [...document.querySelectorAll('.sb-unit-btn img')].map(img => ({
        alt: img.alt,
        ok: img.complete && img.naturalWidth > 0,
      })),
    );
    assert.ok(sandboxImgs.length >= 8 && sandboxImgs.every(i => i.ok), 'Sandbox drawer portraits failed: ' + JSON.stringify(sandboxImgs));
    await page.click('#sandbox-begin');
    await page.waitForTimeout(1500);
    const offlineSimTick = await page.evaluate(() => window.__arenaDebug.world.tick);
    assert.ok(offlineSimTick > 10, 'Offline sandbox battle did not advance');

    assert.deepEqual(httpErrors, [], 'HTTP 4xx/5xx in offline release: ' + httpErrors.join('; '));
    assert.deepEqual(failedRequests, [], 'Failed requests in offline release: ' + failedRequests.join('; '));
    assert.deepEqual(consoleErrors, [], 'Console/page errors in offline release: ' + consoleErrors.join('; '));

    return {
      manifestFiles: manifest.totalFiles,
      manifestBytes: manifest.totalBytes,
      zipBytes: fs.statSync(zipPath).size,
      coverWidth: coverOk.width,
      briefingPortraits: briefingImgs.length,
      dockPortraitsChecked: dockPortraits.length,
      sandboxPortraitsChecked: sandboxImgs.length,
      offlineSimTick,
      httpErrors: httpErrors.length,
      failedRequests: failedRequests.length,
      consoleErrors: consoleErrors.length,
    };
  } finally {
    await ctx.close();
    server.close();
  }
}

async function main() {
  const report = {
    startedAt: new Date().toISOString(),
    antiCheatCompliance: {
      usesStepFrames: false,
      usesDebugFocus: false,
    },
    futureWindows: await verifyFutureWindowsAndPurity(),
    enginePack: verifyEnginePackOnDisk(),
    scenes: {},
    offlinePackage: null,
    consoleErrors: [],
  };
  console.log('[R5-06 Section 3 Future Windows]', JSON.stringify(report.futureWindows));
  console.log('[R5-06 Section 4 Engine Pack]', JSON.stringify(report.enginePack));

  const { preview } = await import('vite');
  const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
  const baseUrl = server.resolvedUrls.local[0];

  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader', '--no-proxy-server'],
  });

  const attachErrorListeners = page => {
    page.on('pageerror', e => report.consoleErrors.push(`pageerror: ${e.message}`));
    page.on('console', msg => {
      if (msg.type() === 'error') report.consoleErrors.push(`console.error: ${msg.text()}`);
    });
  };

  let videoPathRaw = null;
  let videoEpochMs = 0;
  let battleClipStartSec = 0;
  let battleClipEndSec = 0;

  try {
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
      recordVideo: { dir: TMP_VIDEO_DIR, size: { width: 1280, height: 720 } },
    });
    videoEpochMs = Date.now();
    const page = await context.newPage();
    page.setDefaultTimeout(90000);
    attachErrorListeners(page);

    // Helper: read-only projection lookup for clicking real visible units on canvas (avoiding other banners)
    const pickVisibleUnitScreenPoint = async (filterFnStr, preferCenter = true) => {
      return await page.evaluate(
        ({ fnBody, centerPref }) => {
          const d = window.__arenaDebug;
          const fn = new Function('u', 'w', `return (${fnBody})(u, w);`);
          const units = d.world.formations.filter(u => u.condition !== 'gone' && u.alive > 0 && fn(u, d.world));
          const bannerRects = [...document.querySelectorAll('#labels .r5-unit-banner')]
            .filter(el => el.style.display !== 'none')
            .map(el => ({ key: el.dataset.unitKey, rect: el.getBoundingClientRect() }));

          const hitsOtherBanner = (sx, sy, ownKey) =>
            bannerRects.some(
              b =>
                b.key !== ownKey &&
                sx >= b.rect.left - 4 &&
                sx <= b.rect.right + 4 &&
                sy >= b.rect.top - 4 &&
                sy <= b.rect.bottom + 4,
            );

          const canvas = document.getElementById('battlefield');
          const isExposedCanvas = (sx, sy) => {
            if (sx <= 120 || sx >= innerWidth - 120 || sy <= 95 || sy >= innerHeight - 210) return false;
            return document.elementFromPoint(sx, sy) === canvas;
          };

          const candidates = [];
          for (const u of units) {
            let bestPt = null;
            // In dense entry columns (!centerPref), clicking the unit's collision-free banner guarantees exact 1:1 pick
            if (!centerPref) {
              const ownBanner = bannerRects.find(b => b.key === u.key);
              if (ownBanner) {
                const sx = (ownBanner.rect.left + ownBanner.rect.right) * 0.5;
                const sy = (ownBanner.rect.top + ownBanner.rect.bottom) * 0.5;
                if (isExposedCanvas(sx, sy)) {
                  bestPt = { sx, sy };
                }
              }
            }
            if (!bestPt) {
              const probes = [...(u.footprints || []).map(fp => ({ x: fp.x, y: fp.y })), { x: u.x, y: u.y }];
              for (const pt of probes) {
                const clearOfPeers = d.world.formations.every(o => {
                  if (o.key === u.key || o.condition === 'gone' || o.alive <= 0) return true;
                  const oPts = [...(o.footprints || []), { x: o.x, y: o.y }];
                  return oPts.every(op => Math.hypot(op.x - pt.x, op.y - pt.y) > 140);
                });
                if (!clearOfPeers && centerPref) continue;
                const p = d.project(pt.x, pt.y, 0.2);
                if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || p.z < -1 || p.z > 1) continue;
                const sx = (1 + p.x) * innerWidth * 0.5;
                const sy = (1 - p.y) * innerHeight * 0.5;
                if (isExposedCanvas(sx, sy) && !hitsOtherBanner(sx, sy, u.key)) {
                  bestPt = { sx, sy };
                  break;
                }
              }
            }
            if (!bestPt) {
              const ownBanner = bannerRects.find(b => b.key === u.key);
              if (ownBanner) {
                const sx = (ownBanner.rect.left + ownBanner.rect.right) * 0.5;
                const sy = (ownBanner.rect.top + ownBanner.rect.bottom) * 0.5;
                if (isExposedCanvas(sx, sy)) {
                  bestPt = { sx, sy };
                }
              }
            }
            if (bestPt) {
              const distCenter = Math.hypot(bestPt.sx - innerWidth * 0.5, bestPt.sy - innerHeight * 0.48);
              candidates.push({
                key: u.key,
                id: u.id,
                unitKind: u.unitKind,
                name: u.name,
                x: u.x,
                y: u.y,
                sx: bestPt.sx,
                sy: bestPt.sy,
                distCenter,
              });
            }
          }
          if (!candidates.length) return null;
          if (centerPref) candidates.sort((a, b) => a.distCenter - b.distCenter);
          else candidates.sort((a, b) => b.x - a.x); // vanguard most forward (+X for French)
          return candidates[0];
        },
        { fnBody: filterFnStr, centerPref: preferCenter },
      );
    };

    // =========================================================================
    // 1. 01-main-menu.png (1920x1080)
    // =========================================================================
    await page.goto(baseUrl + '?seed=18150618', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.mode-screen[data-page="menu"]:not([hidden])');
    await page.waitForTimeout(500);

    const menuCheck = await page.evaluate(() => {
      const btns = [...document.querySelectorAll('.mode-screen button')].map(b => b.textContent.trim());
      const hasReturnBtn = btns.some(t => t.includes('返回'));
      const card = document.querySelector('.menu-order-card');
      const cardRect = card ? card.getBoundingClientRect() : null;
      return {
        buttons: btns,
        hasReturnBtn,
        cardRight: cardRect ? Math.round(cardRect.right) : 0,
        cardWidthPct: cardRect ? +((cardRect.width / innerWidth) * 100).toFixed(2) : 0,
        cam: window.__arenaDebug.getState().camera,
      };
    });
    assert.equal(menuCheck.hasReturnBtn, false, 'Main menu must NOT contain any Return button');
    assert.ok(menuCheck.cardRight < 1920 * 0.45, 'Menu card must leave bottom-left French line infantry visible');

    // Verify WASD / Q / E / Space lock background camera while menu is open
    for (const key of ['KeyW', 'KeyD', 'KeyQ', 'KeyE']) {
      await page.keyboard.down(key);
      await page.waitForTimeout(140);
      await page.keyboard.up(key);
    }
    await page.keyboard.press('Space');
    await page.waitForTimeout(100);
    const camAfterMenuKeys = await page.evaluate(() => window.__arenaDebug.getState().camera);
    const menuCamDrift = Math.hypot(
      camAfterMenuKeys.x - menuCheck.cam.x,
      camAfterMenuKeys.y - menuCheck.cam.y,
      (camAfterMenuKeys.yaw - menuCheck.cam.yaw) * 100,
      camAfterMenuKeys.distance - menuCheck.cam.distance,
    );
    assert.ok(menuCamDrift < 0.01, `Menu must lock background camera, drift=${menuCamDrift}`);
    assert.equal(await page.locator('.mode-screen[data-page="menu"]:not([hidden])').count(), 1, 'Space must not close menu');

    await page.screenshot({ path: path.join(SHOTS_DIR, '01-main-menu.png') });
    report.scenes['01-main-menu'] = { ...menuCheck, menuCamDrift: +menuCamDrift.toFixed(6), pass: true };
    console.log('[01-main-menu]', JSON.stringify(report.scenes['01-main-menu']));

    // =========================================================================
    // 2. 02-left-road-entry-march.png (~6s real 1x historical entry)
    // =========================================================================
    await page.click('.mode-screen button[data-mode="command"]');
    await page.waitForSelector('.briefing-card');
    await page.click('.briefing-card .faction-pick-card[data-side="0"]');
    await page.click('.briefing-card [data-map="campaign"]');
    await page.click('.briefing-card [data-scale="2400"]');
    await page.click('.briefing-card [data-weather="clear"]');
    await page.click('.briefing-card [data-time="morning"]');
    const histChecked = await page.isChecked('.briefing-card #cmd-historical');
    if (!histChecked) await page.check('.briefing-card #cmd-historical');
    await page.click('.briefing-card #begin');

    // Let real 1x clock run ~6.2 seconds via real wall clock
    await page.waitForTimeout(6200);
    // If rendering was slightly slower than 60fps, wait gently up to 2.5s until at least 3 French units entered map
    for (let i = 0; i < 10; i++) {
      const ok = await page.evaluate(() => {
        const w = window.__arenaDebug.world;
        return w.companies.filter(c => c.faction === 0 && c.line !== 5 && c.x > 80).length >= 3 && w.tick >= 90;
      });
      if (ok) break;
      await page.waitForTimeout(250);
    }

    const entryState = await page.evaluate(() => {
      const w = window.__arenaDebug.world;
      const frEntered = w.companies.filter(c => c.faction === 0 && c.line !== 5 && c.x > 40);
      return {
        tick: w.tick,
        deployEnd: w.deployEnd,
        stillEntering: w.tick < w.deployEnd,
        frEnteredCompanies: frEntered.length,
        overlaps: w.crowd.overlaps(w),
        camera: window.__arenaDebug.getState().camera,
      };
    });
    assert.ok(entryState.stillEntering, `Should still be in entry phase: tick=${entryState.tick}, deployEnd=${entryState.deployEnd}`);
    assert.ok(entryState.frEnteredCompanies >= 3, `Expected >=3 French companies entered road, got ${entryState.frEnteredCompanies}`);
    assert.equal(entryState.overlaps, 0, `Crowd overlaps during left-road entry must be 0, got ${entryState.overlaps}`);

    await page.screenshot({ path: path.join(SHOTS_DIR, '02-left-road-entry-march.png') });
    report.scenes['02-left-road-entry-march'] = { ...entryState, pass: true };
    console.log('[02-left-road-entry-march]', JSON.stringify(report.scenes['02-left-road-entry-march']));

    // =========================================================================
    // 3. 03-entry-override-order.png (Mid-entry click & right-click deflect, wait 5s)
    // =========================================================================
    // Prefer selecting a visible vanguard battalion if entered, else frontmost visible French vanguard unit
    const vanguardTarget =
      (await pickVisibleUnitScreenPoint(
        `(u, w) => u.faction === 0 && u.unitKind === 'battalion' && !u.staff && u.x > 160 && u.x < w.layout.width * 0.45`,
        false,
      )) ||
      (await pickVisibleUnitScreenPoint(
        `(u, w) => u.faction === 0 && !u.staff && u.x > 160 && u.x < w.layout.width * 0.45`,
        false,
      ));
    assert.ok(vanguardTarget, 'Must find an entered visible French vanguard unit during historical entry');

    await page.mouse.click(vanguardTarget.sx, vanguardTarget.sy);
    await page.waitForTimeout(150);

    const selectedMidEntry = await page.evaluate(expectedKey => {
      const st = window.__arenaDebug.commandBridge.getState();
      return { size: st.selectedKeys.size, hasKey: st.selectedKeys.has(expectedKey), keys: [...st.selectedKeys] };
    }, vanguardTarget.key);
    assert.ok(selectedMidEntry.size >= 1 && selectedMidEntry.hasKey, 'Failed to select entered vanguard unit: ' + JSON.stringify(selectedMidEntry));

    // Pan east (+KeyD 550ms) and zoom out gently so far deflect path & destination stay completely onscreen after 5s
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(550);
    await page.keyboard.up('KeyD');
    await page.mouse.move(960, 520);
    await page.mouse.wheel(0, 140);
    await page.waitForTimeout(260);
    const vanguardScreenNow = await page.evaluate(k => {
      const d = window.__arenaDebug;
      const u = d.world.formations.find(f => f.key === k);
      const p = d.project(u.x, u.y, 0);
      return { sx: (1 + p.x) * innerWidth * 0.5, sy: (1 - p.y) * innerHeight * 0.5 };
    }, vanguardTarget.key);

    // Issue long diagonal deflect order (~950 sim px) so at t=5s the unit is still mid-march with visible gold dashed route & destination frame
    const deflectScreenX = Math.min(1680, Math.max(460, vanguardScreenNow.sx + 740));
    const deflectScreenY = vanguardScreenNow.sy > 520 ? Math.max(160, vanguardScreenNow.sy - 260) : Math.min(840, vanguardScreenNow.sy + 260);
    const preOverride = await page.evaluate(k => {
      const w = window.__arenaDebug.world;
      const u = w.formations.find(f => f.key === k);
      return { x: u.x, y: u.y, cmdCount: w.commandLog.filter(c => c.source === 'player').length };
    }, vanguardTarget.key);

    await page.mouse.click(deflectScreenX, deflectScreenY, { button: 'right' });
    await page.waitForTimeout(220);

    const immediatelyAfterOverride = await page.evaluate(k => {
      const w = window.__arenaDebug.world;
      const id = Number(k.replace(/\D+/g, ''));
      const comps = k.startsWith('battalion')
        ? w.battalions[id].companies.map(cid => w.companies[cid])
        : [w.companies[id]];
      return {
        tick: w.tick,
        deployEnd: w.deployEnd,
        anyStillEntering: comps.some(c => c.entering),
        playerCmdCount: w.commandLog.filter(c => c.source === 'player').length,
      };
    }, vanguardTarget.key);

    assert.equal(immediatelyAfterOverride.anyStillEntering, false, 'Unit must immediately exit entering state upon player order');
    assert.ok(
      immediatelyAfterOverride.playerCmdCount > preOverride.cmdCount,
      'Player command during entry must not be swallowed',
    );

    // Wait real 5 seconds at 1x speed
    await page.waitForTimeout(5000);

    const after5sOverride = await page.evaluate(
      ({ k, x0, y0 }) => {
        const w = window.__arenaDebug.world;
        const u = w.formations.find(f => f.key === k);
        return {
          tick: w.tick,
          deployEnd: w.deployEnd,
          stillDuringGlobalEntry: w.tick < w.deployEnd,
          movedDist: Math.hypot(u.x - x0, u.y - y0),
          xAfter: u.x,
          yAfter: u.y,
        };
      },
      { k: vanguardTarget.key, x0: preOverride.x, y0: preOverride.y },
    );
    assert.ok(after5sOverride.stillDuringGlobalEntry, 'Global entry phase should still be ongoing after 5s override');
    assert.ok(after5sOverride.movedDist >= 80, `Overridden unit must move significantly in 5s, got ${after5sOverride.movedDist}`);

    await page.screenshot({ path: path.join(SHOTS_DIR, '03-entry-override-order.png') });
    report.scenes['03-entry-override-order'] = {
      targetKey: vanguardTarget.key,
      targetName: vanguardTarget.name,
      ...immediatelyAfterOverride,
      ...after5sOverride,
      movedDist: +after5sOverride.movedDist.toFixed(1),
      pass: true,
    };
    console.log('[03-entry-override-order]', JSON.stringify(report.scenes['03-entry-override-order']));

    // =========================================================================
    // 4. 04-click-select-and-unit-dock.png (#skip-deploy -> click 1 open-grass battalion dead-center -> pause -> R toggle)
    // =========================================================================
    await page.click('#skip-deploy');
    await page.waitForTimeout(900);
    // Zoom in gently and center camera onto an unobstructed open-grass French line battalion so its brass frame is 100% clear
    await page.mouse.move(960, 520);
    await page.mouse.wheel(0, -180);
    await page.waitForTimeout(450);

    const openBatKey = await page.evaluate(() => {
      const w = window.__arenaDebug.world;
      const woods = w.layout.woods || [];
      const guards = w.formations
        .filter(u => u.faction === 0 && u.unitKind === 'battalion' && u.kind === 'guard_grenadier' && u.alive > 0)
        .filter(u => woods.every(g => Math.hypot(u.x - g.x, u.y - g.y) > g.r + 160));
      const pool = guards.length
        ? guards
        : w.formations
            .filter(u => u.faction === 0 && u.unitKind === 'battalion' && u.kind === 'line_infantry' && u.alive > 0)
            .filter(u => woods.every(g => Math.hypot(u.x - g.x, u.y - g.y) > g.r + 160));
      pool.sort((a, b) => Math.abs(a.y - w.layout.height * 0.5) - Math.abs(b.y - w.layout.height * 0.5) || b.x - a.x);
      return (pool[0] || w.formations.find(u => u.faction === 0 && u.unitKind === 'battalion')).key;
    });
    for (let step = 0; step < 30; step++) {
      const p = await page.evaluate(k => {
        const d = window.__arenaDebug;
        const u = d.world.formations.find(f => f.key === k);
        return u ? d.project(u.x, u.y, 0) : null;
      }, openBatKey);
      if (!p || (Math.abs(p.x) < 0.16 && Math.abs(p.y) < 0.16)) break;
      if (Math.abs(p.x) >= 0.16) {
        const kx = p.x > 0 ? 'KeyD' : 'KeyA';
        await page.keyboard.down(kx);
        await page.waitForTimeout(Math.abs(p.x) > 0.5 ? 200 : 100);
        await page.keyboard.up(kx);
      }
      if (Math.abs(p.y) >= 0.16) {
        const ky = p.y > 0 ? 'KeyW' : 'KeyS';
        await page.keyboard.down(ky);
        await page.waitForTimeout(Math.abs(p.y) > 0.5 ? 180 : 90);
        await page.keyboard.up(ky);
      }
    }
    await page.waitForTimeout(650);

    const skipCheck = await page.evaluate(() => ({
      skipBtnHidden: document.getElementById('skip-deploy').hidden,
      tick: window.__arenaDebug.world.tick,
      deployEnd: window.__arenaDebug.world.deployEnd,
      anyEntering: window.__arenaDebug.world.companies.some(c => c.entering),
    }));
    assert.equal(skipCheck.skipBtnHidden, true, '#skip-deploy must hide immediately after skip');
    assert.equal(skipCheck.anyEntering, false, 'All companies must finish entering after skip');

    const singleBat = await page.evaluate(k => {
      const d = window.__arenaDebug;
      const u = d.world.formations.find(f => f.key === k);
      const p = d.project(u.x, u.y, 0.15);
      return { key: u.key, sx: (1 + p.x) * innerWidth * 0.5, sy: (1 - p.y) * innerHeight * 0.5 };
    }, openBatKey);
    assert.ok(singleBat, 'Must find centered open-grass French line infantry battalion');

    const camBeforeClick = await page.evaluate(() => window.__arenaDebug.getState().camera);
    await page.mouse.click(singleBat.sx, singleBat.sy);
    await page.waitForTimeout(220);
    const camAfterClick = await page.evaluate(() => window.__arenaDebug.getState().camera);
    const clickCamDrift = Math.hypot(camAfterClick.x - camBeforeClick.x, camAfterClick.y - camBeforeClick.y);
    assert.ok(clickCamDrift < 2.0, `Selecting unit must never lock/drag camera (drift=${clickCamDrift})`);

    // Expand news drawer briefly to verify zero overlap with detail card, then close
    await page.click('#news-toggle');
    await page.waitForTimeout(150);
    const dockMetrics = await page.evaluate(() => {
      const topbar = document.querySelector('.hud-topbar');
      const topbarRect = topbar.getBoundingClientRect();
      const topbarText = topbar.innerText || '';
      const cards = [...document.querySelectorAll('.ud-card')];
      const firstCardRect = cards[0]?.getBoundingClientRect();
      const truncatedCards = cards
        .map(c => {
          const nm = c.querySelector('.ud-card-name');
          return nm && (nm.scrollWidth > nm.clientWidth + 1 || nm.textContent.includes('...')) ? nm.textContent : null;
        })
        .filter(Boolean);
      const detail = document.querySelector('.ud-detail');
      const detailRect = detail.getBoundingClientRect();
      const newsBtnRect = document.querySelector('#news-toggle').getBoundingClientRect();
      const newsDrawerRect = document.querySelector('#news-drawer').getBoundingClientRect();
      return {
        selectedCount: window.__arenaDebug.commandBridge.getState().selectedKeys.size,
        topbarHeight: Math.round(topbarRect.height),
        hasMoraleStrayText: topbarText.includes('士气'),
        cardWidth: firstCardRect ? Math.round(firstCardRect.width) : 0,
        cardHeight: firstCardRect ? Math.round(firstCardRect.height) : 0,
        truncatedCount: truncatedCards.length,
        detailHidden: detail.hidden,
        detailText: detail.innerText,
        detailOverlapsNewsToggle: !(detailRect.right <= newsBtnRect.left || detailRect.left >= newsBtnRect.right || detailRect.bottom <= newsBtnRect.top || detailRect.top >= newsBtnRect.bottom),
        detailOverlapsNewsDrawer: !(detailRect.right <= newsDrawerRect.left || detailRect.left >= newsDrawerRect.right || detailRect.bottom <= newsDrawerRect.top || detailRect.top >= newsDrawerRect.bottom),
      };
    });
    await page.click('#news-toggle');
    await page.waitForTimeout(100);

    assert.equal(dockMetrics.selectedCount, 1, 'Single click must select 1 unit');
    assert.ok(dockMetrics.topbarHeight <= 52, `Topbar height ${dockMetrics.topbarHeight} must be <= 52`);
    assert.equal(dockMetrics.hasMoraleStrayText, false, 'Topbar must not expose stray 士气 text');
    assert.equal(dockMetrics.cardWidth, 76, `Card width must be 76, got ${dockMetrics.cardWidth}`);
    assert.equal(dockMetrics.cardHeight, 94, `Card height must be 94, got ${dockMetrics.cardHeight}`);
    assert.equal(dockMetrics.truncatedCount, 0, 'Unit cards must have 0 truncation');
    assert.equal(dockMetrics.detailHidden, false, 'Detail card must be visible');
    assert.ok(
      /\d+\s*轮/.test(dockMetrics.detailText),
      `Detail card must display volley rounds (轮); got selected=${singleBat.key} vs actual=${JSON.stringify(
        await page.evaluate(() => [...window.__arenaDebug.commandBridge.getState().selectedKeys]),
      )}, detail=${JSON.stringify(dockMetrics.detailText)}`,
    );
    assert.equal(dockMetrics.detailOverlapsNewsToggle, false, 'Detail card must not overlap news toggle');
    assert.equal(dockMetrics.detailOverlapsNewsDrawer, false, 'Detail card must not overlap news drawer');

    // Pause via Space, verify mutual exclusion, then press R while paused & check immediate redraw
    await page.keyboard.press('Space');
    await page.waitForTimeout(150);
    await page.keyboard.press('KeyR');
    await page.waitForTimeout(120);

    const pausedRunCheck = await page.evaluate(() => {
      const pausePressed = document.getElementById('pause').getAttribute('aria-pressed') === 'true';
      const activeSpeeds = [...document.querySelectorAll('[data-speed][aria-pressed="true"]')].length;
      const runBtn = document.querySelector('.cmd-btn[data-action="run"]');
      const runBtnActive = runBtn?.getAttribute('aria-pressed') === 'true' && runBtn?.classList.contains('is-active');
      const detailHasSprint = (document.querySelector('.ud-detail')?.innerText || '').includes('急行军');
      return { pausePressed, activeSpeeds, runBtnActive, detailHasSprint };
    });
    assert.equal(pausedRunCheck.pausePressed, true, 'Space must pause battle');
    assert.equal(pausedRunCheck.activeSpeeds, 0, 'Paused state must clear all speed button highlights');
    assert.equal(pausedRunCheck.runBtnActive, true, 'Pressing R while paused must immediately highlight run button');
    assert.equal(pausedRunCheck.detailHasSprint, true, 'Pressing R while paused must immediately redraw detail card with 急行军');

    // Verify right-click / browser default conflict shield on both canvas & HUD overlays
    const rightClickShield = await page.evaluate(() => {
      const fireCtx = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return false;
        const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
        return !el.dispatchEvent(ev);
      };
      const fireMouseDown2 = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return false;
        const ev = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 2, buttons: 2 });
        return !el.dispatchEvent(ev);
      };
      return {
        canvasContextBlocked: fireCtx('#battlefield'),
        dockContextBlocked: fireCtx('.ud-card'),
        topbarContextBlocked: fireCtx('.hud-topbar'),
        canvasRightMouseDownBlocked: fireMouseDown2('#battlefield'),
        bodyUserSelect: getComputedStyle(document.body).userSelect,
      };
    });
    assert.equal(rightClickShield.canvasContextBlocked, true, 'contextmenu on canvas must be prevented');
    assert.equal(rightClickShield.dockContextBlocked, true, 'contextmenu on HUD dock must be prevented');
    assert.equal(rightClickShield.topbarContextBlocked, true, 'contextmenu on HUD topbar must be prevented');
    assert.equal(rightClickShield.canvasRightMouseDownBlocked, true, 'right mousedown default must be prevented');
    assert.equal(rightClickShield.bodyUserSelect, 'none', 'body user-select must be none');

    await page.screenshot({ path: path.join(SHOTS_DIR, '04-click-select-and-unit-dock.png') });
    report.scenes['04-click-select-and-unit-dock'] = {
      ...skipCheck,
      clickCamDrift: +clickCamDrift.toFixed(3),
      topbarHeight: dockMetrics.topbarHeight,
      cardSize: `${dockMetrics.cardWidth}x${dockMetrics.cardHeight}`,
      truncatedCount: dockMetrics.truncatedCount,
      pausedRunCheck,
      rightClickShield,
      pass: true,
    };
    console.log('[04-click-select-and-unit-dock]', JSON.stringify(report.scenes['04-click-select-and-unit-dock']));

    // Turn off R sprint mode and resume 1x
    await page.keyboard.press('KeyR');
    await page.keyboard.press('Space');
    await page.waitForTimeout(150);

    // =========================================================================
    // 5. 05-right-drag-3d-ghost.png (Multi-select 3 battalions, group 1, drag-line default & Q/E rotated)
    // =========================================================================
    // Zoom out slightly to give 3-battalion drag ample room
    await page.mouse.move(960, 500);
    await page.mouse.wheel(0, 260);
    await page.waitForTimeout(450);

    // Select 3 nearest French battalions around current camera via UnitDock Shift+Click
    const nearest3Keys = await page.evaluate(() => {
      const d = window.__arenaDebug;
      const cam = d.getState().camera;
      return d.world.formations
        .filter(u => u.faction === 0 && u.unitKind === 'battalion' && u.condition !== 'gone' && u.alive > 0)
        .sort((a, b) => Math.hypot(a.x - cam.x, a.y - cam.y) - Math.hypot(b.x - cam.x, b.y - cam.y))
        .slice(0, 3)
        .map(u => u.key);
    });
    assert.equal(nearest3Keys.length, 3, 'Must find 3 nearby French battalions');
    await page.locator(`.ud-card[data-unit="${nearest3Keys[0]}"]`).click();
    await page.keyboard.down('Shift');
    await page.locator(`.ud-card[data-unit="${nearest3Keys[1]}"]`).click();
    await page.locator(`.ud-card[data-unit="${nearest3Keys[2]}"]`).click();
    await page.keyboard.up('Shift');
    await page.keyboard.press('Control+Digit1');
    await page.waitForTimeout(150);

    const groupCheck = await page.evaluate(() => {
      const st = window.__arenaDebug.commandBridge.getState();
      const badgeTexts = [...document.querySelectorAll('.ud-card[aria-pressed="true"] .ud-group-badge')].map(e => e.textContent.trim());
      return { selected: st.selectedKeys.size, group1: st.groups.get(1)?.length ?? 0, badgeTexts };
    });
    assert.equal(groupCheck.selected, 3);
    assert.equal(groupCheck.group1, 3);
    assert.ok(groupCheck.badgeTexts.every(t => t === '1'), 'All 3 cards must show group badge 1');

    // Default-yaw screen left->right drag-line (along camRight) in front of the 3 battalions
    const dragPointsA = await page.evaluate(() => {
      const d = window.__arenaDebug;
      const yaw = d.getState().camera.yaw;
      const camFwd = { x: -Math.sin(yaw), y: -Math.cos(yaw) };
      const camRight = { x: -camFwd.y, y: camFwd.x };
      const st = d.commandBridge.getState();
      const sel = d.world.formations.filter(u => st.selectedKeys.has(u.key));
      const cx = sel.reduce((s, u) => s + u.x, 0) / sel.length;
      const cy = sel.reduce((s, u) => s + u.y, 0) / sel.length;
      const tx = Math.max(1600, Math.min(7100, cx + camFwd.x * 260));
      const ty = Math.max(1600, Math.min(6400, cy + camFwd.y * 260));
      const a = d.project(tx - camRight.x * 720, ty - camRight.y * 720, 0.1);
      const b = d.project(tx + camRight.x * 720, ty + camRight.y * 720, 0.1);
      let p1 = { x: (1 + a.x) * innerWidth * 0.5, y: (1 - a.y) * innerHeight * 0.5 };
      let p2 = { x: (1 + b.x) * innerWidth * 0.5, y: (1 - b.y) * innerHeight * 0.5 };
      if (p1.x > p2.x) [p1, p2] = [p2, p1];
      const clampPt = p => ({
        x: Math.max(220, Math.min(innerWidth - 220, p.x)),
        y: Math.max(120, Math.min(innerHeight - 240, p.y)),
      });
      return { start: clampPt(p1), end: clampPt(p2) };
    });
    const dragAStart = dragPointsA.start;
    const dragAEnd = dragPointsA.end;
    await page.mouse.move(dragAStart.x, dragAStart.y);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(dragAEnd.x, dragAEnd.y, { steps: 16 });
    await page.waitForTimeout(140);

    const rulerA = await page.evaluate(() => {
      const el = document.querySelector('.r5-formation-ruler');
      return { visible: !!el && !el.hidden, text: el?.textContent?.trim() || '' };
    });
    assert.equal(rulerA.visible, true, 'Military ruler must be visible during drag-line');
    assert.ok(/排\s*×/.test(rulerA.text) && /米/.test(rulerA.text), 'Ruler must show ranks/files and meters: ' + rulerA.text);
    assert.equal(/px/i.test(rulerA.text), false, 'Ruler must NEVER contain "px": ' + rulerA.text);

    await page.screenshot({ path: path.join(SHOTS_DIR, '05-right-drag-3d-ghost.png') });

    // Release right mouse button to issue 3-battalion move order
    const preDragACmdLen = await page.evaluate(() => window.__arenaDebug.world.commandLog.length);
    const camFwdDefault = await page.evaluate(() => {
      const yaw = window.__arenaDebug.getState().camera.yaw;
      return { x: -Math.sin(yaw), y: -Math.cos(yaw) };
    });
    await page.mouse.up({ button: 'right' });
    await page.waitForTimeout(120);

    const issuedA = await page.evaluate(prevLen => {
      const w = window.__arenaDebug.world;
      const cmds = w.commandLog.slice(prevLen).filter(c => c.source === 'player' && c.kind === 'move');
      return cmds.map(c => ({ id: c.units[0], x: c.x, y: c.y, facing: c.facing, width: c.width }));
    }, preDragACmdLen);
    assert.equal(issuedA.length, 3, 'Must issue 3 battalion move orders from default-yaw drag-line');

    // Measure actual forward dot on default yaw
    for (const c of issuedA) {
      const d = Math.cos(c.facing) * camFwdDefault.x + Math.sin(c.facing) * camFwdDefault.y;
      assert.ok(d > 0.9, `Default-yaw left->right drag must face camera forward, dot=${d}`);
    }

    // Wait at real 4x speed (via HUD click, not debug shortcut) until units settle at destinations & finish frontage reform
    await page.click('[data-speed="4"]');
    const waitStartA = Date.now();
    while (Date.now() - waitStartA < 20000) {
      await page.waitForTimeout(300);
      const err = await page.evaluate(targets => {
        const w = window.__arenaDebug.world;
        let worstCenter = 0;
        let worstAngle = 0;
        let worstFrontagePct = 0;
        for (const t of targets) {
          const b = w.battalions[t.id];
          const u = w.formations.find(f => f.unitKind === 'battalion' && f.id === t.id);
          if (!u || !b) continue;
          worstCenter = Math.max(worstCenter, Math.hypot(u.x - t.x, u.y - t.y));
          const ang = Math.abs(Math.atan2(Math.sin(u.heading - t.facing), Math.cos(u.heading - t.facing))) * (180 / Math.PI);
          worstAngle = Math.max(worstAngle, ang);
          const soldiers = b.companies.flatMap(cid => w.companies[cid].members).filter(m => m.hp > 0);
          const dots = soldiers.map(m => -m.x * Math.sin(t.facing) + m.y * Math.cos(t.facing));
          const actualFrontage = Math.max(...dots) - Math.min(...dots);
          worstFrontagePct = Math.max(worstFrontagePct, (Math.abs(actualFrontage - t.width) / t.width) * 100);
        }
        return { worstCenter, worstAngle, worstFrontagePct };
      }, issuedA);
      if (err.worstCenter <= 20 && err.worstAngle <= 4 && err.worstFrontagePct <= 10) break;
    }
    await page.click('[data-speed="1"]');
    await page.waitForTimeout(250);

    const precisionA = await page.evaluate(targets => {
      const w = window.__arenaDebug.world;
      return targets.map(t => {
        const b = w.battalions[t.id];
        const u = w.formations.find(f => f.unitKind === 'battalion' && f.id === t.id);
        const soldiers = b.companies.flatMap(cid => w.companies[cid].members).filter(m => m.hp > 0);
        const dots = soldiers.map(m => -m.x * Math.sin(t.facing) + m.y * Math.cos(t.facing));
        const actualFrontage = Math.max(...dots) - Math.min(...dots);
        const centerError = Math.hypot(u.x - t.x, u.y - t.y);
        const angleError = Math.abs(Math.atan2(Math.sin(u.heading - t.facing), Math.cos(u.heading - t.facing))) * (180 / Math.PI);
        const frontageErrorPct = (Math.abs(actualFrontage - t.width) / t.width) * 100;
        return {
          id: t.id,
          centerError,
          angleError,
          frontageErrorPct,
          comps: b.companies.map(cid => {
            const c = w.companies[cid];
            return { cid, x: Math.round(c.x), y: Math.round(c.y), gx: Math.round(c.gx), gy: Math.round(c.gy), form: c.formation, ord: c.order, st: c.status, alive: c.alive, eng: c.engaged };
          }),
        };
      });
    }, issuedA);
    const maxErrA = {
      maxCenterPx: +Math.max(...precisionA.map(p => p.centerError)).toFixed(2),
      maxAngleDeg: +Math.max(...precisionA.map(p => p.angleError)).toFixed(3),
      maxFrontagePct: +Math.max(...precisionA.map(p => p.frontageErrorPct)).toFixed(2),
    };
    assert.ok(maxErrA.maxCenterPx <= 35, `Default drag centerError ${maxErrA.maxCenterPx} > 35px: ${JSON.stringify(precisionA)}`);
    assert.ok(maxErrA.maxAngleDeg <= 8, `Default drag angleError ${maxErrA.maxAngleDeg} > 8 deg: ${JSON.stringify(precisionA)}`);
    assert.ok(maxErrA.maxFrontagePct <= 15, `Default drag frontageError ${maxErrA.maxFrontagePct}% > 15%: ${JSON.stringify(precisionA)}`);

    // Q/E Rotated-Yaw Drag-Line Test (~80-90 deg rotation)
    const yawBeforeRot = await page.evaluate(() => window.__arenaDebug.getState().camera.yaw);
    await page.keyboard.down('KeyE');
    await page.waitForTimeout(1350);
    await page.keyboard.up('KeyE');
    await page.waitForTimeout(300);
    const yawAfterRot = await page.evaluate(() => window.__arenaDebug.getState().camera.yaw);
    assert.ok(Math.abs(yawAfterRot - yawBeforeRot) > 0.8, `KeyE must rotate camera significantly, delta=${yawAfterRot - yawBeforeRot}`);

    const camFwdRot = await page.evaluate(() => {
      const yaw = window.__arenaDebug.getState().camera.yaw;
      return { x: -Math.sin(yaw), y: -Math.cos(yaw) };
    });

    const preDragBCmdLen = await page.evaluate(() => window.__arenaDebug.world.commandLog.length);
    const dragPointsB = await page.evaluate(() => {
      const d = window.__arenaDebug;
      const yaw = d.getState().camera.yaw;
      const camFwd = { x: -Math.sin(yaw), y: -Math.cos(yaw) };
      const camRight = { x: -camFwd.y, y: camFwd.x };
      const st = d.commandBridge.getState();
      const sel = d.world.formations.filter(u => st.selectedKeys.has(u.key));
      const cx = sel.reduce((s, u) => s + u.x, 0) / sel.length;
      const cy = sel.reduce((s, u) => s + u.y, 0) / sel.length;
      const tx = Math.max(1600, Math.min(7100, cx + camFwd.x * 260));
      const ty = Math.max(1600, Math.min(6400, cy + camFwd.y * 260));
      const a = d.project(tx - camRight.x * 720, ty - camRight.y * 720, 0.1);
      const b = d.project(tx + camRight.x * 720, ty + camRight.y * 720, 0.1);
      let p1 = { x: (1 + a.x) * innerWidth * 0.5, y: (1 - a.y) * innerHeight * 0.5 };
      let p2 = { x: (1 + b.x) * innerWidth * 0.5, y: (1 - b.y) * innerHeight * 0.5 };
      if (p1.x > p2.x) [p1, p2] = [p2, p1];
      const clampPt = p => ({
        x: Math.max(220, Math.min(innerWidth - 220, p.x)),
        y: Math.max(120, Math.min(innerHeight - 240, p.y)),
      });
      return { start: clampPt(p1), end: clampPt(p2) };
    });
    await page.mouse.move(dragPointsB.start.x, dragPointsB.start.y);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(dragPointsB.end.x, dragPointsB.end.y, { steps: 14 });
    await page.waitForTimeout(100);
    const rulerB = await page.evaluate(() => document.querySelector('.r5-formation-ruler')?.textContent?.trim() || '');
    assert.equal(/px/i.test(rulerB), false, 'Rotated ruler must not contain px: ' + rulerB);
    await page.mouse.up({ button: 'right' });
    await page.waitForTimeout(120);

    const issuedB = await page.evaluate(prevLen => {
      const w = window.__arenaDebug.world;
      return w.commandLog
        .slice(prevLen)
        .filter(c => c.source === 'player' && c.kind === 'move')
        .map(c => ({ id: c.units[0], x: c.x, y: c.y, facing: c.facing, width: c.width }));
    }, preDragBCmdLen);
    assert.equal(issuedB.length, 3, 'Must issue 3 battalion move orders on Q/E rotated camera');
    for (const c of issuedB) {
      const d = Math.cos(c.facing) * camFwdRot.x + Math.sin(c.facing) * camFwdRot.y;
      assert.ok(d > 0.9, `Rotated-yaw left->right drag must still face rotated camera forward, dot=${d}`);
    }

    await page.click('[data-speed="4"]');
    const waitStartB = Date.now();
    while (Date.now() - waitStartB < 28000) {
      await page.waitForTimeout(300);
      const err = await page.evaluate(targets => {
        const w = window.__arenaDebug.world;
        let worstCenter = 0;
        let worstAngle = 0;
        let worstFrontagePct = 0;
        for (const t of targets) {
          const b = w.battalions[t.id];
          const u = w.formations.find(f => f.unitKind === 'battalion' && f.id === t.id);
          if (!u || !b) continue;
          worstCenter = Math.max(worstCenter, Math.hypot(u.x - t.x, u.y - t.y));
          const ang = Math.abs(Math.atan2(Math.sin(u.heading - t.facing), Math.cos(u.heading - t.facing))) * (180 / Math.PI);
          worstAngle = Math.max(worstAngle, ang);
          const soldiers = b.companies.flatMap(cid => w.companies[cid].members).filter(m => m.hp > 0);
          const dots = soldiers.map(m => -m.x * Math.sin(t.facing) + m.y * Math.cos(t.facing));
          const actualFrontage = Math.max(...dots) - Math.min(...dots);
          worstFrontagePct = Math.max(worstFrontagePct, (Math.abs(actualFrontage - t.width) / t.width) * 100);
        }
        return { worstCenter, worstAngle, worstFrontagePct };
      }, issuedB);
      if (err.worstCenter <= 14 && err.worstAngle <= 3 && err.worstFrontagePct <= 8) break;
    }
    await page.click('[data-speed="1"]');
    await page.waitForTimeout(250);

    const precisionB = await page.evaluate(targets => {
      const w = window.__arenaDebug.world;
      return targets.map(t => {
        const b = w.battalions[t.id];
        const u = w.formations.find(f => f.unitKind === 'battalion' && f.id === t.id);
        const soldiers = b.companies.flatMap(cid => w.companies[cid].members).filter(m => m.hp > 0);
        const dots = soldiers.map(m => -m.x * Math.sin(t.facing) + m.y * Math.cos(t.facing));
        const actualFrontage = Math.max(...dots) - Math.min(...dots);
        const centerError = Math.hypot(u.x - t.x, u.y - t.y);
        const angleError = Math.abs(Math.atan2(Math.sin(u.heading - t.facing), Math.cos(u.heading - t.facing))) * (180 / Math.PI);
        const frontageErrorPct = (Math.abs(actualFrontage - t.width) / t.width) * 100;
        return {
          id: t.id,
          centerError,
          angleError,
          frontageErrorPct,
          comps: b.companies.map(cid => {
            const c = w.companies[cid];
            return { cid, x: Math.round(c.x), y: Math.round(c.y), gx: Math.round(c.gx), gy: Math.round(c.gy), form: c.formation, ord: c.order, st: c.status, alive: c.alive, eng: c.engaged };
          }),
        };
      });
    }, issuedB);
    const maxErrB = {
      maxCenterPx: +Math.max(...precisionB.map(p => p.centerError)).toFixed(2),
      maxAngleDeg: +Math.max(...precisionB.map(p => p.angleError)).toFixed(3),
      maxFrontagePct: +Math.max(...precisionB.map(p => p.frontageErrorPct)).toFixed(2),
    };
    assert.ok(maxErrB.maxCenterPx <= 35, `Rotated drag centerError ${maxErrB.maxCenterPx} > 35px: ${JSON.stringify(precisionB)}`);
    assert.ok(maxErrB.maxAngleDeg <= 8, `Rotated drag angleError ${maxErrB.maxAngleDeg} > 8 deg: ${JSON.stringify(precisionB)}`);
    assert.ok(maxErrB.maxFrontagePct <= 15, `Rotated drag frontageError ${maxErrB.maxFrontagePct}% > 15%: ${JSON.stringify(precisionB)}`);

    // Rotate camera back with KeyQ and re-center with Home
    await page.keyboard.down('KeyQ');
    await page.waitForTimeout(1350);
    await page.keyboard.up('KeyQ');
    await page.keyboard.press('Home');
    await page.waitForTimeout(550);

    report.scenes['05-right-drag-3d-ghost'] = {
      rulerDefault: rulerA.text,
      rulerRotated: rulerB,
      yawDeltaRad: +(yawAfterRot - yawBeforeRot).toFixed(3),
      defaultYawPrecision: maxErrA,
      rotatedYawPrecision: maxErrB,
      pass: true,
    };
    console.log('[05-right-drag-3d-ghost]', JSON.stringify(report.scenes['05-right-drag-3d-ghost']));

    // =========================================================================
    // 6. 06-volley-smoke-and-cannon.png + Highlight Video Recording
    // =========================================================================
    // Wide Home framing: pick exposed center Coalition target, 3 centermost French line battalions -> Group 1, + center healthy cannon battery
    await page.mouse.move(960, 520);
    await page.mouse.wheel(0, 120);
    await page.waitForTimeout(240);

    const battlePos = await page.evaluate(() => {
      const d = window.__arenaDebug;
      const w = d.world;
      const cy = w.layout.height * 0.5;
      const woods = w.layout.woods || [];
      const isOpen = u => woods.every(g => Math.hypot(u.x - g.x, u.y - g.y) > g.r + 280);
      const openCo = w.formations
        .filter(u => u.faction === 1 && u.unitKind === 'battalion' && u.alive > 0 && isOpen(u))
        .sort((a, b) => Math.abs(a.y - cy) - Math.abs(b.y - cy) || a.x - b.x);
      const coBats = openCo.length
        ? openCo
        : w.formations
            .filter(u => u.faction === 1 && u.unitKind === 'battalion' && u.alive > 0)
            .sort((a, b) => Math.abs(a.y - cy) - Math.abs(b.y - cy) || a.x - b.x);
      const tgt = coBats[0];
      if (!tgt) return null;
      const lineX = Math.max(7650, tgt.x - 480);
      const artX = Math.max(6900, lineX - 460);
      const pt = (wx, wy) => {
        const p = d.project(wx, wy, 0);
        return p ? { sx: (1 + p.x) * innerWidth * 0.5, sy: (1 - p.y) * innerHeight * 0.5 } : null;
      };
      // Pick the 3 fresh French line battalions closest vertically to tgt.y (never top/bottom wing edges!)
      const freshBats = w.formations
        .filter(u => u.faction === 0 && u.unitKind === 'battalion' && u.alive >= 140)
        .sort((a, b) => Math.abs(a.y - tgt.y) - Math.abs(b.y - tgt.y) || b.x - a.x)
        .slice(0, 3)
        .map(u => u.key);
      const bestArt = w.formations
        .filter(u => u.faction === 0 && u.kind === 'field_cannon' && u.alive >= 8)
        .sort((a, b) => Math.abs(a.y - tgt.y) - Math.abs(b.y - tgt.y) || b.x - a.x)[0];
      return {
        tgtKey: tgt.key,
        tgtX: tgt.x,
        tgtY: tgt.y,
        lineX,
        artX,
        freshBats,
        lineTop: pt(lineX, tgt.y - 240),
        lineBot: pt(lineX, tgt.y + 240),
        artPos: pt(artX, tgt.y + 150),
        artUnitKey: bestArt ? bestArt.key : null,
      };
    });

    // Bring 1 full-strength French artillery battery into firing position right behind Group 1 on open grass
    if (battlePos?.artUnitKey && battlePos.artPos) {
      const clampSx = Math.max(160, Math.min(1760, battlePos.artPos.sx));
      const clampSy = Math.max(120, Math.min(840, battlePos.artPos.sy));
      await page.locator(`.ud-card[data-unit="${battlePos.artUnitKey}"]`).click();
      await page.waitForTimeout(80);
      await page.mouse.click(clampSx, clampSy, { button: 'right' });
      await page.waitForTimeout(80);
    }

    // Bind the 3 centermost fresh French line battalions to Group 1 (Control+1)
    if (battlePos?.freshBats?.length === 3) {
      await page.locator(`.ud-card[data-unit="${battlePos.freshBats[0]}"]`).click();
      await page.keyboard.down('Shift');
      await page.locator(`.ud-card[data-unit="${battlePos.freshBats[1]}"]`).click();
      await page.locator(`.ud-card[data-unit="${battlePos.freshBats[2]}"]`).click();
      await page.keyboard.up('Shift');
      await page.keyboard.press('Control+Digit1');
    } else {
      await page.keyboard.press('Digit1');
    }
    await page.waitForTimeout(80);
    const group1Running = await page.evaluate(() => document.querySelector('.cmd-btn[data-action="run"]')?.classList.contains('is-active') ?? false);
    if (!group1Running) await page.keyboard.press('KeyR');
    await page.waitForTimeout(60);

    if (battlePos?.lineTop && battlePos?.lineBot) {
      const s1x = Math.max(180, Math.min(1760, battlePos.lineTop.sx));
      const s1y = Math.max(120, Math.min(780, battlePos.lineTop.sy));
      const s2x = Math.max(180, Math.min(1760, battlePos.lineBot.sx));
      const s2y = Math.max(160, Math.min(840, battlePos.lineBot.sy));
      await page.mouse.move(s1x, s1y);
      await page.mouse.down({ button: 'right' });
      await page.mouse.move(s2x, s2y, { steps: 14 });
      await page.waitForTimeout(90);
      await page.mouse.up({ button: 'right' });
    }
    await page.waitForTimeout(100);

    // Real KeyA/D/W/S panner keeping French battery, Group 1, and Coalition line framed cleanly together
    const centerCamOnClash = async () => {
      for (let step = 0; step < 30; step++) {
        const delta = await page.evaluate(artKey => {
          const d = window.__arenaDebug;
          const w = d.world;
          const cam = d.getState().camera;
          const g1Keys = d.commandBridge.getState().groups.get(1) || [];
          const frPool = w.formations.filter(u => u.faction === 0 && !u.staff && u.alive > 0 && (g1Keys.length ? g1Keys.includes(u.key) : u.unitKind === 'battalion'));
          const frUse = frPool.length ? frPool : w.formations.filter(u => u.faction === 0 && !u.staff && u.alive > 0);
          const frX = frUse.reduce((s, u) => s + u.x, 0) / Math.max(1, frUse.length);
          const frY = frUse.reduce((s, u) => s + u.y, 0) / Math.max(1, frUse.length);
          const art = artKey ? w.formations.find(u => u.key === artKey && u.alive > 0) : null;
          const coPool = w.formations
            .filter(u => u.faction === 1 && !u.staff && u.alive > 0)
            .sort((a, b) => Math.hypot(a.x - frX, a.y - frY) - Math.hypot(b.x - frX, b.y - frY))
            .slice(0, 3);
          const coX = coPool.reduce((s, u) => s + u.x, 0) / Math.max(1, coPool.length);
          const coY = coPool.reduce((s, u) => s + u.y, 0) / Math.max(1, coPool.length);
          const targetX = art ? art.x * 0.25 + frX * 0.35 + coX * 0.4 : (frX + coX) * 0.5;
          const targetY = (frY + coY) * 0.5;
          return {
            dx: targetX - cam.x,
            dy: targetY - cam.y,
            gap: Math.hypot(coX - frX, coY - frY),
          };
        }, battlePos ? battlePos.artUnitKey : null);
        if (Math.abs(delta.dx) < 160 && Math.abs(delta.dy) < 120) return delta;
        if (Math.abs(delta.dx) >= 160) {
          const kx = delta.dx > 0 ? 'KeyD' : 'KeyA';
          await page.keyboard.down(kx);
          await page.waitForTimeout(Math.abs(delta.dx) > 500 ? 220 : 120);
          await page.keyboard.up(kx);
        }
        if (Math.abs(delta.dy) >= 120) {
          const ky = delta.dy > 0 ? 'KeyS' : 'KeyW';
          await page.keyboard.down(ky);
          await page.waitForTimeout(Math.abs(delta.dy) > 400 ? 180 : 100);
          await page.keyboard.up(ky);
        }
      }
      return null;
    };

    // Wait via real UI [4x] STRICTLY until Group 1 settles near lineX, French artillery is unlimbered nearby, and fire starts
    await page.click('[data-speed="4"]');
    const marchStart = Date.now();
    const dead1BeforeApproach = await page.evaluate(() => window.__arenaDebug.getState().dead[1]);
    while (Date.now() - marchStart < 40000) {
      await page.waitForTimeout(350);
      const gapState = await page.evaluate(({ targetX, artTargetX, artKey }) => {
        const d = window.__arenaDebug;
        const s = d.getState();
        const w = d.world;
        const woods = w.layout.woods || [];
        const g1Keys = d.commandBridge.getState().groups.get(1) || [];
        const frUse = w.formations.filter(u => u.faction === 0 && !u.staff && u.alive > 0 && (g1Keys.length ? g1Keys.includes(u.key) : u.unitKind === 'battalion'));
        const frX = frUse.reduce((m, u) => m + u.x, 0) / Math.max(1, frUse.length);
        const frY = frUse.reduce((m, u) => m + u.y, 0) / Math.max(1, frUse.length);
        const art = artKey ? w.formations.find(u => u.key === artKey && u.alive > 0) : null;
        const artReady = !art || (!art.limbered && art.x >= artTargetX - 240);
        const openCo = w.formations
          .filter(u => u.faction === 1 && u.unitKind === 'battalion' && u.alive > 0 && woods.every(g => Math.hypot(u.x - g.x, u.y - g.y) > g.r + 160))
          .sort((a, b) => Math.hypot(a.x - frX, a.y - frY) - Math.hypot(b.x - frX, b.y - frY))[0];
        return {
          settledX: frX >= targetX - 240,
          artReady,
          gap: openCo ? Math.hypot(openCo.x - frX, openCo.y - frY) : 9999,
          g1Kills: frUse.reduce((k, u) => k + (u.kills || 0), 0),
          dead1: s.dead[1],
        };
      }, {
        targetX: battlePos ? battlePos.lineX : 7800,
        artTargetX: battlePos ? battlePos.artX : 7000,
        artKey: battlePos ? battlePos.artUnitKey : null,
      });
      if (gapState.settledX && gapState.artReady && gapState.gap <= 700 && (gapState.g1Kills >= 1 || gapState.dead1 - dead1BeforeApproach >= 2)) break;
    }
    await page.click('[data-speed="1"]');
    await centerCamOnClash();

    // Deploy Group 1 into 3-rank Line (Alt+1), turn off Sprint so infantry stands & pours continuous musket volleys!
    await page.keyboard.press('Digit1');
    await page.waitForTimeout(60);
    await page.keyboard.press('Alt+Digit1');
    await page.waitForTimeout(60);
    const stillRunning = await page.evaluate(() => document.querySelector('.cmd-btn[data-action="run"]')?.classList.contains('is-active') ?? false);
    if (stillRunning) await page.keyboard.press('KeyR');

    // Target ONLY exposed non-wooded Coalition battalion so 3D arrow & musket volleys are 100% unobstructed
    const openEnemyFilter = `(u, w) => u.faction === 1 && !u.staff && u.unitKind === 'battalion' && w.layout.woods.every(g => Math.hypot(u.x - g.x, u.y - g.y) > g.r + 160)`;
    const initAttackTarget =
      (await pickVisibleUnitScreenPoint(openEnemyFilter, true)) ||
      (await pickVisibleUnitScreenPoint(`u => u.faction === 1 && !u.staff && u.unitKind === 'battalion'`, true));
    if (initAttackTarget) {
      await page.keyboard.press('Digit1');
      await page.mouse.click(initAttackTarget.sx, initAttackTarget.sy, { button: 'right' });
      await page.waitForTimeout(120);
    }

    // Begin highlight video clip right as both armies & cannon battery actively trade point-blank volleys at 1x!
    battleClipStartSec = Math.max(0, (Date.now() - videoEpochMs) / 1000);

    let captured06 = false;
    let peakSmoke = 0;
    let visibleFr06 = 0;
    let visibleCo06 = 0;
    const clipStartDead0 = await page.evaluate(() => window.__arenaDebug.getState().dead[0]);
    const clipStartDead1 = await page.evaluate(() => window.__arenaDebug.getState().dead[1]);
    const battleWaitStart = Date.now();
    while (Date.now() - battleWaitStart < 15000) {
      await page.waitForTimeout(400);
      const st = await page.evaluate(() => {
        const d = window.__arenaDebug;
        const s = d.getState();
        const w = d.world;
        const inView = u => {
          const p = d.project(u.x, u.y, 0);
          return p && p.x > -0.88 && p.x < 0.88 && p.y > -0.80 && p.y < 0.80;
        };
        const frVis = w.formations.filter(u => u.faction === 0 && !u.staff && u.alive > 0 && inView(u));
        const coVis = w.formations.filter(u => u.faction === 1 && !u.staff && u.alive > 0 && inView(u));
        const g1Keys = d.commandBridge.getState().groups.get(1) || [];
        const frPool = w.formations.filter(u => u.faction === 0 && !u.staff && u.alive > 0 && (g1Keys.length ? g1Keys.includes(u.key) : u.unitKind === 'battalion'));
        const anySquare = frPool.some(u => u.formation === 'square');
        const frX = frPool.reduce((m, u) => m + u.x, 0) / Math.max(1, frPool.length);
        const frY = frPool.reduce((m, u) => m + u.y, 0) / Math.max(1, frPool.length);
        const woods = w.layout.woods || [];
        const coPool = w.formations
          .filter(u => u.faction === 1 && !u.staff && u.alive > 0 && woods.every(g => Math.hypot(u.x - g.x, u.y - g.y) > g.r + 120))
          .sort((a, b) => Math.hypot(a.x - frX, a.y - frY) - Math.hypot(b.x - frX, b.y - frY))
          .slice(0, 3);
        const coFallback = coPool.length
          ? coPool
          : w.formations
              .filter(u => u.faction === 1 && !u.staff && u.alive > 0)
              .sort((a, b) => Math.hypot(a.x - frX, a.y - frY) - Math.hypot(b.x - frX, b.y - frY))
              .slice(0, 3);
        const coX = coFallback.reduce((m, u) => m + u.x, 0) / Math.max(1, coFallback.length);
        const coY = coFallback.reduce((m, u) => m + u.y, 0) / Math.max(1, coFallback.length);
        return {
          tick: s.tick,
          activeSmoke: s.activeSmoke,
          deadTotal: s.dead[0] + s.dead[1],
          dead0: s.dead[0],
          dead1: s.dead[1],
          rounds: w.rounds.length,
          frVisCount: frVis.length,
          coVisCount: coVis.length,
          anySquare,
          dx: (frX + coX) * 0.5 - s.camera.x,
          dy: (frY + coY) * 0.5 - s.camera.y,
        };
      });
      if (st.anySquare) {
        await page.keyboard.press('Digit1');
        await page.keyboard.press('Alt+Digit1');
      }
      peakSmoke = Math.max(peakSmoke, st.activeSmoke);
      if (Math.abs(st.dx) > 160) {
        const kx = st.dx > 0 ? 'KeyD' : 'KeyA';
        await page.keyboard.down(kx);
        await page.waitForTimeout(130);
        await page.keyboard.up(kx);
      }
      if (Math.abs(st.dy) > 130) {
        const ky = st.dy > 0 ? 'KeyS' : 'KeyW';
        await page.keyboard.down(ky);
        await page.waitForTimeout(110);
        await page.keyboard.up(ky);
      }
      if (
        !captured06 &&
        Date.now() - battleWaitStart >= 4500 &&
        st.frVisCount >= 2 &&
        st.coVisCount >= 2 &&
        st.dead0 - clipStartDead0 >= 4 &&
        st.dead1 - clipStartDead1 >= 4 &&
        st.activeSmoke >= 150
      ) {
        // Refresh Group 1 curved red 3D attack arc onto an open-ground Coalition battalion right before snapping
        const eNow =
          (await pickVisibleUnitScreenPoint(openEnemyFilter, true)) ||
          (await pickVisibleUnitScreenPoint(`u => u.faction === 1 && !u.staff && u.unitKind === 'battalion'`, true));
        if (eNow) {
          await page.keyboard.press('Digit1');
          await page.mouse.click(eNow.sx, eNow.sy, { button: 'right' });
          await page.waitForTimeout(220);
        }
        visibleFr06 = st.frVisCount;
        visibleCo06 = st.coVisCount;
        await page.screenshot({ path: path.join(SHOTS_DIR, '06-volley-smoke-and-cannon.png') });
        captured06 = true;
      }
      if (captured06 && Date.now() - battleWaitStart >= 12000) break;
    }
    if (!captured06) {
      const eNow =
        (await pickVisibleUnitScreenPoint(openEnemyFilter, true)) ||
        (await pickVisibleUnitScreenPoint(`u => u.faction === 1 && !u.staff && u.unitKind === 'battalion'`, true));
      if (eNow) {
        await page.keyboard.press('Digit1');
        await page.mouse.click(eNow.sx, eNow.sy, { button: 'right' });
        await page.waitForTimeout(220);
      }
      const visNow = await page.evaluate(() => {
        const d = window.__arenaDebug;
        const inView = u => {
          const p = d.project(u.x, u.y, 0);
          return p && p.x > -0.78 && p.x < 0.78 && p.y > -0.68 && p.y < 0.72;
        };
        return {
          fr: d.world.formations.filter(u => u.faction === 0 && !u.staff && u.alive > 0 && inView(u)).length,
          co: d.world.formations.filter(u => u.faction === 1 && !u.staff && u.alive > 0 && inView(u)).length,
        };
      });
      visibleFr06 = visNow.fr;
      visibleCo06 = visNow.co;
      await page.screenshot({ path: path.join(SHOTS_DIR, '06-volley-smoke-and-cannon.png') });
    }
    battleClipEndSec = (Date.now() - videoEpochMs) / 1000;

    const battle06State = await page.evaluate(() => {
      const s = window.__arenaDebug.getState();
      return { tick: s.tick, activeSmoke: s.activeSmoke, dead: s.dead, rounds: window.__arenaDebug.world.rounds.length };
    });
    assert.ok(peakSmoke >= 40, `Battle highlight must produce heavy smoke wall, peakSmoke=${peakSmoke}`);
    assert.ok(visibleFr06 >= 1 && visibleCo06 >= 1, `06 frame must show both armies, fr=${visibleFr06}, co=${visibleCo06}`);
    report.scenes['06-volley-smoke-and-cannon'] = { ...battle06State, peakSmoke, visibleFr06, visibleCo06, pass: true };
    console.log('[06-volley-smoke-and-cannon]', JSON.stringify(report.scenes['06-volley-smoke-and-cannon']));

    // =========================================================================
    // 7. 07-sandbox-3d-deploy.png (Full-screen 3D sandbox, drag preview, left place + right erase)
    // =========================================================================
    await page.click('#btn-menu');
    await page.waitForSelector('button[data-mode="sandbox"]');
    await page.click('button[data-mode="sandbox"]');
    await page.waitForSelector('.sandbox-drawer:not([hidden])');
    await page.waitForTimeout(450);

    // Load combined preset so both sides have rich formations for 08 instant battle
    await page.selectOption('#sb-preset', 'combined');
    await page.waitForTimeout(350);

    const sandboxMetrics = await page.evaluate(() => {
      const dialogsOpen = document.querySelectorAll('dialog[open]').length;
      const topbar = document.querySelector('.sandbox-topbar');
      const drawer = document.querySelector('.sandbox-drawer');
      const beginBtn = document.getElementById('sandbox-begin');
      const topbarRect = topbar.getBoundingClientRect();
      const beginRect = beginBtn ? beginBtn.getBoundingClientRect() : null;
      const drawerSelects = drawer ? drawer.querySelectorAll('select').length : -1;
      const ctrl0 = document.getElementById('sb-ctrl-0')?.textContent?.trim();
      const ctrl1 = document.getElementById('sb-ctrl-1')?.textContent?.trim();
      return {
        dialogsOpen,
        topbarHeight: Math.round(topbarRect.height),
        topbarScrollOverflow: topbar.scrollWidth > topbar.clientWidth + 1,
        beginBtnUnclipped: !!beginRect && beginRect.right <= topbarRect.right + 1 && beginRect.right <= innerWidth,
        drawerWidth: Math.round(drawer.getBoundingClientRect().width),
        drawerSelects,
        ctrl0,
        ctrl1,
        initialUnits: window.__arenaDebug.world.formations.filter(u => !u.staff).length,
      };
    });
    assert.equal(sandboxMetrics.dialogsOpen, 0, 'Sandbox must have 0 <dialog open>');
    assert.ok(sandboxMetrics.topbarHeight <= 52, `Sandbox topbar height ${sandboxMetrics.topbarHeight} must be <= 52`);
    assert.equal(sandboxMetrics.topbarScrollOverflow, false, 'Sandbox topbar must have zero horizontal scroll overflow');
    assert.equal(sandboxMetrics.beginBtnUnclipped, true, 'Sandbox #sandbox-begin CTA must be completely unclipped');
    assert.equal(sandboxMetrics.drawerSelects, 0, 'Sandbox drawer must have 0 <select> dropdowns');
    assert.ok(sandboxMetrics.ctrl0.includes('玩家') && sandboxMetrics.ctrl1.includes('AI'), 'Sandbox defaults must be French=Player, Coalition=AI');

    // Select guard_grenadier card, drag on open ground in French half to show 3D ghost formation & ruler
    await page.click('.sb-unit-btn[data-unit-key="guard_grenadier"]');
    await page.waitForTimeout(100);
    const sbSlot = await page.evaluate(() => {
      const d = window.__arenaDebug;
      const p1 = d.project(7420, 3420, 0);
      const p2 = d.project(7420, 3860, 0);
      const s1 = { x: (1 + p1.x) * innerWidth * 0.5, y: (1 - p1.y) * innerHeight * 0.5 };
      const s2 = { x: (1 + p2.x) * innerWidth * 0.5, y: (1 - p2.y) * innerHeight * 0.5 };
      const canvas = document.getElementById('battlefield');
      return {
        s1,
        s2,
        mid: { x: (s1.x + s2.x) * 0.5, y: (s1.y + s2.y) * 0.5 },
        s1Exposed: document.elementFromPoint(s1.x, s1.y) === canvas,
        s2Exposed: document.elementFromPoint(s2.x, s2.y) === canvas,
      };
    });
    assert.ok(sbSlot.s1Exposed && sbSlot.s2Exposed, 'Sandbox drag points must be exposed on canvas: ' + JSON.stringify(sbSlot));
    await page.mouse.move(sbSlot.s1.x, sbSlot.s1.y);
    await page.mouse.down({ button: 'left' });
    await page.mouse.move(sbSlot.s2.x, sbSlot.s2.y, { steps: 12 });
    await page.waitForTimeout(140);

    const sandboxGhostRuler = await page.evaluate(() => {
      const el = document.querySelector('.r5-formation-ruler');
      return { visible: !!el && !el.hidden, text: el?.textContent?.trim() || '' };
    });
    assert.equal(sandboxGhostRuler.visible, true, 'Sandbox 3D drag must show military ruler');
    assert.equal(/px/i.test(sandboxGhostRuler.text), false, 'Sandbox ruler must not contain px');

    await page.screenshot({ path: path.join(SHOTS_DIR, '07-sandbox-3d-deploy.png') });

    // Release left mouse button -> unit placed (+1)
    await page.mouse.up({ button: 'left' });
    await page.waitForTimeout(250);
    const afterPlaceCount = await page.evaluate(() => window.__arenaDebug.world.formations.filter(u => !u.staff).length);
    assert.equal(afterPlaceCount, sandboxMetrics.initialUnits + 1, 'Left-drag in sandbox must place 1 unit');

    // Right-click at placed center -> erase (-1)
    await page.mouse.click(sbSlot.mid.x, sbSlot.mid.y, { button: 'right' });
    await page.waitForTimeout(250);
    const afterEraseCount = await page.evaluate(() => window.__arenaDebug.world.formations.filter(u => !u.staff).length);
    assert.equal(afterEraseCount, sandboxMetrics.initialUnits, 'Right-click in sandbox must erase placed unit');

    // Re-place guard grenadier forward in French half for vivid 08 instant battle
    await page.mouse.move(sbSlot.s1.x + 80, sbSlot.s1.y);
    await page.mouse.down({ button: 'left' });
    await page.mouse.move(sbSlot.s2.x + 80, sbSlot.s2.y, { steps: 10 });
    await page.mouse.up({ button: 'left' });
    await page.waitForTimeout(250);
    const beforeLaunchCount = await page.evaluate(() => window.__arenaDebug.world.formations.filter(u => !u.staff).length);
    assert.equal(beforeLaunchCount, sandboxMetrics.initialUnits + 1);

    report.scenes['07-sandbox-3d-deploy'] = {
      ...sandboxMetrics,
      sandboxGhostRuler: sandboxGhostRuler.text,
      afterPlaceCount,
      afterEraseCount,
      beforeLaunchCount,
      pass: true,
    };
    console.log('[07-sandbox-3d-deploy]', JSON.stringify(report.scenes['07-sandbox-3d-deploy']));

    // =========================================================================
    // 8. 08-sandbox-instant-battle.png (#sandbox-begin -> 0s deploy -> 8s real 1x -> #sandbox-reset)
    // =========================================================================
    await page.click('#sandbox-begin');
    await page.waitForTimeout(120);
    const launchInstant = await page.evaluate(() => {
      const w = window.__arenaDebug.world;
      return {
        deployEnd: w.deployEnd,
        controller: [...w.controller],
        paused: document.body.classList.contains('game-paused'),
        skipHidden: document.getElementById('skip-deploy').hidden,
        resetVisible: !document.getElementById('sandbox-reset').hidden,
      };
    });
    assert.equal(launchInstant.deployEnd, 0, 'Sandbox battle must start with deployEnd === 0');
    assert.deepEqual(launchInstant.controller, ['player', 'ai'], 'Sandbox battle must have French=player, Coalition=ai');
    assert.equal(launchInstant.paused, false, 'Sandbox battle must start unpaused immediately');
    assert.equal(launchInstant.skipHidden, true, '#skip-deploy must remain hidden in sandbox');
    assert.equal(launchInstant.resetVisible, true, '#sandbox-reset must be visible in sandbox battle');

    // Zoom out gently so all French & Coalition units (including left cavalry dock) fit inside viewport cleanly,
    // and rush French forces forward via Control+A + R onto Coalition line for two-way musket & cannon clash
    await page.mouse.move(960, 520);
    await page.mouse.wheel(0, 180);
    await page.waitForTimeout(180);
    await page.keyboard.press('Control+KeyA');
    await page.keyboard.press('KeyR');
    const sbEnemy =
      (await pickVisibleUnitScreenPoint(`u => u.faction === 1 && !u.staff && u.unitKind === 'battalion'`, true)) ||
      (await pickVisibleUnitScreenPoint(`u => u.faction === 1 && !u.staff`, true));
    if (sbEnemy) {
      await page.mouse.click(sbEnemy.sx, sbEnemy.sy, { button: 'right' });
    }

    // Real >=8s 1x wait (allow up to +3.5s for the 22-tick officer-aimed first volley to land)
    await page.waitForTimeout(8000);
    for (let extra = 0; extra < 7; extra++) {
      const dNow = await page.evaluate(() => {
        const s = window.__arenaDebug.getState();
        return s.dead[0] + s.dead[1];
      });
      if (dNow > 0) break;
      await page.waitForTimeout(500);
    }

    const sbBattle8s = await page.evaluate(() => {
      const s = window.__arenaDebug.getState();
      return {
        tick: s.tick,
        paused: document.body.classList.contains('game-paused'),
        activeSmoke: s.activeSmoke,
        deadTotal: s.dead[0] + s.dead[1],
        dead: s.dead,
        alive: s.alive,
      };
    });
    assert.equal(sbBattle8s.paused, false, 'Sandbox battle must not be paused screenshot');
    assert.ok(sbBattle8s.tick >= 160, `Sandbox battle after 8s 1x must reach tick >= 160, got ${sbBattle8s.tick}`);
    assert.ok(sbBattle8s.activeSmoke > 25, `Sandbox battle must show smoke/cannon fire, smoke=${sbBattle8s.activeSmoke}`);
    assert.ok(sbBattle8s.deadTotal > 0, `Sandbox battle after 8s must have real casualties, dead=${sbBattle8s.dead}`);

    await page.screenshot({ path: path.join(SHOTS_DIR, '08-sandbox-instant-battle.png') });

    // Click #sandbox-reset and verify restoration within 1s
    await page.click('#sandbox-reset');
    await page.waitForTimeout(600);
    const afterReset = await page.evaluate(() => ({
      drawerVisible: !document.querySelector('.sandbox-drawer').hidden,
      restoredUnits: window.__arenaDebug.world.formations.filter(u => !u.staff).length,
    }));
    assert.equal(afterReset.drawerVisible, true, 'Sandbox reset must restore 3D sandbox editor within 1s');
    assert.equal(afterReset.restoredUnits, beforeLaunchCount, 'Sandbox reset must restore exact placement count');

    report.scenes['08-sandbox-instant-battle'] = {
      launchInstant,
      sbBattle8s,
      afterReset,
      pass: true,
    };
    console.log('[08-sandbox-instant-battle]', JSON.stringify(report.scenes['08-sandbox-instant-battle']));

    // =========================================================================
    // 9. 09-grand-scale-3600.png (3600+ panorama + real FPS & drawCalls + eldritch_eclipse test)
    // =========================================================================
    await page.click('#sb-back');
    await page.waitForSelector('.mode-screen button[data-mode="command"]');
    await page.click('.mode-screen button[data-mode="command"]');
    await page.waitForSelector('.briefing-card');
    await page.click('.briefing-card [data-scale="3600"]');
    await page.click('.briefing-card [data-map="campaign"]');
    await page.click('.briefing-card [data-weather="clear"]');
    await page.click('.briefing-card [data-time="morning"]');
    await page.click('.briefing-card #begin');
    await page.waitForSelector('#skip-deploy:not([hidden])');
    await page.click('#skip-deploy');
    await page.waitForTimeout(450);

    // Zoom out smoothly to show both winding-river bridges & 3600+ opposing dual-line armies cleanly
    await page.mouse.move(960, 520);
    await page.mouse.wheel(0, 620);
    await page.waitForTimeout(900);

    // Measure true FPS & drawCalls over 150 rAF frames while battle runs at 1x
    const perf3600 = await page.evaluate(() => {
      return new Promise(resolve => {
        const d = window.__arenaDebug;
        const deltas = [];
        const drawCalls = [];
        let last = 0;
        let n = 0;
        function tick(now) {
          if (last > 0) deltas.push(now - last);
          last = now;
          drawCalls.push(d.getState().drawCalls);
          n++;
          if (n >= 150) {
            const sorted = [...deltas].sort((a, b) => a - b);
            const avgMs = deltas.reduce((a, b) => a + b, 0) / deltas.length;
            const p99Ms = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))];
            resolve({
              scale: d.world.scale,
              totalUnits: d.world.units.length,
              aliveTotal: d.world.alive[0] + d.world.alive[1],
              frames: deltas.length,
              avgFps: +(1000 / avgMs).toFixed(2),
              avgFrameMs: +avgMs.toFixed(2),
              p99FrameMs: +p99Ms.toFixed(2),
              avgDrawCalls: +(drawCalls.reduce((a, b) => a + b, 0) / drawCalls.length).toFixed(1),
              peakDrawCalls: Math.max(...drawCalls),
              activeSmoke: d.getState().activeSmoke,
            });
          } else {
            requestAnimationFrame(tick);
          }
        }
        requestAnimationFrame(tick);
      });
    });
    assert.ok(perf3600.totalUnits >= 3600, `Expected >= 3600 units, got ${perf3600.totalUnits}`);
    assert.ok(perf3600.avgDrawCalls <= 120, `DrawCalls too high: ${perf3600.avgDrawCalls}`);

    await page.screenshot({ path: path.join(SHOTS_DIR, '09-grand-scale-3600.png') });

    // Section 3 browser check: verify experimental eldritch_eclipse preset switches cleanly without errors
    const eldritchCheck = await page.evaluate(async () => {
      window.__applyAtmospherePreset?.('eldritch_eclipse');
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const eldritchLighting = window.__arenaDebug.getState().lighting;
      window.__applyAtmospherePreset?.('golden');
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const restoredLighting = window.__arenaDebug.getState().lighting;
      return {
        switchedToEldritch: typeof window.__applyAtmospherePreset === 'function' && (eldritchLighting === 'eldritch_eclipse' || eldritchLighting === 'storm'),
        eldritchMappedMode: eldritchLighting,
        restoredMode: restoredLighting,
      };
    });
    assert.equal(eldritchCheck.switchedToEldritch, true);
    assert.equal(eldritchCheck.restoredMode, 'golden');
    report.futureWindows.eldritchBrowserPreset = eldritchCheck;
    report.scenes['09-grand-scale-3600'] = { ...perf3600, pass: true };
    console.log('[09-grand-scale-3600]', JSON.stringify(report.scenes['09-grand-scale-3600']));

    // Save raw video path before closing context
    videoPathRaw = await page.video().path();
    await context.close();

    // =========================================================================
    // 10. 10-laptop-1366x768.png (1366x768 full-load HUD collision & viewable area check)
    // =========================================================================
    const ctx1366 = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
    const page1366 = await ctx1366.newPage();
    page1366.setDefaultTimeout(90000);
    attachErrorListeners(page1366);

    await page1366.goto(baseUrl + '?seed=18150618', { waitUntil: 'domcontentloaded' });
    await page1366.click('.mode-screen button[data-mode="command"]');
    await page1366.waitForSelector('.briefing-card #begin');
    await page1366.click('.briefing-card [data-scale="2400"]');
    await page1366.click('.briefing-card [data-weather="clear"]');
    await page1366.click('.briefing-card #begin');
    await page1366.waitForSelector('#skip-deploy:not([hidden])');
    await page1366.click('#skip-deploy');
    await page1366.waitForTimeout(700);

    // Select 1 unit card & open news drawer for full-load HUD layout verification
    await page1366.locator('.ud-card[data-faction="0"]').first().click();
    await page1366.click('#news-toggle');
    await page1366.waitForTimeout(300);

    const layout1366 = await page1366.evaluate(() => {
      const vw = innerWidth, vh = innerHeight;
      const box = sel => {
        const el = document.querySelector(sel);
        if (!el || el.hidden || getComputedStyle(el).display === 'none') return null;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } : null;
      };
      const mast = box('.hud-mast');
      const topbar = box('.hud-topbar');
      const controls = box('.controls-bar');
      const newsBtn = box('#news-toggle');
      const newsDrawer = box('#news-drawer');
      const detail = box('.ud-detail');
      const palette = box('.cmd-palette');
      const dock = box('.unit-dock-wrap');
      const minimap = box('.tactical-map');
      const zoom = box('.zoom-panel');

      const panels = [mast, topbar, controls, newsBtn, newsDrawer, detail, palette, dock, minimap, zoom].filter(Boolean);
      const overlap = (a, b) => !!(a && b && !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom));

      // Check all visible non-scrollable HUD buttons & container panels stay strictly inside viewport
      const overflowingButtons = [...document.querySelectorAll('#hud button')]
        .filter(b => {
          if (b.hidden || b.offsetParent === null) return false;
          // Unit cards inside horizontally-scrollable .ud-cards-viewport are clipped by overflow-x: auto; check vertical bounds only
          const inScrollCards = !!b.closest('.ud-cards-viewport');
          const r = b.getBoundingClientRect();
          if (r.width <= 0) return false;
          if (inScrollCards) return r.top < -1 || r.bottom > vh + 1;
          return r.left < -1 || r.right > vw + 1 || r.top < -1 || r.bottom > vh + 1;
        })
        .map(b => b.id || b.textContent.trim());
      const dockOverflow = dock ? (dock.left < -1 || dock.right > vw + 1 || dock.top < -1 || dock.bottom > vh + 1) : false;

      // Exact union area via coordinate compression (100% accurate vs sum)
      const xs = [...new Set([0, vw, ...panels.flatMap(p => [Math.max(0, p.left), Math.min(vw, p.right)])])].sort((a, b) => a - b);
      const ys = [...new Set([0, vh, ...panels.flatMap(p => [Math.max(0, p.top), Math.min(vh, p.bottom)])])].sort((a, b) => a - b);
      let hudArea = 0;
      for (let i = 0; i < xs.length - 1; i++) {
        for (let j = 0; j < ys.length - 1; j++) {
          const cx = (xs[i] + xs[i + 1]) * 0.5;
          const cy = (ys[j] + ys[j + 1]) * 0.5;
          if (panels.some(p => cx >= p.left && cx <= p.right && cy >= p.top && cy <= p.bottom)) {
            hudArea += (xs[i + 1] - xs[i]) * (ys[j + 1] - ys[j]);
          }
        }
      }
      const viewablePct = ((vw * vh - hudArea) / (vw * vh)) * 100;

      return {
        viewport: `${vw}x${vh}`,
        topbarHeight: topbar ? Math.round(topbar.height) : 0,
        topbarHitsMast: overlap(topbar, mast),
        topbarHitsControls: overlap(topbar, controls),
        drawerHitsDetail: overlap(newsDrawer, detail),
        paletteHitsDock: overlap(palette, dock),
        overflowingButtons,
        dockOverflow,
        viewablePct: +viewablePct.toFixed(2),
      };
    });
    assert.ok(layout1366.topbarHeight <= 52, `1366 topbar height ${layout1366.topbarHeight} > 52`);
    assert.equal(layout1366.topbarHitsMast, false, '1366 topbar collides with mast');
    assert.equal(layout1366.topbarHitsControls, false, '1366 topbar collides with controls');
    assert.equal(layout1366.drawerHitsDetail, false, '1366 news drawer collides with detail card');
    assert.equal(layout1366.paletteHitsDock, false, '1366 palette collides with dock');
    assert.equal(layout1366.dockOverflow, false, '1366 dock container overflows viewport');
    assert.deepEqual(layout1366.overflowingButtons, [], '1366 buttons overflow viewport: ' + layout1366.overflowingButtons);
    assert.ok(layout1366.viewablePct >= 82, `1366 viewable area ${layout1366.viewablePct}% < 82%`);

    await page1366.screenshot({ path: path.join(SHOTS_DIR, '10-laptop-1366x768.png') });
    report.scenes['10-laptop-1366x768'] = { ...layout1366, pass: true };
    console.log('[10-laptop-1366x768]', JSON.stringify(report.scenes['10-laptop-1366x768']));
    await ctx1366.close();

    // =========================================================================
    // Section 5: Offline Package Browser Verification
    // =========================================================================
    report.offlinePackage = await verifyOfflinePackageInBrowser(browser);
    console.log('[R5-06 Section 5 Offline Package]', JSON.stringify(report.offlinePackage));

    // Convert battle highlight clip to MP4 using ffmpeg
    if (videoPathRaw && fs.existsSync(videoPathRaw)) {
      const mp4Out = path.join(SHOTS_DIR, 'r5-battle-highlight.mp4');
      const clipStart = Math.max(0, battleClipStartSec - 0.5).toFixed(2);
      const clipDur = Math.max(8, Math.min(18, battleClipEndSec - battleClipStartSec + 1.0)).toFixed(2);
      execFileSync('ffmpeg', [
        '-y',
        '-ss',
        clipStart,
        '-i',
        videoPathRaw,
        '-t',
        clipDur,
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        mp4Out,
      ], { stdio: 'ignore' });
      report.highlightVideo = {
        path: 'docs/shots/R5/r5-battle-highlight.mp4',
        clipStartSec: Number(clipStart),
        durationSec: Number(clipDur),
        bytes: fs.statSync(mp4Out).size,
      };
      console.log('[R5-06 Highlight Video]', JSON.stringify(report.highlightVideo));
    }

    assert.deepEqual(report.consoleErrors, [], 'Browser console/page errors detected: ' + report.consoleErrors.join(' | '));
    report.finishedAt = new Date().toISOString();
    fs.writeFileSync(path.join(SHOTS_DIR, 'acceptance-report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
    console.log('ALL R5-06 ACCEPTANCE CHECKS PASSED!');
  } finally {
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
    try { fs.rmSync(TMP_VIDEO_DIR, { recursive: true, force: true }); } catch {}
  }
}

main().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
