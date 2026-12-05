import { resolveBuildCommitHash, VERSION_UPDATE_DETECTED_EVENT } from './versionUtils';

export interface VersionInfo {
  hash: string;
  changelog: string[];
  description: string;
  updatedAt?: string;
}

export const CACHED_VERSION_UPDATE_KEY = 'cached_version_update';
export const DISMISSED_VERSION_POPUP_HASH_KEY = 'dismissed_version_popup_hash';
export const NOTIFIED_VERSION_HASH_KEY = 'notified_hash';
export const NOTIFICATION_VERSION_READ_HASH_KEY = 'notification_version_read_hash';

// Literal env property lookups are required so Next.js inlines values into client bundles.
export const CURRENT_HASH = resolveBuildCommitHash({
  NEXT_PUBLIC_APP_VERSION_HASH: process.env.NEXT_PUBLIC_APP_VERSION_HASH,
  NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA: process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA,
});

const VERSION_FETCH_THROTTLE_MS = 10 * 60 * 1000;

let _versionPromise: Promise<VersionInfo | null> | null = null;
let _cachedVersionData: VersionInfo | null = null;
let _lastFetchTime = 0;

/**
 * Syncs localStorage update cache with the active client build hash.
 */
export function syncCachedVersionUpdate(data: VersionInfo | null): void {
  if (typeof window === 'undefined' || !data?.hash) return;

  if (data.hash === CURRENT_HASH) {
    localStorage.removeItem(CACHED_VERSION_UPDATE_KEY);
    localStorage.removeItem(DISMISSED_VERSION_POPUP_HASH_KEY);
    return;
  }

  localStorage.setItem(CACHED_VERSION_UPDATE_KEY, JSON.stringify(data));
}

/**
 * Reads a pending update from localStorage only if it still differs from CURRENT_HASH.
 */
export function readCachedVersionUpdate(): VersionInfo | null {
  if (typeof window === 'undefined') return null;
  if (process.env.NODE_ENV === 'development' || CURRENT_HASH === 'dev') {
    return null;
  }

  const raw = localStorage.getItem(CACHED_VERSION_UPDATE_KEY);
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as VersionInfo;
    if (!parsed?.hash || parsed.hash === CURRENT_HASH) {
      localStorage.removeItem(CACHED_VERSION_UPDATE_KEY);
      return null;
    }
    return parsed;
  } catch {
    localStorage.removeItem(CACHED_VERSION_UPDATE_KEY);
    return null;
  }
}

/**
 * Emits a client event so the header notification bell updates immediately when a new build is detected.
 */
export function notifyVersionUpdateDetected(data: VersionInfo): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<VersionInfo>(VERSION_UPDATE_DETECTED_EVENT, { detail: data }));
}

/**
 * Fetch version information from /api/version with request deduplication
 * and in-memory throttling (10 mins) unless `force` is true.
 * Returns null immediately in development environments.
 */
export async function fetchVersionInfo(force = false): Promise<VersionInfo | null> {
  if (process.env.NODE_ENV === 'development' || CURRENT_HASH === 'dev') {
    return null;
  }

  const now = Date.now();
  if (!force && _cachedVersionData && now - _lastFetchTime < VERSION_FETCH_THROTTLE_MS) {
    return _cachedVersionData;
  }

  if (_versionPromise && !force) {
    return _versionPromise;
  }

  _versionPromise = (async () => {
    try {
      const res = await fetch('/api/version', { cache: 'no-store' });
      if (!res.ok) return null;
      const data: VersionInfo = await res.json();
      _cachedVersionData = data;
      _lastFetchTime = Date.now();
      return data;
    } catch {
      return null;
    } finally {
      _versionPromise = null;
    }
  })();

  return _versionPromise;
}
