// Sessionless MiniMax Code model listing through `mcode app-server --stdio`.

import { homedir } from 'node:os'
import { join } from 'node:path'
import { agentModelCatalogInputStamp } from '../../native-chat/agent-model-catalog/agent-model-catalog-input-stamp'
import {
  assertStructuredAgentResolutionCurrent,
  type StructuredAgentCommandSettings,
  type StructuredAgentResolutionOperation
} from '../../native-chat/agent-launch/structured-agent-command-resolution'
import type {
  AgentModelCatalogProbe,
  AgentModelCatalogProgress
} from '../../native-chat/agent-model-catalog/agent-model-catalog-discovery'
import type { AgentModelCatalogSuccess } from '../../native-chat/agent-model-catalog/agent-model-catalog-entry'
import { runAgentModelCatalogSession } from '../../native-chat/agent-model-catalog/agent-model-catalog-probe-runner'
import { AgentModelCatalogUnavailableError } from '../../native-chat/agent-model-catalog/agent-model-catalog-unavailable'
import { requireLegacyAgentSessionAccountHome } from '../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { ProviderProcessLaunch } from '../../provider-process/provider-process-launch'
import type { resolveCliCommand } from '../../../shared/shell/command-resolution/node-cli-command-resolution'
import type { AgentCliVersionReader } from '../../agent-launch/preflight/agent-cli-version-probe'
import { AgentCliInstallationError } from '../../native-chat/agent-launch/agent-cli-installation-error'
import { McodeConnection, McodeHttpError, type McodeConnectionOptions } from './connection'
import { minimaxModelSlug, readMcodeModelsOptions } from './model-catalog'
import {
  checkMcodeVersion,
  mcodeAppServerLaunch,
  mcodeRegion,
  resolveMcodeInvocation
} from '../structured/mcode-structured-launch'
import { readMcodeDesktopAuthState, resolveMcodeDesktopAuth } from './desktop-auth'
import { preparePresetMcodeOverlay } from '../../preset-providers/preset-mcode-overlay'

export type McodeSessionlessProbeConnection = Pick<McodeConnection, 'call' | 'close' | 'initialize'>

export type McodeModelCatalogProbeDeps = {
  resolveEnvironment: () => Promise<NodeJS.ProcessEnv>
  resolveSavedEnvironment?: () => Promise<NodeJS.ProcessEnv>
  refreshEnvironmentAfterMiss?: (askedAt: number) => Promise<void>
  resolveCommandSettings?: () => StructuredAgentCommandSettings
  resolveCommand?: typeof resolveCliCommand
  probeVersion?: AgentCliVersionReader
  connect?: (
    launch: ProviderProcessLaunch,
    options?: McodeConnectionOptions
  ) => McodeSessionlessProbeConnection
}

export function connectMcodeSessionlessProbe(
  launch: ProviderProcessLaunch,
  options: McodeConnectionOptions = {}
): McodeSessionlessProbeConnection {
  return new McodeConnection(launch, options)
}

