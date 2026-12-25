// Host wiring for MiniMax Code custom provider administration.

import {
  requireLegacyAgentSessionAccountHome,
  type AgentSessionAccountHome
} from '../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { overlayEnvironmentVariables } from '../../../shared/shell/launch/environment-overlay'
import { resolveHostAgentBaseEnvironment } from '../../runtime/agent-session/environment/structured-agent-shell-environment'
import { createMcodeProviderAdmin, type McodeProviderAdmin } from './provider-admin'

export function createMcodeProviderAdminForHost(input: {
  settings: GlobalSettings
  launchEnvironment: (settings: GlobalSettings) => Record<string, string>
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
