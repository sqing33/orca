import { expect, it } from 'vitest'
import { agentSessionAccountHome } from '../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { agentSessionRecordFixture } from '../../../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { CODEX_STRUCTURED_AGENT } from '../../../codex/structured/launch/codex-structured-agent-definition'
import {
  composeStructuredLaunchRead,
  type StructuredAgentLaunchSources
} from './structured-agent-launch-composition'

function sources(
  resolveSessionInstructions: StructuredAgentLaunchSources['resolveInstructions'],
  resolveGlobalInstructions: StructuredAgentLaunchSources['resolveGlobalInstructions']
) {
  const record = {
    ...agentSessionRecordFixture(),
    provider: 'codex' as const,
    providerHandleChain: [],
    accountHome: agentSessionAccountHome(CODEX_STRUCTURED_AGENT, '/homes/codex')
  }
  const identity = {
    sessionId: record.sessionId,
    workspaceId: record.location.workspaceId,
    hostId: record.location.executionHostId,
    agent: 'codex' as const,
    providerHandle: null
  }
  const launchSources: StructuredAgentLaunchSources = {
    store: {
      selectWritableRecord: () => ({ kind: 'writable', record }),
      requireWritableRecord: () => record,
      pinLaunchDirectory: async () => record
    },
    resolveWorkspacePath: async () => '/workspace',
    resolveBaseEnvironment: async () => ({}),
    resolveAgentEnvironment: async () => ({}),
    ...(resolveSessionInstructions ? { resolveInstructions: resolveSessionInstructions } : {}),
    ...(resolveGlobalInstructions ? { resolveGlobalInstructions } : {})
  }
  return { definition: CODEX_STRUCTURED_AGENT, launchSources, identity }
}

async function readInstructions(
  resolveSessionInstructions: StructuredAgentLaunchSources['resolveInstructions'],
  resolveGlobalInstructions: StructuredAgentLaunchSources['resolveGlobalInstructions']
): Promise<string | null> {
  const { definition, launchSources, identity } = sources(
    resolveSessionInstructions,
    resolveGlobalInstructions
  )
  let read: string | null = null
  await composeStructuredLaunchRead(definition, launchSources, async (basis) => {
    read = await basis.instructions()
    return { launch: {}, env: {}, inheritedEnvToDelete: [] }
  })(identity)
  return read
}

it('keeps session instructions and appends the global section after them', async () => {
  expect(
    await readInstructions(
      async () => 'Session rules.',
      () => 'Answer in French.'
    )
  ).toBe('Session rules.\n\n## Global instructions (Orca)\n\nAnswer in French.')
})

it('leaves instructions unchanged when the global setting is blank', async () => {
  expect(
    await readInstructions(
      async () => 'Session rules.',
      () => ''
    )
  ).toBe('Session rules.')
  expect(await readInstructions(async () => 'Session rules.', undefined)).toBe('Session rules.')
  expect(await readInstructions(undefined, () => 'Answer in French.')).toBe(
    '## Global instructions (Orca)\n\nAnswer in French.'
  )
  expect(await readInstructions(undefined, () => null)).toBeNull()
})
