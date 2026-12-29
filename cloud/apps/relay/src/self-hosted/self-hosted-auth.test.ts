import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { createLocalJWKSet } from 'jose'
import { afterEach, describe, expect, it } from 'vitest'
import { Hono } from 'hono'
import type { RelayConfig } from '../config.js'
import { loadRelayConfig } from '../config.js'
import { createRelayTokenVerifier } from '../authentication/relay-token-verifier.js'
import { createDirectoryTokenVerifier } from '../authentication/directory-token-verifier.js'
import { createSelfHostedAuth } from './token-signer.js'
import { registerSelfHostedAuthRoutes } from './auth-routes.js'
import { openInMemoryRelayDatabase } from '../database/open-relay-database.js'
import { HostDirectoryStore } from '../directory/host-directory-store.js'
import { RelayEnrollmentError, hostIdFromPublicKey } from './contracts.js'
import { registerSelfHostedDirectoryRoutes } from './directory-routes.js'
import { registerSelfHostedStatusPage } from './status-page.js'

const SECRET = 'relay-access-key-0123456789abcdef0123456789abcdef'
const PUBLIC_ORIGIN = 'https://relay.example.test'

function selfHostedConfig(workDir: string): RelayConfig {
  const secretFile = join(workDir, 'relay-access-key')
  writeFileSync(secretFile, SECRET)
  return loadRelayConfig({
    ORCA_RELAY_PUBLIC_URL: PUBLIC_ORIGIN,
    ORCA_RELAY_SELF_HOSTED_ACCESS_KEY_FILE: secretFile,
    ORCA_RELAY_DATA_DIR: workDir
  })
}

function hostKeyPair(): { publicKeyB64: string; relayHostId: string } {
  const publicKey = randomBytes(32)
  return {
    publicKeyB64: publicKey.toString('base64'),
    relayHostId: hostIdFromPublicKey(publicKey)
  }
}

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function makeApp(config: RelayConfig) {
  const auth = createSelfHostedAuth(config)!
  const app = new Hono()
  registerSelfHostedAuthRoutes(app, config, auth)
  return { app, auth }
}

async function bearer(app: Hono, path: string, init: RequestInit = {}): Promise<Response> {
  return await app.request(path, {
    ...init,
    headers: {
      authorization: `Bearer ${SECRET}`,
      'content-type': 'application/json',
      ...init.headers
    }
  })
}

