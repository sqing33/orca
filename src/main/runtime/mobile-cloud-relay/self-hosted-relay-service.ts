import { hostname } from 'node:os'
import {
  getActiveSelfHostedRelayConfig,
  normalizeSelfHostedRelayConfigInput,
  type SelfHostedRelayConfigInput
} from '#shared/remote-runtime/relay/self-hosted-relay'
import type {
  SelfHostedRelayConfigSaveResult,
  SelfHostedRelayEnrollHostResult,
  SelfHostedRelayEnrollmentToggleResult,
  SelfHostedRelayHostKeyResult,
  SelfHostedRelayHostListResult,
  SelfHostedRelayHostPasswordResult,
  SelfHostedRelayStatus
} from '#shared/remote-runtime/relay/self-hosted-relay-rpc-contract'
import { redactRuntimeEnvironment } from '#shared/remote-runtime/host-catalog/runtime-environments'
import {
  clearSelfHostedRelayConfig,
  saveSelfHostedRelayConfig
} from './self-hosted-relay-config-store'
import {
  enrollSelfHostedHost,
  listSelfHostedHosts,
  SelfHostedEnrollmentError,
  type SelfHostedEnrollmentErrorCode
} from './enrollment/relay-enrollment-client'
import { registerEnrolledDeviceKeySigner } from './enrollment/enrolled-device-key-store'
import {
  getHostEnrollmentService,
  type HostEnrollmentService
} from './enrollment/relay-enrollment-service'

export function selfHostedRelayHostEnrollmentService(userDataPath: string): HostEnrollmentService {
  registerEnrolledDeviceKeySigner(userDataPath)
  return getHostEnrollmentService(userDataPath)
}

export function selfHostedRelayStatus(userDataPath: string): SelfHostedRelayStatus {
  const config = getActiveSelfHostedRelayConfig()
  const service = selfHostedRelayHostEnrollmentService(userDataPath)
  return {
    selfHosted: config !== null,
    url: config?.url ?? null,
    hostEnrollment: service.getStatus()
  }
}

export function setSelfHostedRelayConfig(
  userDataPath: string,
  args: Partial<SelfHostedRelayConfigInput>
): SelfHostedRelayConfigSaveResult {
  const normalized = normalizeSelfHostedRelayConfigInput({
    url: typeof args?.url === 'string' ? args.url : '',
    relayAccessKey: typeof args?.relayAccessKey === 'string' ? args.relayAccessKey : '',
    groupUserId: typeof args?.groupUserId === 'string' ? args.groupUserId : undefined,
    groupProfileId: typeof args?.groupProfileId === 'string' ? args.groupProfileId : undefined,
    groupOrgId: typeof args?.groupOrgId === 'string' ? args.groupOrgId : undefined
  })
  if (!normalized.ok) {
    return { ok: false, reason: normalized.reason }
  }
  saveSelfHostedRelayConfig(userDataPath, normalized.config)
  return { ok: true, status: selfHostedRelayStatus(userDataPath) }
}

export function clearSelfHostedRelayConfigStatus(userDataPath: string): SelfHostedRelayStatus {
  clearSelfHostedRelayConfig(userDataPath)
  return selfHostedRelayStatus(userDataPath)
}

export async function setSelfHostedRelayHostPassword(
  userDataPath: string,
  password: string
): Promise<SelfHostedRelayHostPasswordResult> {
  return await selfHostedRelayHostEnrollmentService(userDataPath).setPassword(password)
}

export async function generateSelfHostedRelayHostKey(
  userDataPath: string
): Promise<SelfHostedRelayHostKeyResult> {
  return await selfHostedRelayHostEnrollmentService(userDataPath).generateKey()
}

export function setSelfHostedRelayHostEnrollmentEnabled(
  userDataPath: string,
  enabled: boolean
): SelfHostedRelayEnrollmentToggleResult {
  return selfHostedRelayHostEnrollmentService(userDataPath).setEnabled(enabled)
}

export function clearSelfHostedRelayHostPassword(userDataPath: string) {
  return selfHostedRelayHostEnrollmentService(userDataPath).clear()
}

export async function listSelfHostedRelayHosts(
  getOwnRelayHostId: () => string | null = () => null
): Promise<SelfHostedRelayHostListResult> {
  const config = getActiveSelfHostedRelayConfig()
  if (!config) {
    return { available: false }
  }
  try {
    const directory = await listSelfHostedHosts(config)
    const ownHostId = getOwnRelayHostId()
    return {
      available: true,
      ...directory,
      hosts: ownHostId
        ? directory.hosts.filter((host) => host.relayHostId !== ownHostId)
        : directory.hosts
    }
  } catch (error) {
    return {
      available: true,
      error: error instanceof SelfHostedEnrollmentError ? error.code : 'network',
      hosts: []
    }
  }
}

export function selfHostedRelayEnrollmentMessage(code: SelfHostedEnrollmentErrorCode): string {
  switch (code) {
    case 'invalid_proof':
      return 'The password or key was not accepted.'
    case 'enrollment_disabled':
      return 'Password enrollment is turned off on that host.'
    case 'enrollment_expired':
      return 'The enrollment request expired. Try again.'
    case 'rate_limited':
      return 'Too many attempts. Wait a moment and try again.'
    case 'host_unavailable':
      return 'That host is offline or not connected to the relay.'
    case 'enrollment_unsupported':
      return 'That host does not support password enrollment. Use a pairing link instead.'
    case 'host_timeout':
      return 'The host did not answer in time. Try again.'
    default:
      return 'Could not reach the self-hosted relay.'
  }
}

export async function enrollSelfHostedRelayHost(
  userDataPath: string,
  args: {
    relayHostId: string
    hostPublicKeyB64: string
    name: string
    password: string
    clientName?: string
  }
): Promise<SelfHostedRelayEnrollHostResult> {
  const config = getActiveSelfHostedRelayConfig()
  if (!config) {
    return {
      ok: false,
      code: 'invalid_request',
      message: 'Self-hosted relay is not configured on this computer.'
    }
  }
  if (
    typeof args?.relayHostId !== 'string' ||
    typeof args?.hostPublicKeyB64 !== 'string' ||
    typeof args?.password !== 'string'
  ) {
    return { ok: false, code: 'invalid_request', message: 'Missing enrollment details.' }
  }
  selfHostedRelayHostEnrollmentService(userDataPath)
  try {
    const result = await enrollSelfHostedHost({
      config,
      userDataPath,
      relayHostId: args.relayHostId,
      hostPublicKeyB64: args.hostPublicKeyB64,
      password: args.password,
      clientName: args.clientName?.trim() || hostname() || 'Orca Client',
      name: args.name?.trim() || args.relayHostId
    })
    return {
      ok: true,
      environment: redactRuntimeEnvironment(result.environment),
      updatedExisting: result.updatedExisting,
      deviceId: result.deviceId
    }
  } catch (error) {
    if (error instanceof SelfHostedEnrollmentError) {
      return { ok: false, code: error.code, message: selfHostedRelayEnrollmentMessage(error.code) }
    }
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, code: 'network', message }
  }
}
