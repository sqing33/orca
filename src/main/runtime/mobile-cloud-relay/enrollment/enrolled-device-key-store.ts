import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import nacl from 'tweetnacl'
import {
  hardenExistingSecureFile,
  isUnreadableError,
  writeSecureJsonFile
} from '../../../../shared/secure-storage/secure-file'
import { setEnrolledDeviceKeySigner } from '../../../../shared/remote-runtime/pairing/shared-host-keys'
import { encodeDeviceProofMessage } from '../../../../shared/remote-runtime/pairing/device-key-proof'

const KEYS_FILENAME = 'relay-enrolled-device-keys.json'
const STORE_VERSION = 1

type EnrolledDeviceKey = {
  publicKeyB64: string
  secretKeyB64: string
  createdAt: number
  relayHostId: string
}

type EnrolledDeviceKeyFile = {
  v: number
  keys: Record<string, EnrolledDeviceKey>
}

const cache = new Map<string, EnrolledDeviceKeyFile>()

function storePath(userDataPath: string): string {
  return join(userDataPath, KEYS_FILENAME)
}

function isValidKey(value: unknown): value is EnrolledDeviceKey {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  return (
    'publicKeyB64' in value &&
    typeof value.publicKeyB64 === 'string' &&
    'secretKeyB64' in value &&
    typeof value.secretKeyB64 === 'string' &&
    'createdAt' in value &&
    typeof value.createdAt === 'number' &&
    'relayHostId' in value &&
    typeof value.relayHostId === 'string'
  )
}

function isValidStore(value: unknown): value is EnrolledDeviceKeyFile {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  if (!('v' in value) || value.v !== STORE_VERSION || !('keys' in value)) {
    return false
  }
  const keys = value.keys
  if (typeof keys !== 'object' || keys === null || Array.isArray(keys)) {
    return false
  }
  return Object.values(keys).every(isValidKey)
}

function readStore(userDataPath: string): EnrolledDeviceKeyFile {
  const cached = cache.get(userDataPath)
  if (cached) {
    return cached
  }
  const path = storePath(userDataPath)
  let loaded: EnrolledDeviceKeyFile = { v: STORE_VERSION, keys: {} }
  if (existsSync(path)) {
    try {
      hardenExistingSecureFile(path)
      const raw: unknown = JSON.parse(readFileSync(path, 'utf-8'))
      if (isValidStore(raw)) {
        loaded = raw
      }
    } catch (error) {
      if (isUnreadableError(error)) {
        throw new Error(`Cannot read enrolled device keys at ${path}: ${String(error)}`)
      }
    }
  }
  cache.set(userDataPath, loaded)
  return loaded
}

function persistStore(userDataPath: string, store: EnrolledDeviceKeyFile): void {
  writeSecureJsonFile(storePath(userDataPath), store, { durable: 'compatible' })
  cache.set(userDataPath, store)
}

export function listEnrolledDeviceKeys(userDataPath: string): Record<string, EnrolledDeviceKey> {
  return readStore(userDataPath).keys
}

export function getEnrolledDeviceKey(
  userDataPath: string,
  deviceId: string
): EnrolledDeviceKey | null {
  return readStore(userDataPath).keys[deviceId] ?? null
}

export function createEnrolledDeviceKey(args: {
  userDataPath: string
  deviceId: string
  relayHostId: string
}): { publicKeyB64: string; secretKeyB64: string } {
  const { userDataPath, deviceId, relayHostId } = args
  const store = readStore(userDataPath)
  const existing = store.keys[deviceId]
  if (existing) {
    return { publicKeyB64: existing.publicKeyB64, secretKeyB64: existing.secretKeyB64 }
  }
  const keypair = nacl.sign.keyPair()
  const entry: EnrolledDeviceKey = {
    publicKeyB64: Buffer.from(keypair.publicKey).toString('base64'),
    secretKeyB64: Buffer.from(keypair.secretKey).toString('base64'),
    createdAt: Date.now(),
    relayHostId
  }
  persistStore(userDataPath, { ...store, keys: { ...store.keys, [deviceId]: entry } })
  return { publicKeyB64: entry.publicKeyB64, secretKeyB64: entry.secretKeyB64 }
}

export function deleteEnrolledDeviceKey(userDataPath: string, deviceId: string): void {
  const store = readStore(userDataPath)
  if (!(deviceId in store.keys)) {
    return
  }
  const keys = { ...store.keys }
  delete keys[deviceId]
  persistStore(userDataPath, { ...store, keys })
}

export function signEnrolledDeviceProof(args: {
  userDataPath: string
  deviceId: string
  transcriptHashB64: string
}): string | null {
  const entry = getEnrolledDeviceKey(args.userDataPath, args.deviceId)
  if (!entry) {
    return null
  }
  const transcriptHash = Buffer.from(args.transcriptHashB64, 'base64')
  if (transcriptHash.length !== 32) {
    return null
  }
  const secretKey = new Uint8Array(Buffer.from(entry.secretKeyB64, 'base64'))
  const signature = nacl.sign.detached(
    encodeDeviceProofMessage('auth', new Uint8Array(transcriptHash)),
    secretKey
  )
  return Buffer.from(signature).toString('base64')
}

export function registerEnrolledDeviceKeySigner(userDataPath: string): void {
  setEnrolledDeviceKeySigner((deviceId, transcriptHashB64) =>
    signEnrolledDeviceProof({ userDataPath, deviceId, transcriptHashB64 })
  )
}
