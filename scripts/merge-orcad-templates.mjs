#!/usr/bin/env node
// 把两份单 target orcad 模板合成一份（如 Releases 拉到的 Linux 模板 + 本机构建的 darwin-arm64 模板）。
// 两边的 common 文件哈希必须一致（同一份源码构建），否则拒绝合并。

import { cpSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'

const require = createRequire(import.meta.url)
const {
  verifyPackagedOrcadTemplate
} = require('../config/scripts/orcad-distribution/template/verify-packaged-orcad-template.cjs')

const [baseArg, extraArg, outArg] = process.argv.slice(2)
if (!baseArg || !extraArg || !outArg) {
  console.error(
    'usage: node scripts/merge-orcad-templates.mjs <base-template-dir> <extra-template-dir> <out-dir>'
  )
  process.exit(2)
}

const baseDir = resolve(baseArg)
const extraDir = resolve(extraArg)
const outDir = resolve(outArg)

function fail(message) {
  throw new Error(`[merge-orcad-templates] ${message}`)
}

function readManifest(dir) {
  const path = join(dir, 'orcad-template.json')
  if (!existsSync(path)) {
    fail(`missing manifest: ${path}`)
  }
  return JSON.parse(readFileSync(path, 'utf8'))
}

function commonKey(manifest) {
  return JSON.stringify(
    Object.entries(manifest.commonSha256 ?? {}).sort(([a], [b]) => a.localeCompare(b))
  )
}

function main() {
  const base = readManifest(baseDir)
  const extra = readManifest(extraDir)
  if (base.schemaVersion !== extra.schemaVersion) {
    fail(`schemaVersion differs: ${base.schemaVersion} vs ${extra.schemaVersion}`)
  }
  if (commonKey(base) !== commonKey(extra)) {
    const a = base.commonSha256 ?? {}
    const b = extra.commonSha256 ?? {}
    const diffs = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k])
    // mobile-web 的产物哈希每次构建都不同（buildId 等），只要其它 common（orcad-server.js 等）一致就同源。
    if (diffs.some((k) => !k.startsWith('out/mobile-web/'))) {
      fail(
        `common files differ (${diffs.length}: ${diffs.slice(0, 5).join(', ')}); ` +
          'the two templates were built from different source commits — rerun the Linux template workflow for this commit'
      )
    }
  }
  const targets = { ...base.targets }
  for (const [target, entry] of Object.entries(extra.targets ?? {})) {
    if (Object.hasOwn(targets, target)) {
      fail(`target ${target} exists in both templates`)
    }
    const from = join(extraDir, 'targets', target)
    if (!existsSync(from)) {
      fail(`missing extra target directory: ${from}`)
    }
    targets[target] = entry
  }

  const parent = join(dirname(outDir), `.orcad-template-merge-${process.pid}`)
  const stage = join(parent, 'orcad-template')
  rmSync(parent, { recursive: true, force: true })
  cpSync(baseDir, stage, { recursive: true })
  for (const target of Object.keys(extra.targets ?? {})) {
    cpSync(join(extraDir, 'targets', target), join(stage, 'targets', target), { recursive: true })
  }
  writeFileSync(
    join(stage, 'orcad-template.json'),
    `${JSON.stringify({ ...base, targets }, null, 2)}\n`
  )
  process.env.ORCA_ORCAD_TEMPLATE_ALLOW_PARTIAL = '1'
  verifyPackagedOrcadTemplate(parent)
  rmSync(outDir, { recursive: true, force: true })
  renameSync(stage, outDir)
  rmSync(parent, { recursive: true, force: true })
  console.log(`[merge-orcad-templates] ${outDir} <- ${Object.keys(targets).join(', ')}`)
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}
