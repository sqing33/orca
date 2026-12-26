import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, readlink, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse as parseYaml } from 'yaml'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { setAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import { initOrcaProfilePaths } from '../orca-profiles/profile-storage-paths'
import {
  resolvePresetProviderBinding,
  readPresetProviderState,
  removePresetProvider,
  setClaudeSubagentModel,
  setPresetAgentModels,
  upsertPresetProvider
} from './preset-provider-store'
import { preparePresetMcodeOverlay } from './preset-mcode-overlay'
import { listPresetProviderModels } from './preset-provider-model-list'
import { parseMinimaxModelSlug } from '../minimax-code/app-server/model-catalog'
import {
  presetProviderMcodeId,
  presetProviderModelSlug
} from '../../shared/preset-providers/preset-provider-types'
import {
  applyClaudePresetProviderToLaunch,
  claudePickerModel,
  claudePresetTransitionRequiresRestart,
  claudePresetWireModel,
  noteClaudeSessionPreset
} from '../claude/structured/launch/claude-preset-models'
import type { ClaudeSession } from '../claude/structured/claude-structured-session-state'
import type { ClaudeStructuredLaunch } from '../claude/structured/launch/claude-structured-launch-types'

let home = ''
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'orca-preset-providers-'))
  process.env.USERPROFILE = home
  setAppEnvironment({
    getPath: (name) => (name === 'userData' ? join(home, 'userData') : home),
    getAppPath: () => home,
    getVersion: () => '0.0.0',
    isPackaged: () => false,
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
  initOrcaProfilePaths()
  setSecretStore({
    isEncryptionAvailable: () => true,
    encryptString: (text) => Buffer.from(`sealed(${text})`, 'utf8'),
    decryptString: (cipher) => cipher.toString('utf8').replace(/^sealed\((.*)\)$/s, '$1'),
    describeProtectionGap: () => null,
    describeSealing: () => ({ kind: 'os-keychain' })
  })
})
afterEach(async () => {
  _resetSecretStoreForTests()
  await rm(home, { recursive: true, force: true })
})

it('seals provider keys, scopes models per agent and keeps them out of the listed state', async () => {
  const provider = await upsertPresetProvider({
    name: 'Relay',
    protocol: 'anthropic',
    baseUrl: 'https://relay.example/v1',
    apiKey: 'sk-secret-value',
    enabled: true,
    headers: { 'X-Test': 'yes' }
  })
  const file = await readFile(join(home, 'userData', 'preset-providers.json'), 'utf8')
  expect(file).not.toContain('sk-secret-value')
  const state = await readPresetProviderState()
  expect(state.providers[0]?.hasApiKey).toBe(true)
  expect(JSON.stringify(state)).not.toContain('sk-secret-value')

  const slug = presetProviderModelSlug(provider.id, 'model-1')
  await setPresetAgentModels('claude', [
    { providerId: provider.id, modelId: 'model-1', name: 'Model One' }
  ])
  expect((await readPresetProviderState()).agentModels.claude.map((model) => model.slug)).toEqual([
    slug
  ])
  expect(await resolvePresetProviderBinding('claude', slug)).toMatchObject({
    apiKey: 'sk-secret-value',
    provider: { id: provider.id },
    model: { modelId: 'model-1' }
  })
  expect(await resolvePresetProviderBinding('minimax-code', slug)).toBeUndefined()

  await setClaudeSubagentModel({ providerId: provider.id, modelId: 'model-1' }, 'high')
  await upsertPresetProvider({
    id: provider.id,
    name: 'Relay',
    protocol: 'anthropic',
    baseUrl: 'https://relay.example/v1',
    apiKey: '',
    enabled: false
  })
  expect((await readPresetProviderState()).claudeSubagentModel).toBeNull()
  expect(await resolvePresetProviderBinding('claude', slug)).toBeUndefined()
  await removePresetProvider(provider.id)
  expect((await readPresetProviderState()).agentModels.claude).toEqual([])
})

