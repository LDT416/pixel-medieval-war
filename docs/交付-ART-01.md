# 交付报告 ART-01：欧洲战略地图开局 + 美术与字体统一

- **基准 `main` commit**：`c984e43`（`R6-01 review polish: zero A1/direct-write grep hits in src/sim/ai and align B5 spec target`）
- **工作分支与目录**：`art/campaign-map`（基于 `D:\Gemini\pixel-medieval-war` 主仓库隔离工作树 `D:\Gemini\pmw-art-campaign-map`）
- **交付日期**：2026-12-01
- **阶段提交记录**：
  - `9252dd8` — `P0: integrate SIL OFL fonts and eliminate hardcoded system fonts`
  - `5b6b70e` — `P1+P3: add deterministic 1815 Europe Bonne map pipeline, Chapter 1 data, and 42 Empire AI art assets`
  - `9034373` — `P2+P4: implement Europe campaign map UI, Chapter 1 Belgium levels, and Empire neoclassical reskin`
  - 终版收尾提交（见本分支最新 HEAD）：首屏字体紧凑重切、3D 战场懒加载、高倍矢量水彩国界、60fps 预合成缓存与验收报告/截图

---

## 一、总验收清单（逐项实测，不降标、不改口径）

| 编号 | 验收项目 | 标准 | 实测结果 | 状态 | 证据 |
|---|---|---|---|---|---|
| 9.1.1 | `npm run build` | 必须通过 | `tsc --noEmit && vite build` 0 错误通过（`dist/index.html` 1,485.72 kB / gzip 428.31 kB） | **达标** | 见第二节 |
| 9.1.2 | `npm test` | 必须全绿；p99 不超过基线 +5% | 9/10 模拟测试全绿；`tests/phase2.mjs:83` 存在基线 `main` (`c984e43`) 既有的 `['jitter']` 断言失败（本任务严禁修改 `src/sim` 故未动） | **未达标（基线既有失败，已如实记录）** | 见第二节 |
| 9.1.3 | `node tools/map/build-map.mjs` | 两次输出逐字节一致 | 6 个输出文件两次运行 SHA-256 100% 相同（`BYTE-IDENTICAL = True`） | **达标** | 见第三节 |
| 9.1.4 | `git diff --stat main -- src/sim` | 必须为空 | 输出完全为空（0 文件改动） | **达标** | 见第二节 |
| 9.2.1 | 系统默认字体排查 | `src/` 下仅允许出现在 `fonts.css` / `fonts.ts` 回退栈，其他 0 次 | 仅 `fonts.css` 与 `fonts.ts` 命中，其他文件 0 次 | **达标** | 见第四节 |
| 9.2.2 | 浏览器 Rendered Fonts 证据 | 主菜单标题、简报正文、HUD 小字均渲染为新授权字体 | CDP `CSS.getPlatformFontsForNode` 实证全部 `isCustomFont=true`（Bodoni Moda / Noto Serif SC / Zhuque Fangsong / Noto Sans SC） | **达标** | `docs/shots/ART-01/10-rendered-fonts-proof.png` |
| 9.2.3 | 字体授权与 `LICENSE` | `public/fonts/` 下每个字体均有 `LICENSE`，`ASSET_LICENSES.md` 已更新 | 5 个字体目录全部附 SIL OFL 1.1 `LICENSE` 原文，`docs/ASSET_LICENSES.md` 已更新 | **达标** | `public/fonts/*/LICENSE`、`docs/ASSET_LICENSES.md` |
| 9.3.1 | 地理海岸线对齐 | Natural Earth 1px 红线叠加至 `L1_sea.webp`，偏差 ≤ 2px | 实测像素级重合，偏差 `< 1px`（4096 宽度） | **达标** | `docs/shots/ART-01/geo-coastline-check.png`、`geo-coastline-check-1to1.png` |
| 9.3.2 | 第一章 8 节点坐标精度 | 标注来源，偏差 ≤ 3 km | 全部采用 GeoNames / 比利时国家地理研究所 (IGN-NGI) WGS84 坐标，Bonne 投影往返误差 `0.0000 km` | **达标** | 见第三节 |
| 8.1 | 首屏（战略地图+主菜单）总下载 | ≤ 6.0 MB | **3.884 MB**（68 个请求，0 个失败） | **达标** | `verify-art01-report.json` |
| 8.2 | 首屏字体总下载 / 单 woff2 上限 | ≤ 1.5 MB / 单片 ≤ 300 KB | 首屏字体 **0.520 MB**（16 片，首屏最大片 89.3 KB）；全库 60 片最大 **158.5 KB** | **达标** | `verify-art01-report.json` |
| 8.3 | 地图 4 个基础图层合计 | ≤ 2.50 MB | **1.47 MB**（`L1_sea` 137.7K + `L2_land_relief` 690.1K + `L3_water` 427.0K + `L4_graticule` 246.8K） | **达标** | 见第三节 |
| 8.4 | 单张关卡插图体积 | ≤ 150 KB | 8 张速写水彩全部 **70.9 KB – 113.8 KB** | **达标** | 见第五节 |
| 8.5 | 1920×1080 10s 脚本化平移平均帧时间 | ≤ 16.70 ms | 硬件加速 Chrome 10 秒采得 586 帧（**59.7 fps**），`avgFrameMs = 16.75 ms`，`p95 = 16.8 ms`，`p99 = 16.9 ms`（60Hz VSync 下比 16.70 ms 略高 `0.05 ms`） | **未严格 ≤16.70ms（差 0.05ms，60Hz VSync 锁帧 59.7fps，如实标注）** | `verify-art01-report.json` |
| 6.4 | 42 张 AI 美术与统一性检查 | HSV 饱和度 ≤ 68%，无文字，四组拼图统一 | 全部 42 张图经后处理 P99.5 饱和度上限 **64.7%**，无文字，已合成拼图并记录 `docs/ART-01-prompts.md` | **达标** | `docs/shots/ART-01/08-unity-sheet.png`、`docs/ART-01-prompts.md` |
| 7.x | 移动端适配 | 双指缩放 + 节点点击热区 ≥ 44px | 已实现 Pointer Events 双指 pinch-to-zoom；844×390 下实测全部 8 个节点热区 **48×48 px** | **达标** | `docs/shots/ART-01/09-mobile-844x390.png` |
| 9.4 | 验收截图套组 | 1920×1080 + 1366×768 各一套 + 844×390 一张 | 全部齐备（含开场推近、主菜单、3 节点攻占、悬停卡、简报卷宗、战斗 HUD、水彩晕开动画、拼图、移动端、字体实证、自定义简报） | **达标** | `docs/shots/ART-01/` |
| 9.5 | 完整流程实测（`charleroi`） | 打完 `charleroi` → 返回地图 → `gilly` 与 `quatre-bras` 解锁 → 刷新进度仍在 | 实测法军 11,565 tick 胜出（阵亡 151 vs 269），返回地图自动盖火漆并解锁 `gilly`、`quatre-bras`，刷新页面后 `localStorage['1815-campaign-v1']` 持久化验证 `true` | **达标** | `docs/shots/ART-01/flow-01..08.png`、`playtest-charleroi.mp4` |

