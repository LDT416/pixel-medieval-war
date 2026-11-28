# 《拿破仑 1815》架构扩展窗口手册（R5-01 Architecture Windows）

> 本项目网页版定位为 **战争效果测试场 + 跨引擎原型母体**。  
> R5-01 在不破坏现有 1815 拿破仑陆战数值的前提下，预留了 **黑火药 vs 克苏鲁、攻城战、海战、Godot 4 跨引擎导出、一键离线打包分发** 五大架构窗口。

---

## 总览：分层架构与扩展窗口流向

```mermaid
flowchart LR
  subgraph Data["纯数据资产层 (src/sim/data)"]
    CAT["catalog.json\n1815核心表 + experimentalWindows"]
    LDR["catalogLoader.ts\nWorldRegistry & 校验器"]
  end

  subgraph Sim["纯确定性模拟层 (src/sim/ 零DOM/随机/时钟)"]
    SCH["schema/worldWindows.ts\n克苏鲁/攻城/海战契约"]
    AT["arenaTypes.ts\n可选扩展字段"]
    WLD["SimWorld / combat / projectiles"]
    EXP["exportEnginePack.ts\n跨引擎数据包 + 回放基准"]
  end

  subgraph Bridge["客户端桥接与渲染层 (src/client)"]
    CB["command/commandBridge.ts\nR5-04 ↔ R5-05 事件契约"]
    R3D["renderer3d/\n烟雾风场 / 光照天象 / 多尺码缩放"]
  end

  subgraph Delivery["跨引擎与分发交付层"]
    GD["export/napoleon-engine-pack.json\n→ D:\\Gemini\\napoleon-1815-godot"]
    WEB["release/napoleon-1815-web.zip\n→ 离线试玩 / Tauri / Electron"]
  end

  CAT --> LDR --> SCH --> AT --> WLD
  WLD --> EXP --> GD
  WLD --> CB --> R3D --> WEB
```

---

## 一、5 分钟新增一个「克苏鲁怪物兵种」或「旧日支配者 Boss」

架构核心契约位于 [`src/sim/schema/worldWindows.ts`](../src/sim/schema/worldWindows.ts)，默认示例槽位已内置在 [`src/sim/data/catalog.json`](../src/sim/data/catalog.json) 的 `experimentalWindows` 中（`deep_one_pack`、`shoggoth_titan`）。

### 步骤 1：注册阵营与兵种（数据驱动，零硬编码）
在 `src/sim/data/catalog.json`（或运行时调用 `WorldRegistry.registerUnit()`）中追加一条 `CatalogUnitSpec`：

```json
{
  "id": "star_spawn_boss",
  "baseKind": "field_cannon",
  "variant": null,
  "name": "拉莱耶星之眷族",
  "shortName": "星眷",
  "factionIds": ["cthulhu_cult", "deep_ones"],
  "role": "eldritch_titan",
  "theatre": "land",
  "hp": 6500,
  "morale": 100,
  "speed": 60,
  "value": 50,
  "capacity": 1,
  "ammoPerSoldier": 999,
  "goldCost": 750,
  "weapons": ["eldritch_gaze", "shoggoth_acid_wave"],
  "allowedFormations": ["wedge", "column"],
  "formationChangeTicks": 20,
  "squareTicks": 0,
  "portraitKey": "portrait_star_spawn",
  "entityScale": {
    "scaleTier": "titan",
    "footprintRadius": 48,
    "renderScale": 4.0,
    "fearAuraRadius": 480,
    "fearDps": 18,
    "horrorResist": 1
  },
  "sanity": {
    "maxSanity": 999,
    "horrorResist": 1,
    "sanityLinkedToMorale": false,
    "fearAuraRadius": 480,
    "fearDps": 18
  },
  "damageResistances": {
    "kinetic": 0.7,
    "silver_blessed": -0.65,
    "fire": -0.35
  }
}
```

### 步骤 2：接入模拟结算挂点（`src/sim/`）

| 能力维度 | 数据契约字段 | 模拟层接入点 |
|---|---|---|
| 多阵营心理模型 | `FactionSpec.psychologyModel` (`'morale' \| 'sanity_immune' \| 'hive_mind'`) | `src/sim/combat.ts` 的 `shake()`：当阵营为 `sanity_immune` 时免疫常规溃逃 |
| 恐惧光环与理智侵蚀 | `EntityScaleSpec.fearAuraRadius` / `fearDps`、`Company.sanity` / `sanityProfile` | `SimWorld.step()` 中按 `SpatialHash` 遍历半径内敌方人类连队，按 `fearDps * (1 - horrorResist)` 扣减 `sanity` 并联动 `morale` |
| 多尺码物理碰撞 | `EntityScaleSpec.scaleTier` / `footprintRadius`、`Soldier.scaleTier` | `src/sim/projectiles.ts` 的 `bodyRadius()` 与 `src/sim/crowd.ts`：读取实体 `footprintRadius`（单兵 `4.5`，巨兽 `40+`） |
| 8 通道伤害抗性 | `DamageChannel`（`silver_blessed`、`eldritch_psychic`、`acid` 等） | `src/sim/combat.ts` 的 `damage()`：查 `damageResistances[channel]` 结算祝圣银弹克制与普通铅弹减伤 |

