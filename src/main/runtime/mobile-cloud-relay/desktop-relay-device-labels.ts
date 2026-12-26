import type { DeviceEntry } from '../rpc/server/pairing/device-entry'
import { mobileDeviceLabelSpecificity } from '../../../shared/remote-runtime/pairing/mobile-device-label'

export function hostDeviceLabels(
  devices: readonly DeviceEntry[]
): { relayDeviceId: string; label: string }[] {
  const relayDeviceIds = new Map<string, string>()
  for (const device of devices) {
    if (device.relayBinding) {
      relayDeviceIds.set(device.deviceId, device.relayBinding.relayDeviceId)
    }
  }
  const labels = new Map<string, string>()
  for (const device of devices) {
    const relayDeviceId =
      device.relayBinding?.relayDeviceId ??
      (device.forkedFrom ? relayDeviceIds.get(device.forkedFrom) : undefined)
    if (!relayDeviceId || mobileDeviceLabelSpecificity(device.name) === 0) {
      continue
    }
    const current = labels.get(relayDeviceId)
    if (
      !current ||
      mobileDeviceLabelSpecificity(device.name) > mobileDeviceLabelSpecificity(current)
    ) {
      labels.set(relayDeviceId, device.name.slice(0, 64))
    }
  }
  return [...labels].map(([relayDeviceId, label]) => ({ relayDeviceId, label }))
}
