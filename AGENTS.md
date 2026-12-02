# 《拿破仑 1815》项目最高协作铁律（Single Source of Truth）

> **所有接入本仓库的 AI 会话、子智能体与人工开发者必须无条件遵守以下铁律：**

## 1. 唯一固定官方项目目录与唯一主线
- **唯一官方主目录**：`D:\Gemini\pixel-medieval-war`
- **唯一官方主线分支**：`main`（已统一至最新线上 GitHub Pages 版本，含 `art/campaign-map` 3D 欧洲战桌战役地图、第一章比利时 8 关、93/93 HD-76 全头动画与 8 幅 1815 油画加载屏；`D:\Gemini\pixel-medieval-war` 主目录必须始终检出 `main`！）
- **严禁在任何旧分支或旧 worktree（如 `pmw-art-campaign-map`、`pmw-r5-*`、`feat/t13-t14`、`task09`）上开新需求！**

## 2. 多会话并行开发的严格同步规范
1. **开工必校验最新版本**：任何新会话开工前，必须先执行：
   ```powershell
   git -C D:\Gemini\pixel-medieval-war branch --show-current
   git -C D:\Gemini\pixel-medieval-war rev-parse --short main
   ```
   确认是以 `D:\Gemini\pixel-medieval-war` 当前最新 `main` 的 HEAD 为起点！如发现自己基于旧 commit（比如旧 worktree 落在了 `main` 后面），**必须先 `git rebase main` 或基于最新 `main` 重建 worktree**，并在交付报告第一行写明基准 `main` commit hash。
2. **验收通过必须回写唯一主目录 `D:\Gemini\pixel-medieval-war`**：
   - 并行开发期间允许临时使用 `..\pmw-<task>` worktree 隔离代码防止互相覆盖；
   - **但一旦某任务验收通过，总指挥/执行者必须在完成合并后立即将最新成果更新回 `D:\Gemini\pixel-medieval-war` 的 `main` 分支工作树（`git merge` / `git pull` / `npm run build` 验证通过），并及时清理已合并的旧 worktree**，确保磁盘上打开 `D:\Gemini\pixel-medieval-war` **永远就是最新可玩版本**！
3. **未合入旁支提醒**：所有正在进行的特性分支（如克苏鲁分支、空间音频分支）在合入前必须先 `rebase` 到最新 `main`，严禁绕过 `main` 各自演化成互不兼容的平行宇宙。
