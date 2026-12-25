// MiniMax Code custom provider CRUD over its app-server desktop API.

import { homedir } from 'node:os'
import type {
  McodeChannel,
  CreateMcodeChannelParamsInput,
  UpdateMcodeChannelParamsInput
} from '../../../shared/rpc-contract/accounts/mcode-channels-params'
import type { StructuredAgentCommandSettings } from '../../native-chat/agent-launch/structured-agent-command-resolution'
import type { ProviderProcessLaunch } from '../../provider-process/provider-process-launch'
import { McodeConnection } from './connection'
import {
  checkMcodeVersion,
  mcodeAppServerLaunch,
  mcodeRegion,
  resolveMcodeInvocation
} from '../structured/mcode-structured-launch'
import { AgentCliInstallationError } from '../../native-chat/agent-launch/agent-cli-installation-error'
import {
  mapMcodeProvider,
  McodeMutationSchema,
  mcodeErrorText,
  McodeProviderListSchema,
  mergeMcodeModelInputs,
  type McodeProviderInfo
} from './provider-admin-wire'

export type McodeProviderConnection = {
  initialize: () => Promise<unknown>
  call: McodeConnection['call']
  close: () => Promise<unknown>
}

export type McodeProviderAdminDeps = {
  resolveEnvironment?: () => Promise<NodeJS.ProcessEnv>
  accountDir?: string
  resolveAccountDir?: () => Promise<string | undefined>
  commandSettings?: StructuredAgentCommandSettings
  refreshEnvironmentAfterMiss?: (askedAt: number) => Promise<void>
  resolveLaunch?: () => Promise<ProviderProcessLaunch>
  connect?: (launch: ProviderProcessLaunch) => McodeProviderConnection
}

export type McodeProviderAdmin = {
  list: () => Promise<McodeChannel[]>
  create: (input: CreateMcodeChannelParamsInput) => Promise<McodeChannel>
  update: (input: UpdateMcodeChannelParamsInput) => Promise<McodeChannel>
  remove: (providerId: string) => Promise<void>
}

async function resolveLaunch(deps: McodeProviderAdminDeps): Promise<ProviderProcessLaunch> {
  if (deps.resolveLaunch) {
    return deps.resolveLaunch()
  }
  if (!deps.resolveEnvironment) {
    throw new Error('MiniMax Code channel administration needs an environment')
  }
  const workspace = homedir()
  const accountDir = deps.resolveAccountDir ? await deps.resolveAccountDir() : deps.accountDir
  const invocation = await resolveMcodeInvocation({
    resolveEnvironment: deps.resolveEnvironment,
    ...(accountDir ? { accountDir } : {}),
    commandSettings: deps.commandSettings ?? {},
    ...(deps.refreshEnvironmentAfterMiss
      ? { refreshEnvironmentAfterMiss: deps.refreshEnvironmentAfterMiss }
      : {}),
    resolveWorkingDirectory: () => workspace
  })
  const version = await checkMcodeVersion({
    command: invocation.command,
    prefixArgs: invocation.prefixArgs,
    cwd: workspace,
    env: invocation.env
  })
  if (version.status === 'tooOld') {
    throw AgentCliInstallationError.tooOld('minimax-code', version)
  }
  return mcodeAppServerLaunch({
    command: invocation.command,
    prefixArgs: invocation.prefixArgs,
    cwd: workspace,
    env: invocation.env,
    region: mcodeRegion(invocation.env),
    previous: null,
    workspace
  })
}

async function readProviders(connection: McodeProviderConnection): Promise<McodeProviderInfo[]> {
  const raw = await connection.call({ method: 'GET', path: '/model-providers/user/list' })
  const parsed = McodeProviderListSchema.safeParse(raw)
  if (!parsed.success) {
    throw new Error('MiniMax Code returned an unreadable channel list')
  }
  return parsed.data.providers.filter(
    (provider) => provider.kind !== 'oauth' && provider.provider_id.trim().length > 0
  )
}

