#!/bin/bash
# description: 从当前本地检出构建 macOS 安装包（未签名；未变化的构建输入自动复用上次产物）
set -euo pipefail

cd "$(dirname "$0")/.."

force_build=0
if [ "${1:-}" = "--force" ] || [ "${FORCE:-0}" = "1" ]; then
  force_build=1
fi

lock_was_clean=1
if [ -n "$(git status --porcelain -- pnpm-lock.yaml)" ]; then
  lock_was_clean=0
fi
restore_lock() {
  if [ "$lock_was_clean" -eq 1 ]; then
    git restore -- pnpm-lock.yaml 2>/dev/null || true
  fi
}
trap restore_lock EXIT

stamp_dir="node_modules/.cache/orca-local-macos-installer"
mkdir -p "$stamp_dir"

# 只统计 git 跟踪和未忽略的文件，天然排除 node_modules / out / .build 等产物
content_hash() {
  node --input-type=module -e '
    import { execFileSync } from "node:child_process"
    import { createHash } from "node:crypto"
    import { readFileSync } from "node:fs"
    const files = execFileSync(
      "git",
      ["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", ...process.argv.slice(1)],
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
    ).split("\0").filter(Boolean).sort()
    const hash = createHash("sha256")
    for (const file of files) {
      hash.update(file).update("\0")
      try {
        hash.update(readFileSync(file))
      } catch {
        hash.update("<missing>")
      }
      hash.update("\0")
    }
    process.stdout.write(hash.digest("hex"))
  ' "$@"
}

is_fresh() {
  local name="$1" current="$2"
  [ "$force_build" -eq 0 ] && [ -f "$stamp_dir/$name.sha256" ] && [ "$(cat "$stamp_dir/$name.sha256")" = "$current" ]
}

save_stamp() {
  printf '%s' "$2" > "$stamp_dir/$1.sha256"
}

has_all() {
  local p
  for p in "$@"; do
    [ -e "$p" ] || return 1
  done
}

# 1) 依赖（pnpm 自身增量安装；pnpm-lock.yaml 若原本干净则还原）
pnpm install --frozen-lockfile
restore_lock

# 2) typecheck（输入哈希不变则跳过）
tc_hash=$(content_hash src config package.json pnpm-lock.yaml tsconfig.json electron.vite.config.ts)
if is_fresh typecheck "$tc_hash"; then
  echo "[skip] typecheck：输入未变化"
else
  pnpm run typecheck
  save_stamp typecheck "$tc_hash"
fi

# 3) 桌面 JS 资源（含 wsl-guest / CLI / electron-vite / web / mobile-web；产物齐全且输入未变则跳过）
assets_paths=(
  src mobile resources skills package.json pnpm-lock.yaml pnpm-workspace.yaml
  electron.vite.config.ts
  ':(glob)**/tsconfig*.json'
  config/scripts/desktop-build config/scripts/cli-build config/scripts/web-build
  config/scripts/build config/scripts/development config/scripts/remote-host-build
  config/scripts/workspace-package-build config/scripts/tool-invocation config/scripts/native-build
  config/tsconfig.cli.json config/tsconfig.node.json config/tsconfig.web.json
)
assets_hash=$(content_hash "${assets_paths[@]}")
if is_fresh desktop-assets "$assets_hash" && has_all out/main out/preload out/renderer out/cli out/mobile-web; then
  echo "[skip] build:desktop:assets：输入未变化且产物齐全"
else
  pnpm run build:desktop:assets
  save_stamp desktop-assets "$assets_hash"
fi

# 4) macOS 原生 Swift helpers（路径口径与 CI native-helper 缓存一致）
native_hash=$(content_hash native config/scripts/native-build resources/build package.json)
native_outputs=(
  "native/computer-use-macos/.build/release/orca-computer-use-macos"
  "native/computer-use-macos/.build/release/Orca Computer Use.app/Contents/MacOS/orca-computer-use-macos"
  "native/keyboard-layout-macos/.build/release/orca-keyboard-layout"
  "native/menu-bar-macos/.build/release/Orca Menu Bar.app/Contents/MacOS/orca-menu-bar"
  "native/notification-status-macos/.build/release/orca-notification-status"
  "native/process-footprint-macos/.build/release/orca-process-footprint"
  "native/socket-owner-macos/.build/release/orca-socket-owner"
  "native/worktree-cow-clone/.build/orca-worktree-cow-clone"
)
if is_fresh native-helpers "$native_hash" && has_all "${native_outputs[@]}"; then
  echo "[skip] build:native：原生输入未变化且 helpers 齐全"
else
  pnpm run build:native
  save_stamp native-helpers "$native_hash"
fi

# 5) Electron 原生运行时（脚本自带加载探测与 addon mtime/架构检查，可用则秒过）
pnpm run ensure:electron-runtime

# 6) 拉取并校验本仓库 Releases latest 的 Linux orcad 部署模板
node scripts/fetch-orcad-template.mjs

# 7) Release 模板还没有本机 darwin target 时：本机构建 darwin 模板、留单 target tar 供 upload、并与 Linux 模板合并
if node -e "const m=require('./out/orcad-template/orcad-template.json'); process.exit(Object.hasOwn(m.targets, process.argv[1]) ? 0 : 1)" "darwin-$(uname -m)"; then
  echo "[skip] Release 模板已含 darwin-$(uname -m)"
else
  fetched_template_dir=$(mktemp -d "${TMPDIR:-/tmp}/orca-orcad-template.XXXXXX")
  cp -R out/orcad-template "$fetched_template_dir/orcad-template"
  mac_target="darwin-$(uname -m)"
  pnpm build:orcad-template --targets "$mac_target"
  (cd out && COPYFILE_DISABLE=1 tar --exclude='._*' --exclude='__MACOSX' -czf "orcad-template-$mac_target.tar.gz" orcad-template && shasum -a 256 "orcad-template-$mac_target.tar.gz" > "orcad-template-$mac_target.tar.gz.sha256")
  node scripts/fetch-orcad-template.mjs --merge "$fetched_template_dir/orcad-template"
  rm -rf "$fetched_template_dir"
fi

# 8) 本地打包：随附 out/orcad-template（Linux + darwin 模板，afterPack 按清单内 target 校验）
# 复用第 5 步准备好的 Electron native runtime，避免 electron-builder 每次 --force 重编
case "$(uname -m)" in
  arm64) arch=arm64 ;;
  *) arch=x64 ;;
esac
ORCA_ORCAD_TEMPLATE_ALLOW_PARTIAL=1 ORCA_REQUIRE_ORCAD_TEMPLATE=1 ORCA_REUSE_PREPARED_NATIVE_RUNTIME=1 node config/scripts/desktop-distribution/macos/build-mac-local.mjs dmg zip --"$arch" --publish never

echo "完成：dist/orca-macos-$arch.dmg"