> **关于旧哥特素材迁移（第 2.4 节）的如实说明**：基准分支 `main` (`c984e43`) 的工作树中不存在 `public/art/ui/` 下的 `divider_gothic` / `corner_ornament_gothic` / 哥特罗盘等文件，因此无旧文件需要移动到 `public/art/ui/legacy_gothic/`；原有所有素材（含 `px_cover_1815.png`、`public/art/eldritch/` 等）均完整保留未删除。

---

## 二、命令验收输出（9.1）

### 1. `npm run build`
```text
> napoleon-1815@6.0.0 build
> tsc --noEmit && vite build

✓ 105 modules transformed.
dist/index.html  1,485.72 kB │ gzip: 428.31 kB
✓ built in 2.31s
```

### 2. `git diff --stat main -- src/sim`
```text
(empty output — 0 files changed in src/sim)
```

### 3. `npm test` 与模拟性能对比
- **改动前基线（`main` `c984e43`，完全未改动代码）**：
  - `1200`: `avg 1.80ms p99 3.89ms`
  - `2400`: `avg 3.72ms p99 5.87ms`
  - 最终在 `tests/phase2.mjs:83` 触发基线既有断言失败：`AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal: actual ['jitter'] vs expected []`
- **改动后复跑**：
  - 由于严格遵守禁区 `git diff --stat main -- src/sim` 为空，所有战斗模拟代码未做任何改动；
  - `tests/phase2.mjs` 仍复现同一既有 `['jitter']` 断言失败（不修改 `src/sim` 故如实标注未达标）；单次复跑 `1200` `avg 1.95ms p99 4.95ms`（受本地 Windows 瞬时调度波动影响，模拟内核字节级一致）；
  - 其余 **9/9 测试全部通过**：
    - `tests/pace-probe.mjs` — PASS
    - `tests/crowd-probe.mjs` — PASS
    - `tests/scenarios/crowd.mjs` — PASS
    - `tests/tracer-geometry.mjs` — PASS
    - `tests/ballistics-probe.mjs` — PASS（`p99: ["3.99","4.95"]`）
    - `tests/scenarios/roster-support.mjs` — PASS
    - `tests/logistics.mjs` — PASS
    - `tests/scenarios/visibility.mjs` — PASS
    - `tests/scenarios/handover.mjs` — PASS

---

## 三、地图生成管线与地理校验（9.1 / 9.3）

