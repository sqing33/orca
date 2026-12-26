import { randomUUID } from 'node:crypto'
import { mainSessionFetch } from '../../../network/main-session-fetch'
import {
  EnrollBeginRequestSchema,
  EnrollChallengeResponseSchema,
  EnrollCompleteRequestSchema,
  EnrollCompleteResponseSchema,
  HostDirectoryResponseSchema,
  type HostDirectoryResponse
} from '../../../../shared/remote-runtime/relay/self-hosted-directory-contract'
import {
  REQUEST_TIMEOUT_MS,
  SelfHostedEnrollmentError,
  deriveScryptKey,
  directoryToken,
  readErrorCode,
  requestEnrollmentJson
} from './relay-enrollment-http'
import {
  computeEnrollmentProof,
  decodeCanonicalBase64,
  encodeEnrollmentProof,
  encodeEnrollmentTranscript
} from '../../../../shared/remote-runtime/pairing/enrollment-transcript'
import type { SelfHostedRelayConfig } from '../../../../shared/remote-runtime/relay/self-hosted-relay'
import type { PairingRelay } from '../../../../shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import { encodePairingOffer } from '../../../../shared/remote-runtime/pairing/pairing'
import { runtimeRelayEndpoint } from '../../../../shared/remote-runtime/pairing/runtime-relay-endpoint'
import { ENROLLED_DEVICE_TOKEN_PREFIX } from '../../../../shared/remote-runtime/pairing/shared-host-keys'
import {
  addOrUpdateEnvironmentFromPairingCode,
  type AddEnvironmentOutcome
} from '../../../../shared/remote-runtime/host-store/runtime-environment-store'
import type { KnownRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import { deriveRelayHostId } from '../director/relay-http-client'
import { createEnrolledDeviceKey, deleteEnrolledDeviceKey } from './enrolled-device-key-store'

export {
  SelfHostedEnrollmentError,
  type SelfHostedEnrollmentErrorCode
} from './relay-enrollment-http'

export async function listSelfHostedHosts(
  config: SelfHostedRelayConfig
): Promise<HostDirectoryResponse> {
  const token = await directoryToken(config)
  let response: Response
  try {
    response = await mainSessionFetch(`${config.url}/v1/hosts`, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    })
  } catch {
    throw new SelfHostedEnrollmentError('network', 'Could not reach the self-hosted relay.')
  }
  if (!response.ok) {
    const code = await readErrorCode(response)
    throw new SelfHostedEnrollmentError(
      response.status === 429 ? 'rate_limited' : 'network',
      code ?? `directory_${response.status}`
    )
  }
  const parsed = HostDirectoryResponseSchema.safeParse(await response.json().catch(() => null))
  if (!parsed.success) {
    throw new SelfHostedEnrollmentError('invalid_response', 'Invalid host directory response.')
  }
  return parsed.data
}

export type SelfHostedEnrollmentResult = {
  environment: KnownRuntimeEnvironment
  relay: PairingRelay
  deviceId: string
  updatedExisting: boolean
}

export async function enrollSelfHostedHost(args: {
  config: SelfHostedRelayConfig
  userDataPath: string
  relayHostId: string
  hostPublicKeyB64: string
  password: string
  clientName: string
  name: string
  runtimeId?: string
  hostPlatform?: NodeJS.Platform
}): Promise<SelfHostedEnrollmentResult> {
  const { config, userDataPath, relayHostId, hostPublicKeyB64 } = args
  const clientName = args.clientName.trim().slice(0, 64) || 'Client'
  const hostKey = decodeCanonicalBase64(hostPublicKeyB64, 32)
  if (!hostKey || deriveRelayHostId(hostKey) !== relayHostId) {
    throw new SelfHostedEnrollmentError('invalid_response', 'Host key does not match host id.')
  }
  const token = await directoryToken(config)
  const deviceId = randomUUID()
  const { publicKeyB64: devicePublicKeyB64 } = createEnrolledDeviceKey({
    userDataPath,
    deviceId,
    relayHostId
  })

  let enrolled = false
  try {
    const base = `${config.url}/v1/hosts/${encodeURIComponent(relayHostId)}/enroll`
    const beginBody = EnrollBeginRequestSchema.parse({
      v: 1,
      relayDeviceId: deviceId,
      clientPublicKeyB64: devicePublicKeyB64,
      clientName
    })
    const challenge = EnrollChallengeResponseSchema.safeParse(
      await requestEnrollmentJson(`${base}/begin`, beginBody, token, 'enroll_begin')
    )
    if (!challenge.success || challenge.data.hostPublicKeyB64 !== hostPublicKeyB64) {
      throw new SelfHostedEnrollmentError('invalid_response', 'Invalid enrollment challenge.')
    }
    const nonce = decodeCanonicalBase64(challenge.data.nonceB64, 32)
    if (!nonce) {
      throw new SelfHostedEnrollmentError('invalid_response', 'Invalid enrollment nonce.')
    }
    const derivedKey = await deriveScryptKey(
      args.password,
      challenge.data.saltB64,
      challenge.data.kdf
    )
    const transcript = encodeEnrollmentTranscript({
      relayHostId,
      relayDeviceId: deviceId,
      clientPublicKeyB64: devicePublicKeyB64,
      nonceB64: challenge.data.nonceB64
    })
    const proofB64 = encodeEnrollmentProof(computeEnrollmentProof(derivedKey, transcript))
    const completeBody = EnrollCompleteRequestSchema.parse({
      v: 1,
      reqId: challenge.data.reqId,
      proofB64
    })
    const response = EnrollCompleteResponseSchema.safeParse(
      await requestEnrollmentJson(`${base}/complete`, completeBody, token, 'enroll_complete')
    )
    if (
      !response.success ||
      response.data.relayHostId !== relayHostId ||
      response.data.relayDeviceId !== deviceId ||
      response.data.hostPublicKeyB64 !== hostPublicKeyB64 ||
      response.data.directorUrl !== config.url ||
      response.data.cellUrl !== config.url
    ) {
      throw new SelfHostedEnrollmentError('invalid_response', 'Invalid enrollment response.')
    }
    const relay: PairingRelay = {
      v: 1,
      directorUrl: response.data.directorUrl,
      cellUrl: response.data.cellUrl,
      assignmentEpoch: response.data.assignmentEpoch,
      relayHostId,
      inviteToken: response.data.inviteToken,
      inviteExpiresAt: response.data.inviteExpiresAt,
      e2eeFraming: 2
    }
    const pairingCode = encodePairingOffer({
      v: 2,
      endpoint: runtimeRelayEndpoint(relay),
      deviceToken: `${ENROLLED_DEVICE_TOKEN_PREFIX}${deviceId}`,
      publicKeyB64: hostPublicKeyB64,
      pairedDeviceId: deviceId,
      scope: 'runtime'
    })
    const outcome: AddEnvironmentOutcome = await addOrUpdateEnvironmentFromPairingCode(
      userDataPath,
      {
        name: args.name.trim() || hostPublicKeyB64.slice(0, 8),
        pairingCode,
        ...(args.runtimeId ? { runtimeId: args.runtimeId } : {}),
        ...(args.hostPlatform ? { hostPlatform: args.hostPlatform } : {})
      }
    )
    enrolled = true
    return {
      environment: outcome.environment,
      relay,
      deviceId,
      updatedExisting: outcome.updatedExisting
    }
  } finally {
    if (!enrolled) {
      deleteEnrolledDeviceKey(userDataPath, deviceId)
    }
  }
}
