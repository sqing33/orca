import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { removeFolderContextFile } from '../../acp/launch/acp-folder-context-file'
import { deliverMcodeInstructions } from './mcode-instructions'

const dirs: string[] = []
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'orca-mcode-instructions-'))
  dirs.push(dir)
  return dir
}

it('writes into AGENTS.md, keeps the user text, and leaves nothing behind after removal', async () => {
  const dir = await tempDir()
  const userText = '# Project rules\n\nStay terse.\n'
  await writeFile(join(dir, 'AGENTS.md'), userText)
  await deliverMcodeInstructions(dir, 'Orca rules.')
  await deliverMcodeInstructions(dir, 'Orca rules v2.')
  const during = await readFile(join(dir, 'AGENTS.md'), 'utf8')
  expect(during.startsWith(userText)).toBe(true)
  expect(during).toContain('Orca rules v2.')
  expect(during).not.toContain('Orca rules.')

  expect(await removeFolderContextFile(dir, 'AGENTS.md', 'MiniMax Code')).toBe(true)
  expect(await readFile(join(dir, 'AGENTS.md'), 'utf8')).toBe(userText)
})

it('creates its own AGENTS.md when absent and prefers CLAUDE.md when it already has text', async () => {
  const dir = await tempDir()
  await deliverMcodeInstructions(dir, 'Orca rules.')
  expect(await readFile(join(dir, 'AGENTS.md'), 'utf8')).toContain('Orca rules.')
  expect(await removeFolderContextFile(dir, 'AGENTS.md', 'MiniMax Code')).toBe(true)
  await expect(readFile(join(dir, 'AGENTS.md'), 'utf8')).rejects.toThrow()

  await writeFile(join(dir, 'CLAUDE.md'), 'User project notes.\n')
  await deliverMcodeInstructions(dir, 'Orca rules.')
  const claude = await readFile(join(dir, 'CLAUDE.md'), 'utf8')
  expect(claude.startsWith('User project notes.\n')).toBe(true)
  expect(claude).toContain('Orca rules.')
  await expect(readFile(join(dir, 'AGENTS.md'), 'utf8')).rejects.toThrow()
  await removeFolderContextFile(dir, 'CLAUDE.md', 'MiniMax Code')
  expect(await readFile(join(dir, 'CLAUDE.md'), 'utf8')).toBe('User project notes.\n')
})
