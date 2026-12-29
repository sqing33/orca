# description: 从当前本地检出构建 Windows 安装包（未签名）
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath 'C:\Codes\orca'
$lockWasClean = -not [bool](git status --porcelain -- pnpm-lock.yaml)

# 1) 依赖（package.json / pnpm-lock.yaml 有变化时才实际安装）
& pnpm.cmd install --frozen-lockfile
if ($LASTEXITCODE -ne 0) { throw "pnpm install failed ($LASTEXITCODE)" }
# pnpm 12.18 会重写 pnpm-lock.yaml（删 @pnpm/exe 段），还原以保持工作区干净
if ($lockWasClean) { git checkout -- pnpm-lock.yaml }

# 2) typecheck + 构建桌面资源
& pnpm.cmd build:desktop
if ($LASTEXITCODE -ne 0) { throw "pnpm build:desktop failed ($LASTEXITCODE)" }

# 3) 拉取并校验本仓库 Releases latest 的 Linux orcad 部署模板
node scripts/fetch-orcad-template.mjs
if ($LASTEXITCODE -ne 0) { throw "fetch orcad template failed ($LASTEXITCODE)" }

# 4) 加载 VS Build Tools 环境后跑 electron-builder（Linux 单 target 模板，afterPack 按清单内 target 校验）
$vsTools = 'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\Common7\Tools'
Push-Location -LiteralPath $vsTools
try {
  $envLines = & cmd.exe /d /c 'VsDevCmd.bat -arch=x64 >nul && set'
} finally {
  Pop-Location
}
foreach ($line in $envLines) {
  $i = $line.IndexOf('=')
  if ($i -gt 0) { [Environment]::SetEnvironmentVariable($line.Substring(0, $i), $line.Substring($i + 1), 'Process') }
}
$env:ORCA_REQUIRE_ORCAD_TEMPLATE = '1'
$env:ORCA_ORCAD_TEMPLATE_ALLOW_PARTIAL = '1'
& pnpm.cmd exec electron-builder --config config/electron-builder.config.cjs --win --publish never
if ($LASTEXITCODE -ne 0) { throw "electron-builder failed ($LASTEXITCODE)" }

if ($lockWasClean) { git checkout -- pnpm-lock.yaml }
Write-Host '完成：dist\orca-windows-setup.exe'
