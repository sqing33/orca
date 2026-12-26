// An Orca-owned MiniMax Code data directory: preset providers as `custom_provider` rows over a
// copy of the desktop config, sharing the desktop session store. The desktop directory is never written.

import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { access, mkdir, readFile, readlink, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import {
  presetProviderMcodeApi,
  presetProviderMcodeId,
  type PresetAgentModel
} from '../../shared/preset-providers/preset-provider-types'
import { isPlainRecord } from '../../shared/validation/plain-record'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
import { readPresetProvidersForAgent } from './preset-provider-store'

/** The `provider_id` the app-server reports for a row Orca owns. */
export const PRESET_MCODE_PROVIDER_ID_PREFIX = 'custom_provider:orca-preset-'

const PROVIDER_KEY_PREFIX = 'orca-preset-'
const SHARED_STORE_PARTS = ['sqlite', 'sessions'] as const
// A junction needs no symlink privilege on Windows and is what Orca creates there.
const DIRECTORY_LINK_TYPE: 'junction' | 'dir' = process.platform === 'win32' ? 'junction' : 'dir'
const MIGRATION_RECEIPT = join('v2', 'migration', 'layout-receipt.json')

export type PresetMcodeProvider = {
  /** The `custom_provider` key, without the app-server's `custom_provider:` prefix. */
  key: string
  displayName: string
  api: 'anthropic-messages' | 'openai-completions' | 'openai-responses'
  baseUrl: string
  apiKey: string
  headers: Readonly<Record<string, string>> | undefined
  models: readonly PresetAgentModel[]
}

export type PresetMcodeOverlay = {
  /** The directory to launch with; undefined keeps the app-server's own. */
  dataDir: string | undefined
  /** The Orca rows the directory holds; a running process serves exactly these. */
  stamp: string
  providers: readonly PresetMcodeProvider[]
}

export function isPresetMcodeProviderId(providerId: string | undefined): boolean {
  return providerId !== undefined && providerId.startsWith(PRESET_MCODE_PROVIDER_ID_PREFIX)
}

/** One Orca directory per MiniMax Code account home, so accounts never share a session store. */
export function presetMcodeOverlayDir(desktopDir: string): string {
  const key = createHash('sha256').update(resolve(desktopDir)).digest('hex').slice(0, 16)
  return join(getProfileUserDataPath(), 'minimax-code', 'preset-providers', key)
}

function providerConfig(provider: PresetMcodeProvider): Record<string, unknown> {
  return {
    name: provider.displayName,
    kind: 'custom',
    enabled: true,
    api: provider.api,
    options: {
      baseURL: provider.baseUrl,
      apiKey: provider.apiKey,
      authMode: 'api-key',
      ...(provider.headers === undefined ? {} : { headers: provider.headers })
    },
    models: Object.fromEntries(
      provider.models.map((model) => [
        model.modelId,
        {
          name: model.name ?? model.modelId,
          enabled: true,
          ...(model.contextWindow === undefined && model.maxOutputTokens === undefined
            ? {}
            : {
                limit: {
                  ...(model.contextWindow === undefined ? {} : { context: model.contextWindow }),
                  ...(model.maxOutputTokens === undefined ? {} : { output: model.maxOutputTokens })
                }
              })
        }
      ])
    )
  }
}

function orcaRows(config: unknown): Record<string, unknown> {
  const custom =
    isPlainRecord(config) && isPlainRecord(config.custom_provider) ? config.custom_provider : {}
  const rows: Record<string, unknown> = {}
  for (const key of Object.keys(custom).sort()) {
    if (key.startsWith(PROVIDER_KEY_PREFIX)) {
      rows[key] = custom[key]
    }
  }
  return rows
}

function nativeRows(config: unknown): Record<string, unknown> {
  const custom =
    isPlainRecord(config) && isPlainRecord(config.custom_provider) ? config.custom_provider : {}
  const rows: Record<string, unknown> = {}
  for (const key of Object.keys(custom).sort()) {
    if (!key.startsWith(PROVIDER_KEY_PREFIX)) {
      rows[key] = custom[key]
    }
  }
  return rows
}

async function exists(path: string): Promise<boolean> {
  return access(path, constants.F_OK).then(
    () => true,
    () => false
  )
}

/** Point this directory's threads at the desktop app's store; an unshared one still serves models. */
async function shareDesktopStore(dataDir: string, desktopDir: string): Promise<void> {
  const v2 = join(dataDir, 'v2')
  await mkdir(join(v2, 'migration'), { recursive: true, mode: 0o700 })
  // Probe first: a platform that cannot link would otherwise lose this directory's own store.
  const probe = join(v2, '.orca-share-probe')
  try {
    await symlink(desktopDir, probe, DIRECTORY_LINK_TYPE)
    await rm(probe)
  } catch (error) {
    console.warn('[preset-providers] MiniMax Code session store link is unavailable', error)
    return
  }
  for (const part of SHARED_STORE_PARTS) {
    const link = join(v2, part)
    const target = join(desktopDir, 'v2', part)
    if (!(await exists(target))) {
      continue
    }
    const current = await readlink(link).catch(() => null)
    if (current === target) {
      continue
    }
    if (current !== null) {
      await rm(link)
    } else if (await exists(link)) {
      const kept = `${link}.pre-share`
      if (await exists(kept)) {
        continue
      }
      await rename(link, kept)
    }
    await symlink(target, link, DIRECTORY_LINK_TYPE)
  }
  // The store records its own identity; a copy says this directory already migrated it.
  const receipt = await readFile(join(desktopDir, MIGRATION_RECEIPT), 'utf8').catch(() => null)
  if (receipt !== null) {
    const copy = join(dataDir, MIGRATION_RECEIPT)
    if ((await readFile(copy, 'utf8').catch(() => null)) !== receipt) {
      await writeFile(copy, receipt)
    }
  }
}

/** Every provider bound to MiniMax Code, as rows the app-server accepts. */
export async function readPresetMcodeProviders(): Promise<PresetMcodeProvider[]> {
  const bound = await readPresetProvidersForAgent('minimax-code')
  return bound.map(({ provider, apiKey, models }) => ({
    key: presetProviderMcodeId(provider.id),
    displayName: provider.name,
    api: presetProviderMcodeApi(provider.protocol),
    baseUrl: provider.baseUrl,
    // An unreadable key stays empty so the upstream rejects the turn instead of another account answering.
    apiKey: apiKey ?? '',
    headers:
      provider.headers && Object.keys(provider.headers).length > 0 ? provider.headers : undefined,
    models
  }))
}

/**
 * Prepares the directory an Orca-started app-server reads. Undefined keeps the desktop app's own
 * directory until Orca first needs one, so a user without bound models has nothing of Orca's in a
 * session. The directory stays in use afterwards, so its threads keep resuming.
 */
export async function preparePresetMcodeOverlay(desktopDir: string): Promise<PresetMcodeOverlay> {
  const providers = await readPresetMcodeProviders()
  const dataDir = presetMcodeOverlayDir(desktopDir)
  const configPath = join(dataDir, 'config.yaml')
  const current = await readFile(configPath, 'utf8').catch(() => null)
  if (providers.length === 0 && current === null) {
    return { dataDir: undefined, stamp: JSON.stringify({}), providers }
  }
  await mkdir(dataDir, { recursive: true, mode: 0o700 })
  await shareDesktopStore(dataDir, desktopDir).catch((error) => {
    console.warn('[preset-providers] Could not share the MiniMax Code session store', error)
  })
  // The app-server owns derived fields in this copy; the desktop config stays the source for native rows.
  const readConfig = (text: string | null): unknown => {
    try {
      return text === null ? {} : parseYaml(text)
    } catch {
      return {}
    }
  }
  const desktopText = await readFile(join(desktopDir, 'config.yaml'), 'utf8').catch(() => null)
  const desktopConfig = readConfig(desktopText)
  const baseConfig = readConfig(current === null ? desktopText : current)
  const base = isPlainRecord(baseConfig) ? { ...baseConfig } : {}
  const native =
    isPlainRecord(desktopConfig) && isPlainRecord(desktopConfig.custom_provider)
      ? desktopConfig.custom_provider
      : isPlainRecord(base.custom_provider)
        ? base.custom_provider
        : {}
  const custom: Record<string, unknown> = {}
  for (const key of Object.keys(native).sort()) {
    if (!key.startsWith(PROVIDER_KEY_PREFIX)) {
      custom[key] = native[key]
    }
  }
  for (const provider of providers) {
    custom[provider.key] = providerConfig(provider)
  }
  const next = { ...base, custom_provider: custom }
  const stamp = JSON.stringify(orcaRows(next))
  const contentStamp = JSON.stringify({ orca: orcaRows(next), native: nativeRows(next) })
  if (
    current !== null &&
    contentStamp ===
      JSON.stringify({
        orca: orcaRows(readConfig(current)),
        native: nativeRows(readConfig(current))
      })
  ) {
    return { dataDir, stamp, providers }
  }
  const temporary = `${configPath}.${process.pid}.${randomUUID()}.tmp`
  await writeFile(temporary, stringifyYaml(next), { mode: 0o600 })
  await rename(temporary, configPath)
  return { dataDir, stamp, providers }
}
