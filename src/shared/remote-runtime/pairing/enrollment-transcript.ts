import { hmac } from '@noble/hashes/hmac'
import { sha256 } from '@noble/hashes/sha256'

export const ENROLLMENT_TRANSCRIPT_DOMAIN = 'orca-relay-enroll/v1'

export type EnrollmentKdf = {
  name: 'scrypt'
  N: number
  r: number
  p: number
  keyLen: number
}

export const DEFAULT_ENROLLMENT_KDF: EnrollmentKdf = {
  name: 'scrypt',
  N: 32768,
  r: 8,
  p: 1,
  keyLen: 32
}

export type EnrollmentTranscriptInput = {
  relayHostId: string
  relayDeviceId: string
  clientPublicKeyB64: string
  nonceB64: string
}

const encoder = new TextEncoder()

function field(name: string, value: Uint8Array): Uint8Array {
  const nameBytes = encoder.encode(name)
  return concatBytes([uint32(nameBytes.length), nameBytes, uint32(value.length), value])
}

export function encodeEnrollmentTranscript(input: EnrollmentTranscriptInput): Uint8Array {
  return concatBytes([
    field('domain', encoder.encode(ENROLLMENT_TRANSCRIPT_DOMAIN)),
    field('relayHostId', encoder.encode(input.relayHostId)),
    field('relayDeviceId', encoder.encode(input.relayDeviceId)),
    field('clientPublicKeyB64', encoder.encode(input.clientPublicKeyB64)),
    field('nonceB64', encoder.encode(input.nonceB64))
  ])
}

export function computeEnrollmentProof(derivedKey: Uint8Array, transcript: Uint8Array): Uint8Array {
  return hmac(sha256, derivedKey, transcript)
}

export function encodeEnrollmentProof(proof: Uint8Array): string {
  let binary = ''
  for (const byte of proof) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}

export function decodeCanonicalBase64(value: unknown, byteLength: number): Uint8Array | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 256) {
    return null
  }
  try {
    const binary = atob(value)
    if (binary.length !== byteLength || btoa(binary) !== value) {
      return null
    }
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index++) {
      bytes[index] = binary.charCodeAt(index)
    }
    return bytes
  } catch {
    return null
  }
}

function uint32(value: number): Uint8Array {
  const bytes = new Uint8Array(4)
  new DataView(bytes.buffer).setUint32(0, value, false)
  return bytes
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const output = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    output.set(part, offset)
    offset += part.length
  }
  return output
}