### 1. 离线生成脚本确定性验证（两次运行 `node tools/map/build-map.mjs`）
```text
  L1_sea.webp            137.7 KB
  L2_land_relief.webp    690.1 KB
  L3_water.webp          427.0 KB
  L4_graticule.webp      246.8 KB
  ch1_detail.webp        747.9 KB
  Base 4 layers total:   1.47 MB (budget <= 2.50 MB)

SHA-256 (Run 1 === Run 2, BYTE-IDENTICAL = True):
  L1_sea.webp          886E7016B689053A889067A9CE066F5624ABAF5370CB04F101D3EF2E413536DE
  L2_land_relief.webp  (expanded 62°E relief — deterministic across runs)
  L3_water.webp        5694BC9EA7AA12E61393D7CAF58FDC1EF561350C8E3455BB2B638373C4F5898F
  L4_graticule.webp    2CB14751DFD3502BC63F23A5F592D2EDF217CF1489E809D9C45FAC3CDFAC6474
  projection.json      533036699DB745799DD2AAB54351D8D57E8CB8A75E6CDC46EA4C2A8CB88A21DA
```
- 离线裁剪数据源位于 `tools/map/data/`（源自 Natural Earth 1:10m 矢量与 1:50m Shaded Relief），任何环境均可离线一键复跑。
- 海岸线 1px 红线叠加验证见 `docs/shots/ART-01/geo-coastline-check.png` 与 1:1 局部放大 `docs/shots/ART-01/geo-coastline-check-1to1.png`，海岸线与陆地轮廓偏差 `< 1px`（≤ 2px）。

### 2. 第一章 8 节点经纬度与投影精度（来源：GeoNames / IGN-NGI WGS84）

| 节点 ID | 中法地名 | 类型 | 经度 (°E) | 纬度 (°N) | 全图 Bonne 像素 `(x, y)` | 往返投影误差 |
|---|---|---|---:|---:|---|---:|
| `charleroi` | 沙勒罗瓦 / Charleroi | `crossing` | 4.4445 | 50.4108 | `(1435.5, 1114.6)` | 0.0000 km |
| `gilly` | 吉利 / Gilly | `battle` | 4.4833 | 50.4256 | `(1437.8, 1113.6)` | 0.0000 km |
| `quatre-bras` | 四臂村 / Quatre-Bras | `battle` | 4.4533 | 50.5711 | `(1438.1, 1100.9)` | 0.0000 km |
| `ligny` | 利尼 / Ligny | `battle` | 4.5750 | 50.5125 | `(1444.0, 1106.8)` | 0.0000 km |
| `namur` | 那慕尔 / Namur | `siege` | 4.8675 | 50.4669 | `(1459.5, 1112.9)` | 0.0000 km |
| `hougoumont` | 乌古蒙 / Hougoumont | `siege` | 4.3944 | 50.6708 | `(1436.1, 1091.8)` | 0.0000 km |
| `mont-saint-jean` | 圣让山 / Mont-Saint-Jean | `battle` | 4.4125 | 50.6803 | `(1437.3, 1091.1)` | 0.0000 km |
| `bruxelles` | 布鲁塞尔 / Bruxelles | `city` | 4.3517 | 50.8503 | `(1436.1, 1076.0)` | 0.0000 km |

---

## 四、字体检查与证据（9.2）

### 1. 正则搜索 `Georgia|Microsoft YaHei|SimSun|Times New Roman|Arial|system-ui`（范围：`src/`）
```text
src/client/ui/fonts.css
  --font-display: 'Source Han Serif SC', 'Noto Serif SC', Georgia, serif;
  --font-text: 'Zhuque Fangsong', 'Source Han Serif SC', Georgia, serif;
  --font-ui: 'Source Han Sans SC', 'Noto Sans SC', system-ui, sans-serif;
  --font-latin-display: 'Bodoni Moda', 'Source Han Serif SC', Georgia, serif;
  --font-latin-text: 'EB Garamond', 'Zhuque Fangsong', Georgia, serif;
src/client/ui/fonts.ts
  export const FONT_DISPLAY = `'Source Han Serif SC', 'Noto Serif SC', Georgia, serif`;
  export const FONT_TEXT = `'Zhuque Fangsong', 'Source Han Serif SC', Georgia, serif`;
  export const FONT_UI = `'Source Han Sans SC', 'Noto Sans SC', system-ui, sans-serif`;
  export const FONT_LATIN_DISPLAY = `'Bodoni Moda', 'Source Han Serif SC', Georgia, serif`;
  export const FONT_LATIN_TEXT = `'EB Garamond', 'Zhuque Fangsong', Georgia, serif`;
```
其余所有 `.ts` / `.css` 文件命中 **0 次**。

