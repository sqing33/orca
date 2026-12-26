import type { EnrollmentPasswordFailure } from '../../../../shared/remote-runtime/pairing/enrollment-password'
import { EnrollmentPasswordStore, type HostEnrollmentStatus } from './enrollment-password-store'

export type { HostEnrollmentStatus } from './enrollment-password-store'
export type { EnrollmentPasswordFailure } from '../../../../shared/remote-runtime/pairing/enrollment-password'

export type HostEnrollmentService = {
  getStatus(): HostEnrollmentStatus
  setPassword(
    password: string
  ): Promise<
    { ok: true; status: HostEnrollmentStatus } | { ok: false; reason: EnrollmentPasswordFailure }
  >
  generateKey(): Promise<{ ok: true; key: string; status: HostEnrollmentStatus }>
  setEnabled(enabled: boolean): { ok: boolean; status: HostEnrollmentStatus }
  clear(): HostEnrollmentStatus
  onHostInfoChanged(listener: () => void): () => void
  getStore(): EnrollmentPasswordStore
}

const services = new Map<string, HostEnrollmentService>()

export function getHostEnrollmentService(userDataPath: string): HostEnrollmentService {
  const existing = services.get(userDataPath)
  if (existing) {
    return existing
  }
  const store = new EnrollmentPasswordStore(userDataPath)
  const listeners = new Set<() => void>()
  const notify = (): void => {
    for (const listener of listeners) {
      try {
        listener()
      } catch (error) {
        console.error('[relay-enrollment] host info listener failed:', error)
      }
    }
  }
  const service: HostEnrollmentService = {
    getStatus: () => store.getStatus(),
    setPassword: async (password) => {
      const result = await store.setPassword(password)
      if (result.ok) {
        notify()
      }
      return result
    },
    generateKey: async () => {
      const result = await store.generateKey()
      notify()
      return result
    },
    setEnabled: (enabled) => {
      const result = store.setEnabled(enabled)
      if (result.ok) {
        notify()
      }
      return result
    },
    clear: () => {
      const status = store.clear()
      notify()
      return status
    },
    onHostInfoChanged: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getStore: () => store
  }
  services.set(userDataPath, service)
  return service
}
