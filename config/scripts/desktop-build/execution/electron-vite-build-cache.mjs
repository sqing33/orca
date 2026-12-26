import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'

const CACHE_DIR = 'node_modules/.cache/orca-electron-vite'

function stampFile(root, target) {
  return join(root, CACHE_DIR, `${target}.json`)
}

export function electronViteBuildSignature(root, target, args) {
  const hash = createHash('sha256')
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  hash.update(head).update('\0')
  hash.update(
    execFileSync('git', ['diff', '--binary', 'HEAD'], { cwd: root, maxBuffer: 256 * 1024 * 1024 })
  )
  hash.update('\0')
  const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '-z'], {
    cwd: root,
    encoding: 'utf8'
  })
    .split('\0')
    .filter(Boolean)
    .sort()
  for (const file of untracked) {
    hash
      .update(file)
      .update('\0')
      .update(readFileSync(join(root, file)))
      .update('\0')
  }
  const env = Object.fromEntries(
    Object.keys(process.env)
      .filter((name) => name.startsWith('ORCA_') || name === 'NODE_ENV')
      .sort()
      .map((name) => [name, process.env[name]])
  )
  hash.update(JSON.stringify({ target, args, env, node: process.version }))
  return hash.digest('hex')
}

function listOutputFiles(root, targets) {
  const files = []
  for (const target of targets) {
    const dir = join(root, 'out', target)
    try {
      const walk = (current) => {
        for (const entry of readdirSync(current, { withFileTypes: true })) {
          const full = join(current, entry.name)
          if (entry.isDirectory()) {
            walk(full)
          } else {
            files.push(relative(root, full).replaceAll('\\', '/'))
          }
        }
      }
      walk(dir)
    } catch {
      return []
    }
  }
  return files.sort()
}

export function isElectronViteBuildCurrent(root, target, signature) {
  try {
    const stamp = JSON.parse(readFileSync(stampFile(root, target), 'utf8'))
    if (stamp.signature !== signature) {
      return false
    }
    return stamp.outputs.every((entry) => {
      try {
        return (
          existsSync(join(root, entry.path)) && statSync(join(root, entry.path)).size === entry.size
        )
      } catch {
        return false
      }
    })
  } catch {
    return false
  }
}

export function writeElectronViteBuildStamp(root, target, signature, targetsToRecord = [target]) {
  const files = listOutputFiles(root, targetsToRecord)
  if (files.length === 0) {
    return
  }
  const path = stampFile(root, target)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(
    path,
    JSON.stringify({
      signature,
      outputs: files.map((file) => ({ path: file, size: statSync(join(root, file)).size }))
    })
  )
}
