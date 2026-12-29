# Git 规范

- 提交信息使用**中文**
- 格式：`<type>(<scope>): <描述>`
- type：feat / fix / refactor / docs / test / chore / style / perf
- 禁止 `git reset --hard`、`git push --force`、`git rebase`、`git branch -D`、`git checkout -- .`
- 撤销用 `git revert`
- **复杂改动默认自动提交**（任务收尾时主动 `git commit`，不要等用户催；不要默认 `git push`）
  - 触发：多文件/跨模块、OpenSpec 变更、主路径功能与修复、重构、DB/API/调度/Bot/Agent 行为变更、影响可复现性的配置
  - 粒度：按可独立回滚的逻辑块提交；长任务中途可阶段提交，避免全部堆在工作区
  - 信息：遵循上述中文 conventional 格式，写清「为什么」
- **简单改动可以不提交**：纯文案/样式微调、本地调试日志、单处小修（约 < 20 行、单文件）且用户未要求落库时，完成即可
- 用户明确说「不要提交 / 先别 commit」时以用户为准；用户要求提交时立即提交

# 本地类型检查约定

- 只使用项目脚本做类型检查：`pnpm tc:node`、`pnpm tc:web`、`pnpm tc:cli` 或 `pnpm check:changed`；禁止裸跑 `tsc`、`tsc -b`、`npx tsc`、`node_modules/.bin/tsc`、`pnpm exec tsc`。
- 一次只跑一个 project，不同时运行 node + web；改 `src/renderer` 用 `pnpm tc:web`，改 `src/main` 用 `pnpm tc:node`，改 `src/cli` 用 `pnpm tc:cli`，改 `src/shared` 才按需跑多个。
- 默认使用 runner 的 Bun compiler；内存紧张时加 `--bun-threads=2 --bun-concurrency=1`，必要时降到 1/1。
- 不要设置 `ORCA_TYPECHECK_HOST_COORDINATION=0`；让 typecheck 通过 host memory lease 排队。

# Never steal focus

- Run tests and agent-launched apps with `ORCA_BACKGROUND_LAUNCH=1`. Never show, focus or activate windows on the user's desktop; use CDP screenshots of hidden renderers.

# Checks

CI runs everything on every push, and this machine is shared with other agents. Local checks only catch what you'd be embarrassed to push.

- **Your own scripts count too.** Fuzzers, simulators, benchmarks and before/after comparisons use at most 2 workers and the smallest sample that answers the question. Never one worker per core.
- `/tmp` is RAM on many Linux machines. Put checkouts, builds, installs and captures in `~/.cache/<task>`, and delete them when you finish.
- Run them under `timeout`, not detached (`nohup`, `setsid`), and stop every app, emulator, container and server you started before you finish.

- Run `pnpm check:changed` once, right before pushing. Never `--no-verify`. It queues behind other agents' runs, so give it time and don't wrap it in your own lock.
- While iterating, run only what you touched: `pnpm test <file> --maxWorkers=2`, `pnpm tc:node|tc:web|tc:cli`, `oxlint --threads=2`/`oxfmt --threads=2` on your files. Never run the full suite or tests for code you didn't change. That's CI's job ([details](.github/CONTRIBUTING.md#targeting-local-tests)).
- If a check fails, fix the cause before re-running. If it fails twice, stop and report.
- **Never run raw `tsc`** (`tsc`, `npx tsc`, `node_modules/.bin/tsc`, `pnpm exec tsc`). Use `pnpm tc:node|tc:web|tc:cli` (or `node config/scripts/typecheck/project-execution/run-typecheck-projects-in-parallel.mjs --project=...` when avoiding `pnpm`), which runs incremental `bun check`.
- **Never run raw `vitest`** (`npx vitest`, `node_modules/.bin/vitest`, `node node_modules/vitest/vitest.mjs`, `pnpm exec vitest`): it skips the shared transform cache and costs twice the CPU, so the config refuses it. Use `pnpm test <file>` (or `node config/scripts/test-runtime/execution-policy/run-vitest.mjs run --config config/vitest.config.ts <file>` when avoiding `pnpm`), which uses the pinned Bun and the transform cache.

