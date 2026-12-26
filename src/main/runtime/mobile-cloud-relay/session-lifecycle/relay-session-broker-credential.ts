import type * as RelayCredentials from '../../../../shared/remote-runtime/relay/mobile-relay-credential-contract'
import type { PairingRelay } from '../../../../shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import type { RelayAssignment } from '../director/relay-http-client'
import type { RelayControlClient } from '../control-channel/relay-control-client'
import type { DeviceCredentialInstallAuthorization } from '../control-channel/relay-control-requests'

export type RelaySessionBrokerCredentialOps = {
  activeControl: () => RelayControlClient | null
  controlForBasis: (basisConnId: string) => RelayControlClient | null
  assertCurrent: () => void
}

export function relayBrokerEndpoint(
  directorUrl: string,
  relayHostId: string,
  assignment: RelayAssignment | null
): RelayCredentials.MobileRelayEndpoint | null {
  if (!assignment) {
    return null
  }
  return {
    v: 1,
    directorUrl,
    cellUrl: assignment.cellUrl,
    assignmentEpoch: assignment.assignmentEpoch,
    relayHostId,
    e2eeFraming: 2
  }
}

export function relayBrokerPairingRelay(
  directorUrl: string,
  relayHostId: string,
  assignment: RelayAssignment,
  invite: { inviteToken: string; inviteExpiresAt: number }
): PairingRelay {
  return {
    v: 1,
    directorUrl,
    cellUrl: assignment.cellUrl,
    assignmentEpoch: assignment.assignmentEpoch,
    relayHostId,
    inviteToken: invite.inviteToken,
    inviteExpiresAt: invite.inviteExpiresAt,
    e2eeFraming: 2
  }
}

export async function installBrokerCredential(
  ops: RelaySessionBrokerCredentialOps,
  relayDeviceId: string,
  params: RelayCredentials.PairingProvisionRelayParams,
  authorization: DeviceCredentialInstallAuthorization
): Promise<RelayCredentials.DeviceCredentialInstalled> {
  const control =
    authorization.mode === 'relay-basis'
      ? ops.controlForBasis(authorization.basisConnId)
      : ops.activeControl()
  if (!control) {
    throw new Error('relay_control_not_active')
  }
  const message = await control.installCredential({
    relayDeviceId,
    authorization,
    ...params
  })
  ops.assertCurrent()
  const { type: _type, ...result } = message
  return result
}

export async function readBrokerCredentialInstallStatus(
  ops: RelaySessionBrokerCredentialOps,
  relayDeviceId: string,
  reqId: string
): Promise<RelayCredentials.DeviceCredentialInstallStatusResult> {
  const control = ops.activeControl()
  if (!control) {
    throw new Error('relay_control_not_active')
  }
  const message = await control.credentialInstallStatus(relayDeviceId, reqId)
  ops.assertCurrent()
  const { type: _type, ...result } = message
  return result
}

export async function confirmBrokerResume(
  ops: RelaySessionBrokerCredentialOps,
  basisConnId: string,
  reqId: string
): Promise<RelayCredentials.DeviceResumeConfirmed> {
  const control = ops.controlForBasis(basisConnId)
  if (!control) {
    throw new Error('relay_basis_origin_not_found')
  }
  const message = await control.confirmResume(basisConnId, reqId)
  ops.assertCurrent()
  const { type: _type, ...result } = message
  return result
}
