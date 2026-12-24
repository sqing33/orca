import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  hardenExistingSecureFile,
  writeSecureJsonFile
} from '../../../../shared/secure-storage/secure-file'
import {
  DEFAULT_ENROLLMENT_KDF,
  decodeCanonicalBase64,
  type EnrollmentKdf
} from '../../../../shared/remote-runtime/pairing/enrollment-transcript'
import {
  generateEnrollmentKey,
  validateEnrollmentPassword,
  type EnrollmentPasswordFailure
} from '../../../../shared/remote-runtime/pairing/enrollment-password'

const ENROLLMENT_FILENAME = 'relay-enrollment.json'
const SCRYPT_SALT_BYTES = 16
const SCRYPT_MAX_MEM_BYTES = 512 * 1024 * 1024

export type HostEnrollmentStatus = {
  enabled: boolean
  hasPassword: boolean
  updatedAt: number | null
}

type StoredState = {
  v: 1
  enabled: boolean
  kdf: EnrollmentKdf
  saltB64: string
  verifierB64: string | null
  updatedAt: number | null
}

function defaultState(): StoredState {
  return {
    v: 1,
    enabled: false,
    kdf: DEFAULT_ENROLLMENT_KDF,
    saltB64: '',
    verifierB64: null,
    updatedAt: null
  }
}

function isValidKdf(value: unknown): value is EnrollmentKdf {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  return (
    'name' in value &&
    value.name === 'scrypt' &&
    'N' in value &&
    typeof value.N === 'number' &&
    Number.isInteger(value.N) &&
    value.N >= 1024 &&
    value.N <= 1 << 20 &&
    (value.N & (value.N - 1)) === 0 &&
    'r' in value &&
    typeof value.r === 'number' &&
    Number.isInteger(value.r) &&
    value.r >= 1 &&
    value.r <= 64 &&
    'p' in value &&
    typeof value.p === 'number' &&
    Number.isInteger(value.p) &&
    value.p >= 1 &&
    value.p <= 16 &&
    'keyLen' in value &&
    typeof value.keyLen === 'number' &&
    Number.isInteger(value.keyLen) &&
    value.keyLen >= 16 &&
    value.keyLen <= 64
  )
}

export class EnrollmentPasswordStore {
  private readonly path: string
  private state: StoredState

  constructor(userDataPath: string) {
    this.path = join(userDataPath, ENROLLMENT_FILENAME)
    this.state = this.load()
  }

  getStatus(): HostEnrollmentStatus {
    const hasPassword = this.state.verifierB64 !== null && this.state.saltB64.length > 0
    return {
      enabled: hasPassword && this.state.enabled,
      hasPassword,
      updatedAt: this.state.updatedAt
    }
  }

  getKdf(): EnrollmentKdf {
    return { ...this.state.kdf }
  }

  getSalt(): Uint8Array | null {
    if (!this.state.saltB64) {
      return null
    }
    try {
      return new Uint8Array(Buffer.from(this.state.saltB64, 'base64'))
    } catch {
      return null
    }
  }

  async setPassword(
    password: string
  ): Promise<
    { ok: true; status: HostEnrollmentStatus } | { ok: false; reason: EnrollmentPasswordFailure }
  > {
    const validated = validateEnrollmentPassword(password)
    if (!validated.ok) {
      return { ok: false, reason: validated.reason }
    }
    const kdf = { ...DEFAULT_ENROLLMENT_KDF }
    const salt = randomBytes(SCRYPT_SALT_BYTES)
    const derived = await deriveScrypt(password, salt, kdf)
    const now = Date.now()
    this.persist({
      v: 1,
      enabled: true,
      kdf,
      saltB64: salt.toString('base64'),
      verifierB64: Buffer.from(derived).toString('base64'),
      updatedAt: now
    })
    return { ok: true, status: this.getStatus() }
  }

  async generateKey(): Promise<{ ok: true; key: string; status: HostEnrollmentStatus }> {
    let key = ''
    for (let attempt = 0; attempt < 64; attempt++) {
      key = generateEnrollmentKey((length) => new Uint8Array(randomBytes(length)))
      if (validateEnrollmentPassword(key).ok) {
        break
      }
    }
    const result = await this.setPassword(key)
    if (!result.ok) {
      throw new Error(`Generated enrollment key failed validation: ${result.reason}`)
    }
    return { ok: true, key, status: result.status }
  }

  setEnabled(enabled: boolean): { ok: boolean; status: HostEnrollmentStatus } {
    const hasPassword = this.state.verifierB64 !== null && this.state.saltB64.length > 0
    if (enabled && !hasPassword) {
      return { ok: false, status: this.getStatus() }
    }
    this.persist({ ...this.state, enabled, updatedAt: Date.now() })
    return { ok: true, status: this.getStatus() }
  }

  clear(): HostEnrollmentStatus {
    this.persist({ ...defaultState(), kdf: { ...DEFAULT_ENROLLMENT_KDF } })
    return this.getStatus()
  }

  verifyProof(proofB64: string, transcript: Uint8Array): boolean {
    if (!this.state.verifierB64) {
      return false
    }
    const expected = Buffer.from(this.state.verifierB64, 'base64')
    const candidate = decodeCanonicalBase64(proofB64, 32)
    if (!candidate || expected.length !== 32) {
      return false
    }
    const actual = createHmac('sha256', expected).update(transcript).digest()
    return timingSafeEqual(Buffer.from(candidate), actual)
  }

  private load(): StoredState {
    if (!existsSync(this.path)) {
      return defaultState()
    }
    try {
      hardenExistingSecureFile(this.path)
      const raw: unknown = JSON.parse(readFileSync(this.path, 'utf-8'))
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        return defaultState()
      }
      const kdf = 'kdf' in raw && isValidKdf(raw.kdf) ? raw.kdf : DEFAULT_ENROLLMENT_KDF
      const saltB64 = 'saltB64' in raw && typeof raw.saltB64 === 'string' ? raw.saltB64 : ''
      const verifierB64 =
        'verifierB64' in raw && typeof raw.verifierB64 === 'string' ? raw.verifierB64 : null
      return {
        v: 1,
        enabled:
          'enabled' in raw && raw.enabled === true && verifierB64 !== null && saltB64.length > 0,
        kdf,
        saltB64,
        verifierB64,
        updatedAt: 'updatedAt' in raw && typeof raw.updatedAt === 'number' ? raw.updatedAt : null
      }
    } catch (error) {
      console.warn(
        '[relay-enrollment] Could not read enrollment settings; starting disabled:',
        error instanceof Error ? error.message : ''
      )
      return defaultState()
    }
  }

  private persist(next: StoredState): void {
    writeSecureJsonFile(this.path, next, { durable: 'compatible' })
    this.state = next
  }
}

function deriveScrypt(password: string, salt: Buffer, kdf: EnrollmentKdf): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const maxmem = Math.max(SCRYPT_MAX_MEM_BYTES, 128 * kdf.N * kdf.r * 2 + 1024 * 1024)
    scrypt(
      password,
      salt,
      kdf.keyLen,
      { N: kdf.N, r: kdf.r, p: kdf.p, maxmem },
      (error, derivedKey) => {
        if (error) {
          reject(error)
          return
        }
        resolve(new Uint8Array(derivedKey))
      }
    )
  })
}
