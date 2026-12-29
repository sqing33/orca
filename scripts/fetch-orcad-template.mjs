#!/usr/bin/env node
// orcad 部署模板工具：从本仓库 GitHub Releases latest 拉取全部 orcad-template-*.tar.gz，校验后合并写入 out/orcad-template。
// --merge <dir>：不联网，把另一份单 target 模板（如本机构建的 darwin 模板）并进当前 out/orcad-template。

import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const require = createRequire(import.meta.url)
const {
  verifyPackagedOrcadTemplate
} = require('../config/scripts/orcad-distribution/template/verify-packaged-orcad-template.cjs')

const repo = process.env.ORCA_ORCAD_TEMPLATE_REPO ?? 'sqing33/orca'
const assetPattern = /^orcad-template-.+\.tar\.gz$/
const root = resolve(import.meta.dirname, '..')
const outDir = join(root, 'out')
const destDir = join(outDir, 'orcad-template')

function fail(message) {
  throw new Error(`[orcad-template] ${message}`)
}

// macOS tar 会附带 AppleDouble 元数据（._* / __MACOSX），不属于模板内容。
function isMacMetadataEntry(entry) {
  return entry.split('/').some((part) => part === '__MACOSX' || part.startsWith('._'))
}

function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function readManifest(dir) {
  const file = join(dir, 'orcad-template.json')
  if (!existsSync(file)) {
    fail(`missing manifest: ${file}`)
  }
  return JSON.parse(readFileSync(file, 'utf8'))
}

function commonDiff(a, b) {
  const left = a.commonSha256 ?? {}
  const right = b.commonSha256 ?? {}
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].filter(
    (k) => left[k] !== right[k]
  )
}

/** 同一源码不同 runner 构建时 out/mobile-web 的 buildId 等哈希会变，其余 common 必须一致。 */
function assertSameSource(baseManifest, otherManifest, label) {
  if (baseManifest.schemaVersion !== otherManifest.schemaVersion) {
    fail(
      `${label}: schemaVersion differs ${baseManifest.schemaVersion} vs ${otherManifest.schemaVersion}`
    )
  }
  const diffs = commonDiff(baseManifest, otherManifest)
  // out/mobile-web 随 runner 环境不同、out/package.json 只差 commit 字段，都不代表源码不同。
  if (diffs.some((k) => !k.startsWith('out/mobile-web/') && k !== 'out/package.json')) {
    fail(
      `${label}: common files differ (${diffs.length}: ${diffs.slice(0, 5).join(', ')}); ` +
        'templates were built from different source commits — rerun the Linux template workflow'
    )
  }
}

async function downloadReleaseAssets() {
  const api =
    process.env.ORCA_ORCAD_TEMPLATE_RELEASE_API ??
    `https://api.github.com/repos/${repo}/releases/latest`
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'orca-build-script',
    ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {})
  }
  const response = await fetch(api, { headers })
  if (!response.ok) {
    fail(`GET ${api} -> ${response.status}`)
  }
  const release = await response.json()
  const assets = (release.assets ?? [])
    .filter((asset) => assetPattern.test(asset.name))
    .sort((a, b) => a.name.localeCompare(b.name))
  if (assets.length === 0) {
    fail(
      `release ${release.tag_name ?? release.html_url ?? '(unknown)'} has no orcad-template asset`
    )
  }
  const downloaded = []
  for (const asset of assets) {
    console.log(`[orcad-template] downloading ${asset.name} (${asset.size} bytes)`)
    const response2 = await fetch(asset.browser_download_url, {
      headers: { 'User-Agent': 'orca-build-script' }
    })
    if (!response2.ok) {
      fail(`GET ${asset.browser_download_url} -> ${response2.status}`)
    }
    const bytes = Buffer.from(await response2.arrayBuffer())
    const digest =
      typeof asset.digest === 'string' && asset.digest.startsWith('sha256:')
        ? asset.digest.slice('sha256:'.length)
        : null
    if (digest !== null && sha256Hex(bytes) !== digest) {
      fail(`sha256 mismatch for ${asset.name}`)
    }
    downloaded.push({ name: asset.name, bytes })
  }
  return downloaded
}

