# 《拿破仑 1815》外部重型素材库归档索引（Asset Archive Index）

> **轻量化防膨胀原则**：主线 Web 包通过 Vite 打包发布（含单文件内联 HTML 与 `npm run package:web` 离线包），因此**严禁将动辄数十/数百 MB 的原始参考图、高清立绘原片、全量音效包或未裁剪 `.glb` 模型库直接塞入 `public/`**。本索引用于清晰登记本地各高价值素材库的位置、体量与用途，供后续按需抽取、转码或扩展开发使用。

---

## 一、CC0 3D 模型 / 战争音效 / 粒子素材库（`assets_collected/`）

- **本地路径**：`D:\Gemini\pixel-medieval-war\assets_collected\`（详细盘点清单见 `assets_collected/INVENTORY.md`）
- **授权**：CC0 1.0 Public Domain（免费可商用）
- **总体体量**（据 `INVENTORY.md` 校验清单）：
  - **784 个** CC0 `.glb` 3D 模型（Houses / Castles / Cannons / Nature）
  - **211 个** 校验通过的 CC0 战争音效 `.ogg/.wav/.mp3`（含 `sfx_artillery_musket/` 目录共 213 个文件）
  - **51 张** Kenney 透明硝烟/火焰/火星粒子 `.png`（含 `smoke_vfx/` 目录共 53 个文件）
  - **17 个** 原始归档包（`_raw_zips/`）
- **分类明细与使用状态**：
  1. `3d_houses/`（369 个文件）：Kenney `fantasy_town`（167 `.glb`）、`castle`（76 `.glb`）、`retro_medieval`（105 `.glb`）。可用于替换或扩充欧洲农庄、风车、石桥、要塞塔楼与城墙。
  2. `3d_cannons/`（126 个文件）：Kenney `pirate_kit`（35 `.glb`，含 `cannon-mobile.glb`、`cannon-ball.glb`、`barrel.glb`）及 OpenGameArt `oga_ship_cannon/`。可用于高精轮式火炮与炮位道具参考。
  3. `3d_nature/`（332 个文件）：Kenney `kenney_nature/`（329 `.glb` 树木、灌木、岩石、营帐）。
  4. `sfx_artillery_musket/`（213 个文件）：`cannon_fire_and_impact/`、`musket_and_gunfire/`、`explosions/`、`drums/`、`impacts_melee_wood_metal/`。**精选标准化转码后的 24 个轻量 `.mp3`（共约 349 KB）已收录至 `public/sfx/`**，其余原始大文件留存外部按需选用。
  5. `smoke_vfx/`（53 个文件）：Kenney `kenney_particles/` 透明粒子序列（`smoke_01~10`、`muzzle_01~05`、`spark_01~07`、`dirt_01~03`），供历史基准对照与火星参考。
  6. `smoke_vfx_online/`（总归档清单见 `assets_collected/smoke_vfx_online/SOURCES_AND_LICENSES.md`）：R5-07B 联网筛选的 **CC0 1.0 / Public Domain** 高质量黑火药 VFX 素材，包含：
     - **Unity Labs Paris Free VFX Flipbooks**（CC0 1.0）：`Cloud01/02/03/04`、`WispySmoke01/02/03`、`DiscSmoke01`、`Explosion00/01/02`、`Explosion01-nofire`、`Flame02/03`、`SmallFlame01`、`FireBall01/03`；
     - **Wikimedia Commons**（Public Domain / CC0）：`Cowpens` 18 世纪燧发枪实拍、`Howitzer_memorial_dedication_ceremony_2019` 滑膛炮实拍、`Muzzle_flash_VFX` / `_2` / `_4` 射流火舌；
     - **OpenGameArt**（CC0 1.0）：`explosion_512_shampuan`、`blender_volumetric_tinyboat`、`firesheet5x5`、`fireball_eff1/2`、`sparkling_fb` 等留档备选库。
     - **主线极简离线合成输出**：由 `scripts/build-vfx-atlases.py` 从上述素材烘焙为 3 张总计仅 **~1.64 MB** 的 WebGL Flipbook 离线图集，放入 `public/art/vfx/`。

---

## 二、克苏鲁 / 哥特二次元高清立绘与敌人素材包（`hq_pack/`）

- **本地路径**：`D:\Gemini\pmw-cthulhu-r6\public\art\hq_pack\`
- **目录与文件统计**（共 88 个文件）：
  - `heroines/`（4 个文件）与 `heroines_styles/`（12 个文件）：英法日系军官美少女多风格高清立绘。
  - `style1_gothic/`（25 个文件）：哥特厚涂风高精立绘与视觉套件，包含 `cutins/`（4 张）、`fullbody/`（10 张全身立绘）、`kv/`（1 张主视觉）、`portraits_bust/`（10 张半身像）。
  - `enemies/`（4 个文件）：修格斯、深潜者等克苏鲁敌人高清原画/参考。
  - `soldiers/`（4 个文件）：兵种高清立绘参考。
  - `death_cg/`（4 个文件）：战败/理智崩溃演出 CG 素材。
  - `heraldry/`（16 个文件）：帝国鹰徽、皇家纹章与深渊印记。
  - `raw/`（19 个文件）：未裁剪高分辨率原始底图。
- **Web 主线收录策略**：主线仅将 12 张轻量像素军官立绘（`96×96` PNG，共 ~560 KB）收录至 `public/art/officers/` 并附 `docs/ANIME_OFFICER_ART_GUIDE.md`；高清原片留在 `hq_pack/` 供后续可选 DLC/过场图按需取用。

---

## 三、15 兵种 288px 高精像素参考与帧动画表（`frameronin_napoleon_pack/`）

- **本地路径**：`D:\Gemini\frameronin_napoleon_pack\`
- **关键内容与用途**：
  - **15 兵种 288px 参考与原生图集**（`hd_refs/`，共 30 张 PNG）：覆盖法军 7 兵种（`fr_line`, `fr_guard`, `fr_cuirassier`, `fr_lancer`, `fr_cannon`, `fr_bannerman`, `fr_napoleon`）与英/联军 8 兵种（`gb_line`, `gb_guard`, `gb_highlander`, `gb_dragoon`, `gb_lancer`, `gb_cannon`, `gb_bannerman`, `gb_wellington`），每个兵种提供 `*_hd_288_ref.png` 与 `*_hd_native.png`。
  - **展示与动画序列**：`napoleon_hd_pixel_roster_15_showcase.png`、`napoleon_hd_pixel_roster_showcase.png`、`fr_line_fire_sheet.png` / `.gif`、`fr_line_march_sheet.png` / `.gif`。
  - **生成脚本与规范**：`bake_hd_pixel_roster.py`、`SPEC_FRAMERONIN_BATCH_TO_GPT.md`。
- **用途**：用于日后升级士兵像素立牌细节、动作帧率或生成新变体兵种图集时作为色彩与比例母版。

---

## 四、主线已正式收录的轻量化静态资源（`public/`）

- `public/art/vfx/`：R5-07B 烘焙的 3 张轻量化 CC0/Public Domain 黑火药 VFX 图集（`smoke_atlas.png` 927,892 B、`explosion_atlas.png` 129,562 B、`muzzle_atlas.png` 663,138 B，合集约 1.64 MB），供 3D 枪炮火焰与体积硝烟系统使用。
- `public/sfx/`：24 个 CC0 标准化 `.mp3` 战争音效（`cannon_fire_01~05`, `cannon_impact_01~04`, `distant_boom_01~02`, `musket_01~04`, `melee_01~03`, `bounce_01`, `hit_01`, `hoof_01~02`, `drum_01~02`），用于 3D 空间声学播放。
- `public/art/officers/`：12 张英法日系二次元像素军官立绘（`britain_*.png` × 6, `france_*.png` × 6），规范见 `docs/ANIME_OFFICER_ART_GUIDE.md`。
- [圣骸立牌清单](../public/art/eldritch/manifest.json) 登记了 `public/art/eldritch/` 下的四张巴洛克透明 PNG。3D 战场按下表读取立牌，UI 以槽位名读取 `public/art/portrait_<槽位>.webp` 油画兵牌。

  | 战场槽位 | 3D 立牌 | 单位 |
  |---|---|---|
  | `silver_guard` | `silver_guard.png` | 帝国祝圣银弹近卫连 |
  | `deep_one_pack` | `rose_proliferator.png` | 圣膏增生兵 |
  | `shoggoth_titan` | `reliquary_colossus.png` | 圣骸轿辇 |
  | `abyssal_tentacle` | `ossuary_tendril.png` | 象牙骨蔷薇荆棘丛 |

- `public/campaign/art/portraits/` 新增 6 张将领立绘。文件以 `commander_` 开头，后缀分别为 `au_01`、`ch_01`、`pr_01`、`pr_02`、`rb_01`、`ru_01`，格式为 WebP。
- `public/art/px_*.png` 新增 6 个战场地标，包括乌古蒙庄园（`hougoumont_chateau`）、拉海圣农庄（`la_haye_sainte`）、哥特式大教堂（`gothic_cathedral`）、指挥大帐（`command_pavilion`）、拒马（`chevaux_de_frise`）和燃烧废墟（`burning_ruin`）。
- `public/art/portrait_*.webp` 现有 32 张。新增的 16 张包括英军近卫与重骑 2 张、英法野战炮与旗鼓仪仗 4 张、轻步兵与英国 74 炮战舰 2 张、上表圣骸单位 4 张，以及规划中的青年近卫、哥萨克轻骑、卡宾枪骑兵和军需辎重车队 4 张。
- [微缩兵牌索引](../public/art/portraits_icon/manifest.json) 收录上述 32 张兵牌及 4 张圣骸立牌的 96×96 RGB WebP。每条记录给出单位名、阵营、尺寸、图标和原图路径。两个路径均相对于游戏入口 `index.html`。
