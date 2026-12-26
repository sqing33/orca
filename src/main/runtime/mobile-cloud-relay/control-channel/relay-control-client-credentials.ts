import { randomUUID } from 'node:crypto'
import type {
  DeviceCredentialInstallAuthorization,
  RelayControlRequests
} from './relay-control-requests'
import type {
  RelayDeviceCredentialInstalledMessage,
  RelayDeviceCredentialInstallStatusResultMessage,
  RelayDeviceResumeConfirmedMessage,
  RelayInviteCreatedMessage
} from './relay-control-protocol'

type SendPayload = (payload: object) => void

export function createControlInvite(
  requests: RelayControlRequests,
  send: SendPayload,
  relayDeviceId: string,
  reqId: string = randomUUID()
): Promise<RelayInviteCreatedMessage> {
  return requests.createInvite(reqId, relayDeviceId, send)
}

export function revokeControlDevice(
  requests: RelayControlRequests,
  send: SendPayload,
  relayDeviceId: string,
  reqId: string = randomUUID()
): Promise<void> {
  return requests.revokeDevice(reqId, relayDeviceId, send)
}

export function installControlCredential(
  requests: RelayControlRequests,
  send: SendPayload,
  input: {
    reqId: string
    relayDeviceId: string
    newResumeTokenHash: string
    expectedCurrentHash?: string
    authorization: DeviceCredentialInstallAuthorization
  }
): Promise<RelayDeviceCredentialInstalledMessage> {
  const { reqId, ...request } = input
  return requests.installCredential(reqId, request, send)
}

export function readControlCredentialInstallStatus(
  requests: RelayControlRequests,
  send: SendPayload,
  relayDeviceId: string,
  reqId: string
): Promise<RelayDeviceCredentialInstallStatusResultMessage> {
  return requests.credentialInstallStatus(reqId, relayDeviceId, send)
}

export function confirmControlResume(
  requests: RelayControlRequests,
  send: SendPayload,
  basisConnId: string,
  reqId: string
): Promise<RelayDeviceResumeConfirmedMessage> {
  return requests.confirmResume(reqId, basisConnId, send)
}
