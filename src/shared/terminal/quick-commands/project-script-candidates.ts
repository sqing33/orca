import { quotePosixShell } from '../../shell/launch/shell-argument-quoting'
import { quotePowerShellLiteral } from '../../shell/launch/powershell-native-argument'

export const PROJECT_SCRIPTS_DIRECTORY = 'scripts'
export const PROJECT_SCRIPT_CANDIDATE_LIMIT = 50
export const PROJECT_SCRIPT_DESCRIPTION_MAX_LENGTH = 120
export const PROJECT_SCRIPT_FILE_HEADER_MAX_BYTES = 2048

export type ProjectScriptKind = 'powershell' | 'bash' | 'zsh' | 'cmd' | 'python' | 'node' | 'go'

export type ProjectScriptFileEntry = {
  fileName: string
  /** Text from the top of the file; only a leading description comment is read. */
  header?: string
}

export type ProjectScriptCandidate = {
  id: string
  label: string
  description?: string
  command: string
  relativePath: string
}

const PROJECT_SCRIPT_KIND_BY_EXTENSION: ReadonlyMap<string, ProjectScriptKind> = new Map([
  ['.ps1', 'powershell'],
  ['.sh', 'bash'],
  ['.bash', 'bash'],
  ['.zsh', 'zsh'],
  ['.cmd', 'cmd'],
  ['.bat', 'cmd'],
  ['.py', 'python'],
  ['.mjs', 'node'],
  ['.js', 'node'],
  ['.cjs', 'node'],
  ['.go', 'go']
])

export function projectScriptKindForFileName(fileName: string): ProjectScriptKind | null {
  const dot = fileName.lastIndexOf('.')
  if (dot <= 0) {
    return null
  }
  return PROJECT_SCRIPT_KIND_BY_EXTENSION.get(fileName.slice(dot).toLowerCase()) ?? null
}

/** The label names the script without its extension: `build-windows.ps1` → `build-windows`. */
export function projectScriptLabelForFileName(fileName: string): string {
  const dot = fileName.lastIndexOf('.')
  const stem = (dot > 0 ? fileName.slice(0, dot) : fileName).trim()
  return stem
}

/** Reads a leading `# description: ...` (or `// description: ...`) comment; comments only. */
export function projectScriptDescriptionFromHeader(header: string | undefined): string | undefined {
  if (!header) {
    return undefined
  }
  for (const line of header.split(/\r?\n/).slice(0, 4)) {
    const match = line.trim().match(/^(?:#|\/\/)\s*(?:description|desc)\s*[:\uFF1A]\s*(.+)$/i)
    if (!match) {
      continue
    }
    const description = match[1].replace(/\s+$/, '').slice(0, PROJECT_SCRIPT_DESCRIPTION_MAX_LENGTH)
    return description || undefined
  }
  return undefined
}

function quoteScriptArgument(value: string, platform: NodeJS.Platform): string {
  return platform === 'win32' ? quotePowerShellLiteral(value) : quotePosixShell(value)
}

/** The command a quick command should type for a script file, or null for an unsupported name. */
export function projectScriptCommandForFileName(
  fileName: string,
  platform: NodeJS.Platform = currentPlatform()
): string | null {
  const kind = projectScriptKindForFileName(fileName)
  if (!kind) {
    return null
  }
  const relativePath = `${PROJECT_SCRIPTS_DIRECTORY}/${fileName}`
  const quoted = quoteScriptArgument(relativePath, platform)
  switch (kind) {
    case 'powershell':
      return `powershell.exe -NoProfile -ExecutionPolicy Bypass -File ${quoted}`
    case 'bash':
      return `bash ${quoted}`
    case 'zsh':
      return `zsh ${quoted}`
    case 'node':
      return `node ${quoted}`
    case 'go':
      return `go run ${quoted}`
    case 'cmd':
      return `cmd.exe /d /c "${relativePath.replace(/\//g, '\\')}"`
    case 'python':
      return `python ${quoted}`
  }
}

function currentPlatform(): NodeJS.Platform {
  return typeof process !== 'undefined' ? process.platform : 'linux'
}

export function collectProjectScriptCandidates(
  files: readonly ProjectScriptFileEntry[],
  platform: NodeJS.Platform = currentPlatform()
): ProjectScriptCandidate[] {
  const candidates: ProjectScriptCandidate[] = []
  for (const file of files) {
    const fileName = file.fileName.trim()
    if (
      !fileName ||
      fileName.startsWith('.') ||
      fileName.includes('/') ||
      fileName.includes('\\')
    ) {
      continue
    }
    const command = projectScriptCommandForFileName(fileName, platform)
    const label = projectScriptLabelForFileName(fileName)
    if (!command || !label) {
      continue
    }
    const description = projectScriptDescriptionFromHeader(file.header)
    candidates.push({
      id: `project-script:${PROJECT_SCRIPTS_DIRECTORY}/${fileName}`.slice(0, 80),
      label,
      ...(description ? { description } : {}),
      command,
      relativePath: `${PROJECT_SCRIPTS_DIRECTORY}/${fileName}`
    })
  }
  candidates.sort(
    (left, right) => left.label.localeCompare(right.label) || left.id.localeCompare(right.id)
  )
  return candidates.slice(0, PROJECT_SCRIPT_CANDIDATE_LIMIT)
}
