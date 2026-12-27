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

# 3) 本地安装包不随附 orcad 部署模板：残留的局部/过期模板会在 afterPack 全 target 校验时失败
if (Test-Path -LiteralPath 'out/orcad-template') {
  Write-Host '移除 out/orcad-template（本地构建不打包 orcad 部署模板）'
  Remove-Item -LiteralPath 'out/orcad-template' -Recurse -Force
}

# 4) 加载 VS Build Tools 环境后跑 electron-builder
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
& pnpm.cmd exec electron-builder --config config/electron-builder.config.cjs --win --publish never
if ($LASTEXITCODE -ne 0) { throw "electron-builder failed ($LASTEXITCODE)" }

if ($lockWasClean) { git checkout -- pnpm-lock.yaml }
Write-Host '完成：dist\orca-windows-setup.exe'
