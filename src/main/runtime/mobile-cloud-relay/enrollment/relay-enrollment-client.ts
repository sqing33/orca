import { randomUUID, scrypt, type ScryptOptions } from 'node:crypto'
import { mainSessionFetch } from '../../../network/main-session-fetch'
import {
  DirectoryTokenResponseSchema,
  EnrollBeginRequestSchema,
  EnrollChallengeResponseSchema,
  EnrollCompleteRequestSchema,
  EnrollCompleteResponseSchema,
  HostDirectoryResponseSchema,
  type EnrollChallengeResponse,
  type HostDirectoryResponse
} from '../../../../shared/remote-runtime/relay/self-hosted-directory-contract'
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

const REQUEST_TIMEOUT_MS = 15_000
const SCRYPT_MAX_MEM = 256 * 1024 * 1024
const MAX_SCRYPT_N = 1 << 20

export type SelfHostedEnrollmentErrorCode =
  | 'invalid_proof'
  | 'enrollment_disabled'
  | 'enrollment_expired'
  | 'rate_limited'
  | 'host_unavailable'
  | 'enrollment_unsupported'
  | 'host_timeout'
  | 'device_conflict'
  | 'invalid_response'
  | 'network'

export class SelfHostedEnrollmentError extends Error {
  constructor(
    readonly code: SelfHostedEnrollmentErrorCode,
    message?: string
  ) {
    super(message ?? code)
    this.name = 'SelfHostedEnrollmentError'
  }
}

type DirectoryTokenCache = { url: string; secret: string; token: string; expiresAt: number }
let directoryTokenCache: DirectoryTokenCache | null = null

async function postJson(url: string, body: unknown, token?: string): Promise<Response> {
  try {
    return await mainSessionFetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {})
      },
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      body: JSON.stringify(body)
    })
  } catch {
    throw new SelfHostedEnrollmentError('network', 'Could not reach the self-hosted relay.')
  }
}

async function readErrorCode(response: Response): Promise<string | null> {
  try {
    const body: unknown = await response.json()
    return typeof body === 'object' &&
      body !== null &&
      'error' in body &&
      typeof body.error === 'string'
      ? body.error
      : null
  } catch {
    return null
  }
}

const HOST_ERROR_CODES: Record<string, SelfHostedEnrollmentErrorCode> = {
  invalid_proof: 'invalid_proof',
  enrollment_disabled: 'enrollment_disabled',
  enrollment_expired: 'enrollment_expired',
  enrollment_unsupported: 'enrollment_unsupported',
  host_unavailable: 'host_unavailable',
  host_timeout: 'host_timeout',
  rate_limited: 'rate_limited',
  device_conflict: 'device_conflict'
}

function mapHostErrorCode(code: string | null, status: number): SelfHostedEnrollmentErrorCode {
  const mapped = code ? HOST_ERROR_CODES[code] : undefined
  if (mapped) {
    return mapped
  }
  if (code === 'not_found') {
    return 'enrollment_expired'
  }
  if (status === 429) {
    return 'rate_limited'
  }
  if (status === 504) {
    return 'host_timeout'
  }
  if (status === 401 || status === 403) {
    return 'invalid_proof'
  }
  return 'network'
}

async function directoryToken(config: SelfHostedRelayConfig): Promise<string> {
  const now = Date.now()
  const cached = directoryTokenCache
  if (
    cached &&
    cached.url === config.url &&
    cached.secret === config.groupSecret &&
    cached.expiresAt > now + 30_000
  ) {
    return cached.token
  }
  const response = await postJson(
    `${config.url}/v1/desktop/auth/directory-token`,
    {},
    config.groupSecret
  )
  if (!response.ok) {
    const code = await readErrorCode(response)
    throw new SelfHostedEnrollmentError(
      response.status === 429 ? 'rate_limited' : 'network',
      code ?? `directory_token_${response.status}`
    )
  }
  const parsed = DirectoryTokenResponseSchema.safeParse(await response.json().catch(() => null))
  if (!parsed.success) {
    throw new SelfHostedEnrollmentError('invalid_response', 'Invalid directory token response.')
  }
  directoryTokenCache = {
    url: config.url,
    secret: config.groupSecret,
    token: parsed.data.directoryToken,
    expiresAt: parsed.data.expiresAt
  }
  return parsed.data.directoryToken
}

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

function isValidKdf(kdf: EnrollChallengeResponse['kdf']): boolean {
  return (
    kdf.name === 'scrypt' &&
    Number.isInteger(kdf.N) &&
    kdf.N >= 1024 &&
    kdf.N <= MAX_SCRYPT_N &&
    (kdf.N & (kdf.N - 1)) === 0 &&
    Number.isInteger(kdf.r) &&
    kdf.r >= 1 &&
    kdf.r <= 64 &&
    Number.isInteger(kdf.p) &&
    kdf.p >= 1 &&
    kdf.p <= 16 &&
    Number.isInteger(kdf.keyLen) &&
    kdf.keyLen >= 16 &&
    kdf.keyLen <= 64
  )
}

function scryptAsync(
  password: string,
  salt: Buffer,
  keyLen: number,
  options: ScryptOptions
): Promise<Buffer> {
  const { promise, resolve, reject } = Promise.withResolvers<Buffer>()
  scrypt(password, salt, keyLen, options, (error, key) => {
    if (error) {
      reject(error)
    } else {
      resolve(key)
    }
  })
  return promise
}

async function deriveScryptKey(
  password: string,
  saltB64: string,
  kdf: EnrollChallengeResponse['kdf']
): Promise<Uint8Array> {
  if (!isValidKdf(kdf)) {
    throw new SelfHostedEnrollmentError('invalid_response', 'Invalid enrollment KDF parameters.')
  }
  const salt = Buffer.from(saltB64, 'base64')
  if (salt.length < 8 || salt.length > 128) {
    throw new SelfHostedEnrollmentError('invalid_response', 'Invalid enrollment salt.')
  }
  const key = await scryptAsync(password, salt, kdf.keyLen, {
    N: kdf.N,
    r: kdf.r,
    p: kdf.p,
    maxmem: SCRYPT_MAX_MEM
  })
  return new Uint8Array(key)
}

async function requestEnrollmentJson(
  url: string,
  body: unknown,
  token: string,
  label: string
): Promise<unknown> {
  const response = await postJson(url, body, token)
  if (!response.ok) {
    const code = await readErrorCode(response)
    throw new SelfHostedEnrollmentError(
      mapHostErrorCode(code, response.status),
      code ?? `${label}_${response.status}`
    )
  }
  return await response.json().catch(() => null)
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
