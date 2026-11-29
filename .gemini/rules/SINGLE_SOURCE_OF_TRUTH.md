---
trigger: always_on
---
# 唯一固定项目目录与最新版本同步铁律

1. 本项目唯一固定官方目录为 `D:\Gemini\pixel-medieval-war`，唯一主线分支为 `main`，且该目录必须始终检出最新 `main`。
2. 任何新会话开工前必须校验 `git -C D:\Gemini\pixel-medieval-war rev-parse --short main`，强制基于最新 `main` 开展工作，严禁基于旧分支（`feat/t13-t14` / `r4-controls` 等）或落后于 `main` 的旧 worktree 修改。
3. 任何功能验收通过后，必须合并回 `D:\Gemini\pixel-medieval-war` 的 `main` 并更新主目录工作树（确保 `D:\Gemini\pixel-medieval-war` 永远保持最新可玩版本），及时清理已合并的临时 worktree。
