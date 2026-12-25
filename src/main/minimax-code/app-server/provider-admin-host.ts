// Host wiring for MiniMax Code custom provider administration.

import {
  requireLegacyAgentSessionAccountHome,
  type AgentSessionAccountHome
} from '../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import type { StructuredAgentCommandSettings } from '../../native-chat/agent-launch/structured-agent-command-resolution'
import type { StructuredAgentLaunchEnvSettings } from '../../runtime/agent-session/environment/structured-agent-launch-env'
import { overlayEnvironmentVariables } from '../../../shared/shell/launch/environment-overlay'
import { resolveHostAgentBaseEnvironment } from '../../runtime/agent-session/environment/structured-agent-shell-environment'
import { createMcodeProviderAdmin, type McodeProviderAdmin } from './provider-admin'

type McodeProviderAdminHostSettings = StructuredAgentCommandSettings &
  StructuredAgentLaunchEnvSettings &
  Pick<GlobalSettings, 'nativeChatInheritShellEnvironment' | 'nativeChatShellEnvironmentVariables'>

export function createMcodeProviderAdminForHost(input: {
  settings: McodeProviderAdminHostSettings
  launchEnvironment: (settings: McodeProviderAdminHostSettings) => Record<string, string>
  findAccountHome: () => Promise<AgentSessionAccountHome>
}): McodeProviderAdmin {
  const { settings } = input
  return createMcodeProviderAdmin({
    resolveEnvironment: async () =>
      overlayEnvironmentVariables(
        await resolveHostAgentBaseEnvironment(settings),
        input.launchEnvironment(settings),
        process.platform
      ),
    resolveAccountDir: async () =>
      requireLegacyAgentSessionAccountHome(await input.findAccountHome()).path,
    commandSettings: settings
  })
}
