#!/usr/bin/env node
// description: 手动把本机构建好的 macOS/Windows 安装包与 orcad 模板上传到通用 Release（默认 tag: latest，只覆盖同名资产）

import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const INSTALLER_EXTENSIONS = new Set(['.dmg', '.exe', '.msi'])

function usage() {
  return `手动上传本地已构建的安装包与 orcad 模板到 GitHub Release（不会改动本地构建脚本，也不会触发任何自动构建）。

用法:
  node scripts/upload-local-installers.mjs [选项] [文件路径...]

不带文件路径时，默认扫描 dist/ 下的 orca*.dmg、orca*.exe、orca*.msi（--with-zips 可同时带 .zip），
以及 out/ 下的本机 orcad 模板归档 orcad-template-*.tar.gz 和同名 .sha256。

选项:
  --tag <tag>      目标 Release 的 tag（默认 latest）
  --repo <owner/repo> 目标仓库（默认 sqing33/orca，也可用环境变量 ORCA_RELEASE_REPO）
  --dist <dir>     自动扫描的安装包目录（默认 <仓库>/dist）
  --template-dir <dir> 自动扫描的模板目录（默认 <仓库>/out）
  --with-zips      自动扫描时也包含 .zip 打包产物
  --no-template    不上传 out/ 下的 orcad 模板归档
  --title <title>  首次创建 Release 时的标题（tag 为 latest 时默认 "Latest"）
  --latest         把目标 Release 设为 GitHub Latest（tag 为 latest 时自动开启，保证拉模板脚本可用）
  --dry-run        只列出将要上传的文件与目标 Release，不实际上传或创建
  -h, --help       显示帮助

示例:
  node scripts/upload-local-installers.mjs --dry-run
  node scripts/upload-local-installers.mjs
  node scripts/upload-local-installers.mjs dist/orca-macos-arm64.dmg dist/orca-windows-setup.exe
`
}

function parseArgs(argv) {
  const options = {
    tag: 'latest',
    repo: process.env.ORCA_RELEASE_REPO || 'sqing33/orca',
    dist: join(root, 'dist'),
    templateDir: join(root, 'out'),
    withTemplate: true,
    withZips: false,
    latest: false,
    dryRun: false,
    files: []
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '-h' || arg === '--help') {
      process.stdout.write(usage())
      process.exit(0)
    } else if (arg === '--tag') {
      options.tag = argv[++i]
    } else if (arg === '--repo') {
      options.repo = argv[++i]
    } else if (arg === '--dist') {
      options.dist = resolve(argv[++i])
    } else if (arg === '--title') {
      options.title = argv[++i]
    } else if (arg === '--template-dir') {
      options.templateDir = resolve(argv[++i])
    } else if (arg === '--no-template') {
      options.withTemplate = false
    } else if (arg === '--with-zips') {
      options.withZips = true
    } else if (arg === '--latest') {
      options.latest = true
    } else if (arg === '--dry-run') {
      options.dryRun = true
    } else if (arg.startsWith('--')) {
      throw new Error(`未知选项: ${arg}\n${usage()}`)
    } else {
      options.files.push(resolve(arg))
    }
  }
  if (!options.tag) {
    throw new Error('--tag 不能为空')
  }
  return options
}

function formatBytes(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function collectFiles(options) {
  const files =
    options.files.length > 0
      ? options.files
      : readdirSync(options.dist, { withFileTypes: true })
          .filter((entry) => entry.isFile() || entry.isSymbolicLink())
          .map((entry) => join(options.dist, entry.name))
          .filter((file) => {
            const name = basename(file).toLowerCase()
            if (!name.startsWith('orca')) {
              return false
            }
            const ext = name.slice(name.lastIndexOf('.'))
            return INSTALLER_EXTENSIONS.has(ext) || (options.withZips && ext === '.zip')
          })
          .sort()
  return addFiles(files, options)
}

function collectTemplateFiles(options) {
  if (!options.withTemplate || !existsSync(options.templateDir)) {
    return []
  }
  const files = readdirSync(options.templateDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() || entry.isSymbolicLink())
    .map((entry) => join(options.templateDir, entry.name))
    .filter((file) => /^orcad-template-.+\.tar\.gz(\.sha256)?$/.test(basename(file)))
    .sort()
  return addFiles(files, options)
}

function addFiles(files, options) {
  if (files.length === 0) {
    if (options.files.length > 0) {
      throw new Error('没有指定要上传的文件')
    }
    return files
  }
  const seen = new Set()
  for (const file of files) {
    if (!existsSync(file) || !statSync(file).isFile()) {
      throw new Error(`文件不存在或不是普通文件: ${file}`)
    }
    if (statSync(file).size === 0) {
      throw new Error(`文件为空: ${file}`)
    }
    const name = basename(file)
    if (seen.has(name)) {
      throw new Error(`存在同名文件会互相覆盖，请分开发布或改名: ${name}`)
    }
    seen.add(name)
  }
  return files
}

function gh(args, options = {}) {
  return execFileSync('gh', args, {
    encoding: 'utf8',
    stdio: options.capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    maxBuffer: 16 * 1024 * 1024
  })
}

function main() {
  const options = parseArgs(process.argv.slice(2))
  const files = collectFiles(options)
  const templateFiles = collectTemplateFiles(options).filter((file) => !files.includes(file))
  files.push(...templateFiles)
  if (files.length === 0) {
    throw new Error(
      `在 ${options.dist} 下没找到本地安装包（orca*.dmg / orca*.exe / orca*.msi），` +
        `在 ${options.templateDir} 下也没找到 orcad-template-*.tar.gz。请先本地构建，或直接把文件路径传给本脚本。`
    )
  }
  const markLatest = options.latest || options.tag === 'latest'

  console.log(`目标仓库: ${options.repo}，目标 Release: tag "${options.tag}"`)
  for (const file of files) {
    console.log(`  ${basename(file)}  (${formatBytes(statSync(file).size)})`)
  }

  if (options.dryRun) {
    console.log('[dry-run] 未执行任何上传或 Release 修改。')
    return
  }

  try {
    execFileSync('gh', ['--version'], { stdio: 'ignore' })
  } catch {
    throw new Error('未找到 gh CLI，请先安装 GitHub CLI 并运行 gh auth login。')
  }

  let releaseExists = true
  try {
    gh(['release', 'view', options.tag, '-R', options.repo], { capture: true })
  } catch {
    releaseExists = false
  }

  if (!releaseExists) {
    const title = options.title ?? (options.tag === 'latest' ? 'Latest' : options.tag)
    const args = [
      'release',
      'create',
      options.tag,
      '-R',
      options.repo,
      '--title',
      title,
      '--notes',
      '通用构建产物：Linux orcad 部署模板，以及本地上传的 macOS / Windows 安装包。',
      '--latest=false'
    ]
    gh(args)
    console.log(`已创建 Release: tag "${options.tag}"`)
  }

  // --clobber 只替换同名资产；不删除 Release，也不清理其它文件。
  gh(['release', 'upload', options.tag, ...files, '-R', options.repo, '--clobber'])
  if (markLatest) {
    gh(['release', 'edit', options.tag, '-R', options.repo, '--latest'])
  }

  console.log(
    `上传完成（同名资产已覆盖，其它资产未动）：https://github.com/${options.repo}/releases/tag/${options.tag}`
  )
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}
