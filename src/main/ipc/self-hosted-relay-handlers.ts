import { ipcMain } from 'electron'
import type { SelfHostedRelayConfigInput } from '../../shared/remote-runtime/relay/self-hosted-relay'
import type { SelfHostedRelayStatus } from '#shared/remote-runtime/relay/self-hosted-relay-rpc-contract'
import { initSelfHostedRelayConfigStore } from '../runtime/mobile-cloud-relay/self-hosted-relay-config-store'
import {
  clearSelfHostedRelayConfigStatus,
  clearSelfHostedRelayHostPassword,
  enrollSelfHostedRelayHost,
  generateSelfHostedRelayHostKey,
  listSelfHostedRelayHosts,
  selfHostedRelayStatus,
  setSelfHostedRelayConfig,
  setSelfHostedRelayHostEnrollmentEnabled,
  setSelfHostedRelayHostPassword
} from '../runtime/mobile-cloud-relay/self-hosted-relay-service'

export function registerSelfHostedRelayHandlers(
  getUserDataPath: () => string,
  getOwnRelayHostId: () => string | null = () => null
): void {
  initSelfHostedRelayConfigStore(getUserDataPath())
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

  ipcMain.handle('selfHostedRelay:getStatus', (): SelfHostedRelayStatus =>
    selfHostedRelayStatus(getUserDataPath())
  )

  ipcMain.handle(
    'selfHostedRelay:setConfig',
    (_event, args: Partial<SelfHostedRelayConfigInput> | undefined) =>
      setSelfHostedRelayConfig(getUserDataPath(), args ?? {})
  )

  ipcMain.handle('selfHostedRelay:clearConfig', (): SelfHostedRelayStatus =>
    clearSelfHostedRelayConfigStatus(getUserDataPath())
  )

  ipcMain.handle(
    'selfHostedRelay:setHostPassword',
    async (_event, args: { password: string }) =>
      await setSelfHostedRelayHostPassword(
        getUserDataPath(),
        typeof args?.password === 'string' ? args.password : ''
      )
  )

  ipcMain.handle(
    'selfHostedRelay:generateHostKey',
    async () => await generateSelfHostedRelayHostKey(getUserDataPath())
  )

  ipcMain.handle('selfHostedRelay:setHostEnrollmentEnabled', (_event, args: { enabled: boolean }) =>
    setSelfHostedRelayHostEnrollmentEnabled(getUserDataPath(), args?.enabled === true)
  )

  ipcMain.handle('selfHostedRelay:clearHostPassword', () =>
    clearSelfHostedRelayHostPassword(getUserDataPath())
  )

  ipcMain.handle(
    'selfHostedRelay:listHosts',
    async () => await listSelfHostedRelayHosts(getOwnRelayHostId)
  )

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
    ) => await enrollSelfHostedRelayHost(getUserDataPath(), args)
  )
}
