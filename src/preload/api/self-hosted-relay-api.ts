import type {
  SelfHostedRelayConfigSaveResult,
  SelfHostedRelayEnrollHostResult,
  SelfHostedRelayEnrollmentToggleResult,
  SelfHostedRelayHostEnrollmentStatus,
  SelfHostedRelayHostKeyResult,
  SelfHostedRelayHostListResult,
  SelfHostedRelayHostPasswordResult,
  SelfHostedRelayStatus
} from '#shared/remote-runtime/relay/self-hosted-relay-rpc-contract'

export type {
  SelfHostedRelayConfigSaveResult,
  SelfHostedRelayEnrollHostResult,
  SelfHostedRelayEnrollmentToggleResult,
  SelfHostedRelayHostEnrollmentStatus,
  SelfHostedRelayHostKeyResult,
  SelfHostedRelayHostListResult,
  SelfHostedRelayHostPasswordResult,
  SelfHostedRelayStatus
}

export type SelfHostedRelayApi = {
  getStatus: () => Promise<SelfHostedRelayStatus>
  setConfig: (args: {
    url: string
    relayAccessKey: string
    groupUserId?: string
    groupProfileId?: string
    groupOrgId?: string
  }) => Promise<SelfHostedRelayConfigSaveResult>
  clearConfig: () => Promise<SelfHostedRelayStatus>
  setHostPassword: (args: { password: string }) => Promise<SelfHostedRelayHostPasswordResult>
  generateHostKey: () => Promise<SelfHostedRelayHostKeyResult>
  setHostEnrollmentEnabled: (args: {
    enabled: boolean
  }) => Promise<SelfHostedRelayEnrollmentToggleResult>
  clearHostPassword: () => Promise<SelfHostedRelayHostEnrollmentStatus>
  listHosts: () => Promise<SelfHostedRelayHostListResult>
  enrollHost: (args: {
    relayHostId: string
    hostPublicKeyB64: string
    name: string
    password: string
    clientName?: string
  }) => Promise<SelfHostedRelayEnrollHostResult>
}
