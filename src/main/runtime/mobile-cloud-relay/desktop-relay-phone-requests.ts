import type { MobilePairingConnectionContext } from '../rpc/server/runtime-rpc-pairing-types'
import type {
  DeviceCredentialInstalled,
  PairingGetEndpointsParams,
  PairingGetEndpointsResult,
  PairingProvisionRelayParams
} from '../../../shared/remote-runtime/relay/mobile-relay-credential-contract'
import type { RelayDeviceBinding } from './pairing/relay-revoke-outbox'
import { pairingAuthorizationForContext } from './pairing/relay-pairing-authorization'
import type { RelaySessionBroker } from './session-lifecycle/relay-session-broker'

const PHONE_REQUEST_READINESS_WAIT_MS = 10_000

export function resolveRelayBindingDeviceId(
  registry:
    | {
        getDevice(deviceId: string): {
          forkedFrom?: string
          relayBinding?: unknown
        } | null
      }
    | null
    | undefined,
  deviceId: string
): string {
  const parent = registry?.getDevice(deviceId)?.forkedFrom
  return parent && registry?.getDevice(parent)?.relayBinding ? parent : deviceId
}

export function assertRelayHostMatches(
  context: MobilePairingConnectionContext,
  relayHostId: string
): void {
  if (context.transport.transport === 'relay' && context.transport.relayHostId !== relayHostId) {
    throw new Error('stale_relay_connection')
  }
}

export type DesktopRelayPhoneRequestDeps = {
  requireMobileDevice: (deviceId: string) => void
  mobilePairingConnectionMode: (deviceId: string) => string | null
  setRelayDeviceBinding: (relayDeviceId: string, binding: RelayDeviceBinding) => Promise<boolean>
  resolveRelayBindingDeviceId: (deviceId: string) => string
  withTransientDemand: <T>(key: string, operation: () => Promise<T>) => Promise<T>
  requireActiveBroker: (waitMs: number, recover?: boolean) => Promise<RelaySessionBroker>
  assertRelayHost: (context: MobilePairingConnectionContext, broker: RelaySessionBroker) => void
  refreshDemand: () => void
}

export async function readRelayEndpoints(
  deps: DesktopRelayPhoneRequestDeps,
  context: MobilePairingConnectionContext,
  params: PairingGetEndpointsParams
): Promise<PairingGetEndpointsResult> {
  deps.requireMobileDevice(context.deviceId)
  if (deps.mobilePairingConnectionMode(context.deviceId) === 'local-only') {
    return { v: 1, relay: null }
  }
  return await deps.withTransientDemand(`endpoints:${context.deviceId}`, async () => {
    // A reconnecting control answers relay:null now; the phone asks again rather than block.
    const broker = await deps
      .requireActiveBroker(PHONE_REQUEST_READINESS_WAIT_MS, false)
      .catch(() => null)
    if (!broker?.endpoint) {
      return { v: 1, relay: null }
    }
    deps.assertRelayHost(context, broker)
    const relayDeviceId = deps.resolveRelayBindingDeviceId(context.deviceId)
    const result: PairingGetEndpointsResult = { v: 1, relay: broker.endpoint }
    if (params.installReqId) {
      result.installStatus = await broker.credentialInstallStatus(
        relayDeviceId,
        params.installReqId
      )
    }
    if (params.resumeConfirmReqId) {
      if (
        context.transport.transport !== 'relay' ||
        context.transport.credentialKind !== 'resume' ||
        // Its connection is another share's, whose credential this would renew instead.
        context.transport.carrier
      ) {
        throw new Error('resume_confirmation_unavailable')
      }
      result.resumeConfirmation = await broker.confirmResume(
        context.transport.basisConnId,
        params.resumeConfirmReqId
      )
    }
    return result
  })
}

export async function provisionRelayDevice(
  deps: DesktopRelayPhoneRequestDeps,
  context: MobilePairingConnectionContext,
  params: PairingProvisionRelayParams
): Promise<DeviceCredentialInstalled> {
  deps.requireMobileDevice(context.deviceId)
  if (deps.mobilePairingConnectionMode(context.deviceId) === 'local-only') {
    throw new Error('relay_disabled_for_device')
  }
  return await deps.withTransientDemand(`provision:${context.deviceId}`, async () => {
    const broker = await deps.requireActiveBroker(PHONE_REQUEST_READINESS_WAIT_MS)
    if (!broker.endpoint) {
      throw new Error('relay_control_not_active')
    }
    deps.assertRelayHost(context, broker)
    const authorization = pairingAuthorizationForContext(context, broker.hostId)
    if (!authorization) {
      // Resume confirmation proves renewal, never either initial-install authorization mode.
      throw new Error('relay_provision_authorization_unavailable')
    }
    const relayDeviceId = deps.resolveRelayBindingDeviceId(context.deviceId)
    if (
      !(await deps.setRelayDeviceBinding(relayDeviceId, {
        relayHostId: broker.hostId,
        relayDeviceId,
        ownerIdentityKey: broker.ownerIdentityKey
      }))
    ) {
      throw new Error('mobile_device_not_found')
    }
    deps.refreshDemand()
    return await broker.installCredential(relayDeviceId, params, authorization)
  })
}
