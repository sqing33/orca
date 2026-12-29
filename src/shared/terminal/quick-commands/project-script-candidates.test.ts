import { describe, expect, it } from 'vitest'
import {
  PROJECT_SCRIPT_CANDIDATE_LIMIT,
  collectProjectScriptCandidates,
  projectScriptDescriptionFromHeader,
  projectScriptKindForFileName
} from './project-script-candidates'

describe('project script candidates', () => {
  it('maps the supported script extensions to their runner', () => {
    expect(projectScriptKindForFileName('build.ps1')).toBe('powershell')
    expect(projectScriptKindForFileName('build.SH')).toBe('bash')
    expect(projectScriptKindForFileName('deploy.cmd')).toBe('cmd')
    expect(projectScriptKindForFileName('deploy.BAT')).toBe('cmd')
    expect(projectScriptKindForFileName('test.py')).toBe('python')
    expect(projectScriptKindForFileName('build.BASH')).toBe('bash')
    expect(projectScriptKindForFileName('dev.zsh')).toBe('zsh')
    expect(projectScriptKindForFileName('upload.mjs')).toBe('node')
    expect(projectScriptKindForFileName('tool.js')).toBe('node')
    expect(projectScriptKindForFileName('helper.cjs')).toBe('node')
    expect(projectScriptKindForFileName('gen.go')).toBe('go')
    expect(projectScriptKindForFileName('build.txt')).toBeNull()
    expect(projectScriptKindForFileName('no-extension')).toBeNull()
  })

  it('builds the platform command for each script kind', () => {
    expect(
      collectProjectScriptCandidates([{ fileName: 'build-windows.ps1' }], 'win32')[0]?.command
    ).toBe("powershell.exe -NoProfile -ExecutionPolicy Bypass -File 'scripts/build-windows.ps1'")
    expect(collectProjectScriptCandidates([{ fileName: 'test.sh' }], 'linux')[0]?.command).toBe(
      "bash 'scripts/test.sh'"
    )
    expect(collectProjectScriptCandidates([{ fileName: 'build.cmd' }], 'win32')[0]?.command).toBe(
      'cmd.exe /d /c "scripts\\build.cmd"'
    )
    expect(collectProjectScriptCandidates([{ fileName: 'tool.py' }], 'darwin')[0]?.command).toBe(
      "python 'scripts/tool.py'"
    )
    expect(collectProjectScriptCandidates([{ fileName: 'upload.mjs' }], 'win32')[0]?.command).toBe(
      "node 'scripts/upload.mjs'"
    )
    expect(collectProjectScriptCandidates([{ fileName: 'dev.zsh' }], 'darwin')[0]?.command).toBe(
      "zsh 'scripts/dev.zsh'"
    )
    expect(collectProjectScriptCandidates([{ fileName: 'gen.go' }], 'win32')[0]?.command).toBe(
      "go run 'scripts/gen.go'"
    )
  })

  it('turns file names into labels and reads a leading description comment', () => {
    const [candidate] = collectProjectScriptCandidates(
      [{ fileName: 'build-windows.ps1', header: '# description: Build the Windows installer\n' }],
      'win32'
    )
    expect(candidate?.label).toBe('build-windows')
    expect(candidate?.description).toBe('Build the Windows installer')
    expect(candidate?.relativePath).toBe('scripts/build-windows.ps1')
    expect(projectScriptDescriptionFromHeader('# desc: 构建\n')).toBe('构建')
    expect(projectScriptDescriptionFromHeader('#!/usr/bin/env bash\n# description: hi')).toBe('hi')
    expect(projectScriptDescriptionFromHeader('#!/usr/bin/env bash\n')).toBeUndefined()
    expect(
      projectScriptDescriptionFromHeader('#!/usr/bin/env node\n// description: 手动上传安装包\n')
    ).toBe('手动上传安装包')
  })

  it('ignores hidden files and non-script entries, sorts by label and caps the list', () => {
    const files = [
      { fileName: '.hidden.sh' },
      { fileName: 'README.md' },
      { fileName: 'z.sh' },
      { fileName: 'a.py' },
      ...Array.from({ length: PROJECT_SCRIPT_CANDIDATE_LIMIT + 5 }, (_, i) => ({
        fileName: `gen-${String(i).padStart(2, '0')}.sh`
      }))
    ]
    const candidates = collectProjectScriptCandidates(files, 'linux')
    expect(candidates[0]?.label).toBe('a')
    expect(candidates).toHaveLength(PROJECT_SCRIPT_CANDIDATE_LIMIT)
    expect(candidates.some((c) => c.label === '.hidden' || c.label === 'README')).toBe(false)
  })
})