# Architecture

[`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) maps the processes, what each owns, and where new code goes.

# Repo Rules

- **Do not add tests by default, including for bug fixes.** Prove the change by running it (app via CDP screenshot, CLI, script).
  - Write one only if you can name the data loss, security hole, race, wire/parser break or cross-platform path bug it catches. Can't name it? Don't write it.
  - Add a case to the existing test that owns the behavior before creating a file. Call real code with minimal mocks, hardcode expectations, and make sure it fails if the fix is reverted.
  - Never create a `.test.tsx`. Never test UI, wiring/IPC glue, mock calls, copy, constants or timing. Critical user flows go in `tests/e2e/golden-journeys`.
  - Delete low-value tests you touch instead of updating them. Read the [checklist](./docs/agents-md-refs/test-antipatterns.md) before adding any test; [perf contracts](./docs/agents-md-refs/test-antipatterns.md#perf-contracts) go only in `*.performance.test.*`.

# React update loops

- Keep render pure, including memo factories. Derive values directly, update state in the owning event, and use `CollapsePresence` from `@/components/ui/collapse` to retain content while closing. A fresh object can defeat a conditional setter on every retry (#89180).
- Measure an independent container or hidden sizing row. If a layout choice affects its own inputs, bound the number of synchronous retries. Preserve snapshot identity for unchanged store data.
- `pnpm check:render-write-ratchet` rejects `if (value !== last) setLast(value)` in render when `value` is a new object each time. Compare an id or revision instead; don't move the loop into an effect.

# Renderer store

Use `useAppStoreKey`, `useAppStoreEntry` or `useAppStoreFields` from `@/store/use-app-store-keys` for reactive reads and `appStoreActions` for commands. See [store guidance](src/renderer/src/store/AGENTS.md) when editing a store reader or writer, including in components.

# Design System

All UI work — layout, color, typography, spacing, component selection, UX behavior — must follow [`docs/STYLEGUIDE.md`](./docs/STYLEGUIDE.md). Use the tokens defined in `src/renderer/src/assets/main.css` (the canonical source) and the shadcn primitives in `src/renderer/src/components/ui/`. Don't invent new color values, font sizes, or shadow tiers when a documented one already covers the role.

# Electron UI Validation

- Always run tests and agent-launched apps in the background with `ORCA_BACKGROUND_LAUNCH=1`.
- Never steal monitor focus or reveal test windows: no `show()`, `showInactive()`, `bringToFront()`, `app.focus()`, or OS activation. Use CDP screenshots of hidden renderers.
- Keep native-focus and visible-window tests paused on the user's desktop; run them on an isolated display or CI.
- Rebuild modified launch-policy code before running an app (stale build wrappers are not safe).
- Use the `$electron` skill and Playwright CDP for rendered Orca UI checks. Do not use computer-use for Orca UI validation.
- Rendered UI E2E checks need an explicit, reproducible viewport and state.
- Screenshot presentational components without Electron: `pnpm fixtures:shot <id>` ([fixtures](docs/agents-md-refs/component-fixtures.md)).
- Screenshots/GIFs: dev build with seeded data, fixtures or mockups only; never real data.

# Code Style

## Avoid Comments

- Only use when code does not describe
- BE CONCISE. 1 LINE if possible (why not how)

# First Class Citizens

Every change must consider these areas:

1. Cross-Platform Support (mac/linux/windows)
   - Guard platform-specific behavior at runtime; use platform-aware shortcuts, paths, and existing process wrappers. Before changing platform-specific code, processes, shells, shortcuts, paths, or native modules, read [`docs/agents-md-refs/cross-platform-support.md`](./docs/agents-md-refs/cross-platform-support.md).
2. Remote hosts
   - Features should work locally and on remote hosts
3. Mobile
4. Folder Workspaces
   - Don't assume every workspace is a git worktree.

# Footguns

## Git / GitHub

If changing code around `git`, `gh`, source-control, or review behavior read [`docs/agents-md-refs/git-workflow.md`](./docs/agents-md-refs/git-workflow.md).