it('fetches a provider model list with the sealed key without returning the key', async () => {
  let seenAuthorization = ''
  let seenVersion = ''
  const server = createServer((request, response) => {
    seenAuthorization = request.headers.authorization ?? ''
    seenVersion = String(request.headers['anthropic-version'] ?? '')
    if (request.url !== '/v1/models?limit=1000') {
      response.writeHead(404).end()
      return
    }
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(
      JSON.stringify({
        data: [
          { id: 'model-b', display_name: 'Model B', context_window: 200000 },
          { id: 'model-a' },
          { id: 'model-b' }
        ],
        has_more: false
      })
    )
  })
  const listening = Promise.withResolvers<void>()
  server.listen(0, '127.0.0.1', () => listening.resolve())
  await listening.promise
  try {
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('test server has no port')
    }
    const provider = await upsertPresetProvider({
      name: 'Local relay',
      protocol: 'anthropic',
      baseUrl: `http://127.0.0.1:${address.port}/v1`,
      apiKey: 'sk-fetch-test',
      enabled: true
    })
    const models = await listPresetProviderModels(provider.id)
    expect(models.map((model) => model.modelId)).toEqual(['model-a', 'model-b'])
    expect(models.find((model) => model.modelId === 'model-b')).toMatchObject({
      name: 'Model B',
      contextWindow: 200000
    })
    expect(seenAuthorization).toBe('Bearer sk-fetch-test')
    expect(seenVersion).toBe('2023-06-01')
    expect(JSON.stringify(models)).not.toContain('sk-fetch-test')
  } finally {
    const closed = Promise.withResolvers<void>()
    server.close(() => closed.resolve())
    await closed.promise
  }
})

it('writes preset rows over a copy of the desktop config without touching the desktop directory', async () => {
  const provider = await upsertPresetProvider({
    name: 'Relay',
    protocol: 'openai-chat',
    baseUrl: 'https://relay.example/v1',
    apiKey: 'sk-secret-value',
    enabled: true
  })
  await setPresetAgentModels('minimax-code', [
    { providerId: provider.id, modelId: 'model-1', contextWindow: 128000 }
  ])
  const desktop = join(home, '.minimax')
  await mkdir(join(desktop, 'v2', 'sessions'), { recursive: true })
  await mkdir(join(desktop, 'v2', 'migration'), { recursive: true })
  await writeFile(join(desktop, 'v2', 'migration', 'layout-receipt.json'), '{"ok":true}')
  const desktopConfig = [
    'custom_provider:',
    '  desktop-relay:',
    '    name: Desktop relay',
    '    kind: custom',
    '    enabled: true',
    '',
    'theme: dark',
    ''
  ].join('\n')
  await writeFile(join(desktop, 'config.yaml'), desktopConfig)

  const overlay = await preparePresetMcodeOverlay(desktop)
  expect(overlay.dataDir).toBeDefined()
  const dataDir = overlay.dataDir!
  const overlayConfig = parseYaml(await readFile(join(dataDir, 'config.yaml'), 'utf8'))
  expect(overlayConfig.theme).toBe('dark')
  expect(Object.keys(overlayConfig.custom_provider)).toContain('desktop-relay')
  expect(overlayConfig.custom_provider[presetProviderMcodeId(provider.id)]).toMatchObject({
    api: 'openai-completions',
    options: { baseURL: 'https://relay.example/v1', apiKey: 'sk-secret-value' },
    models: { 'model-1': { limit: { context: 128000 } } }
  })
  if (process.platform !== 'win32') {
    expect((await stat(join(dataDir, 'config.yaml'))).mode & 0o777).toBe(0o600)
  }
  expect(await readFile(join(desktop, 'config.yaml'), 'utf8')).toBe(desktopConfig)
  expect(await readlink(join(dataDir, 'v2', 'sessions'))).toBe(join(desktop, 'v2', 'sessions'))
  expect(await readFile(join(dataDir, 'v2', 'migration', 'layout-receipt.json'), 'utf8')).toBe(
    '{"ok":true}'
  )
  expect(await preparePresetMcodeOverlay(desktop)).toEqual(overlay)

  expect(parseMinimaxModelSlug(`model-1@${presetProviderMcodeId(provider.id)}`)).toEqual({
    provider_id: presetProviderMcodeId(provider.id),
    model_id: 'model-1'
  })
})

