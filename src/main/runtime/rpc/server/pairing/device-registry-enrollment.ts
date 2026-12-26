import type { RelayDeviceBinding } from '../../../mobile-cloud-relay/pairing/relay-revoke-outbox'
import {
  isDevicePublicKeyB64,
  sanitizeDeviceLabel
} from '../../../../../shared/remote-runtime/pairing/device-key-proof'
import { fingerprintAuthenticatedPairingCredential } from './device-principal'
import type { DeviceEntry } from './device-entry'

export type EnrolledRuntimeDeviceInput = {
  deviceId: string
  devicePublicKeyB64: string
  name: string
  relayBinding: RelayDeviceBinding
}

export function planEnrolledRuntimeDevice(
  devices: readonly DeviceEntry[],
  input: EnrolledRuntimeDeviceInput,
  now: number
): { entry: DeviceEntry; nextDevices: DeviceEntry[] } {
  if (
    input.deviceId.length === 0 ||
    input.deviceId.length > 128 ||
    !isDevicePublicKeyB64(input.devicePublicKeyB64)
  ) {
    throw new Error('invalid_enrolled_device')
  }
  const existing = devices.find((device) => device.deviceId === input.deviceId)
  if (existing) {
    if (
      existing.scope !== 'runtime' ||
      existing.credentialKind !== 'device-key' ||
      existing.devicePublicKeyB64 !== input.devicePublicKeyB64
    ) {
      throw new Error('enrolled_device_conflict')
    }
    const entry: DeviceEntry = { ...existing, relayBinding: input.relayBinding }
    return {
      entry,
      nextDevices: devices.map((device) => (device === existing ? entry : device))
    }
  }
  if (devices.some((device) => device.devicePublicKeyB64 === input.devicePublicKeyB64)) {
    throw new Error('enrolled_device_conflict')
  }
  const entry: DeviceEntry = {
    deviceId: input.deviceId,
    name: sanitizeDeviceLabel(input.name, 'Client'),
    scope: 'runtime',
    pairingReach: 'network',
    credentialKind: 'device-key',
    devicePublicKeyB64: input.devicePublicKeyB64,
    relayBinding: input.relayBinding,
    callerFingerprint: fingerprintAuthenticatedPairingCredential(`enrolled:${input.deviceId}`),
    pairedAt: now,
    lastSeenAt: 0
  }
  return { entry, nextDevices: [...devices, entry] }
}
