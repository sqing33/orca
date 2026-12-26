import { hostname } from 'node:os'
import { ipcMain } from 'electron'
import {
  getActiveSelfHostedRelayConfig,
  normalizeSelfHostedRelayConfigInput,
  type SelfHostedRelayConfigInput
} from '../../shared/remote-runtime/relay/self-hosted-relay'
import {
  clearSelfHostedRelayConfig,
  initSelfHostedRelayConfigStore,
  saveSelfHostedRelayConfig
} from '../runtime/mobile-cloud-relay/self-hosted-relay-config-store'
import type { HostDirectoryResponse } from '../../shared/remote-runtime/relay/self-hosted-directory-contract'
import {
  redactRuntimeEnvironment,
  type PublicKnownRuntimeEnvironment
} from '../../shared/remote-runtime/host-catalog/runtime-environments'
import {
  enrollSelfHostedHost,
  listSelfHostedHosts,
  SelfHostedEnrollmentError,
  type SelfHostedEnrollmentErrorCode
} from '../runtime/mobile-cloud-relay/enrollment/relay-enrollment-client'
import { registerEnrolledDeviceKeySigner } from '../runtime/mobile-cloud-relay/enrollment/enrolled-device-key-store'
import {
  getHostEnrollmentService,
  type HostEnrollmentService
} from '../runtime/mobile-cloud-relay/enrollment/relay-enrollment-service'

export type SelfHostedRelayStatus = {
  selfHosted: boolean
  url: string | null
  hostEnrollment: {
    enabled: boolean
    hasPassword: boolean
    updatedAt: number | null
  }
}

export type SelfHostedRelayListHostsResult =
  | { available: false }
  | (HostDirectoryResponse & { available: true })
  | { available: true; error: string; hosts: [] }

export type SelfHostedRelayEnrollResult =
  | {
      ok: true
      environment: PublicKnownRuntimeEnvironment
      updatedExisting: boolean
      deviceId: string
    }
  | { ok: false; code: SelfHostedEnrollmentErrorCode | 'invalid_request'; message: string }

export type SelfHostedRelayConfigSaveResult =
  | { ok: true; status: SelfHostedRelayStatus }
  | { ok: false; reason: 'invalid_url' | 'missing_access_key' }

function hostEnrollmentService(userDataPath: string): HostEnrollmentService {
  registerEnrolledDeviceKeySigner(userDataPath)
  return getHostEnrollmentService(userDataPath)
}

function enrollmentMessage(code: string): string {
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

export function registerSelfHostedRelayHandlers(
  getUserDataPath: () => string,
  getOwnRelayHostId: () => string | null = () => null
): void {
  initSelfHostedRelayConfigStore(getUserDataPath())
  const currentStatus = (): SelfHostedRelayStatus => {
    const config = getActiveSelfHostedRelayConfig()
    const service = hostEnrollmentService(getUserDataPath())
    return {
      selfHosted: config !== null,
      url: config?.url ?? null,
      hostEnrollment: service.getStatus()
    }
  }
  for (const channel of [
    'selfHostedRelay:getStatus',
    'selfHostedRelay:setConfig',
    'selfHostedRelay:clearConfig',
    'selfHostedRelay:setHostPassword',
    'selfHostedRelay:generateHostKey',
    'selfHostedRelay:setHostEnrollmentEnabled',
    'selfHostedRelay:clearHostPassword',
    'selfHostedRelay:listHosts',
    'selfHostedRelay:enrollHost'
  ]) {
    ipcMain.removeHandler(channel)
  }

  ipcMain.handle('selfHostedRelay:getStatus', (): SelfHostedRelayStatus => currentStatus())

  ipcMain.handle(
    'selfHostedRelay:setConfig',
    (_event, args: Partial<SelfHostedRelayConfigInput>): SelfHostedRelayConfigSaveResult => {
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
      saveSelfHostedRelayConfig(getUserDataPath(), normalized.config)
      return { ok: true, status: currentStatus() }
    }
  )

  ipcMain.handle('selfHostedRelay:clearConfig', (): SelfHostedRelayStatus => {
    clearSelfHostedRelayConfig(getUserDataPath())
    return currentStatus()
  })

  ipcMain.handle('selfHostedRelay:setHostPassword', async (_event, args: { password: string }) => {
    const service = hostEnrollmentService(getUserDataPath())
    return await service.setPassword(typeof args?.password === 'string' ? args.password : '')
  })

  ipcMain.handle('selfHostedRelay:generateHostKey', async () => {
    const service = hostEnrollmentService(getUserDataPath())
    return await service.generateKey()
  })

  ipcMain.handle(
    'selfHostedRelay:setHostEnrollmentEnabled',
    (_event, args: { enabled: boolean }) => {
      const service = hostEnrollmentService(getUserDataPath())
      return service.setEnabled(args?.enabled === true)
    }
  )

  ipcMain.handle('selfHostedRelay:clearHostPassword', () => {
    const service = hostEnrollmentService(getUserDataPath())
    return service.clear()
  })

  ipcMain.handle('selfHostedRelay:listHosts', async (): Promise<SelfHostedRelayListHostsResult> => {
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
  })

  ipcMain.handle(
    'selfHostedRelay:enrollHost',
    async (
      _event,
      args: {
        relayHostId: string
        hostPublicKeyB64: string
        name: string
        password: string
        clientName?: string
      }
    ): Promise<SelfHostedRelayEnrollResult> => {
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
      hostEnrollmentService(getUserDataPath())
      try {
        const result = await enrollSelfHostedHost({
          config,
          userDataPath: getUserDataPath(),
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
          return { ok: false, code: error.code, message: enrollmentMessage(error.code) }
        }
        const message = error instanceof Error ? error.message : String(error)
        return { ok: false, code: 'network', message }
      }
    }
  )
}
