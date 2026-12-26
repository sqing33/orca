import { promoteExchangedTicket } from './pairing-ticket-exchange'
import type { DeviceEntry } from './device-entry'

export function retirePairingTokenRow(
  input: {
    devices: readonly DeviceEntry[]
    save: (devices: DeviceEntry[], options: { durable: true }) => DeviceEntry[]
    getDevice: (deviceId: string) => DeviceEntry | null
  },
  device: DeviceEntry
): DeviceEntry {
  const promoted = promoteExchangedTicket(device)
  try {
    input.save(
      input.devices.map((entry) => (entry === device ? promoted : entry)),
      { durable: true }
    )
    return input.getDevice(device.deviceId) ?? promoted
  } catch (error) {
    console.error('[runtime] Failed to retire an exchanged pairing token:', error)
    return {
      ...device,
      tokenHash: promoted.tokenHash,
      callerFingerprint: promoted.callerFingerprint
    }
  }
}