describe('self-hosted relay auth', () => {
  it('defaults to port 27183 and persists its signing key across restarts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'relay-self-hosted-'))
    dirs.push(dir)
    const config = selfHostedConfig(dir)
    expect(config.port).toBe(27183)
    const first = makeApp(config)
    const jwk1 = (await (await first.app.request('/jwks.json')).json()) as {
      keys: Record<string, unknown>[]
    }
    const second = makeApp(config)
    const jwk2 = (await (await second.app.request('/jwks.json')).json()) as {
      keys: Record<string, unknown>[]
    }
    expect(jwk1).toEqual(jwk2)
    expect(jwk1.keys[0]).toMatchObject({ alg: 'ES256', use: 'sig' })
  })

  it('loads the relay access key from a file and accepts a loopback origin', () => {
    const dir = mkdtempSync(join(tmpdir(), 'relay-self-hosted-'))
    dirs.push(dir)
    const secretFile = join(dir, 'relay-access-key')
    writeFileSync(secretFile, `${SECRET}\n`)
    const config = loadRelayConfig({
      ORCA_RELAY_PUBLIC_URL: 'http://127.0.0.1:27183',
      ORCA_RELAY_SELF_HOSTED_ACCESS_KEY_FILE: secretFile,
      ORCA_RELAY_DATA_DIR: dir
    })
    expect(config.selfHostedAuth?.relayAccessKey).toBe(SECRET)
    expect(config.selfHostedAuth?.groupUserId).toBe('self-host')
    expect(config.assignmentSigningKey).toHaveLength(32)
    expect(config.publicUrl).toBe('http://127.0.0.1:27183')
  })

  it('accepts an HTTP LAN relay origin', () => {
    const dir = mkdtempSync(join(tmpdir(), 'relay-self-hosted-'))
    dirs.push(dir)
    const secretFile = join(dir, 'relay-access-key')
    writeFileSync(secretFile, `${SECRET}\n`)
    const config = loadRelayConfig({
      ORCA_RELAY_PUBLIC_URL: 'http://192.168.1.10:27183',
      ORCA_RELAY_SELF_HOSTED_ACCESS_KEY_FILE: secretFile,
      ORCA_RELAY_DATA_DIR: dir
    })
    expect(config.publicUrl).toBe('http://192.168.1.10:27183')
  })

  it('signs host and directory tokens verifiable against its own JWKS', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'relay-self-hosted-'))
    dirs.push(dir)
    const config = selfHostedConfig(dir)
    const { app } = makeApp(config)
    const jwks = createLocalJWKSet(
      (await (await app.request('/jwks.json')).json()) as Parameters<typeof createLocalJWKSet>[0]
    )
    const host = hostKeyPair()
    const relayTokenResponse = await bearer(app, '/v1/desktop/auth/relay-token', {
      method: 'POST',
      body: JSON.stringify({ relayHostId: host.relayHostId, hostPublicKeyB64: host.publicKeyB64 })
    })
    expect(relayTokenResponse.status).toBe(200)
    const { relayToken } = (await relayTokenResponse.json()) as { relayToken: string }
    const hostClaims = await createRelayTokenVerifier(config, jwks)(relayToken)
    expect(hostClaims).toMatchObject({
      sub: 'self-host',
      prof: 'self-host',
      org: 'self-host',
      relayHostId: host.relayHostId,
      purpose: 'host-control'
    })
    const directoryResponse = await bearer(app, '/v1/desktop/auth/directory-token', {
      method: 'POST',
      body: '{}'
    })
    expect(directoryResponse.status).toBe(200)
    const { directoryToken } = (await directoryResponse.json()) as { directoryToken: string }
    const directoryClaims = await createDirectoryTokenVerifier(config, jwks)(directoryToken)
    expect(directoryClaims).toMatchObject({ sub: 'self-host', purpose: 'relay-directory' })
    expect(await createRelayTokenVerifier(config, jwks)(directoryToken)).toBeNull()
  })

  it('refuses a wrong relay access key and a mismatched host key binding', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'relay-self-hosted-'))
    dirs.push(dir)
    const config = selfHostedConfig(dir)
    const { app } = makeApp(config)
    const host = hostKeyPair()
    const unauthorized = await app.request('/v1/desktop/auth/relay-token', {
      method: 'POST',
      headers: { authorization: 'Bearer wrong-secret', 'content-type': 'application/json' },
      body: JSON.stringify({ relayHostId: host.relayHostId, hostPublicKeyB64: host.publicKeyB64 })
    })
    expect(unauthorized.status).toBe(401)
    const mismatch = await bearer(app, '/v1/desktop/auth/relay-token', {
      method: 'POST',
      body: JSON.stringify({ relayHostId: 'AAAAAAAAAAAAAAAA', hostPublicKeyB64: host.publicKeyB64 })
    })
    expect(mismatch.status).toBe(400)
  })
})

