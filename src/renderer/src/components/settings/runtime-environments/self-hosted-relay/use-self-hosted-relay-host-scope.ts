import { useMemo } from 'react'
import type { SelfHostedRelayApi } from '../../../../../../preload/api/self-hosted-relay-api'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId
} from '#shared/execution-host/execution-host'
import { isConnectedRuntimeHostState } from '#shared/remote-runtime/host-status/runtime-host-connection-state'
import { SELF_HOSTED_RELAY_RUNTIME_CAPABILITY } from '#shared/remote-runtime/relay/self-hosted-relay-rpc-contract'
import { useBotHostHas, useBotHostVerified } from '@/lib/bot-host-status'
import { runtimeHostConnectionStateForEntry } from '@/runtime/hosts/connections/runtime-host-connection-state'
import {
  LOCAL_SETTINGS_HOST_SCOPE,
  type SettingsHostScope
} from '@/runtime/hosts/selection/settings-host-scope'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { useRuntimeHostStatusSelector } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { useSettingsHostLabel } from '../../host-scope/use-host-setting'
import { createRemoteSelfHostedRelayApi } from './self-hosted-relay-rpc-api'

/** Resolves which host's self-hosted relay API the section talks to and whether it can answer now. */
export function useSelfHostedRelayHostScope(hostScope?: SettingsHostScope): {
  remoteEnvironmentId: string | null
  api: SelfHostedRelayApi | null | undefined
  hostConnected: boolean
  hostCapable: boolean
  hostVerified: boolean
  hostLabel: string
  canUseHost: boolean
} {
  const remoteEnvironmentId = hostScope ? runtimeTargetEnvironmentId(hostScope.target) : null
  const remoteHostId = remoteEnvironmentId ? toRuntimeExecutionHostId(remoteEnvironmentId) : null
  const remoteApi = useMemo(
    () => (remoteEnvironmentId ? createRemoteSelfHostedRelayApi(remoteEnvironmentId) : null),
    [remoteEnvironmentId]
  )
  const api = remoteEnvironmentId ? remoteApi : window.api.selfHostedRelay
  const hostConnected = useRuntimeHostStatusSelector(remoteEnvironmentId, (entry) =>
    isConnectedRuntimeHostState(runtimeHostConnectionStateForEntry(entry))
  )
  const hostCapable = useBotHostHas(
    remoteHostId ?? LOCAL_EXECUTION_HOST_ID,
    SELF_HOSTED_RELAY_RUNTIME_CAPABILITY
  )
  const hostVerified = useBotHostVerified(remoteHostId ?? LOCAL_EXECUTION_HOST_ID)
  const hostLabel = useSettingsHostLabel(hostScope?.target ?? LOCAL_SETTINGS_HOST_SCOPE.target)
  const canUseHost =
    remoteEnvironmentId === null ||
    (hostScope?.available !== false && hostConnected && hostCapable && hostVerified)
  return {
    remoteEnvironmentId,
    api,
    hostConnected,
    hostCapable,
    hostVerified,
    hostLabel,
    canUseHost
  }
}
