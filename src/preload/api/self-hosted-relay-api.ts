import type { HostDirectoryEntry } from '../../shared/remote-runtime/relay/self-hosted-directory-contract'
import type { EnrollmentPasswordFailure } from '../../shared/remote-runtime/pairing/enrollment-password'
import type { PublicKnownRuntimeEnvironment } from '../../shared/remote-runtime/host-catalog/runtime-environments'

export type SelfHostedRelayHostEnrollmentStatus = {
  enabled: boolean
  hasPassword: boolean
  updatedAt: number | null
}

export type SelfHostedRelayStatus = {
  selfHosted: boolean
  url: string | null
  hostEnrollment: SelfHostedRelayHostEnrollmentStatus
}

export type SelfHostedRelayHostListResult =
  | { available: false }
  | {
      available: true
      directorUrl: string
      cellUrl: string
      hosts: HostDirectoryEntry[]
    }
  | { available: true; error: string; hosts: [] }

export type SelfHostedRelayEnrollHostResult =
  | {
      ok: true
      environment: PublicKnownRuntimeEnvironment
      updatedExisting: boolean
      deviceId: string
    }
  | { ok: false; code: string; message: string }

export type SelfHostedRelayConfigSaveResult =
  | { ok: true; status: SelfHostedRelayStatus }
  | { ok: false; reason: 'invalid_url' | 'missing_access_key' }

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
  setHostPassword: (args: {
    password: string
  }) => Promise<
    | { ok: true; status: SelfHostedRelayHostEnrollmentStatus }
    | { ok: false; reason: EnrollmentPasswordFailure }
  >
  generateHostKey: () => Promise<{
    ok: true
    key: string
    status: SelfHostedRelayHostEnrollmentStatus
  }>
  setHostEnrollmentEnabled: (args: {
    enabled: boolean
  }) => Promise<{ ok: boolean; status: SelfHostedRelayHostEnrollmentStatus }>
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
