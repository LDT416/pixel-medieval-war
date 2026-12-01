# ART-01 AI 美术资源提示词与生成记录

- **执行分支**：`art/campaign-map`（基于 `main` `c984e43`）
- **生成日期**：2026-12-01
- **生成工具**：Antigravity `image-generator` 多智能体并行流水线（9 个专职美术子智能体分 6 组并行绘制），经 `postprocess_art.py`（PIL + OpenCV + NumPy）统一抠图、色板校正（HSV P99.5 饱和度 ≤ 68%、消除纯黑/纯白）、无文字检查与尺寸/格式标准化。
- **调色板基线**：纸色 `#EFE4CC` / `#D9C9A6`、墨色 `#3B2A1E` / `#6B5640`、法军蓝 `#4A709C`、联军红 `#A74D44`、赭石 `#B89B5E`、黄铜 `#B99A60`、火漆 `#7E1F1B`、海水淡彩 `#C5CCBE`。

## 通用风格后缀（A–E 组）
```text
early 19th-century French Empire style, hand-engraved copperplate line work in sepia ink #3B2A1E,
delicate hand-applied watercolor wash, neoclassical ornament (laurel, oak leaves, Greek key,
acanthus), aged ivory laid paper #EFE4CC, muted palette (saturation <= 65%): ivory #EFE4CC,
sepia #3B2A1E, imperial blue #4A709C, madder red #A74D44, brass #B99A60, wax red #7E1F1B.
Museum-quality antique print. NO text, NO letters, NO numbers, NO words, NO signature, NO watermark.
```

## A 组：纸张与帝政装饰（10 张）

| 输出文件 | 尺寸 | 提示词摘要 | 生成工具与时间 |
|---|---|---|---|
| `public/campaign/art/paper_laid_tile.webp` | 1024×1024 | Seamless tileable texture of early 19th-century handmade cotton laid paper, fine horizontal laid chain lines, warm aged ivory `#EFE4CC`/`#D9C9A6`, flat top-down lighting, no stains/text. | `image-generator` (Agent A1), 2026-12-01 08:26 |
| `public/campaign/art/paper_foxing_overlay.webp` | 2048×1280 | Antique 1815 map paper aging overlay on warm ivory base, subtle foxing brown speckles, faint damp tea-stain halos near edges, blank center for multiply blending, no text. | `image-generator` (Agent A1), 2026-12-01 08:26 |
| `public/campaign/art/relief_hatch_tile.webp` | 1024×1024 | Seamless tileable fine copperplate engraved hachure terrain shading texture, gently curved cross-hatched sepia ink `#3B2A1E` strokes on aged ivory paper, uniform density, no text. | `image-generator` (Agent A-Patch), 2026-12-01 08:30 |
| `public/campaign/art/cartouche_title.png` | 1200×700 | Ornamental title cartouche for an 1815 French Empire military map: laurel & oak wreath crowned by spread-winged eagle, bottom ribbon scrolls, completely empty blank center for HTML title, symmetric, no text. | `image-generator` (Agent A1), 2026-12-01 08:26 |
| `public/campaign/art/compass_rose_empire.png` | 512×512 | 1810s French military map 16-point compass rose, fine engraved hatching, muted brass & imperial blue accents, small fleur ornament at north, top-down symmetric, no N/S/E/W letters. | `image-generator` (Agent A1), 2026-12-01 08:27 |
| `public/campaign/art/scale_bar_frame.png` | 600×80 | Horizontal 1815 French military map scale bar frame with engraved tick divisions and neoclassical acanthus end flourishes, sepia & muted brass, no numbers or text. | `image-generator` (Agent A2), 2026-12-01 08:26 |
| `public/campaign/art/map_border_9slice.png` | 1024×1024 | Square 1815 Empire cartographic border frame along outer perimeter with Greek key meander in sepia ink & brass, corner rosettes, completely empty center for 9-slice cutout, no text. | `image-generator` (Agent A2), 2026-12-01 08:27 |
| `public/campaign/art/desk_frame_9slice.png` | 2048×2048 | Top-down studio view of dark walnut 1815 command desk edges framing a flat green cutout center; corners hold brass dividers, quill & inkwell, crimson sealing wax, brass candlestick & pins, no text. | `image-generator` (Agent A2), 2026-12-01 08:26 |
| `public/campaign/art/sea_vignette_ship_1.png` | 512×384 | Small 1815 French Empire frigate under full sail, copperplate sepia engraving with delicate ivory & imperial blue wash, engraved wave lines, no text. | `image-generator` (Agent A-Patch), 2026-12-01 08:29 |
| `public/campaign/art/sea_vignette_ship_2.png` | 512×384 | Small 1815 three-masted ship-of-the-line in three-quarter view, copperplate sepia engraving with ivory & warm ochre wash, fine wave ripples, no text. | `image-generator` (Agent A2), 2026-12-01 08:27 |

## B 组：单色深褐墨线节点图标（5 张）

