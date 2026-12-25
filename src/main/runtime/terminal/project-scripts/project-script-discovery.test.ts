import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { listProjectScriptCandidates } from './project-script-discovery'

let root: string | null = null

afterEach(async () => {
  if (root) {
    await rm(root, { recursive: true, force: true })
    root = null
  }
})

describe('listProjectScriptCandidates', () => {
  it('lists top-level script files under scripts/ only', async () => {
    root = await mkdtemp(join(tmpdir(), 'orca-project-scripts-'))
    await mkdir(join(root, 'scripts', 'nested'), { recursive: true })
    await writeFile(join(root, 'scripts', 'build.ps1'), '# description: Build the installer\n')
    await writeFile(join(root, 'scripts', 'test.py'), 'print(1)\n')
    await writeFile(join(root, 'scripts', 'notes.txt'), 'x\n')
    await writeFile(join(root, 'scripts', '.hidden.sh'), 'x\n')
    await writeFile(join(root, 'scripts', 'nested', 'deep.sh'), 'x\n')

    const candidates = await listProjectScriptCandidates(root)
    expect(candidates.map((c) => c.label)).toEqual(['build', 'test'])
    expect(candidates[0]?.description).toBe('Build the installer')
  })

  it('returns an empty list when the repo has no scripts folder', async () => {
    root = await mkdtemp(join(tmpdir(), 'orca-project-scripts-'))
    expect(await listProjectScriptCandidates(root)).toEqual([])
  })
})
