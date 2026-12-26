import { randomBytes } from 'node:crypto'
import type { Context, Env, Hono } from 'hono'
import {
  RelayTokenResponseSchema,
  DirectoryTokenResponseSchema
} from '@orca-cloud/relay-contract/self-hosted-directory'
import type { RelayConfig } from '../config.js'
import { readBearer } from '../authentication/relay-token-verifier.js'
import { constantTimeEqualSecret } from '../authentication/directory-token-verifier.js'
import type { SelfHostedAuth } from './token-signer.js'
import { canonicalBase64Bytes, hostIdFromPublicKey } from './contracts.js'
import { z } from 'zod'

const RelayTokenRequestSchema = z
  .object({
    relayHostId: z.string().regex(/^[A-Za-z0-9_-]{16}$/),
    hostPublicKeyB64: z.string().min(1).max(256)
  })
  .strict()

const RATE_LIMIT_WINDOW_MS = 60_000
const RATE_LIMIT_MAX = 60

// Best-effort per-process throttle for the self-hosted token routes.
const rateWindows = new Map<string, { startedAt: number; count: number }>()

function allowRequest(key: string, now: number = Date.now()): boolean {
  const current = rateWindows.get(key)
  if (!current || now - current.startedAt >= RATE_LIMIT_WINDOW_MS) {
    rateWindows.set(key, { startedAt: now, count: 1 })
    if (rateWindows.size > 4096) {
      const oldest = rateWindows.keys().next().value
      if (oldest !== undefined) rateWindows.delete(oldest)
    }
    return true
  }
  if (current.count >= RATE_LIMIT_MAX) {
    return false
  }
  current.count += 1
  return true
}

function requestSource(context: Context): string {
  const forwarded = context.req.header('x-forwarded-for')
  const first = forwarded?.split(',')[0]?.trim()
  return first && first.length > 0 ? first : 'unknown'
}

export function requireRelayAccessKey(context: Context, auth: SelfHostedAuth): Response | null {
  if (!allowRequest(`token:${requestSource(context)}`)) {
    context.header('Retry-After', '5')
    return context.json({ error: 'rate_limited' }, 429)
  }
  const bearer = readBearer(context.req.header('authorization'))
  if (!bearer || !constantTimeEqualSecret(bearer, auth.config.relayAccessKey)) {
    return context.json({ error: 'invalid_token' }, 401)
  }
  return null
}

export function registerSelfHostedAuthRoutes<E extends Env>(
  app: Hono<E>,
  config: RelayConfig,
  auth: SelfHostedAuth
): void {
  app.get('/jwks.json', (context) => context.json({ keys: [auth.publicJwk] }))

  app.post('/v1/desktop/auth/relay-token', async (context) => {
    const rejected = requireRelayAccessKey(context, auth)
    if (rejected) return rejected
    const body = RelayTokenRequestSchema.safeParse(await context.req.json().catch(() => null))
    if (!body.success) return context.json({ error: 'invalid_request' }, 400)
    const publicKey = canonicalBase64Bytes(body.data.hostPublicKeyB64, 32)
    if (!publicKey || hostIdFromPublicKey(publicKey) !== body.data.relayHostId) {
      return context.json({ error: 'invalid_request' }, 400)
    }
    const result = await auth.signHostControlToken({ relayHostId: body.data.relayHostId })
    return context.json(RelayTokenResponseSchema.parse(result))
  })

  app.post('/v1/desktop/auth/directory-token', async (context) => {
    const rejected = requireRelayAccessKey(context, auth)
    if (rejected) return rejected
    const result = await auth.signDirectoryToken()
    return context.json(DirectoryTokenResponseSchema.parse(result))
  })

  app.post('/v1/desktop/auth/capabilities', async (context) => {
    const rejected = requireRelayAccessKey(context, auth)
    if (rejected) return rejected
    return context.json({
      flags: { 'relay.use': true },
      refreshedAt: Date.now(),
      consoleOrigin: config.publicUrl
    })
  })

  app.get('/v1/desktop/auth/*', (context) => context.json({ error: 'method_not_allowed' }, 405))
}

export function randomSelfHostedRequestId(): string {
  return randomBytes(12).toString('base64url')
}