| 输出文件 | 尺寸 | 提示词摘要 | 生成工具与时间 |
|---|---|---|---|
| `public/campaign/art/node_battle.png` | 256×256 | Two crossed Napoleonic cavalry sabers, single-color sepia ink `#3B2A1E` copperplate engraving on pure white, readable at small size, no text. | `image-generator` (Agent B), 2026-12-01 08:26 |
| `public/campaign/art/node_siege.png` | 256×256 | Plan-view symbol of a 5-bastion Vauban star fortress with ravelins and moat outline, single-color sepia ink `#3B2A1E` engraving on pure white, no text. | `image-generator` (Agent B), 2026-12-01 08:26 |
| `public/campaign/art/node_city.png` | 256×256 | Plan-view walled 19th-century European city with polygonal ramparts, church spire & rooftops, single-color sepia ink `#3B2A1E` engraving, no text. | `image-generator` (Agent B), 2026-12-01 08:26 |
| `public/campaign/art/node_crossing.png` | 256×256 | Three-arch stone bridge spanning engraved parallel river ripples, single-color sepia ink `#3B2A1E` engraving, no text. | `image-generator` (Agent B), 2026-12-01 08:26 |
| `public/campaign/art/node_capital.png` | 256×256 | Star-ring radial capital city plan encircled by neoclassical laurel wreath halo, single-color sepia ink `#3B2A1E` engraving, no text. | `image-generator` (Agent B), 2026-12-01 08:26 |

## C 组：状态反馈、火漆与笔触（5 张）

| 输出文件 | 尺寸 | 提示词摘要 | 生成工具与时间 |
|---|---|---|---|
| `public/campaign/art/seal_fr.png` | 256×256 | Top-down antique red sealing wax stamp (`#7E1F1B`) with melted rim, embossed French Empire spread-winged eagle on thunderbolt inside laurel wreath, no letters/text. | `image-generator` (Agent C), 2026-12-01 08:26 |
| `public/campaign/art/seal_coalition.png` | 256×256 | Top-down antique crimson-madder sealing wax stamp with melted rim, embossed heraldic British lion and royal crown emblem, no letters/text. | `image-generator` (Agent C), 2026-12-01 08:26 |
| `public/campaign/art/seal_battle_start.png` | 256×256 | Top-down antique dark crimson sealing wax stamp embossed with crossed cavalry sabers and oak leaves, no text/words. | `image-generator` (Agent C), 2026-12-01 08:26 |
| `public/campaign/art/wash_reveal_mask.png` | 1024×1024 | High-contrast grayscale organic watercolor ink bloom blotch spreading outward from center with wet-on-wet fibrous bleeding tendrils, no text. | `image-generator` (Agent C), 2026-12-01 08:27 |
| `public/campaign/art/brush_arrow_tile.png` | 512×128 | Horizontal hand-painted calligraphy ink/watercolor dry-brush marching arrow pointing right in dark sepia-indigo ink on pure white, no text. | `image-generator` (Agent C), 2026-12-01 08:27 |

## D 组：锡兵兵棋棋子（8 张）

通用后缀：`realistic museum tabletop miniature photography, finely hand-painted pewter/tin wargame miniature mounted on a round engraved tarnished brass base, three-quarter top-down view (~45 deg), soft warm tabletop light, muted antique palette (saturation <= 65%), isolated on pure white, NO text.`

| 输出文件 | 尺寸 | 主体描述 | 生成工具与时间 |
|---|---|---|---|
| `public/campaign/art/token_fr_infantry.png` | 256×256 | French 1815 line infantry column (blue coats, off-white crossbelts, shakos, muskets, small tricolor eagle standard). | `image-generator` (Agent D1), 2026-12-01 08:27 |
| `public/campaign/art/token_fr_cavalry.png` | 256×256 | French 1815 Imperial Cuirassier charging on bay warhorse, steel cuirass, horsehair helmet, raised saber. | `image-generator` (Agent D1), 2026-12-01 08:27 |
| `public/campaign/art/token_fr_artillery.png` | 256×256 | French 1815 Gribeauval 12-pounder bronze cannon on olive-drab spoked carriage with two blue-coated gunners. | `image-generator` (Agent D1), 2026-12-01 08:27 |
| `public/campaign/art/token_fr_hq.png` | 256×256 | French 1815 headquarters officer in bicorne and blue greatcoat on white-grey horse beside eagle bearer. | `image-generator` (Agent D1), 2026-12-01 08:27 |
| `public/campaign/art/token_gb_infantry.png` | 256×256 | British 1815 redcoat line infantry formation (madder red coats, off-white crossbelts, stovepipe shakos, Union banner). | `image-generator` (Agent D2), 2026-12-01 08:27 |
| `public/campaign/art/token_gb_cavalry.png` | 256×256 | British 1815 Royal Scots Greys heavy dragoon on dappled grey horse, dark bearskin cap, madder red coat, drawn saber. | `image-generator` (Agent D2), 2026-12-01 08:27 |
| `public/campaign/art/token_gb_artillery.png` | 256×256 | British 1815 Royal Artillery 9-pounder bronze gun on pale blue-grey carriage with two dark-blue coated gunners. | `image-generator` (Agent D2), 2026-12-01 08:27 |
| `public/campaign/art/token_gb_hq.png` | 256×256 | British 1815 Field Marshal on chestnut charger in dark navy coat & feathered bicorne with spyglass and aide-de-camp. | `image-generator` (Agent D2), 2026-12-01 08:28 |