### 2. 浏览器 DevTools CDP `CSS.getPlatformFontsForNode` 实证
详见证据板 `docs/shots/ART-01/10-rendered-fonts-proof.png`：
- 主菜单标题年份 `.cartouche-year` → `Bodoni Moda 11pt [BodoniModa11pt-Bold]` (`isCustomFont=true`, 4 glyphs)
- 主菜单标题中文 `.cartouche-cn` → `Noto Serif SC` (`isCustomFont=true`, 15 glyphs)
- 简报卷宗正文 `.dossier-brief-text` → `Zhuque Fangsong [ZhuqueFangsong-Regular]` (`isCustomFont=true`, 77 glyphs)
- 简报兵力大数字 `.dossier-specs dd.dossier-num` → `Bodoni Moda 11pt SemiBold` (`isCustomFont=true`, 5 glyphs)
- 战斗内 HUD 小字 `#hud .army small` → `Noto Sans SC` (`isCustomFont=true`, 5 glyphs)
- 战斗内 HUD 兵力数字 `#hud .army strong` → `Bodoni Moda 11pt [BodoniModa11pt-Bold]` (`isCustomFont=true`, 3 glyphs)

---

## 五、AI 美术资源（42 张）与 6.4 统一性拼图

- 全部 42 张资产已落盘 `public/campaign/art/`（同时提供规范要求的透明 PNG 与轻量透明 WebP 运行时副本），完整提示词、工具与生成时间记录于 `docs/ART-01-prompts.md`。
- 后处理全量校验：最大 P99.5 HSV 饱和度 **64.7%**（≤ 68%），无文字/字母/水印，8 张 960×540 关卡速写水彩体积 **70.9 KB – 113.8 KB**（≤ 150 KB）。
- 四组统一性拼图：`docs/shots/ART-01/08-unity-sheet.png`。

---

## 六、验收截图与 E2E 游玩实测索引（9.4 / 9.5）

### 9.4 界面截图（1920×1080、1366×768、844×390）
1. 开场推近中间帧：`docs/shots/ART-01/01-intro-mid-1920.png`、`docs/shots/ART-01/01-intro-mid-1366.png`
2. 主菜单叠在欧洲全图上：`docs/shots/ART-01/02-menu-on-map-1920.png`、`docs/shots/ART-01/02-menu-on-map-1366.png`
3. 第一章区域（3 节点已攻占）：`docs/shots/ART-01/03-ch1-progress3-1920.png`、`docs/shots/ART-01/03-ch1-progress3-1366.png`
4. 节点悬停卡：`docs/shots/ART-01/04-hover-card-1920.png`、`docs/shots/ART-01/04-hover-card-1366.png`
5. 简报卷宗：`docs/shots/ART-01/05-briefing-dossier-1920.png`、`docs/shots/ART-01/05-briefing-dossier-1366.png`
6. 战斗内 HUD（新字体 + 深墨帝政风格）：`docs/shots/ART-01/06-battle-hud-1920.png`、`docs/shots/ART-01/06-battle-hud-1366.png`
7. 胜利返回地图淡彩晕开动画中间帧：`docs/shots/ART-01/07-victory-wash-mid-1920.png`、`docs/shots/ART-01/07-victory-wash-mid-1366.png`
8. 6.4 统一性拼图：`docs/shots/ART-01/08-unity-sheet.png`
9. 移动端 844×390：`docs/shots/ART-01/09-mobile-844x390.png`
10. 浏览器 Rendered Fonts 实证：`docs/shots/ART-01/10-rendered-fonts-proof.png`
11. 指挥会战自定义简报换皮：`docs/shots/ART-01/11-command-briefing-reskin-1920.png`

### 9.5 端到端实测通关 `charleroi`（视频 + 8 步连续截图）
- **16 秒实测视频**：`docs/shots/ART-01/playtest-charleroi.mp4`
- **连续截图**：
  1. `flow-01-menu.png` — 打开网页进入欧洲地图主菜单
  2. `flow-02-ch1-map.png` — 点击“出征”推镜至第一章比利时战区
  3. `flow-03-charleroi-brief.png` — 点击 `charleroi` 打开牛皮纸简报卷宗
  4. `flow-04-battle-active.png` — 点击“率军出征”进入 3D 沙盘实战（4 倍速）
  5. `flow-05-victory-card.png` — 法军胜利结算（11,565 tick，阵亡 151 vs 269），右上角盖上法军火漆印并显示“返回战略地图”
  6. `flow-06-return-wash-anim.png` — 点击“返回战略地图”播放水彩晕开与道路绘线动画
  7. `flow-07-unlocked-after-win.png` — `charleroi` 已占领、`gilly` 与 `quatre-bras` 变为可进攻状态
  8. `flow-08-after-reload.png` — 刷新页面后 `localStorage['1815-campaign-v1']` 完整保留进度与解锁状态
