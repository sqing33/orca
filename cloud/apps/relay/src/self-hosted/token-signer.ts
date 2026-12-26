import { SignJWT } from 'jose'
import type { RelayConfig, SelfHostedRelayAuthConfig } from '../config.js'
import {
  loadOrCreateSelfHostedKey,
  type SelfHostedKeyMaterial
} from './key-store.js'

const SELF_HOSTED_TOKEN_TTL_MS = 5 * 60 * 1000

export type SelfHostedAuth = {
  config: SelfHostedRelayAuthConfig
  publicJwk: Record<string, unknown>
  signHostControlToken(input: {
    relayHostId: string
  }): Promise<{ relayToken: string; expiresAt: number }>
  signDirectoryToken(): Promise<{ directoryToken: string; expiresAt: number }>
}

function createSigner(config: RelayConfig, auth: SelfHostedRelayAuthConfig): SelfHostedAuth {
  const keys: SelfHostedKeyMaterial = loadOrCreateSelfHostedKey(auth.jwkFile)
  return {
    config: auth,
    publicJwk: keys.publicJwk,
    async signHostControlToken({ relayHostId }) {
      const now = Date.now()
      const expiresAt = now + SELF_HOSTED_TOKEN_TTL_MS
      const relayToken = await new SignJWT({
        prof: auth.groupProfileId,
        org: auth.groupOrgId,
        relayHostId,
        purpose: 'host-control'
      })
        .setProtectedHeader({ alg: 'ES256', kid: keys.kid })
        .setIssuer(config.authIssuer)
        .setAudience(config.authAudience)
        .setSubject(auth.groupUserId)
        .setIssuedAt(Math.floor(now / 1000))
        .setExpirationTime(Math.floor(expiresAt / 1000))
        .sign(keys.privateKey)
      return { relayToken, expiresAt }
    },
    async signDirectoryToken() {
      const now = Date.now()
      const expiresAt = now + SELF_HOSTED_TOKEN_TTL_MS
      const directoryToken = await new SignJWT({
        prof: auth.groupProfileId,
        org: auth.groupOrgId,
        purpose: 'relay-directory'
      })
        .setProtectedHeader({ alg: 'ES256', kid: keys.kid })
        .setIssuer(config.authIssuer)
        .setAudience(config.authAudience)
        .setSubject(auth.groupUserId)
        .setIssuedAt(Math.floor(now / 1000))
        .setExpirationTime(Math.floor(expiresAt / 1000))
        .sign(keys.privateKey)
      return { directoryToken, expiresAt }
    }
  }
}

export function createSelfHostedAuth(config: RelayConfig): SelfHostedAuth | null {
  return config.selfHostedAuth ? createSigner(config, config.selfHostedAuth) : null
}
