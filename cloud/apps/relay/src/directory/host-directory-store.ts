import type { RelayDatabase, SqlRow } from '../database/database.js'

export type HostDirectoryRow = {
  userId: string
  relayHostId: string
  hostPublicKeyB64: string
  displayName: string
  platform?: string
  appVersion?: string
  enrollEnabled: boolean
  enrolledAt: number
  lastSeenAt: number
}

function text(row: SqlRow, field: string): string {
  const value = row[field]
  return typeof value === 'string' ? value : ''
}

function number(row: SqlRow, field: string): number {
  const value = Number(row[field])
  return Number.isFinite(value) ? value : 0
}

function optionalText(row: SqlRow, field: string): string | undefined {
  const value = row[field]
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function toRow(row: SqlRow): HostDirectoryRow {
  return {
    userId: text(row, 'user_id'),
    relayHostId: text(row, 'relay_host_id'),
    hostPublicKeyB64: text(row, 'host_public_key_b64'),
    displayName: text(row, 'display_name'),
    ...(optionalText(row, 'platform') ? { platform: optionalText(row, 'platform') } : {}),
    ...(optionalText(row, 'app_version') ? { appVersion: optionalText(row, 'app_version') } : {}),
    enrollEnabled: number(row, 'enroll_enabled') === 1,
    enrolledAt: number(row, 'enrolled_at'),
    lastSeenAt: number(row, 'last_seen_at')
  }
}

export class HostDirectoryStore {
  constructor(
    private readonly database: RelayDatabase,
    private readonly now: () => number = Date.now
  ) {}

  async upsertSeen(input: {
    userId: string
    relayHostId: string
    hostPublicKeyB64: string
    appVersion?: string
    now?: number
  }): Promise<void> {
    const now = input.now ?? this.now()
    await this.database.query(
      `INSERT INTO relay_host_directory
       (user_id, relay_host_id, host_public_key_b64, display_name, platform, app_version,
        enroll_enabled, enrolled_at, last_seen_at)
       VALUES (?, ?, ?, ?, NULL, ?, 0, ?, ?)
       ON CONFLICT (user_id, relay_host_id) DO UPDATE SET
        host_public_key_b64 = excluded.host_public_key_b64,
        app_version = COALESCE(excluded.app_version, relay_host_directory.app_version),
        last_seen_at = excluded.last_seen_at`,
      [
        input.userId,
        input.relayHostId,
        input.hostPublicKeyB64,
        input.relayHostId,
        input.appVersion ?? null,
        now,
        now
      ]
    )
  }

  async updateHostInfo(input: {
    userId: string
    relayHostId: string
    displayName: string
    platform?: string
    appVersion?: string
    enrollEnabled: boolean
    now?: number
  }): Promise<boolean> {
    const now = input.now ?? this.now()
    const existing = await this.getHost(input.userId, input.relayHostId)
    if (!existing) {
      return false
    }
    await this.database.query(
      `UPDATE relay_host_directory SET
        display_name = ?,
        platform = COALESCE(?, platform),
        app_version = COALESCE(?, app_version),
        enroll_enabled = ?,
        last_seen_at = ?
       WHERE user_id = ? AND relay_host_id = ?`,
      [
        input.displayName,
        input.platform ?? null,
        input.appVersion ?? null,
        input.enrollEnabled ? 1 : 0,
        now,
        input.userId,
        input.relayHostId
      ]
    )
    return true
  }

  async touch(input: { userId: string; relayHostId: string; now?: number }): Promise<void> {
    const now = input.now ?? this.now()
    await this.database.query(
      `UPDATE relay_host_directory SET last_seen_at = ?
       WHERE user_id = ? AND relay_host_id = ?`,
      [now, input.userId, input.relayHostId]
    )
  }

  async listHosts(userId: string): Promise<HostDirectoryRow[]> {
    const rows = await this.database.query(
      `SELECT * FROM relay_host_directory WHERE user_id = ? ORDER BY last_seen_at DESC, relay_host_id ASC`,
      [userId]
    )
    return rows.map(toRow)
  }

  async getHost(userId: string, relayHostId: string): Promise<HostDirectoryRow | null> {
    const rows = await this.database.query(
      `SELECT * FROM relay_host_directory WHERE user_id = ? AND relay_host_id = ?`,
      [userId, relayHostId]
    )
    return rows[0] ? toRow(rows[0]) : null
  }
}
