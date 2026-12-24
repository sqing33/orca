import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { installFakeAppEnvironment } from '../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import { writeFolderContextFile } from '../acp/launch/acp-folder-context-file'
import { replaceInstructionFileLedger } from '../agent-instructions/instruction-file-ledger'
import type { OrcaUninstallHost } from './orca-uninstall-cleanup'
import { instructionFilesEntry, runInstructionFiles } from './orca-uninstall-instruction-files'

let root = ''
let userDataPath = ''

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'orca-instruction-files-'))
  userDataPath = join(root, 'user-data')
  await mkdir(userDataPath, { recursive: true })
  installFakeAppEnvironment({ getPath: (name) => (name === 'userData' ? userDataPath : root) })
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function host(): OrcaUninstallHost {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the cleanup reads only these two paths.
  return { userDataPath, homeDir: root } as OrcaUninstallHost
}

it('remembers a written workspace file and restores it on uninstall', async () => {
  const workspace = join(root, 'workspace')
  await mkdir(workspace)
  const userText = '# Rules\n'
  await writeFile(join(workspace, 'GEMINI.md'), userText)
  expect(await writeFolderContextFile(workspace, 'GEMINI.md', 'Gemini', 'Orca text')).toBe(true)

  const entry = await instructionFilesEntry(host())
  expect(entry?.state).toBe('present')
  expect(await readFile(join(workspace, 'GEMINI.md'), 'utf8')).toContain('Orca text')

  const removed = await runInstructionFiles(entry, host())
  expect(removed?.state).toBe('removed')
  expect(await readFile(join(workspace, 'GEMINI.md'), 'utf8')).toBe(userText)
  expect(await instructionFilesEntry(host())).toBeNull()
})

it('keeps a failed file in the ledger for retry', async () => {
  const workspace = join(root, 'workspace')
  await mkdir(join(workspace, 'GEMINI.md'), { recursive: true })
  await replaceInstructionFileLedger(
    [{ cwd: workspace, path: 'GEMINI.md', agent: 'Gemini' }],
    userDataPath
  )
  const entry = await instructionFilesEntry(host())
  expect(entry?.state).toBe('present')
  const failed = await runInstructionFiles(entry, host())
  expect(failed?.state).toBe('error')
  expect(await instructionFilesEntry(host())).not.toBeNull()
})

it('reads ledgers from every profile directory under the data folder', async () => {
  const profileData = join(userDataPath, 'profiles', 'local-default')
  const workspace = join(root, 'workspace')
  await mkdir(profileData, { recursive: true })
  await mkdir(workspace)
  await writeFile(join(workspace, 'GEMINI.md'), 'User rules.\n')
  await replaceInstructionFileLedger(
    [{ cwd: workspace, path: 'GEMINI.md', agent: 'Gemini' }],
    profileData
  )
  expect(await instructionFilesEntry(host())).not.toBeNull()
})
