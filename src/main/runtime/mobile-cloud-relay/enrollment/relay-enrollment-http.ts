import { scrypt, type ScryptOptions } from 'node:crypto'
import { mainSessionFetch } from '../../../network/main-session-fetch'
import {
  DirectoryTokenResponseSchema,
  type EnrollChallengeResponse
} from '../../../../shared/remote-runtime/relay/self-hosted-directory-contract'
import type { SelfHostedRelayConfig } from '../../../../shared/remote-runtime/relay/self-hosted-relay'

export const REQUEST_TIMEOUT_MS = 15_000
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

export async function postJson(url: string, body: unknown, token?: string): Promise<Response> {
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

export async function readErrorCode(response: Response): Promise<string | null> {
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

export async function directoryToken(config: SelfHostedRelayConfig): Promise<string> {
  const now = Date.now()
  const cached = directoryTokenCache
  if (
    cached &&
    cached.url === config.url &&
    cached.secret === config.relayAccessKey &&
    cached.expiresAt > now + 30_000
  ) {
    return cached.token
  }
  const response = await postJson(
    `${config.url}/v1/desktop/auth/directory-token`,
    {},
    config.relayAccessKey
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
    secret: config.relayAccessKey,
    token: parsed.data.directoryToken,
    expiresAt: parsed.data.expiresAt
  }
  return parsed.data.directoryToken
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

export async function deriveScryptKey(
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

export async function requestEnrollmentJson(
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
