import { hostname } from 'node:os'
import { ipcMain } from 'electron'
import {
  readSelfHostedRelayEnv,
  selfHostedRelayEnabled
} from '../../shared/remote-runtime/relay/self-hosted-relay'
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

export function registerSelfHostedRelayHandlers(getUserDataPath: () => string): void {
  for (const channel of [
    'selfHostedRelay:getStatus',
    'selfHostedRelay:setHostPassword',
    'selfHostedRelay:generateHostKey',
    'selfHostedRelay:setHostEnrollmentEnabled',
    'selfHostedRelay:clearHostPassword',
    'selfHostedRelay:listHosts',
    'selfHostedRelay:enrollHost'
  ]) {
    ipcMain.removeHandler(channel)
  }

  ipcMain.handle('selfHostedRelay:getStatus', (): SelfHostedRelayStatus => {
    const config = readSelfHostedRelayEnv()
    const service = hostEnrollmentService(getUserDataPath())
    return {
      selfHosted: selfHostedRelayEnabled(),
      url: config?.url ?? null,
      hostEnrollment: service.getStatus()
    }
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
    const config = readSelfHostedRelayEnv()
    if (!config) {
      return { available: false }
    }
    try {
      const directory = await listSelfHostedHosts(config)
      return { available: true, ...directory }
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
      const config = readSelfHostedRelayEnv()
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
