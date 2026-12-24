import { ipcRenderer } from 'electron'
import type { PreloadApi } from '../api-types'

export const selfHostedRelayApi = {
  getStatus: () => ipcRenderer.invoke('selfHostedRelay:getStatus'),
  setHostPassword: (args: { password: string }) =>
    ipcRenderer.invoke('selfHostedRelay:setHostPassword', args),
  generateHostKey: () => ipcRenderer.invoke('selfHostedRelay:generateHostKey'),
  setHostEnrollmentEnabled: (args: { enabled: boolean }) =>
    ipcRenderer.invoke('selfHostedRelay:setHostEnrollmentEnabled', args),
  clearHostPassword: () => ipcRenderer.invoke('selfHostedRelay:clearHostPassword'),
  listHosts: () => ipcRenderer.invoke('selfHostedRelay:listHosts'),
  enrollHost: (args: {
    relayHostId: string
    hostPublicKeyB64: string
    name: string
    password: string
    clientName?: string
  }) => ipcRenderer.invoke('selfHostedRelay:enrollHost', args)
} satisfies PreloadApi['selfHostedRelay']
