// Resolves the `mcode` executable and the app-server launch a MiniMax Code chat runs.

import { homedir } from 'node:os'
import { join } from 'node:path'
import type { StructuredAgentLaunchPartResolver } from '../../runtime/agent-session/launch/structured-agent-launch-composition'
import {
  resolveAgainAfterRefreshOnMissingProgram,
  resolveStructuredAgentCommandAsync,
  type StructuredAgentCommand,
  type StructuredAgentCommandSettings,
  type StructuredAgentResolutionOperation
} from '../../native-chat/agent-launch/structured-agent-command-resolution'
import type {
  AgentCliVersionCheck,
  AgentCliVersionReader
} from '../../agent-launch/preflight/agent-cli-version-probe'
import { checkAgentCliVersion } from '../../agent-launch/preflight/agent-cli-version-probe'
import { AgentCliInstallationError } from '../../native-chat/agent-launch/agent-cli-installation-error'
import type { resolveCliCommand } from '../../../shared/shell/command-resolution/node-cli-command-resolution'
import {
  inheritWindowsDiscoveryPath,
  readWindowsDiscoveryPath
} from '../../pty/environment/windows-app-path'
import {
  agentSessionProviderHandleChainHead,
  type AgentSessionProviderHandleLink
} from '../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import { agentSessionProviderHandleKey } from '../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import type { SavedProviderTurnReads } from '../../native-chat/agent-session-journal/chat-reads/journal-provider-turn-saved'
import { nothingExchangedOn } from '../../native-chat/agent-session-journal/chat-reads/journal-provider-turn-saved'
import { requireLegacyAgentSessionAccountHome } from '../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { linkedSkillsSection } from '../../native-chat/native-chat-skill-roots'
import { MCODE_MINIMUM_VERSIONS } from '../app-server/protocol'
import { deliverMcodeInstructions } from './mcode-instructions'
import type { McodeDesktopAuthContext } from '../app-server/desktop-auth'
import { readMcodeDesktopAuthState, resolveMcodeDesktopAuth } from '../app-server/desktop-auth'
import { preparePresetMcodeOverlay } from '../../preset-providers/preset-mcode-overlay'
import { AgentSessionAcquisitionRefusal } from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'

export type McodeRegion = 'cn' | 'global'

/** What a fresh conversation records when the provider cannot restore the saved one. */
export type McodeResumeReplacement = Pick<
  AgentSessionProviderHandleLink,
  'supersedesKey' | 'replaces'
>

export type McodeResolvedLaunch = {
  command: string
  prefixArgs: string[]
  cwd: string
  env: Record<string, string>
  region: McodeRegion
  previous: AgentSessionProviderHandleLink | null
  resumeSessionId?: string
  /** Provenance for the fresh conversation a failed resume falls back to. */
  resumeReplacement?: McodeResumeReplacement
  /** The app-server's own workspace, always the chat's launch folder. */
  workspace: string
  /** Orca-owned data directory carrying preset provider rows; absent keeps the account's own. */
  dataDir?: string
  /** Desktop sign-in handed to an Orca-owned directory; never part of the child environment. */
  authContext?: McodeDesktopAuthContext
  /** Rereads the desktop sign-in for an Orca-owned directory, for token expiry and refresh. */
  refreshAuthContext?: () => Promise<McodeDesktopAuthContext | undefined>
}

export type McodeLaunchPartDeps = {
  resolveCommand?: typeof resolveCliCommand
  probeVersion?: AgentCliVersionReader
  savedSession?: SavedProviderTurnReads
}

/** An unsaved creation is superseded in place; a saved conversation that cannot reopen is replaced. */
export async function mcodeResumeReplacementFor(input: {
  previous: AgentSessionProviderHandleLink
  sessionId: string
  savedSession?: SavedProviderTurnReads
  now?: number
}): Promise<McodeResumeReplacement> {
  const { previous, sessionId, savedSession, now = Date.now() } = input
  const key = agentSessionProviderHandleKey(previous.handle)
  if (
    previous.origin === 'created' &&
    savedSession &&
    (await nothingExchangedOn(
      savedSession,
      sessionId,
      previous.handle.nativeId,
      previous.mintedAtFence
    ))
  ) {
    return { supersedesKey: key }
  }
  return { replaces: { key, reason: 'restore-failed', replacedAt: now } }
}

export function checkMcodeVersion(
  launch: {
    operation?: StructuredAgentResolutionOperation
    command: string
    prefixArgs?: readonly string[]
    cwd: string
    env: Record<string, string>
  },
  read?: AgentCliVersionReader
): Promise<AgentCliVersionCheck> {
  const { command: program, prefixArgs, cwd, env, operation } = launch
  return checkAgentCliVersion(
    { program, prefixArgs, cwd, env, operation },
    MCODE_MINIMUM_VERSIONS,
    read
  )
}

export function mcodeRegion(env: Readonly<Record<string, string>>): McodeRegion {
  return env.MINIMAX_REGION?.trim().toLowerCase() === 'global' ? 'global' : 'cn'
}

function definedEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const next: Record<string, string> = {}
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined) {
      next[key] = value
    }
  }
  return next
}