it('injects a Claude preset endpoint without carrying host credentials or the subscription token', async () => {
  const provider = await upsertPresetProvider({
    name: 'Relay',
    protocol: 'anthropic',
    baseUrl: 'https://relay.example/v1',
    apiKey: 'sk-relay',
    enabled: true,
    headers: { 'X-Custom': 'one' }
  })
  await setPresetAgentModels('claude', [{ providerId: provider.id, modelId: 'model-1' }])
  await setClaudeSubagentModel({ providerId: provider.id, modelId: 'model-1' }, 'high')
  const slug = presetProviderModelSlug(provider.id, 'model-1')
  const launch = {
    env: {
      CLAUDE_CODE_OAUTH_TOKEN: 'subscription-token',
      ANTHROPIC_API_KEY: 'host-key',
      ANTHROPIC_CUSTOM_HEADERS: 'Authorization: Bearer host',
      KEEP: '1'
    }
  } as unknown as ClaudeStructuredLaunch
  const sdkOptions: { model?: string } = { model: slug }
  const savedOptions = new Map([['model', slug]])
  const preset = await applyClaudePresetProviderToLaunch(launch, sdkOptions, savedOptions)
  expect(sdkOptions.model).toBe('model-1')
  expect(preset.presetProvider).toEqual({
    providerId: provider.id,
    slug,
    modelId: 'model-1'
  })
  expect(preset.rows.map((row) => row.id)).toContain(slug)
  expect(launch.env).toMatchObject({
    ANTHROPIC_BASE_URL: 'https://relay.example/v1',
    ANTHROPIC_AUTH_TOKEN: 'sk-relay',
    ANTHROPIC_CUSTOM_HEADERS: 'X-Custom: one',
    CLAUDE_CODE_SUBAGENT_MODEL: 'model-1',
    CLAUDE_CODE_SUBAGENT_EFFORT: 'high',
    KEEP: '1'
  })
  expect(launch.env).not.toHaveProperty('ANTHROPIC_API_KEY')
  expect(launch.env).not.toHaveProperty('CLAUDE_CODE_OAUTH_TOKEN')
  expect(JSON.stringify(preset)).not.toContain('sk-relay')
})

it('maps Claude preset slugs to bare upstream ids and asks for a restart across providers', () => {
  const session = {
    options: new Map([['model', 'orca/relay-a/model-1']]),
    launchIntent: { model: 'orca/relay-a/model-1' }
  } as unknown as ClaudeSession
  noteClaudeSessionPreset(session, {
    presetProvider: { providerId: 'relay-a', slug: 'orca/relay-a/model-1', modelId: 'model-1' },
    presetProviderIds: new Set(['relay-a', 'relay-b'])
  })
  expect(claudePresetWireModel(session, 'orca/relay-a/model-1')).toBe('model-1')
  expect(() => claudePresetWireModel(session, 'orca/relay-b/model-2')).toThrow()
  expect(() => claudePresetWireModel(session, 'claude-sonnet-4-5')).toThrow()
  expect(() => claudePresetWireModel(session, 'orca/missing/model-1')).toThrow()
  expect(claudePickerModel(session, 'model-1')).toBe('orca/relay-a/model-1')
  expect(claudePickerModel(session, 'claude-sonnet-4-5')).toBe('claude-sonnet-4-5')
  expect(claudePresetTransitionRequiresRestart(session, 'orca/relay-a/model-1')).toBe(false)
  expect(claudePresetTransitionRequiresRestart(session, 'orca/relay-b/model-2')).toBe(true)
  expect(claudePresetTransitionRequiresRestart(session, 'claude-sonnet-4-5')).toBe(true)
  expect(claudePresetTransitionRequiresRestart(session, 'orca/missing/model-1')).toBe(false)
})