### 步骤 3：接入渲染与异界天象挂点（`src/client/renderer3d/`）
- **体型缩放**：士兵/怪兽 InstancedMesh 按 `entityScale.renderScale` 乘算实例矩阵缩放；
- **异界天象预设**：在 `lightingPresets.ts` 与 `postFx.ts` 中读取 `AtmospherePresetSpec`（已预留 `eldritch_eclipse` 与 `abyssal_fog` 及 `sanityDistortion` 畸变强度）。

---

## 二、攻城战（Siege）与海战（Naval）接入点指南

### 2.1 攻城战窗口（`theatre: 'siege'`）

| 子系统 | 预留接口 | 接入文件位置与行为 |
|---|---|---|
| 可破坏工事实体 | `DestructibleStructure`（`id`, `kind`, `hp/maxHp`, `armor`, `breached`, `breachable`, `elevationBonus`, `wallNormal`） | 挂载在 `SimWorld.structures` 与 `Layout.structures`（见 `src/sim/arenaTypes.ts` 声明合并），模板见 `catalog.json -> experimentalWindows.structures`（`vauban_bastion`, `stone_fort_gate`） |
| 曲射与破墙伤害 | `CatalogWeaponSpec.arcMode: 'mortar'`、`siegeDamage`、`Round.arcMode` / `Round.siegeDamage` | `src/sim/combat.ts` 的 `gunFire()` 与 `resolveRounds()`：高抛臼炮越过城墙，直瞄重炮按 `siegeDamage - structure.armor` 削减墙体 `hp` |
| 缺口动态通行 | `DestructibleStructure.breached` & `breachable` | `src/sim/crowd.ts` / `src/sim/marchRoutes.ts`：当 `hp <= 0` 时置 `breached = true`、`breachState = 'breached'`，实时刷新通行网格，步兵可涌入缺口 |
| 城墙射程与防御加成 | `DestructibleStructure.elevationBonus` | `src/sim/combat.ts` 与 `src/sim/boardSight.ts`：驻守城垣的单位获得射程/视野与掩体减伤加成 |

### 2.2 海战窗口（`theatre: 'naval'`）

| 子系统 | 预留接口 | 接入文件位置与行为 |
|---|---|---|
| 战区模式与风场 | `TheatreMode = 'naval'`、`EnvironmentWind`（`dirX`, `dirY`, `speed`, `gustiness`） | 挂载在 `SimWorld.theatre` 与 `SimWorld.wind`。**本轮 R5-03 立即用 `wind` 驱动浓重硝烟飘散**；未来海战直接按舰艏朝向与风向夹角计算帆船航速（乘 `windEfficiency`） |
| 舰船船体与多向炮位 | `NavalHullSpec`（`shipClass`, `length`, `beam`, `turnRate`, `windEfficiency`, `broadsidePorts`, `surface: 'water'`） | 挂载在 `Company.navalHull`；`broadsidePorts` 支持 `port`（左舷）/ `starboard`（右舷）/ `bow`（舰艏）/ `stern`（舰艉）独立射界 `arcDeg` 与炮门数 `guns` |
| 水面命中与水柱演出 | `BattleEvent.surface: 'ground' \| 'water'`、`CatalogWeaponSpec.surfaceImpact` | `src/client/renderer3d/` 粒子系统根据 `event.surface === 'water'` 切换为白色水柱与浪花贴图，替代地面泥土飞溅 |

---

## 三、如何用 `npm run export:engine` 将数据导入 Godot 4

本仓库提供一键跨引擎数据包导出命令，目标对接工程为 `D:\Gemini\napoleon-1815-godot`（Godot 4.7.2）。

### 3.1 导出命令与自检
```powershell
npm run export:engine
```
执行后会在 `export/napoleon-engine-pack.json` 生成带 `schemaVersion: "1.0.0"` 的完整数据包，并自动运行 JSON Schema 自检与确定性回放基准校验，内含：
- `coordinateConvention`：Web 2D `(x, y)` 像素坐标到 Godot 4 3D `(X, Y_up, Z)` 的换算约定（`16 px = 1 m`，`+X` 朝东，`Z = simY / 16`）；
- `factions` / `units` / `weapons` / `formations` / `weathers` / `atmospherePresets` / `scenarios`：全部 1815 核心数值表；
- `experimentalWindows`：克苏鲁 / 攻城 / 海战 Schema 模板；
- `replayBenchmark`：经过双重重放校验通过的 `seed + scenario + commandLog + checkpoints + finalStateHash`。