function unpackAsset(name, bytes, stagingRoot) {
  const assetDir = join(stagingRoot, name.replace(/\.tar\.gz$/, ''))
  mkdirSync(assetDir, { recursive: true })
  const archivePath = join(assetDir, name)
  writeFileSync(archivePath, bytes)
  const entries = execFileSync('tar', ['-tzf', archivePath], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  })
    .split('\n')
    .filter(Boolean)
    .filter((entry) => !isMacMetadataEntry(entry))
  if (entries.length === 0 || entries.some((entry) => !/^orcad-template(\/|$)/.test(entry))) {
    fail(`unexpected archive entries in ${name}`)
  }
  execFileSync(
    'tar',
    ['-xzf', archivePath, '-C', assetDir, '--exclude=._*', '--exclude=__MACOSX'],
    { stdio: 'inherit' }
  )
  rmSync(archivePath, { force: true })
  const templateDir = join(assetDir, 'orcad-template')
  if (!existsSync(join(templateDir, 'orcad-template.json'))) {
    fail(`${name} has no orcad-template.json`)
  }
  process.env.ORCA_ORCAD_TEMPLATE_ALLOW_PARTIAL = '1'
  verifyPackagedOrcadTemplate(assetDir)
  return templateDir
}

function mergeTemplates(entries, stagingRoot) {
  const base = readManifest(entries[0].templateDir)
  const targets = { ...base.targets }
  for (const entry of entries.slice(1)) {
    const other = readManifest(entry.templateDir)
    assertSameSource(base, other, entry.templateDir)
    for (const target of Object.keys(other.targets ?? {})) {
      if (Object.hasOwn(targets, target)) {
        fail(`target ${target} exists in both templates`)
      }
      targets[target] = other.targets[target]
    }
  }
  const parent = join(stagingRoot, 'merged')
  const stage = join(parent, 'orcad-template')
  mkdirSync(parent, { recursive: true })
  cpSync(entries[0].templateDir, stage, { recursive: true })
  for (const entry of entries.slice(1)) {
    for (const target of Object.keys(readManifest(entry.templateDir).targets ?? {})) {
      cpSync(join(entry.templateDir, 'targets', target), join(stage, 'targets', target), {
        recursive: true
      })
    }
  }
  writeFileSync(
    join(stage, 'orcad-template.json'),
    `${JSON.stringify({ ...base, targets }, null, 2)}\n`
  )
  process.env.ORCA_ORCAD_TEMPLATE_ALLOW_PARTIAL = '1'
  verifyPackagedOrcadTemplate(parent)
  rmSync(destDir, { recursive: true, force: true })
  mkdirSync(dirname(destDir), { recursive: true })
  cpSync(stage, destDir, { recursive: true })
  console.log(`[orcad-template] out/orcad-template <- ${Object.keys(targets).join(', ')}`)
}

async function main() {
  const stagingRoot = mkdtempSync(join(tmpdir(), 'orca-orcad-template-'))
  try {
    const mergeIndex = process.argv.indexOf('--merge')
    if (mergeIndex !== -1) {
      const extraDir = process.argv[mergeIndex + 1]
      if (!extraDir || !existsSync(join(extraDir, 'orcad-template.json'))) {
        fail('--merge needs a directory containing orcad-template.json')
      }
      mergeTemplates([{ templateDir: destDir }, { templateDir: resolve(extraDir) }], stagingRoot)
      return
    }
    const downloaded = await downloadReleaseAssets()
    const entries = downloaded.map(({ name, bytes }) => ({
      templateDir: unpackAsset(name, bytes, stagingRoot)
    }))
    mergeTemplates(entries, stagingRoot)
  } finally {
    rmSync(stagingRoot, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
