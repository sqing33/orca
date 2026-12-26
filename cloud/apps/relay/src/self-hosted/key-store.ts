import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  type KeyObject
} from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export type SelfHostedJwkFile = {
  v: 1
  kid: string
  publicJwk: Record<string, unknown>
  privateJwk: Record<string, unknown>
}

export type SelfHostedKeyMaterial = {
  kid: string
  publicJwk: Record<string, unknown>
  publicKey: KeyObject
  privateKey: KeyObject
}

export function loadOrCreateSelfHostedKey(filePath: string): SelfHostedKeyMaterial {
  if (existsSync(filePath)) {
    try {
      const raw = JSON.parse(readFileSync(filePath, 'utf-8')) as Partial<SelfHostedJwkFile>
      if (
        raw.v === 1 &&
        typeof raw.kid === 'string' &&
        raw.publicJwk &&
        raw.privateJwk
      ) {
        const privateKey = createPrivateKey({ key: raw.privateJwk as never, format: 'jwk' })
        const publicKey = createPublicKey(privateKey)
        return { kid: raw.kid, publicJwk: raw.publicJwk, publicKey, privateKey }
      }
    } catch {
      // Fall through to regenerate only when the stored key cannot be read or parsed.
    }
  }
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const kid = `self-${randomBytes(8).toString('hex')}`
  const publicJwk = {
    ...(publicKey.export({ format: 'jwk' }) as Record<string, unknown>),
    kid,
    alg: 'ES256',
    use: 'sig'
  }
  const privateJwk = { ...(privateKey.export({ format: 'jwk' }) as Record<string, unknown>), kid }
  mkdirSync(dirname(filePath), { recursive: true })
  const tempPath = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  writeFileSync(tempPath, JSON.stringify({ v: 1, kid, publicJwk, privateJwk }), { mode: 0o600 })
  renameSync(tempPath, filePath)
  try {
    chmodSync(filePath, 0o600)
  } catch {
    // Best effort on filesystems without POSIX modes.
  }
  return { kid, publicJwk, publicKey, privateKey }
}
