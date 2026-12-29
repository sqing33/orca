import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import type { HostDirectoryResponse } from './self-hosted-directory-contract'
import type { EnrollmentPasswordFailure } from '../pairing/enrollment-password'
import type { PublicKnownRuntimeEnvironment } from '../host-catalog/runtime-environments'

/** A host without this capability has none of the settings.selfHostedRelay* RPCs. */
export const SELF_HOSTED_RELAY_RUNTIME_CAPABILITY = 'settings.self-hosted-relay.v1' as const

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
  | ({ available: true } & HostDirectoryResponse)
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

export type SelfHostedRelayHostPasswordResult =
  | { ok: true; status: SelfHostedRelayHostEnrollmentStatus }
  | { ok: false; reason: EnrollmentPasswordFailure }

export type SelfHostedRelayHostKeyResult = {
  ok: true
  key: string
  status: SelfHostedRelayHostEnrollmentStatus
}

export type SelfHostedRelayEnrollmentToggleResult = {
  ok: boolean
  status: SelfHostedRelayHostEnrollmentStatus
}

export const SelfHostedRelaySetConfigParamsSchema = lazyZodSchema(() =>
  z
    .object({
      url: z.string().max(2048),
      relayAccessKey: z.string().max(8192),
      groupUserId: z.string().max(256).optional(),
      groupProfileId: z.string().max(256).optional(),
      groupOrgId: z.string().max(256).optional()
    })
    .strict()
)

export const SelfHostedRelayHostPasswordParamsSchema = lazyZodSchema(() =>
  z.object({ password: z.string().max(512) }).strict()
)

export const SelfHostedRelayHostEnrollmentEnabledParamsSchema = lazyZodSchema(() =>
  z.object({ enabled: z.boolean() }).strict()
)

export const SelfHostedRelayEnrollHostParamsSchema = lazyZodSchema(() =>
  z
    .object({
      relayHostId: z.string().min(1).max(256),
      hostPublicKeyB64: z.string().min(1).max(256),
      name: z.string().max(256),
      password: z.string().max(512),
      clientName: z.string().max(128).optional()
    })
    .strict()
)

export type SelfHostedRelayRpcResults = {
  'settings.getSelfHostedRelay': SelfHostedRelayStatus
  'settings.setSelfHostedRelayConfig': SelfHostedRelayConfigSaveResult
  'settings.clearSelfHostedRelayConfig': SelfHostedRelayStatus
  'settings.setSelfHostedRelayHostPassword': SelfHostedRelayHostPasswordResult
  'settings.generateSelfHostedRelayHostKey': SelfHostedRelayHostKeyResult
  'settings.setSelfHostedRelayHostEnrollmentEnabled': SelfHostedRelayEnrollmentToggleResult
  'settings.clearSelfHostedRelayHostPassword': SelfHostedRelayHostEnrollmentStatus
  'settings.listSelfHostedRelayHosts': SelfHostedRelayHostListResult
  'settings.enrollSelfHostedRelayHost': SelfHostedRelayEnrollHostResult
}
