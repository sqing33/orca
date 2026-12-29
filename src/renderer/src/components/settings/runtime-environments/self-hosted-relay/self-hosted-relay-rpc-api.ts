import type { SelfHostedRelayApi } from '../../../../../../preload/api/self-hosted-relay-api'
import type { RuntimeClientTarget } from '#shared/remote-runtime/host-catalog/runtime-client-target'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'

/** The same relay settings API, answered by another paired host instead of this app's IPC. */
export function createRemoteSelfHostedRelayApi(environmentId: string): SelfHostedRelayApi {
  const target: RuntimeClientTarget = { kind: 'environment', environmentId }
  return {
    getStatus: () => callRuntimeRpc(target, 'settings.getSelfHostedRelay', null),
    setConfig: (args) => callRuntimeRpc(target, 'settings.setSelfHostedRelayConfig', args),
    clearConfig: () => callRuntimeRpc(target, 'settings.clearSelfHostedRelayConfig', null),
    setHostPassword: (args) =>
      callRuntimeRpc(target, 'settings.setSelfHostedRelayHostPassword', args),
    generateHostKey: () => callRuntimeRpc(target, 'settings.generateSelfHostedRelayHostKey', null),
    setHostEnrollmentEnabled: (args) =>
      callRuntimeRpc(target, 'settings.setSelfHostedRelayHostEnrollmentEnabled', args),
    clearHostPassword: () =>
      callRuntimeRpc(target, 'settings.clearSelfHostedRelayHostPassword', null),
    listHosts: () => callRuntimeRpc(target, 'settings.listSelfHostedRelayHosts', null),
    enrollHost: (args) => callRuntimeRpc(target, 'settings.enrollSelfHostedRelayHost', args)
  }
}
