import { createHash, timingSafeEqual } from 'node:crypto'
import { jwtVerify, type JWTVerifyGetKey } from 'jose'
import { z } from 'zod'
import type { RelayConfig } from '../config.js'
import { createStaleIfErrorJWKSet } from '../authentication/stale-if-error-jwks.js'

const DirectoryClaimsSchema = z.object({
  sub: z.string().min(1),
  prof: z.string().min(1),
  org: z.string().min(1).optional(),
  purpose: z.literal('relay-directory'),
  exp: z.number().int().positive()
})

export type DirectoryTokenClaims = z.infer<typeof DirectoryClaimsSchema>

export function createDirectoryTokenVerifier(
  config: RelayConfig,
  jwks: JWTVerifyGetKey = createStaleIfErrorJWKSet(new URL(config.jwksUrl))
): (token: string) => Promise<DirectoryTokenClaims | null> {
  return async (token) => {
    try {
      const verified = await jwtVerify(token, jwks, {
        issuer: config.authIssuer,
        audience: config.authAudience,
        algorithms: ['ES256']
      })
      return DirectoryClaimsSchema.parse(verified.payload)
    } catch {
      return null
    }
  }
}

export function constantTimeEqualSecret(candidate: string, expected: string): boolean {
  const candidateHash = createHash('sha256').update(candidate).digest()
  const expectedHash = createHash('sha256').update(expected).digest()
  return timingSafeEqual(candidateHash, expectedHash)
}