export function createMcodeModelCatalogProbe(
  deps: McodeModelCatalogProbeDeps
): AgentModelCatalogProbe {
  const resolve = async (
    accountHome: Parameters<AgentModelCatalogProbe>[0],
    cwd: string,
    lookup = 'recover',
    operation?: StructuredAgentResolutionOperation
  ) => {
    assertStructuredAgentResolutionCurrent(operation)
    const accountDir = requireLegacyAgentSessionAccountHome(accountHome).path
    const workspace = cwd || homedir()
    const desktopDir = accountDir || join(homedir(), '.minimax')
    const { env, command, prefixArgs } = await resolveMcodeInvocation({
      operation,
      accountDir,
      resolveEnvironment:
        lookup === 'recover'
          ? deps.resolveEnvironment
          : (deps.resolveSavedEnvironment ?? deps.resolveEnvironment),
      commandSettings: deps.resolveCommandSettings?.(),
      resolveCommand: deps.resolveCommand,
      refreshEnvironmentAfterMiss:
        lookup === 'recover' ? deps.refreshEnvironmentAfterMiss : undefined,
      resolveWorkingDirectory: () => workspace
    })
    assertStructuredAgentResolutionCurrent(operation)
    const region = mcodeRegion(env)
    const overlay = await preparePresetMcodeOverlay(desktopDir).catch(() => undefined)
    const authState =
      overlay?.dataDir === undefined
        ? undefined
        : await readMcodeDesktopAuthState(desktopDir, region).catch(() => undefined)
    const authContext = authState?.status === 'authenticated' ? authState.context : undefined
    const launchEnv =
      overlay?.dataDir && authContext ? { ...env, MINIMAX_DATA_DIR: overlay.dataDir } : env
    return {
      identity: { command, prefixArgs, cwd: workspace },
      inputStamp: await agentModelCatalogInputStamp({
        command,
        prefixArgs,
        cwd: workspace,
        env: launchEnv,
        configFiles: [
          join(accountDir, 'config.yaml'),
          join(accountDir, '.config-state.json'),
          ...(overlay?.dataDir && authContext ? [join(overlay.dataDir, 'config.yaml')] : [])
        ],
        inspectInstallPackage: true
      }),
      run: async (
        signal?: AbortSignal,
        runOperation = operation,
        _selectedModels?: readonly string[],
        publish?: AgentModelCatalogProgress
      ): Promise<AgentModelCatalogSuccess> => {
        const operation = runOperation
        if (authState?.status === 'expired') {
          throw new AgentModelCatalogUnavailableError({ reason: 'notSignedIn' })
        }
        const release = await checkMcodeVersion({
          command,
          prefixArgs,
          cwd: workspace,
          env,
          operation
        })
        assertStructuredAgentResolutionCurrent(operation)
        if (release.status === 'tooOld') {
          throw AgentCliInstallationError.tooOld('minimax-code', release)
        }
        const launch = mcodeAppServerLaunch({
          command,
          prefixArgs,
          cwd: workspace,
          env: launchEnv,
          region,
          previous: null,
          workspace,
          ...(overlay?.dataDir && authContext
            ? {
                dataDir: overlay.dataDir,
                authContext,
                refreshAuthContext: () =>
                  resolveMcodeDesktopAuth(desktopDir, region).catch(() => undefined)
              }
            : {})
        })
        return runAgentModelCatalogSession(
          () =>
            (deps.connect ?? connectMcodeSessionlessProbe)(
              launch,
              overlay?.dataDir && authContext
                ? {
                    authContext,
                    refreshAuthContext: () =>
                      resolveMcodeDesktopAuth(desktopDir, region).catch(() => undefined)
                  }
                : {}
            ),
          async (connection): Promise<AgentModelCatalogSuccess> => {
            await connection.initialize()
            let listed
            try {
              listed = await readMcodeModelsOptions(connection, { timeoutMs: null })
            } catch (error) {
              if (
                error instanceof McodeHttpError &&
                (error.status === 401 || error.status === 403)
              ) {
                throw new AgentModelCatalogUnavailableError({ reason: 'notSignedIn' })
              }
              throw error
            }
            assertStructuredAgentResolutionCurrent(operation)
            signal?.throwIfAborted()
            const configured = listed.selected
              ? {
                  model: minimaxModelSlug(listed.selected),
                  ...(listed.selected.default_effort
                    ? { effort: listed.selected.default_effort }
                    : {})
                }
              : undefined
            const success: AgentModelCatalogSuccess = {
              models: listed.models,
              origin: 'probe',
              ...(configured ? { configured, accountKnown: true } : {})
            }
            publish?.(success)
            if (success.models.length === 0) {
              throw new Error('MiniMax Code listed no models')
            }
            return success
          },
          { label: 'minimax-code', signal, timeoutMs: null }
        )
      }
    }
  }
  return Object.assign<AgentModelCatalogProbe, Pick<AgentModelCatalogProbe, 'resolve'>>(
    async (home, options) =>
      (await resolve(home, options?.cwd ?? '', 'recover', options?.operation)).run(
        options?.signal,
        options?.operation,
        options?.selectedModels,
        options?.publish
      ),
    { resolve }
  )
}
