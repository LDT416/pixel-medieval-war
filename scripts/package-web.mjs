#!/usr/bin/env node
/**
 * Package offline playable web build into:
 *   - release/napoleon-1815-web/  (index.html, art/, models/, manifest.json, serve.mjs, 启动试玩.bat)
 *   - release/napoleon-1815-web.zip
 *
 * Zero third-party dependencies (uses Node.js built-in crypto & zlib for standard UTF-8 ZIP).
 * Usage: npm run package:web
 */

import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = resolve(rootDir, 'dist');
const releaseRoot = resolve(rootDir, 'release');
const packageSlug = 'napoleon-1815-web';
const outDir = resolve(releaseRoot, packageSlug);
const zipPath = resolve(releaseRoot, `${packageSlug}.zip`);

if (!existsSync(join(distDir, 'index.html'))) {
  console.error('[package:web] Missing dist/index.html. Run `npm run build` first.');
  process.exit(1);
}

const pkgJson = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'));

// 1. Clean and copy dist/ into release/napoleon-1815-web/ (supports hot-overwrite when folder/server is open on Windows)
try {
  rmSync(outDir, { recursive: true, force: true });
} catch {
  if (existsSync(outDir)) {
    for (const entry of readdirSync(outDir)) {
      try {
        rmSync(join(outDir, entry), { recursive: true, force: true });
      } catch {
        /* keep active launcher/cwd handle intact and overwrite files in place */
      }
    }
  }
}
mkdirSync(outDir, { recursive: true });
cpSync(distDir, outDir, { recursive: true, force: true });

// 2. Verify required static art/cover assets and offline relative URLs
const requiredAssets = [
  'index.html',
  'art/px_cover_1815.png',
  'art/portrait_line_fr.webp',
  'art/portrait_line_gb.webp',
  'art/portrait_guard_grenadier.webp',
  'art/portrait_cuirassier.webp',
  'art/portrait_field_cannon.webp',
  'art/soldiers/regiments.json',
  'art/soldiers/regiments.png',
  'art/vfx/smoke_atlas.png',
  'art/vfx/explosion_atlas.png',
  'art/vfx/muzzle_atlas.png',
];

for (const rel of requiredAssets) {
  if (!existsSync(join(outDir, rel))) {
    console.error(`[package:web] Required asset missing from release output: ${rel}`);
    process.exit(1);
  }
}

const indexHtml = readFileSync(join(outDir, 'index.html'), 'utf8');
if (/url\(\s*['"]?\/(art|models)\//i.test(indexHtml) || /\b(?:src|href)=["']\/(art|models)\//i.test(indexHtml)) {
  console.error('[package:web] Detected non-relative /art/ or /models/ asset URL inside index.html!');
  process.exit(1);
}

// 3. Emit zero-dependency local static preview server (serve.mjs)
const serveScript = `#!/usr/bin/env node
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)));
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

const server = createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  const cleanPath = normalize(urlPath === '/' ? '/index.html' : urlPath).replace(/^([/\\\\]*\\.\\.[\\/\\\\])+/, '');
  const fullPath = join(root, cleanPath);
  if (!fullPath.startsWith(root) || !existsSync(fullPath) || !statSync(fullPath).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }
  const type = mime[extname(fullPath).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
  createReadStream(fullPath).pipe(res);
});

function openBrowser(url) {
  if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
}

let port = 18151;
function listenNext() {
  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE' && port < 18180) {
      port += 1;
      listenNext();
    } else {
      console.error(err);
      process.exit(1);
    }
  });
  server.listen(port, '127.0.0.1', () => {
    const url = 'http://127.0.0.1:' + port + '/';
    console.log('《拿破仑 1815》本地离线试玩已启动：' + url);
    console.log('关闭本窗口即可停止服务。');
    openBrowser(url);
  });
}

listenNext();
`;
writeFileSync(join(outDir, 'serve.mjs'), serveScript, 'utf8');

// 4. Emit one-click Windows launcher (启动试玩.bat, CRLF + UTF-8)
const launcherBat = [
  '@echo off',
  'chcp 65001 >nul',
  'title 拿破仑 1815 · 离线试玩启动器',
  'cd /d "%~dp0"',
  'echo ===============================================',
  'echo   《拿破仑 1815》离线试玩版正在启动...',
  'echo ===============================================',
  'where node >nul 2>nul',
  'if %errorlevel%==0 (',
  '  node "%~dp0serve.mjs"',
  '  goto :eof',
  ')',
  'where python >nul 2>nul',
  'if %errorlevel%==0 (',
  '  start "" "http://127.0.0.1:18151/"',
  '  python -m http.server 18151 --bind 127.0.0.1',
  '  goto :eof',
  ')',
  'where py >nul 2>nul',
  'if %errorlevel%==0 (',
  '  start "" "http://127.0.0.1:18151/"',
  '  py -3 -m http.server 18151 --bind 127.0.0.1',
  '  goto :eof',
  ')',
  'echo 未检测到 Node.js 或 Python，尝试直接打开 index.html（部分浏览器可能限制本地 fetch）。',
  'start "" "%~dp0index.html"',
  'pause',
  '',
].join('\r\n');
writeFileSync(join(outDir, '启动试玩.bat'), launcherBat, 'utf8');

// 5. Collect all packaged files and generate manifest.json with SHA-256 hashes
function walkFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkFiles(abs));
    else if (entry.isFile()) results.push(abs);
  }
  return results.sort((a, b) => a.localeCompare(b));
}