async function readMutation(
  connection: McodeProviderConnection,
  raw: unknown,
  fallbackId?: string
): Promise<McodeChannel> {
  const parsed = McodeMutationSchema.safeParse(raw)
  if (!parsed.success) {
    throw new Error('MiniMax Code returned an unreadable channel response')
  }
  if (parsed.data.success === false) {
    throw new Error(mcodeErrorText(parsed.data) ?? 'MiniMax Code rejected the channel change')
  }
  if (parsed.data.provider) {
    return mapMcodeProvider(parsed.data.provider)
  }
  const providers = await readProviders(connection)
  const found = fallbackId
    ? providers.find((provider) => provider.provider_id === fallbackId)
    : undefined
  if (!found) {
    throw new Error('MiniMax Code saved the channel but did not return it')
  }
  return mapMcodeProvider(found)
}

export function createMcodeProviderAdmin(deps: McodeProviderAdminDeps): McodeProviderAdmin {
  const withConnection = async <T>(
    operation: (connection: McodeProviderConnection) => Promise<T>
  ): Promise<T> => {
    const launch = await resolveLaunch(deps)
    const connection = deps.connect ? deps.connect(launch) : new McodeConnection(launch, {})
    try {
      await connection.initialize()
      return await operation(connection)
    } finally {
      await connection.close().catch(() => undefined)
    }
  }

  return {
    list: () =>
      withConnection(async (connection) => {
        const providers = await readProviders(connection)
        return providers.map(mapMcodeProvider)
      }),

    create: (input) =>
      withConnection(async (connection) => {
        const raw = await connection.call({
          method: 'POST',
          path: '/model-providers/user/create',
          body: {
            name: input.name,
            base_url: input.baseUrl,
            api_key: input.apiKey,
            api_format: input.apiFormat,
            models: mergeMcodeModelInputs([], input.models),
            save_and_use: false
          }
        })
        return readMutation(connection, raw)
      }),

    update: (input) =>
      withConnection(async (connection) => {
        let models: Record<string, unknown>[] | undefined
        if (input.models !== undefined) {
          const providers = await readProviders(connection)
          const existing = providers.find((provider) => provider.provider_id === input.providerId)
          models = mergeMcodeModelInputs(existing?.models ?? [], input.models)
        }
        const body: Record<string, unknown> = {}
        if (input.name !== undefined) {
          body.name = input.name
        }
        if (input.baseUrl !== undefined) {
          body.base_url = input.baseUrl
        }
        if (input.apiKey !== undefined && input.apiKey.trim()) {
          body.api_key = input.apiKey.trim()
        }
        if (input.apiFormat !== undefined) {
          body.api_format = input.apiFormat
        }
        if (input.enabled !== undefined) {
          body.enabled = input.enabled
        }
        if (models !== undefined) {
          body.models = models
        }
        if (Object.keys(body).length === 0) {
          const providers = await readProviders(connection)
          const existing = providers.find((provider) => provider.provider_id === input.providerId)
          if (!existing) {
            throw new Error('MiniMax Code could not find that channel')
          }
          return mapMcodeProvider(existing)
        }
        const raw = await connection.call({
          method: 'POST',
          path: `/model-providers/user/${encodeURIComponent(input.providerId)}/update`,
          body
        })
        return readMutation(connection, raw, input.providerId)
      }),

    remove: (providerId) =>
      withConnection(async (connection) => {
        const raw = await connection.call({
          method: 'POST',
          path: `/model-providers/user/${encodeURIComponent(providerId)}/delete`
        })
        const parsed = McodeMutationSchema.safeParse(raw ?? {})
        if (!parsed.success) {
          throw new Error('MiniMax Code returned an unreadable channel response')
        }
        if (parsed.data.success === false) {
          throw new Error(
            mcodeErrorText(parsed.data) ?? 'MiniMax Code rejected the channel removal'
          )
        }
      })
  }
}
