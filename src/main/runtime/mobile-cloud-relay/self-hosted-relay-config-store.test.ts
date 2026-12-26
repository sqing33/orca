import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  getActiveSelfHostedRelayConfig,
  normalizeSelfHostedRelayConfigInput,
  setActiveSelfHostedRelayConfig
} from '../../../shared/remote-runtime/relay/self-hosted-relay'
import {
  clearSelfHostedRelayConfig,
  initSelfHostedRelayConfigStore,
  saveSelfHostedRelayConfig
} from './self-hosted-relay-config-store'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
  setActiveSelfHostedRelayConfig(null)
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'self-hosted-relay-config-'))
  dirs.push(dir)
  return dir
}

describe('self-hosted relay config store', () => {
  it('uses the official service when nothing has been saved', () => {
    initSelfHostedRelayConfigStore(tempDir())
    expect(getActiveSelfHostedRelayConfig()).toBeNull()
  })

  it('remembers a saved relay across a reload', () => {
    const dir = tempDir()
    initSelfHostedRelayConfigStore(dir)
    saveSelfHostedRelayConfig(dir, {
      url: 'https://relay.example.internal',
      relayAccessKey: 'a-very-long-relay-access-key',
      groupUserId: 'self-host',
      groupProfileId: 'self-host',
      groupOrgId: 'self-host'
    })
    expect(getActiveSelfHostedRelayConfig()?.url).toBe('https://relay.example.internal')

    setActiveSelfHostedRelayConfig(null)
    initSelfHostedRelayConfigStore(dir)
    expect(getActiveSelfHostedRelayConfig()?.url).toBe('https://relay.example.internal')
  })

  it('goes back to the official service when the config is cleared', () => {
    const dir = tempDir()
    initSelfHostedRelayConfigStore(dir)
    saveSelfHostedRelayConfig(dir, {
      url: 'https://relay.example.internal',
      relayAccessKey: 'a-very-long-relay-access-key',
      groupUserId: 'self-host',
      groupProfileId: 'self-host',
      groupOrgId: 'self-host'
    })
    clearSelfHostedRelayConfig(dir)
    expect(getActiveSelfHostedRelayConfig()).toBeNull()
    expect(existsSync(join(dir, 'relay-self-hosted-config.json'))).toBe(false)
  })

  it('rejects a non-origin URL and a missing relay access key', () => {
    expect(
      normalizeSelfHostedRelayConfigInput({
        url: 'https://relay.example.internal/x',
        relayAccessKey: 's'
      })
    ).toEqual({
      ok: false,
      reason: 'invalid_url'
    })
    expect(
      normalizeSelfHostedRelayConfigInput({
        url: 'https://relay.example.internal',
        relayAccessKey: ''
      })
    ).toEqual({
      ok: false,
      reason: 'missing_access_key'
    })
    expect(
      normalizeSelfHostedRelayConfigInput({ url: 'http://127.0.0.1:27183', relayAccessKey: 's' })
    ).toMatchObject({ ok: true, config: { groupUserId: 'self-host' } })
    expect(
      normalizeSelfHostedRelayConfigInput({
        url: 'http://192.168.1.10:27183',
        relayAccessKey: 's'
      })
    ).toMatchObject({ ok: true, config: { url: 'http://192.168.1.10:27183' } })
  })
})