describe('host directory and enrollment routes', () => {
  it('tracks host registration and online state by user', async () => {
    const database = await openInMemoryRelayDatabase()
    const store = new HostDirectoryStore(database, () => 1000)
    const host = hostKeyPair()
    const other = hostKeyPair()
    await store.upsertSeen({
      userId: 'self-host',
      relayHostId: host.relayHostId,
      hostPublicKeyB64: host.publicKeyB64,
      appVersion: '1.0.0',
      now: 1000
    })
    expect(
      await store.updateHostInfo({
        userId: 'self-host',
        relayHostId: host.relayHostId,
        displayName: 'Mac Studio',
        platform: 'darwin',
        appVersion: '1.0.0',
        enrollEnabled: true,
        now: 2000
      })
    ).toBe(true)
    await store.upsertSeen({
      userId: 'someone-else',
      relayHostId: other.relayHostId,
      hostPublicKeyB64: other.publicKeyB64,
      now: 2000
    })
    const hosts = await store.listHosts('self-host')
    expect(hosts).toHaveLength(1)
    expect(hosts[0]).toMatchObject({
      relayHostId: host.relayHostId,
      displayName: 'Mac Studio',
      platform: 'darwin',
      enrollEnabled: true,
      lastSeenAt: 2000
    })
    await database.close()
  })

  it('returns directory entries and maps offline/enrollment errors without leaking secrets', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'relay-self-hosted-'))
    dirs.push(dir)
    const config = selfHostedConfig(dir)
    const { app, auth } = makeApp(config)
    const directory = createDirectoryTokenVerifier(
      config,
      createLocalJWKSet({ keys: [auth.publicJwk] })
    )
    void directory
    const host = hostKeyPair()
    const listCalls: string[] = []
    const operations = {
      listHosts: async (userId: string) => {
        listCalls.push(userId)
        return [
          {
            userId,
            relayHostId: host.relayHostId,
            hostPublicKeyB64: host.publicKeyB64,
            displayName: 'Desk',
            enrollEnabled: true,
            enrolledAt: 1,
            lastSeenAt: 2
          }
        ]
      },
      getHost: async () => ({
        userId: 'self-host',
        relayHostId: host.relayHostId,
        hostPublicKeyB64: host.publicKeyB64,
        displayName: 'Desk',
        enrollEnabled: true,
        enrolledAt: 1,
        lastSeenAt: 2
      }),
      isHostOnline: () => false,
      hostSupportsEnrollment: () => true,
      hostAssignmentEpoch: () => 1,
      beginEnrollment: async () => {
        throw new RelayEnrollmentError('host_unavailable')
      },
      completeEnrollment: async () => {
        throw new RelayEnrollmentError('invalid_proof')
      },
      consumeEnrollmentRate: async () => {},
      createInvite: async () => ({ inviteToken: 'I'.repeat(43), expiresAt: 3 })
    }
    registerSelfHostedDirectoryRoutes(
      app,
      config,
      operations,
      createLocalJWKSet({ keys: [auth.publicJwk] })
    )
    const directoryToken = (
      (await (
        await bearer(app, '/v1/desktop/auth/directory-token', { method: 'POST', body: '{}' })
      ).json()) as { directoryToken: string }
    ).directoryToken
    const hostsResponse = await app.request('/v1/hosts', {
      headers: { authorization: `Bearer ${directoryToken}` }
    })
    expect(hostsResponse.status).toBe(200)
    const body = (await hostsResponse.json()) as { hosts: unknown[] }
    expect(body.hosts).toEqual([
      {
        relayHostId: host.relayHostId,
        displayName: 'Desk',
        hostPublicKeyB64: host.publicKeyB64,
        enrollEnabled: true,
        online: false,
        lastSeenAt: 2
      }
    ])
    expect(listCalls).toEqual(['self-host'])
    expect((await app.request('/v1/hosts')).status).toBe(401)
    const beginResponse = await app.request(`/v1/hosts/${host.relayHostId}/enroll/begin`, {
      method: 'POST',
      headers: { authorization: `Bearer ${directoryToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        v: 1,
        relayDeviceId: 'device-1',
        clientPublicKeyB64: host.publicKeyB64,
        clientName: 'Laptop'
      })
    })
    expect(beginResponse.status).toBe(409)
    expect(await beginResponse.json()).toEqual({ error: 'host_unavailable' })
    const completeResponse = await app.request(`/v1/hosts/${host.relayHostId}/enroll/complete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${directoryToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ v: 1, reqId: 'req-1', proofB64: 'AAAA' })
    })
    expect(completeResponse.status).toBe(401)
    expect(await completeResponse.json()).toEqual({ error: 'invalid_proof' })
  })

  it('starts enrollment and returns an invite on approval', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'relay-self-hosted-'))
    dirs.push(dir)
    const config = selfHostedConfig(dir)
    const { app, auth } = makeApp(config)
    const host = hostKeyPair()
    const client = hostKeyPair()
    const operations = {
      listHosts: async () => [],
      getHost: async () => ({
        userId: 'self-host',
        relayHostId: host.relayHostId,
        hostPublicKeyB64: host.publicKeyB64,
        displayName: 'Desk',
        enrollEnabled: true,
        enrolledAt: 1,
        lastSeenAt: 2
      }),
      isHostOnline: () => true,
      hostSupportsEnrollment: () => true,
      hostAssignmentEpoch: () => 7,
      beginEnrollment: async () => ({
        type: 'enroll-challenge' as const,
        v: 1 as const,
        reqId: 'req-1',
        saltB64: 'c2FsdA==',
        kdf: { name: 'scrypt' as const, N: 32768, r: 8, p: 1, keyLen: 32 },
        nonceB64: 'bm9uY2U='
      }),
      completeEnrollment: async () => ({
        type: 'enroll-approved' as const,
        v: 1 as const,
        reqId: 'req-1',
        relayDeviceId: 'device-1'
      }),
      consumeEnrollmentRate: async () => {},
      createInvite: async () => ({ inviteToken: 'I'.repeat(43), expiresAt: 999 })
    }
    registerSelfHostedDirectoryRoutes(
      app,
      config,
      operations,
      createLocalJWKSet({ keys: [auth.publicJwk] })
    )
    const directoryToken = (
      (await (
        await bearer(app, '/v1/desktop/auth/directory-token', { method: 'POST', body: '{}' })
      ).json()) as { directoryToken: string }
    ).directoryToken
    const begin = await app.request(`/v1/hosts/${host.relayHostId}/enroll/begin`, {
      method: 'POST',
      headers: { authorization: `Bearer ${directoryToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        v: 1,
        relayDeviceId: 'device-1',
        clientPublicKeyB64: client.publicKeyB64,
        clientName: 'Laptop'
      })
    })
    expect(begin.status).toBe(200)
    expect(await begin.json()).toEqual({
      v: 1,
      reqId: 'req-1',
      saltB64: 'c2FsdA==',
      kdf: { name: 'scrypt', N: 32768, r: 8, p: 1, keyLen: 32 },
      nonceB64: 'bm9uY2U=',
      hostPublicKeyB64: host.publicKeyB64
    })
    const complete = await app.request(`/v1/hosts/${host.relayHostId}/enroll/complete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${directoryToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ v: 1, reqId: 'req-1', proofB64: Buffer.alloc(32).toString('base64') })
    })
    expect(complete.status).toBe(200)
    expect(await complete.json()).toEqual({
      v: 1,
      relayHostId: host.relayHostId,
      directorUrl: PUBLIC_ORIGIN,
      cellUrl: PUBLIC_ORIGIN,
      assignmentEpoch: 7,
      relayDeviceId: 'device-1',
      inviteToken: 'I'.repeat(43),
      inviteExpiresAt: 999,
      e2eeFraming: 2,
      hostPublicKeyB64: host.publicKeyB64
    })
  })
})

