import type { AcpLaunchSpec } from '../acp/launch/acp-launch-contract'
import { MINIMAX_CODE_LAUNCH_SPEC } from '../minimax-code/minimax-code-acp-launch-spec'
import { isLegacyAgentSessionAccountHome } from '../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { preparePresetMcodeOverlay } from './preset-mcode-overlay'

const baseAccount = MINIMAX_CODE_LAUNCH_SPEC.account

/** Official MiniMax Code ACP spec plus Orca's preset-provider data directory overlay. */
export const PRESET_MINIMAX_CODE_LAUNCH_SPEC: AcpLaunchSpec = {
  ...MINIMAX_CODE_LAUNCH_SPEC,
  account: {
    ...baseAccount,
    resolve: async (input) => {
      const home = await baseAccount.resolve(input)
      if (!isLegacyAgentSessionAccountHome(home)) {
        return home
      }
      const overlay = await preparePresetMcodeOverlay(home.path).catch(() => undefined)
      if (!overlay?.dataDir) {
        return home
      }
      return { ...home, path: overlay.dataDir }
    }
  }
}
