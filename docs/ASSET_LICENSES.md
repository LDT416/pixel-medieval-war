# 新增素材来源

| 文件或效果 | 作者与来源 | 授权 | 用途 |
|---|---|---|---|
| public/models/battlefield.glb | 本项目原创，生成源码 tools/bake-scenery.mjs | CC0 1.0 | 石墙农庄、三种树冠、树干、灌木和岩石 |
| public/sfx/cannon_*.mp3, distant_boom_*.mp3, musket_*.mp3, drum_*.mp3 | OpenGameArt.org 社区作者（Thimras / NenadSimic / 25 CC0 Bangs / 52 CC0 Drums / Firearm SFX）经 ffmpeg 标准化转码 | CC0 1.0 | 重炮开火、炮弹命中、远景闷雷、滑膛枪排枪齐射、军鼓采样 |
| public/sfx/melee_*.mp3, bounce_01.mp3, hit_01.mp3, hoof_*.mp3 | Kenney Impact Sounds（kenney.nl/assets/impact-sounds）经 ffmpeg 标准化转码 | CC0 1.0 | 近景白刃刺刀格挡、弹跳落地、命中反馈与草地马蹄声 |
| public/art/vfx/smoke_atlas.png, explosion_atlas.png | Unity Labs Paris Free VFX Flipbooks（Thomas Iché，`Cloud01` / `Cloud02` / `WispySmoke02` / `Explosion01-nofire` / `Explosion00` / `Explosion02`），经 `scripts/build-vfx-atlases.py` 重采样 | CC0 1.0 | 3D 步兵/火炮厚重翻滚黑火药硝烟、久留慢淡飘散烟带、榴弹爆炸火球与炭灰蘑菇烟冠 |
| public/art/vfx/muzzle_atlas.png | Wikimedia Commons（Cowpens 燧发枪实拍、Howitzer_memorial 滑膛炮实拍、`Muzzle_flash_VFX` / `_2`）融合 Unity Labs Paris（`Flame03` / `FireBall01`）与 Kenney（`spark_01`），经 `scripts/build-vfx-atlases.py` 清洗合成 | Public Domain / CC0 1.0 | 步兵枪口焰与野战重炮炮口焰 `8×2` 动态两帧序列 |
| 新增制服、动画和粒子效果 | 本项目原创，见 spriteBaker.ts、spriteAtlas.ts 与渲染模块 | 随项目源代码分发 | 角色外观、逐帧动作、硝烟和泥土 |

## W5 离线角色图集

两军制服、马匹、炮组、旗鼓与动作均由本项目原创。几何与调色板来自 `tools/soldier-model.mjs`，用 `node tools/bake-soldiers.mjs` 生成 `public/art/soldiers/regiments.png` 和帧表。素材随项目代码分发。每个阵营使用 32 色调色板。
