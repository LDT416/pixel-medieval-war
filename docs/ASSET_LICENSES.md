# 新增素材来源

| 文件或效果 | 作者与来源 | 授权 | 用途 |
|---|---|---|---|
| public/models/battlefield.glb | 本项目原创，生成源码 tools/bake-scenery.mjs | CC0 1.0 | 石墙农庄、三种树冠、树干、灌木和岩石 |
| public/sfx/cannon_*.mp3, distant_boom_*.mp3, musket_*.mp3, drum_*.mp3 | OpenGameArt.org 社区作者（Thimras / NenadSimic / 25 CC0 Bangs / 52 CC0 Drums / Firearm SFX）经 ffmpeg 标准化转码 | CC0 1.0 | 重炮开火、炮弹命中、远景闷雷、滑膛枪排枪齐射、军鼓采样 |
| public/sfx/melee_*.mp3, bounce_01.mp3, hit_01.mp3, hoof_*.mp3 | Kenney Impact Sounds（kenney.nl/assets/impact-sounds）经 ffmpeg 标准化转码 | CC0 1.0 | 近景白刃刺刀格挡、弹跳落地、命中反馈与草地马蹄声 |
| public/art/vfx/smoke_atlas.png, explosion_atlas.png | Unity Labs Paris Free VFX Flipbooks（Thomas Iché，`Cloud01` / `Cloud02` / `WispySmoke02` / `Explosion01-nofire` / `Explosion00` / `Explosion02`），经 `scripts/build-vfx-atlases.py` 重采样 | CC0 1.0 | 3D 步兵/火炮厚重翻滚黑火药硝烟、久留慢淡飘散烟带、榴弹爆炸火球与炭灰蘑菇烟冠 |
| public/art/vfx/muzzle_atlas.png | Wikimedia Commons（Cowpens 燧发枪实拍、Howitzer_memorial 滑膛炮实拍、`Muzzle_flash_VFX` / `_2`）融合 Unity Labs Paris（`Flame03` / `FireBall01`）与 Kenney（`spark_01`），经 `scripts/build-vfx-atlases.py` 清洗合成 | Public Domain / CC0 1.0 | 步兵枪口焰与野战重炮炮口焰 `8×2` 动态两帧序列 |
| 新增制服、动画和粒子效果 | 本项目原创，见 spriteBaker.ts、spriteAtlas.ts 与渲染模块 | 随项目源代码分发 | 角色外观、逐帧动作、硝烟和泥土 |
| public/fonts/source-han-serif-sc/ | Google / Adobe Noto Serif SC (Source Han Serif SC, `@fontsource/noto-serif-sc`, 600/900 unicode-range woff2 分片) | SIL OFL 1.1（附目录内 `LICENSE`） | 中文主标题、地名、按钮主文字（`--font-display`） |
| public/fonts/zhuque-fangsong/ | 璇玑造字 TrionesType 朱雀仿宋 v0.212（`github.com/TrionesType/zhuque`，经 `fontTools` 按 GB2312 一级字+全游戏文本分片为 woff2） | SIL OFL 1.1（附目录内 `LICENSE`） | 战役简报、军令状、战报正文（`--font-text`） |
| public/fonts/source-han-sans-sc/ | Google / Adobe Noto Sans SC (Source Han Sans SC, `@fontsource/noto-sans-sc`, 500 unicode-range woff2 分片) | SIL OFL 1.1（附目录内 `LICENSE`） | ≤13px HUD 小字、数值与状态标签（`--font-ui`） |
| public/fonts/bodoni-moda/ | Indestructible Type Bodoni Moda (`@fontsource/bodoni-moda`, 400/600/700 Normal & Italic) | SIL OFL 1.1（附目录内 `LICENSE`） | 西文标题、大数字、海名河名斜体（`--font-latin-display`） |
| public/fonts/eb-garamond/ | Georg Duffner & Octavio Pardo EB Garamond (`@fontsource/eb-garamond`, 400/500/600 Normal & Italic) | SIL OFL 1.1（附目录内 `LICENSE`） | 西文小字、地图小地名、等宽数字（`--font-latin-text`） |
| public/campaign/map/*.webp | 基于 Natural Earth 1:10m 矢量（coastline, land, rivers_lake_centerlines, lakes）与 Natural Earth 1:50m Shaded Relief (`GRAY_50M_SR_OB`)，经 `d3-geo` / `d3-geo-projection` (ISC) Bonne 投影脚本 `tools/map/build-map.mjs` 渲染 | Public Domain（Natural Earth） / ISC（d3-geo） | 1815 欧洲铜版战略地图基础图层与第一章细节图 |
| public/campaign/borders_1815.geojson | 参照美国国会图书馆公有领域历史地图 *Europe in 1815 (after the Congress of Vienna)* 与 *Atlas of European History* 手工简化描摹（≤40 个多边形） | Public Domain（历史事实与公有领域底图） | 1815 年欧洲列强政区边界与动态水彩淡彩层 |
| public/campaign/art/** | 本项目 ART-01 专项 AI 生成与后处理素材，提示词、生成时间与工具详见 `docs/ART-01-prompts.md` | 随项目源代码分发 | 战略地图桌框、帝政装饰、节点图标、火漆、锡兵棋子、简报卷宗、关卡速写水彩与指挥官半身立绘 |

## W5 离线角色图集

两军制服、马匹、炮组、旗鼓与动作均由本项目原创。几何与调色板来自 `tools/soldier-model.mjs`，用 `node tools/bake-soldiers.mjs` 生成 `public/art/soldiers/regiments.png` 和帧表。素材随项目代码分发。每个阵营使用 32 色调色板。
