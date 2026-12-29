#!/usr/bin/env node
// 从本仓库 GitHub Releases 的最新版本拉取 Linux 单 target orcad 部署模板，校验后写入 out/orcad-template。
// 模板由 .github/workflows/build-orcad-template-linux.yml 构建并发布。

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
const assetName = 'orcad-template-linux-x64-glibc.tar.gz'
const root = resolve(import.meta.dirname, '..')
const outDir = join(root, 'out')
const destDir = join(outDir, 'orcad-template')

function fail(message) {
  throw new Error(`[fetch-orcad-template] ${message}`)
}

async function downloadReleaseAsset() {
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
  const asset = release.assets?.find((candidate) => candidate.name === assetName)
  if (!asset) {
    fail(`release ${release.tag_name ?? release.html_url ?? '(unknown)'} has no ${assetName}`)
  }
  console.log(
    `[fetch-orcad-template] downloading ${asset.name} from ${release.tag_name ?? ''} (${asset.size} bytes)`
  )
  const download = await fetch(asset.browser_download_url, {
    headers: { 'User-Agent': 'orca-build-script' }
  })
  if (!download.ok) {
    fail(`GET ${asset.browser_download_url} -> ${download.status}`)
  }
  const bytes = Buffer.from(await download.arrayBuffer())
  if (typeof asset.digest === 'string' && asset.digest.startsWith('sha256:')) {
    const actual = createHash('sha256').update(bytes).digest('hex')
    if (actual !== asset.digest.slice('sha256:'.length)) {
      fail(`sha256 mismatch for ${asset.name}`)
    }
  }
  return bytes
}

async function main() {
  const bytes = await downloadReleaseAsset()
  const staging = mkdtempSync(join(tmpdir(), 'orca-orcad-template-'))
  const archivePath = join(staging, assetName)
  writeFileSync(archivePath, bytes)
  try {
    const entries = execFileSync('tar', ['-tzf', archivePath], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024
    })
      .split('\n')
      .filter(Boolean)
    if (entries.length === 0 || entries.some((entry) => !/^orcad-template(\/|$)/.test(entry))) {
      fail(`unexpected archive entries in ${assetName}`)
    }
    execFileSync('tar', ['-xzf', archivePath, '-C', staging], { stdio: 'inherit' })
    const templateDir = join(staging, 'orcad-template')
    if (!existsSync(join(templateDir, 'orcad-template.json'))) {
      fail(`${assetName} has no orcad-template.json`)
    }
    process.env.ORCA_ORCAD_TEMPLATE_ALLOW_PARTIAL = '1'
    verifyPackagedOrcadTemplate(staging)
    const manifest = JSON.parse(readFileSync(join(templateDir, 'orcad-template.json'), 'utf8'))
    rmSync(destDir, { recursive: true, force: true })
    mkdirSync(dirname(destDir), { recursive: true })
    cpSync(templateDir, destDir, { recursive: true })
    console.log(
      `[fetch-orcad-template] out/orcad-template <- ${Object.keys(manifest.targets).join(', ')}`
    )
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