### 3.2 在 Godot 4（GDScript）中加载示例
将 `export/napoleon-engine-pack.json` 复制到 `D:\Gemini\napoleon-1815-godot\data\napoleon-engine-pack.json` 后：

```gdscript
# res://scripts/data/engine_pack_loader.gd
class_name EnginePackLoader
extends RefCounted

const PACK_PATH := "res://data/napoleon-engine-pack.json"

static func load_pack() -> Dictionary:
    var raw := FileAccess.get_file_as_string(PACK_PATH)
    var parsed: Variant = JSON.parse_string(raw)
    assert(parsed is Dictionary and parsed.get("schemaVersion") == "1.0.0", "Invalid engine pack schema")
    return parsed

static func sim_to_godot_pos(sim_x: float, sim_y: float, px_per_meter: float = 16.0) -> Vector3:
    return Vector3(sim_x / px_per_meter, 0.0, sim_y / px_per_meter)
```

### 3.3 跨引擎逻辑对齐测试
在 Godot 4 中读取 `pack["replayBenchmark"]` 的 `seed`、`scenario` 与 `commandLog`，在 30 TPS 固定物理帧中按 tick 回放全部命令，并在每个 `checkpoint["tick"]` 对比双方存活人数、伤亡与平均士气，即可验证逻辑移植零偏差。

---

## 四、一键离线打包与桌面壳封装路径

### 4.1 一键产出网页版离线试玩包
```powershell
npm run package:web
```
该命令依次执行 `tsc --noEmit`、`vite build`（入口 JS/CSS 全量内联、相对路径 `./art/` 规范化）与 `scripts/package-web.mjs`，自动产出：
- **`release/napoleon-1815-web/`**：
  - `index.html`：单页构建物（内联入口脚本与样式，全部静态立绘与封面通过 `./art/` 相对引用）
  - `art/` 与 `models/`：全套像素立绘、封面图、士兵精灵图集、血肉贴图与 3D 地形模型
  - `serve.mjs`：零第三方依赖的 Node.js 本地静态预览服务
  - `启动试玩.bat`：Windows 双击启动器（优先 Node，自动降级 Python，无需安装 `node_modules`）
  - `manifest.json`：全文件列表、字节数与 `SHA-256` 校验哈希
- **`release/napoleon-1815-web.zip`**：标准 UTF-8 ZIP 分发包，可直接发给外部试玩。

### 4.2 未来接入桌面壳（Tauri / Electron）的 3 步路径

**方案 A：Tauri 2（推荐，安装包 < 15 MB，直接复用 `dist/`）**
1. 初始化壳工程：`npx @tauri-apps/cli init`（将 `frontendDist` 指向 `../dist`，`beforeBuildCommand` 设为 `npm run build`）；
2. 配置窗口尺寸与离线资源权限：在 `src-tauri/tauri.conf.json` 设置 `title: "拿破仑 1815"`、`width: 1600`、`height: 900`；
3. 构建原生桌面程序：`npx @tauri-apps/cli build`（直接产出 Windows `.exe` / `.msi`）。

**方案 B：Electron（零 Rust 工具链，适合快速内嵌本地文件 API）**
1. 安装壳依赖并创建 `electron/main.cjs`：`BrowserWindow` 加载 `release/napoleon-1815-web/index.html`（或内嵌 `serve.mjs` 本地回环服务避免 `file://` CORS）；
2. 在 `package.json` 指向 `"main": "electron/main.cjs"`；
3. 使用 `electron-builder` 打包 `release/napoleon-1815-web/` 目录产出免安装绿色版 `.exe`。

---

## 五、R5-04 与 R5-05 跨会话操控桥接契约

`src/client/command/commandBridge.ts` 正式定义了 `CommandSelectionState`、`SandboxPlacementTool` 与 `CommandBridge`：
- **R5-04** 实现 `CommandBridge`（维护 3D 拾取、框选、右键拖线、编队热键与 3D 贴地覆盖层），在状态变更时通知 `onStateChange`，并在 `sandboxEditing === true` 时将战场点击通过 `onSandboxGroundAction` 转发给沙盒编辑器；
- **R5-05** 仅消费 `CommandSelectionState` 并调用 `setHoveredKey` / `selectKeys` / `focusUnit` / `executeAction` / `setSandboxTool`，杜绝 DOM 与 Canvas 事件互殴。