## E 组：简报卷宗与第一章随军速写水彩（10 张）

| 输出文件 | 尺寸 | 主体描述 | 生成工具与时间 |
|---|---|---|---|
| `public/campaign/art/dossier_folder_9slice.png` | 1024×1024 | Vintage 1815 kraft/ochre leather-trimmed military dossier folder border with brass eyelets & dark red tie ribbon, blank interior, no text. | `image-generator` (Agent E1), 2026-12-01 08:27 |
| `public/campaign/art/dossier_sheet_9slice.png` | 1024×1024 | Antique 1815 deckled ivory cotton dispatch sheet with double-ruled sepia neoclassical border & tiny corner fleurons, blank interior, no text. | `image-generator` (Agent E1), 2026-12-01 08:27 |
| `public/campaign/art/vignettes/ch1_charleroi.webp` | 960×540 | War artist ink & watercolor sketch: French infantry columns storming the stone arch bridge over the Sambre at Charleroi in morning mist & musket smoke. | `image-generator` (Agent E1), 2026-12-01 08:27 |
| `public/campaign/art/vignettes/ch1_gilly.webp` | 960×540 | War artist ink & watercolor sketch: French dragoons & infantry advancing up wooded Belgian hillsides near Gilly abbey against retreating skirmishers. | `image-generator` (Agent E1), 2026-12-01 08:27 |
| `public/campaign/art/vignettes/ch1_quatre-bras.webp` | 960×540 | War artist ink & watercolor sketch: Quatre-Bras crossroads stone farmhouse in summer rain, wind-swept rye fields, advancing French columns & redcoat squares. | `image-generator` (Agent E1), 2026-12-01 08:28 |
| `public/campaign/art/vignettes/ch1_ligny.webp` | 960×540 | War artist ink & watercolor sketch: ridge stone windmill overlooking burning Ligny cottages & walled lanes under twilight storm clouds. | `image-generator` (Agent E1), 2026-12-01 08:28 |
| `public/campaign/art/vignettes/ch1_namur.webp` | 960×540 | War artist ink & watercolor sketch: Vauban stone citadel of Namur above the Sambre–Meuse confluence, cannon smoke from bastions & French troops on causeway. | `image-generator` (Agent E2), 2026-12-01 08:28 |
| `public/campaign/art/vignettes/ch1_hougoumont.webp` | 960×540 | War artist ink & watercolor sketch: walled whitewashed chateau & orchard of Hougoumont, dark smoke from burning barn as bluecoats press the south gate. | `image-generator` (Agent E2), 2026-12-01 08:27 |
| `public/campaign/art/vignettes/ch1_mont-saint-jean.webp` | 960×540 | War artist ink & watercolor sketch: panoramic muddy ridge of Mont-Saint-Jean, distant redcoat squares in cannon smoke as French cuirassiers charge uphill. | `image-generator` (Agent E2), 2026-12-01 08:27 |
| `public/campaign/art/vignettes/ch1_bruxelles.webp` | 960×540 | War artist ink & watercolor sketch: triumphal entry into historic Brussels Grand-Place cobblestone avenue with muted tricolor standards under golden-ivory clouds. | `image-generator` (Agent E2), 2026-12-01 08:27 |

## F 组：简报用日系厚涂指挥官半身立绘（4 张）

遵守 `docs/ANIME_OFFICER_ART_GUIDE.md` 角色外观规范，改为**手绘厚涂日系半身像（非像素）**，低饱和古旧 1815 色域（≤ 68%），无文字/无边框，净底抠图透明 WebP。

| 输出文件 | 尺寸 | 角色设定 | 生成工具与时间 |
|---|---|---|---|
| `public/campaign/art/portraits/commander_fr_01.webp` | 768×1024 | 法兰西帝国线列指挥官：银白长直发侧束淡蓝丝带、镶金双角帽三色帽徽、褪色普鲁士蓝双排金扣礼服、白色领巾、蓝瞳。 | `image-generator` (Agent F), 2026-12-01 08:27 |
| `public/campaign/art/portraits/commander_fr_02.webp` | 768×1024 | 法兰西老近卫掷弹元帅：酒红长卷发、高黑熊皮帽金鹰徽红羽饰、深蓝鎏金流苏大衣配绯红丝绒披风、金瞳。 | `image-generator` (Agent F), 2026-12-01 08:27 |
| `public/campaign/art/portraits/commander_gb_01.webp` | 768×1024 | 反法同盟红衫线列将官：亚麻金发微卷、金穗双角帽白红羽饰、茜草绯红礼服象牙白翻领与金扣、碧瞳。 | `image-generator` (Agent F), 2026-12-01 08:27 |
| `public/campaign/art/portraits/commander_gb_02.webp` | 768×1024 | 大不列颠近卫指挥官：银灰长发、黑熊皮帽金链皇家徽章、深绯红绣金礼服大衣配象牙白披肩领、紫瞳。 | `image-generator` (Agent F), 2026-12-01 08:28 |
