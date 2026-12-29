import { compareAppVersions, isValidAppVersion } from '../../app-lifecycle/identity/app-version'

const LOCAL_BUILD_SUFFIX = /-local\.\d+\.[0-9A-Za-z-]+$/

/** build-mac-local stamps `-local.<ms>.<commit>`: a local build of the same version, not a prerelease below it. */
function compareVersions(left: string, right: string): number {
  return compareAppVersions(
    left.replace(LOCAL_BUILD_SUFFIX, ''),
    right.replace(LOCAL_BUILD_SUFFIX, '')
  )
}

/** Whether the remote host runs an older Orca version than this client. */
export function isRemoteServerOlderThanClientVersion(
  hostVersion: string | null | undefined,
  clientVersion: string | null | undefined
): boolean {
  const currentVersion = hostVersion?.trim() || null
  const localVersion = clientVersion?.trim() || null
  return (
    currentVersion !== null &&
    localVersion !== null &&
    isValidAppVersion(currentVersion) &&
    isValidAppVersion(localVersion) &&
    compareVersions(currentVersion, localVersion) < 0
  )
}

/** How a server with nothing to install reads: its phase and the version it is heading to. */
export function restingRemoteServerVersion(entry: {
  currentVersion: string | null
  clientVersion?: string | null
}): { phase: 'current' | 'manual'; targetVersion: string | null } {
  const { currentVersion, clientVersion } = entry
  if (
    !currentVersion ||
    !clientVersion ||
    !isValidAppVersion(currentVersion) ||
    !isValidAppVersion(clientVersion)
  ) {
    return { phase: 'manual', targetVersion: null }
  }
  const skew = compareVersions(currentVersion, clientVersion)
  return {
    phase: skew < 0 ? 'manual' : 'current',
    // A newer server is not heading to this app's version; offering it would read as a downgrade.
    targetVersion: skew > 0 ? currentVersion : clientVersion
  }
}

/** This app's version when the server runs a newer one; updating the server can't close that gap. */
export function getRemoteServerNewerThanClientVersion(entry: {
  currentVersion: string | null
  clientVersion?: string | null
}): string | null {
  const { currentVersion, clientVersion } = entry
  return currentVersion &&
    clientVersion &&
    isValidAppVersion(currentVersion) &&
    isValidAppVersion(clientVersion) &&
    compareVersions(currentVersion, clientVersion) > 0
    ? clientVersion
    : null
}

/** A server whose own check found nothing while it is behind this app: at rest, but not "up to date". */
export function isRemoteServerCurrentButOlderThanClient(entry: {
  phase: string
  currentVersion: string | null
  clientVersion?: string | null
}): boolean {
  return (
    entry.phase === 'current' &&
    isRemoteServerOlderThanClientVersion(entry.currentVersion, entry.clientVersion)
  )
}