/** Resolve `mcode` the same way terminal launches do, including the deferred `~/.minimax-code/bin` install. */
export function resolveMcodeInvocation(deps: {
  operation?: StructuredAgentResolutionOperation
  accountDir?: string
  resolveEnvironment: () => Promise<NodeJS.ProcessEnv>
  commandSettings?: StructuredAgentCommandSettings
  resolveCommand?: typeof resolveCliCommand
  refreshEnvironmentAfterMiss?: (askedAt: number) => Promise<void>
  resolveWorkingDirectory?: () => Promise<string> | string
}): Promise<StructuredAgentCommand & { env: Record<string, string> }> {
  return resolveAgainAfterRefreshOnMissingProgram(
    async () => {
      const sourceEnv = await deps.resolveEnvironment()
      const env = definedEnv(sourceEnv)
      inheritWindowsDiscoveryPath(sourceEnv, env)
      if (deps.accountDir) {
        env.MINIMAX_DATA_DIR = deps.accountDir
      }
      const homePath = env.HOME ?? env.USERPROFILE
      const pathEnv = readWindowsDiscoveryPath(env) ?? env.PATH ?? env.Path ?? null
      const options = { pathEnv, ...(homePath ? { homePath } : {}) }
      const command = deps.resolveCommand
        ? { command: deps.resolveCommand('mcode', options), prefixArgs: [] }
        : await resolveStructuredAgentCommandAsync(
            'minimax-code',
            deps.commandSettings ?? {},
            options,
            { command: 'mcode' }
          )
      return { env, ...command }
    },
    deps.refreshEnvironmentAfterMiss,
    { env: ({ env }) => env, cwd: deps.resolveWorkingDirectory },
    deps.operation
  )
}

export function mcodeLaunchPart(
  deps: McodeLaunchPartDeps = {}
): StructuredAgentLaunchPartResolver<McodeResolvedLaunch> {
  return async (basis) => {
    const { record } = basis
    const accountHome = requireLegacyAgentSessionAccountHome(record.accountHome)
    const cwd = await basis.launchDirectory()
    const envIn = await basis.environment()
    const desktopDir = accountHome.path || join(homedir(), '.minimax')
    const env = { ...envIn, MINIMAX_DATA_DIR: desktopDir }
    const {
      command,
      prefixArgs,
      env: resolvedEnv
    } = await resolveMcodeInvocation({
      resolveEnvironment: async () => env,
      commandSettings: basis.commandSettings(),
      resolveCommand: deps.resolveCommand,
      refreshEnvironmentAfterMiss: basis.refreshAfterMissingProgram,
      resolveWorkingDirectory: () => cwd
    })
    const region = mcodeRegion(resolvedEnv)
    let dataDir: string | undefined
    let authContext: McodeDesktopAuthContext | undefined
    let refreshAuthContext: McodeResolvedLaunch['refreshAuthContext']
    const overlay = await preparePresetMcodeOverlay(desktopDir).catch(() => undefined)
    if (overlay?.dataDir) {
      const authState = await readMcodeDesktopAuthState(desktopDir, region).catch(() => undefined)
      if (authState?.status === 'expired') {
        throw new AgentSessionAcquisitionRefusal(
          'MiniMax Code desktop sign-in has expired',
          'notSignedIn'
        )
      }
      if (authState?.status === 'authenticated') {
        dataDir = overlay.dataDir
        authContext = authState.context
        refreshAuthContext = () =>
          resolveMcodeDesktopAuth(desktopDir, region).catch(() => undefined)
      }
    }
    const launchEnv = {
      ...resolvedEnv,
      MINIMAX_DATA_DIR: dataDir ?? desktopDir
    }
    const launchVersion = await checkMcodeVersion(
      { command, prefixArgs, cwd, env: launchEnv },
      deps.probeVersion
    )
    if (launchVersion.status === 'tooOld') {
      throw AgentCliInstallationError.tooOld('minimax-code', launchVersion)
    }
    const previous = agentSessionProviderHandleChainHead(record.providerHandleChain)
    const instructions = await basis.instructions(
      linkedSkillsSection((await basis.linkedSkills()).projects, [])
    )
    if (instructions) {
      await deliverMcodeInstructions(cwd, instructions)
    }
    const resumeSessionId =
      previous?.handle.transport === 'mcode-app-server' &&
      previous.handle.agent === 'minimax-code' &&
      typeof previous.handle.nativeId === 'string' &&
      previous.handle.nativeId.length > 0
        ? previous.handle.nativeId
        : undefined
    const resumeReplacement =
      resumeSessionId && previous
        ? await mcodeResumeReplacementFor({
            previous,
            sessionId: record.sessionId,
            ...(deps.savedSession ? { savedSession: deps.savedSession } : {})
          })
        : undefined
    return {
      launch: {
        command,
        prefixArgs,
        cwd,
        env: launchEnv,
        region,
        previous,
        ...(resumeSessionId ? { resumeSessionId } : {}),
        ...(resumeReplacement ? { resumeReplacement } : {}),
        workspace: cwd,
        ...(dataDir && authContext ? { dataDir, authContext } : {}),
        ...(refreshAuthContext ? { refreshAuthContext } : {})
      },
      env: launchEnv,
      inheritedEnvToDelete: []
    }
  }
}

/** The app-server launch; workspace and data dir travel as flags/env so one process owns one chat. */
export function mcodeAppServerLaunch(resolved: McodeResolvedLaunch): {
  command: string
  args: string[]
  cwd: string
  env: Record<string, string>
} {
  return {
    command: resolved.command,
    args: [
      ...resolved.prefixArgs,
      'app-server',
      '--stdio',
      '--workspace',
      resolved.workspace,
      '--region',
      resolved.region,
      ...(resolved.dataDir && resolved.authContext
        ? ['--data-dir', resolved.dataDir, '--auth-mode', 'desktop']
        : [])
    ],
    cwd: resolved.cwd,
    env: resolved.env
  }
}
