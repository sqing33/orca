import type { Env, Hono } from 'hono'
import type { JWTVerifyGetKey } from 'jose'
import { EnrollBeginRequestSchema, EnrollCompleteRequestSchema } from '@orca-cloud/relay-contract/self-hosted-directory'
import type { RelayConfig } from '../config.js'
import { readBearer } from '../authentication/relay-token-verifier.js'
import {
  createDirectoryTokenVerifier,
  type DirectoryTokenClaims
} from '../authentication/directory-token-verifier.js'
import {
  RelayEnrollmentError,
  canonicalBase64Bytes,
  hostIdFromPublicKey,
  sanitizeClientName,
  type EnrollmentIdentity,
  type SelfHostedDirectoryOperations
} from './contracts.js'

const ENROLL_HTTP_TIMEOUT_MS = 10_000

export function registerSelfHostedDirectoryRoutes<E extends Env>(
  app: Hono<E>,
  config: RelayConfig,
  operations: SelfHostedDirectoryOperations,
  relayJwks?: JWTVerifyGetKey
): void {
  const verifyDirectoryToken = createDirectoryTokenVerifier(config, relayJwks)

  const requireDirectoryToken = async (authorization: string | undefined): Promise<DirectoryTokenClaims | Response> => {
    const bearer = readBearer(authorization)
    if (!bearer) return Response.json({ error: 'invalid_token' }, { status: 401 })
    const claims = await verifyDirectoryToken(bearer)
    if (!claims) return Response.json({ error: 'invalid_token' }, { status: 401 })
    return claims
  }

  app.get('/v1/hosts', async (context) => {
    if (config.role === 'cell') return context.json({ error: 'director_only' }, 404)
    const claims = await requireDirectoryToken(context.req.header('authorization'))
    if (claims instanceof Response) return claims
    const hosts = await operations.listHosts(claims.sub)
    return context.json({
      v: 1,
      directorUrl: config.publicUrl,
      cellUrl: config.cellUrl,
      hosts: hosts.map((host) => ({
        relayHostId: host.relayHostId,
        displayName: host.displayName,
        ...(host.platform ? { platform: host.platform } : {}),
        ...(host.appVersion ? { appVersion: host.appVersion } : {}),
        hostPublicKeyB64: host.hostPublicKeyB64,
        enrollEnabled: host.enrollEnabled,
        online: operations.isHostOnline({ userId: claims.sub, relayHostId: host.relayHostId }),
        lastSeenAt: host.lastSeenAt
      }))
    })
  })

  app.post('/v1/hosts/:relayHostId/enroll/begin', async (context) => {
    if (config.role === 'cell') return context.json({ error: 'director_only' }, 404)
    const claims = await requireDirectoryToken(context.req.header('authorization'))
    if (claims instanceof Response) return claims
    const relayHostId = context.req.param('relayHostId')
    if (!/^[A-Za-z0-9_-]{16}$/.test(relayHostId)) {
      return context.json({ error: 'invalid_request' }, 400)
    }
    const host = await operations.getHost(claims.sub, relayHostId)
    if (!host) return context.json({ error: 'host_unavailable' }, 409)
    if (!host.enrollEnabled) return context.json({ error: 'enrollment_disabled' }, 403)
    const identity: EnrollmentIdentity = { userId: claims.sub, relayHostId }
    if (!operations.isHostOnline(identity)) return context.json({ error: 'host_unavailable' }, 409)
    if (!operations.hostSupportsEnrollment(identity)) {
      return context.json({ error: 'enrollment_unsupported' }, 409)
    }
    const parsed = EnrollBeginRequestSchema.safeParse(await context.req.json().catch(() => null))
    if (!parsed.success) return context.json({ error: 'invalid_request' }, 400)
    const clientKey = canonicalBase64Bytes(parsed.data.clientPublicKeyB64, 32)
    if (!clientKey) return context.json({ error: 'invalid_request' }, 400)
    try {
      await operations.consumeEnrollmentRate({
        scopeKey: `enroll-begin:${claims.sub}`,
        kind: 'enroll-begin',
        limit: 30,
        windowMs: 60_000
      })
    } catch {
      context.header('Retry-After', '5')
      return context.json({ error: 'rate_limited' }, 429)
    }
    try {
      const challenge = await operations.beginEnrollment(
        identity,
        {
          v: 1,
          relayDeviceId: parsed.data.relayDeviceId,
          clientPublicKeyB64: parsed.data.clientPublicKeyB64,
          clientName: sanitizeClientName(parsed.data.clientName)
        },
        ENROLL_HTTP_TIMEOUT_MS
      )
      return context.json({
        v: 1,
        reqId: challenge.reqId,
        saltB64: challenge.saltB64,
        kdf: challenge.kdf,
        nonceB64: challenge.nonceB64,
        hostPublicKeyB64: host.hostPublicKeyB64
      })
    } catch (error) {
      return enrollmentErrorResponse(context, error)
    }
  })

  app.post('/v1/hosts/:relayHostId/enroll/complete', async (context) => {
    if (config.role === 'cell') return context.json({ error: 'director_only' }, 404)
    const claims = await requireDirectoryToken(context.req.header('authorization'))
    if (claims instanceof Response) return claims
    const relayHostId = context.req.param('relayHostId')
    if (!/^[A-Za-z0-9_-]{16}$/.test(relayHostId)) {
      return context.json({ error: 'invalid_request' }, 400)
    }
    const host = await operations.getHost(claims.sub, relayHostId)
    if (!host) return context.json({ error: 'host_unavailable' }, 409)
    const parsed = EnrollCompleteRequestSchema.safeParse(await context.req.json().catch(() => null))
    if (!parsed.success) return context.json({ error: 'invalid_request' }, 400)
    const identity: EnrollmentIdentity = { userId: claims.sub, relayHostId }
    try {
      const approved = await operations.completeEnrollment(
        identity,
        { v: 1, reqId: parsed.data.reqId, proofB64: parsed.data.proofB64 },
        ENROLL_HTTP_TIMEOUT_MS
      )
      const invite = await operations.createInvite(identity, approved.relayDeviceId)
      return context.json({
        v: 1,
        relayHostId,
        directorUrl: config.publicUrl,
        cellUrl: config.cellUrl,
        assignmentEpoch: operations.hostAssignmentEpoch(identity),
        relayDeviceId: approved.relayDeviceId,
        inviteToken: invite.inviteToken,
        inviteExpiresAt: invite.expiresAt,
        e2eeFraming: 2,
        hostPublicKeyB64: host.hostPublicKeyB64
      })
    } catch (error) {
      return enrollmentErrorResponse(context, error)
    }
  })
}

function enrollmentErrorResponse(context: { json: (body: unknown, status: number) => Response }, error: unknown): Response {
  const code = error instanceof RelayEnrollmentError ? error.code : 'enrollment_failed'
  switch (code) {
    case 'invalid_proof':
      return context.json({ error: 'invalid_proof' }, 401)
    case 'enrollment_disabled':
      return context.json({ error: 'enrollment_disabled' }, 403)
    case 'enrollment_unsupported':
      return context.json({ error: 'enrollment_unsupported' }, 409)
    case 'host_unavailable':
      return context.json({ error: 'host_unavailable' }, 409)
    case 'enrollment_expired':
      return context.json({ error: 'enrollment_expired' }, 410)
    case 'rate_limited':
      return context.json({ error: 'rate_limited' }, 429)
    case 'host_timeout':
      return context.json({ error: 'host_timeout' }, 504)
    case 'invalid_request':
      return context.json({ error: 'invalid_request' }, 400)
    case 'device_conflict':
      return context.json({ error: 'device_conflict' }, 409)
    default:
      console.warn(`[orca-relay] self-hosted enrollment failed: ${code}`)
      return context.json({ error: 'enrollment_failed' }, 502)
  }
}

export { hostIdFromPublicKey }
