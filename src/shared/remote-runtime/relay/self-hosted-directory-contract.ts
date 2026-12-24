import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { isCanonicalRelayOrigin } from '../pairing/relay-origin'

const OpaqueIdSchema = lazyZodSchema(() => z.string().min(1).max(128))
const RelayHostIdSchema = lazyZodSchema(() => z.string().regex(/^[A-Za-z0-9_-]{16}$/))
const Base6432ByteSchema = lazyZodSchema(() => z.string().regex(/^[A-Za-z0-9+/]{43}=$/))
const Base64Url32ByteSchema = lazyZodSchema(() => z.string().regex(/^[A-Za-z0-9_-]{43}$/))
const EpochMsSchema = lazyZodSchema(() =>
  z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
)
const GenerationSchema = lazyZodSchema(() =>
  z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
)

export const CanonicalRelayOriginSchema = lazyZodSchema(() =>
  z.string().min(1).max(2048).refine(isCanonicalRelayOrigin, 'Expected canonical relay origin')
)

export const EnrollmentKdfSchema = lazyZodSchema(() =>
  z
    .object({
      name: z.literal('scrypt'),
      N: z
        .number()
        .int()
        .min(1024)
        .max(1 << 20),
      r: z.number().int().min(1).max(64),
      p: z.number().int().min(1).max(16),
      keyLen: z.number().int().min(16).max(64)
    })
    .strict()
)

export const HostDirectoryEntrySchema = lazyZodSchema(() =>
  z
    .object({
      relayHostId: RelayHostIdSchema,
      displayName: z.string().min(1).max(64),
      platform: z.string().max(32).optional(),
      appVersion: z.string().max(128).optional(),
      hostPublicKeyB64: Base6432ByteSchema,
      enrollEnabled: z.boolean(),
      online: z.boolean(),
      lastSeenAt: EpochMsSchema
    })
    .strict()
)

export const HostDirectoryResponseSchema = lazyZodSchema(() =>
  z
    .object({
      v: z.literal(1),
      directorUrl: CanonicalRelayOriginSchema,
      cellUrl: CanonicalRelayOriginSchema,
      hosts: z.array(HostDirectoryEntrySchema).max(512)
    })
    .strict()
)

export const EnrollBeginRequestSchema = lazyZodSchema(() =>
  z
    .object({
      v: z.literal(1),
      relayDeviceId: OpaqueIdSchema,
      clientPublicKeyB64: Base6432ByteSchema,
      clientName: z.string().min(1).max(64)
    })
    .strict()
)

export const EnrollChallengeResponseSchema = lazyZodSchema(() =>
  z
    .object({
      v: z.literal(1),
      reqId: OpaqueIdSchema,
      saltB64: z.string().min(1).max(256),
      kdf: EnrollmentKdfSchema,
      nonceB64: z.string().min(1).max(256),
      hostPublicKeyB64: Base6432ByteSchema
    })
    .strict()
)

export const EnrollCompleteRequestSchema = lazyZodSchema(() =>
  z
    .object({
      v: z.literal(1),
      reqId: OpaqueIdSchema,
      proofB64: z.string().min(1).max(256)
    })
    .strict()
)

export const EnrollCompleteResponseSchema = lazyZodSchema(() =>
  z
    .object({
      v: z.literal(1),
      relayHostId: RelayHostIdSchema,
      directorUrl: CanonicalRelayOriginSchema,
      cellUrl: CanonicalRelayOriginSchema,
      assignmentEpoch: GenerationSchema,
      relayDeviceId: OpaqueIdSchema,
      inviteToken: Base64Url32ByteSchema,
      inviteExpiresAt: EpochMsSchema,
      e2eeFraming: z.literal(2),
      hostPublicKeyB64: Base6432ByteSchema
    })
    .strict()
)

export const DirectoryTokenResponseSchema = lazyZodSchema(() =>
  z
    .object({
      directoryToken: z.string().min(1).max(8192),
      expiresAt: EpochMsSchema
    })
    .strict()
)

export const RelayTokenResponseSchema = lazyZodSchema(() =>
  z
    .object({
      relayToken: z.string().min(1).max(8192),
      expiresAt: EpochMsSchema
    })
    .strict()
)

export type SelfHostedEnrollmentKdf = z.infer<typeof EnrollmentKdfSchema>
export type HostDirectoryEntry = z.infer<typeof HostDirectoryEntrySchema>
export type HostDirectoryResponse = z.infer<typeof HostDirectoryResponseSchema>
export type EnrollBeginRequest = z.infer<typeof EnrollBeginRequestSchema>
export type EnrollChallengeResponse = z.infer<typeof EnrollChallengeResponseSchema>
export type EnrollCompleteRequest = z.infer<typeof EnrollCompleteRequestSchema>
export type EnrollCompleteResponse = z.infer<typeof EnrollCompleteResponseSchema>
export type DirectoryTokenResponse = z.infer<typeof DirectoryTokenResponseSchema>
export type RelayTokenResponse = z.infer<typeof RelayTokenResponseSchema>
