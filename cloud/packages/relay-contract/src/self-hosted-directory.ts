import { z } from 'zod'
import {
  EpochMsSchema,
  GenerationSchema,
  OpaqueIdSchema,
  RelayHostIdSchema
} from './wire-scalars.js'

const LOOPBACK_RELAY_HOSTS: Record<string, true> = {
  '127.0.0.1': true,
  localhost: true,
  '[::1]': true,
  '::1': true
}

const SelfHostedRelayOriginSchema = z
  .string()
  .min(1)
  .max(2048)
  .refine((value) => {
    try {
      const parsed = new URL(value)
      const loopback = LOOPBACK_RELAY_HOSTS[parsed.hostname] === true
      return (
        parsed.origin === value &&
        (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && loopback))
      )
    } catch {
      return false
    }
  }, 'Expected canonical relay origin')

const Base6432ByteSchema = z.string().regex(/^[A-Za-z0-9+/]{43}=$/)
const EnrollmentKdfSchema = z
  .object({
    name: z.literal('scrypt'),
    N: z.number().int().min(1024).max(1 << 20),
    r: z.number().int().min(1).max(64),
    p: z.number().int().min(1).max(16),
    keyLen: z.number().int().min(16).max(64)
  })
  .strict()

export const DirectoryHostSchema = z
  .object({
    relayHostId: RelayHostIdSchema,
    displayName: z.string().min(1).max(64),
    platform: z.string().min(1).max(32).optional(),
    appVersion: z.string().min(1).max(128).optional(),
    hostPublicKeyB64: Base6432ByteSchema,
    enrollEnabled: z.boolean(),
    online: z.boolean(),
    lastSeenAt: EpochMsSchema
  })
  .strict()

export const HostDirectoryResponseSchema = z
  .object({
    v: z.literal(1),
    directorUrl: SelfHostedRelayOriginSchema,
    cellUrl: SelfHostedRelayOriginSchema,
    hosts: z.array(DirectoryHostSchema).max(512)
  })
  .strict()

export const EnrollBeginRequestSchema = z
  .object({
    v: z.literal(1),
    relayDeviceId: OpaqueIdSchema,
    clientPublicKeyB64: Base6432ByteSchema,
    clientName: z.string().min(1).max(64)
  })
  .strict()

export const EnrollChallengeResponseSchema = z
  .object({
    v: z.literal(1),
    reqId: OpaqueIdSchema,
    saltB64: z.string().min(1).max(256),
    kdf: EnrollmentKdfSchema,
    nonceB64: z.string().min(1).max(256),
    hostPublicKeyB64: Base6432ByteSchema
  })
  .strict()

export const EnrollCompleteRequestSchema = z
  .object({
    v: z.literal(1),
    reqId: OpaqueIdSchema,
    proofB64: z.string().min(1).max(256)
  })
  .strict()

export const EnrollCompleteResponseSchema = z
  .object({
    v: z.literal(1),
    relayHostId: RelayHostIdSchema,
    directorUrl: SelfHostedRelayOriginSchema,
    cellUrl: SelfHostedRelayOriginSchema,
    assignmentEpoch: GenerationSchema,
    relayDeviceId: OpaqueIdSchema,
    inviteToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    inviteExpiresAt: EpochMsSchema,
    e2eeFraming: z.literal(2),
    hostPublicKeyB64: Base6432ByteSchema
  })
  .strict()

export const DirectoryTokenResponseSchema = z
  .object({
    directoryToken: z.string().min(1).max(8192),
    expiresAt: EpochMsSchema
  })
  .strict()

export const RelayTokenResponseSchema = z
  .object({
    relayToken: z.string().min(1).max(8192),
    expiresAt: EpochMsSchema
  })
  .strict()

export type DirectoryHost = z.infer<typeof DirectoryHostSchema>
export type HostDirectoryResponse = z.infer<typeof HostDirectoryResponseSchema>
export type EnrollBeginRequest = z.infer<typeof EnrollBeginRequestSchema>
export type EnrollChallengeResponse = z.infer<typeof EnrollChallengeResponseSchema>
export type EnrollCompleteRequest = z.infer<typeof EnrollCompleteRequestSchema>
export type EnrollCompleteResponse = z.infer<typeof EnrollCompleteResponseSchema>
export type DirectoryTokenResponse = z.infer<typeof DirectoryTokenResponseSchema>
export type RelayTokenResponse = z.infer<typeof RelayTokenResponseSchema>
