import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import {
  hardenExistingSecureFile,
  writeSecureJsonFile
} from '../../../shared/secure-storage/secure-file'
import {
  normalizeSelfHostedRelayConfigInput,
  setActiveSelfHostedRelayConfig,
  type SelfHostedRelayConfig
} from '../../../shared/remote-runtime/relay/self-hosted-relay'

const CONFIG_FILENAME = 'relay-self-hosted-config.json'
const CONFIG_VERSION = 1

type StoredSelfHostedRelayConfig = SelfHostedRelayConfig & { v: number }

function configPath(userDataPath: string): string {
  return join(userDataPath, CONFIG_FILENAME)
}

function readStoredConfig(userDataPath: string): SelfHostedRelayConfig | null {
  const path = configPath(userDataPath)
  if (!existsSync(path)) {
    return null
  }
  try {
    hardenExistingSecureFile(path)
    const raw: unknown = JSON.parse(readFileSync(path, 'utf-8'))
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      return null
    }
    const record = raw as Record<string, unknown>
    if (record.v !== CONFIG_VERSION) {
      return null
    }
    const normalized = normalizeSelfHostedRelayConfigInput({
      url: typeof record.url === 'string' ? record.url : '',
      relayAccessKey: typeof record.relayAccessKey === 'string' ? record.relayAccessKey : '',
      groupUserId: typeof record.groupUserId === 'string' ? record.groupUserId : undefined,
      groupProfileId: typeof record.groupProfileId === 'string' ? record.groupProfileId : undefined,
      groupOrgId: typeof record.groupOrgId === 'string' ? record.groupOrgId : undefined
    })
    return normalized.ok ? normalized.config : null
  } catch {
    return null
  }
}

export function initSelfHostedRelayConfigStore(userDataPath: string): void {
  setActiveSelfHostedRelayConfig(readStoredConfig(userDataPath))
}

export function saveSelfHostedRelayConfig(
  userDataPath: string,
  config: SelfHostedRelayConfig
): void {
  const stored: StoredSelfHostedRelayConfig = { v: CONFIG_VERSION, ...config }
  writeSecureJsonFile(configPath(userDataPath), stored, { durable: 'compatible' })
  setActiveSelfHostedRelayConfig(config)
}

export function clearSelfHostedRelayConfig(userDataPath: string): void {
  rmSync(configPath(userDataPath), { force: true })
  setActiveSelfHostedRelayConfig(null)
}
