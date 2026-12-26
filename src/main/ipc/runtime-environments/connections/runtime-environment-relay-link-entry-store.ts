import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  hardenExistingSecureFile,
  writeSecureJsonFile
} from '../../../../shared/secure-storage/secure-file'
import type { SharedHostLinkEntry } from '../../../../shared/remote-runtime/relay/client/shared-host-relay-link'

const STORE_FILENAME = 'orca-relay-link-entries.json'
const STORE_VERSION = 1

type RelayLinkEntryStoreFile = {
  v: number
  entries: Record<string, SharedHostLinkEntry>
}

const stores = new Map<string, RelayLinkEntryStoreFile>()

function storePath(userDataPath: string): string {
  return join(userDataPath, STORE_FILENAME)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isValidEntry(value: unknown): value is SharedHostLinkEntry {
  return isRecord(value)
}

function readStore(userDataPath: string): RelayLinkEntryStoreFile {
  const cached = stores.get(userDataPath)
  if (cached) {
    return cached
  }
  let loaded: RelayLinkEntryStoreFile = { v: STORE_VERSION, entries: {} }
  const path = storePath(userDataPath)
  if (existsSync(path)) {
    try {
      hardenExistingSecureFile(path)
      const raw: unknown = JSON.parse(readFileSync(path, 'utf-8'))
      if (isRecord(raw) && raw.v === STORE_VERSION && isRecord(raw.entries)) {
        const entries: Record<string, SharedHostLinkEntry> = {}
        let valid = true
        for (const [key, value] of Object.entries(raw.entries)) {
          if (!isValidEntry(value)) {
            valid = false
            break
          }
          entries[key] = value
        }
        if (valid) {
          loaded = { v: STORE_VERSION, entries }
        }
      }
    } catch {
      /* An unreadable store starts empty; relay invites remain one-time. */
    }
  }
  stores.set(userDataPath, loaded)
  return loaded
}

function persistStore(userDataPath: string, store: RelayLinkEntryStoreFile): void {
  writeSecureJsonFile(storePath(userDataPath), store, { durable: 'compatible' })
  stores.set(userDataPath, store)
}

export function getPersistedRelayLinkEntry(
  userDataPath: string,
  key: string
): SharedHostLinkEntry | undefined {
  return readStore(userDataPath).entries[key]
}

export function savePersistedRelayLinkEntry(
  userDataPath: string,
  key: string,
  entry: SharedHostLinkEntry
): void {
  const store = readStore(userDataPath)
  persistStore(userDataPath, {
    ...store,
    entries: { ...store.entries, [key]: entry }
  })
}

export function deletePersistedRelayLinkEntry(userDataPath: string, key: string): void {
  const store = readStore(userDataPath)
  if (!(key in store.entries)) {
    return
  }
  const entries = { ...store.entries }
  delete entries[key]
  persistStore(userDataPath, { ...store, entries })
}

/** Test-only: forget cached stores so a new userDataPath or in-place edit is read fresh. */
export function resetRelayLinkEntryStoreCache(): void {
  stores.clear()
}
