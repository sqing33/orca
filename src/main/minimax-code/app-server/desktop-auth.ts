// Read-only view of the MiniMax Code desktop sign-in, for an Orca-owned data directory.

import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import type { McodeRegion } from '../structured/mcode-structured-launch'

export type McodeDesktopAuthContext = {
  authState: 'authenticated'
  accessToken: string
  realUserID: string
  expiresAtMs?: number
}

export type McodeDesktopAuthState =
  | { status: 'authenticated'; context: McodeDesktopAuthContext }
  | { status: 'expired' }
  | { status: 'signedOut' }

const AuthStateSchema = z.looseObject({
  status: z.string().optional(),
  region: z.string().optional(),
  buildEnv: z.string().optional()
})

const AuthStoreSchema = z.looseObject({
  records: z.record(
    z.string(),
    z.looseObject({
      accessToken: z.string().optional(),
      expiresAtMs: z.number().optional()
    })
  )
})

const DesktopConfigSchema = z.looseObject({
  sharedUser: z
    .looseObject({
      realUserID: z.string().optional()
    })
    .optional()
})

const BUILD_ENVS = ['prod', 'staging'] as const

/** The app-server expires a token at the earlier of the store's expiry and its JWT `exp`. */
function accessTokenExpiry(accessToken: string, stored: number | undefined): number | undefined {
  let jwtExpiry: number | undefined
  const parts = accessToken.split('.')
  if (parts.length === 3 && parts[1]) {
    try {
      const payload: unknown = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
      const exp =
        typeof payload === 'object' && payload !== null && 'exp' in payload
          ? (payload as { exp?: unknown }).exp
          : undefined
      if (typeof exp === 'number' && Number.isFinite(exp)) {
        jwtExpiry = exp * 1000
      }
    } catch {
      /* Non-JWT tokens rely on the store expiry. */
    }
  }
  return stored !== undefined && jwtExpiry !== undefined
    ? Math.min(stored, jwtExpiry)
    : (stored ?? jwtExpiry)
}

function authRegions(region: McodeRegion): string[] {
  return region === 'global' ? ['global', 'en'] : [region]
}

export function isMcodeDesktopAuthExpired(
  context: Pick<McodeDesktopAuthContext, 'expiresAtMs'>,
  now = Date.now()
): boolean {
  return context.expiresAtMs !== undefined && context.expiresAtMs <= now
}

function desktopConfigDirs(): string[] {
  if (process.platform === 'darwin') {
    return [join(homedir(), 'Library', 'Application Support', 'MiniMax')]
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming')
    return [join(appData, 'MiniMax')]
  }
  const configHome = process.env.XDG_CONFIG_HOME || join(homedir(), '.config')
  return [join(configHome, 'MiniMax')]
}

async function readJson(path: string): Promise<unknown> {
  const raw = await readFile(path, 'utf8').catch(() => null)
  if (raw === null) {
    return null
  }
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

async function readRealUserId(region: McodeRegion): Promise<string | undefined> {
  for (const dir of desktopConfigDirs()) {
    for (const name of authRegions(region)) {
      const parsed = DesktopConfigSchema.safeParse(
        await readJson(join(dir, `minimax-agent-${name}-config.json`))
      )
      const id = parsed.success ? parsed.data.sharedUser?.realUserID?.trim() : undefined
      if (id) {
        return id
      }
    }
  }
  return undefined
}

type ReadAccessTokenResult =
  | { status: 'found'; accessToken: string; expiresAtMs?: number }
  | { status: 'expired' }
  | { status: 'missing' }

async function readAccessToken(
  desktopDir: string,
  region: McodeRegion,
  now: number
): Promise<ReadAccessTokenResult> {
  let sawExpired = false
  for (const buildEnv of BUILD_ENVS) {
    for (const authRegion of authRegions(region)) {
      const root = join(desktopDir, 'auth', buildEnv, authRegion, 'mcode-public')
      const state = AuthStateSchema.safeParse(await readJson(join(root, 'auth-state.json')))
      if (
        state.success &&
        state.data.status !== undefined &&
        state.data.status !== 'authenticated'
      ) {
        continue
      }
      const store = AuthStoreSchema.safeParse(await readJson(join(root, 'auth.json')))
      if (!store.success) {
        continue
      }
      const preferredPrefix = `com.minimax.mcode.oauth.${buildEnv}.${authRegion}.`
      const entries = Object.entries(store.data.records)
      const preferred = entries.find(([key]) => key.startsWith(preferredPrefix))
      for (const [, record] of preferred ? [preferred] : entries) {
        const accessToken = record.accessToken?.trim()
        if (!accessToken) {
          continue
        }
        const expiresAtMs = record.expiresAtMs
        const storedExpiry =
          typeof expiresAtMs === 'number' && Number.isSafeInteger(expiresAtMs) && expiresAtMs > 0
            ? expiresAtMs
            : undefined
        const expiry = accessTokenExpiry(accessToken, storedExpiry)
        if (expiry !== undefined && expiry <= now) {
          sawExpired = true
          continue
        }
        return {
          status: 'found',
          accessToken,
          ...(expiry === undefined ? {} : { expiresAtMs: expiry })
        }
      }
    }
  }
  return sawExpired ? { status: 'expired' } : { status: 'missing' }
}

/** The desktop account an Orca-owned MiniMax Code directory must borrow; never logged. */
export async function readMcodeDesktopAuthState(
  desktopDir: string,
  region: McodeRegion,
  now = Date.now()
): Promise<McodeDesktopAuthState> {
  const [token, realUserID] = await Promise.all([
    readAccessToken(desktopDir, region, now),
    readRealUserId(region)
  ])
  if (!realUserID || token.status === 'missing') {
    return { status: 'signedOut' }
  }
  if (token.status === 'expired') {
    return { status: 'expired' }
  }
  const context: McodeDesktopAuthContext = {
    authState: 'authenticated',
    accessToken: token.accessToken,
    realUserID,
    ...(token.expiresAtMs === undefined ? {} : { expiresAtMs: token.expiresAtMs })
  }
  return isMcodeDesktopAuthExpired(context, now)
    ? { status: 'expired' }
    : { status: 'authenticated', context }
}

export async function resolveMcodeDesktopAuth(
  desktopDir: string,
  region: McodeRegion
): Promise<McodeDesktopAuthContext | undefined> {
  const state = await readMcodeDesktopAuthState(desktopDir, region)
  return state.status === 'authenticated' ? state.context : undefined
}