const contentFiles = walkFiles(outDir);
let totalBytes = 0;
const manifestFiles = contentFiles.map((abs) => {
  const buf = readFileSync(abs);
  totalBytes += buf.length;
  return {
    path: relative(outDir, abs).replace(/\\/g, '/'),
    bytes: buf.length,
    sha256: createHash('sha256').update(buf).digest('hex'),
  };
});

const manifest = {
  schemaVersion: '1.0.0',
  name: pkgJson.name ?? 'napoleon-1815',
  version: pkgJson.version ?? '6.0.0',
  builtAt: new Date().toISOString(),
  entry: 'index.html',
  launcher: '启动试玩.bat',
  totalFiles: manifestFiles.length,
  totalBytes,
  files: manifestFiles,
};
writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

// 6. Create standard PKZIP archive (UTF-8 flag 0x0800) with zero external dependencies
const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[i] = c >>> 0;
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosTimeDate(date) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

function createZipBuffer(baseDir, rootFolderName) {
  const allFiles = walkFiles(baseDir);
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const UTF8_FLAG = 0x0800;

  for (const abs of allFiles) {
    const rel = `${rootFolderName}/${relative(baseDir, abs).replace(/\\/g, '/')}`;
    const nameBuf = Buffer.from(rel, 'utf8');
    const rawBuf = readFileSync(abs);
    const deflated = deflateRawSync(rawBuf, { level: 6 });
    const useDeflate = deflated.length < rawBuf.length;
    const payload = useDeflate ? deflated : rawBuf;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(rawBuf);
    const { dosTime, dosDate } = dosTimeDate(statSync(abs).mtime);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(UTF8_FLAG, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(UTF8_FLAG, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralSize = centralParts.reduce((n, b) => n + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(allFiles.length, 8);
  eocd.writeUInt16LE(allFiles.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

rmSync(zipPath, { force: true });
const zipBuffer = createZipBuffer(outDir, packageSlug);
writeFileSync(zipPath, zipBuffer);

console.log('[package:web] Offline release ready:');
console.log(`  Directory : ${outDir}`);
console.log(`  Archive   : ${zipPath} (${(zipBuffer.length / (1024 * 1024)).toFixed(2)} MB)`);
console.log(`  Manifest  : ${manifest.totalFiles} files (${(manifest.totalBytes / (1024 * 1024)).toFixed(2)} MB uncompressed)`);
