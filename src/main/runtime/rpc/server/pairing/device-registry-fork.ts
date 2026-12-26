import { planDeviceKeyFork } from './device-key-fork'
import type { DeviceEntry } from './device-entry'

export function forkDeviceKeyRow(input: {
  devices: readonly DeviceEntry[]
  legacyDeviceId: string
  devicePublicKeyB64: string
  label: string
  options: { ephemeral?: boolean }
  save: (devices: DeviceEntry[]) => void
}): DeviceEntry {
  const fork = planDeviceKeyFork(
    input.devices,
    input.legacyDeviceId,
    input.devicePublicKeyB64,
    input.label,
    Date.now(),
    input.options
  )
  if (fork.created) {
    // Remembered so the link is never reported as an outdated client once session keys are gone.
    const next = input.options.ephemeral
      ? fork.nextDevices.map((device) =>
          device.deviceId === input.legacyDeviceId && device.servesSessionBrowsers !== true
            ? { ...device, servesSessionBrowsers: true as const }
            : device
        )
      : fork.nextDevices
    input.save(next)
  }
  return fork.entry
}