describe('host proof identity', () => {
  it('binds a host public key to its relay host id', () => {
    const publicKey = Buffer.alloc(32, 9)
    const id = createHash('sha256').update(publicKey).digest('base64url').slice(0, 16)
    expect(hostIdFromPublicKey(publicKey)).toBe(id)
  })
})

describe('self-hosted status page', () => {
  it('serves the page and requires the relay access key for status data', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'relay-self-hosted-'))
    dirs.push(dir)
    const config = selfHostedConfig(dir)
    const auth = createSelfHostedAuth(config)!
    const host = hostKeyPair()
    const app = new Hono()
    registerSelfHostedStatusPage(app, config, auth, {
      selfHostedDirectory: {
        listHosts: async () => [
          {
            userId: 'self-host',
            relayHostId: host.relayHostId,
            hostPublicKeyB64: host.publicKeyB64,
            displayName: 'Desk',
            platform: 'linux',
            appVersion: '1.0.0',
            enrollEnabled: true,
            enrolledAt: 1,
            lastSeenAt: 2
          }
        ],
        isHostOnline: () => true,
        listConnections: () => [
          {
            relayHostId: host.relayHostId,
            connId: 'conn-1',
            relayDeviceId: 'device-1',
            credentialKind: 'resume',
            connectedAt: 10,
            deviceLabel: 'Laptop'
          }
        ]
      },
      runtimeCounts: () => ({
        totalConnections: 4,
        preAuthConnections: 1,
        controls: 1,
        splices: 2,
        pendingSplices: 0,
        queuedBytes: 0
      })
    })
    const page = await app.request('/')
    expect(page.status).toBe(200)
    expect(await page.text()).toContain('Orca Relay 状态')
    expect((await app.request('/v1/self-hosted/status')).status).toBe(401)
    const response = await app.request('/v1/self-hosted/status', {
      headers: { authorization: `Bearer ${SECRET}` }
    })
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      connections: { controls: number }
      links: { relayHostId: string; relayDeviceId: string; credentialKind: string }[]
      hosts: { relayHostId: string; online: boolean; displayName: string }[]
    }
    expect(body.connections.controls).toBe(1)
    expect(body.links).toMatchObject([
      {
        relayHostId: host.relayHostId,
        relayDeviceId: 'device-1',
        credentialKind: 'resume',
        deviceLabel: 'Laptop'
      }
    ])
    expect(body.hosts).toMatchObject([
      { relayHostId: host.relayHostId, displayName: 'Desk', online: true }
    ])
  })
})
