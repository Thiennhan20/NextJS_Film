import {
  buildSavedBilingualMeta,
  extractTokenExpiryMsFromUrl,
  isBilingualAudio,
  type BilingualServerSlot,
  type BilingualSubtitleCandidate,
  type SavedBilingualMeta,
} from './bilingual';

export interface RoomBilingualData {
  viCandidates: BilingualSubtitleCandidate[];
  enCandidates: BilingualSubtitleCandidate[];
  bilingualMeta: SavedBilingualMeta | null;
  expiresAt?: number;
  originalLanguage?: string;
  sessionId?: string;
  cutKey?: string;
}

export interface StoredBilingualLobbyPayload {
  bilingualData?: RoomBilingualData | null;
  bilingualMeta?: SavedBilingualMeta | null;
  movieId?: string;
  season?: number | string | null;
  episode?: number | string | null;
}

const BILINGUAL_STORAGE_PREFIX = 'watch-party-bilingual-';
const PROACTIVE_REFRESH_LEAD_MS = 4 * 60 * 1000;
const MIN_PROACTIVE_DELAY_MS = 15 * 1000;
const MAX_PROACTIVE_WINDOW_MS = 12 * 60 * 60 * 1000;

export function isBilingualStreamAudio(audio?: string | null): boolean {
  return audio === 'bilingual' || isBilingualAudio(audio);
}

export function buildRoomBilingualDataFromSlot(
  slot: BilingualServerSlot,
  originalLanguage?: string
): RoomBilingualData {
  const viCandidates = (
    Array.isArray(slot.extraViSubs) && slot.extraViSubs.length > 0
      ? slot.extraViSubs
      : slot.viSub
        ? [slot.viSub]
        : []
  ).slice(0, 6);

  const enCandidates = (
    Array.isArray(slot.extraEnSubs) && slot.extraEnSubs.length > 0
      ? slot.extraEnSubs
      : slot.enSub
        ? [slot.enSub]
        : []
  ).slice(0, 6);

  const bilingualMeta = buildSavedBilingualMeta({
    playableUrl: slot.playableUrl,
    rawUrl: slot.rawUrl,
    referer: slot.referer,
    needsProxy: slot.needsProxy,
    apid: slot.apid,
    sourceSig: slot.sourceSig,
    expiresAt: slot.expiresAt,
    quality: slot.quality,
    meta: slot.meta,
    viSub: viCandidates[0] || slot.viSub,
    enSub: enCandidates[0] || slot.enSub,
    originalLanguage,
  });

  const expiresCandidates = [
    slot.expiresAt || 0,
    bilingualMeta?.expiresAt || 0,
    extractTokenExpiryMsFromUrl(slot.rawUrl),
  ].filter((val) => Number.isFinite(val) && val > 0);

  const providerTag = slot.meta?.provider || slot.meta?.viaAdapter || 'bilingual';
  const cutKey = `${providerTag}:${slot.quality || 'hd'}`;

  return {
    viCandidates,
    enCandidates,
    bilingualMeta,
    ...(expiresCandidates.length > 0 ? { expiresAt: Math.min(...expiresCandidates) } : {}),
    ...(originalLanguage ? { originalLanguage } : {}),
    cutKey,
  };
}

export function saveBilingualLobbyPayload(payload: StoredBilingualLobbyPayload): string {
  if (typeof window === 'undefined') return '';
  try {
    const existingKeys: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const k = window.sessionStorage.key(i);
      if (k && k.startsWith(BILINGUAL_STORAGE_PREFIX)) {
        existingKeys.push(k);
      }
    }
    if (existingKeys.length >= 5) {
      existingKeys
        .sort()
        .slice(0, existingKeys.length - 4)
        .forEach((oldKey) => {
          try {
            window.sessionStorage.removeItem(oldKey);
          } catch {
            // ignore
          }
        });
    }

    const storageKey = `${BILINGUAL_STORAGE_PREFIX}${payload.movieId || 'item'}-${Date.now()}`;
    window.sessionStorage.setItem(storageKey, JSON.stringify(payload));
    return storageKey;
  } catch {
    return '';
  }
}

export function loadBilingualLobbyPayload(key?: string | null): StoredBilingualLobbyPayload | null {
  if (typeof window === 'undefined' || !key || !key.startsWith(BILINGUAL_STORAGE_PREFIX)) {
    return null;
  }
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredBilingualLobbyPayload;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function computeProactiveRefreshDelayMs(
  expiresAt?: number,
  nowMs: number = Date.now()
): number | null {
  if (!expiresAt || !Number.isFinite(expiresAt) || expiresAt <= 0) return null;
  const remainingMs = expiresAt - nowMs;
  if (remainingMs > MAX_PROACTIVE_WINDOW_MS) return null;
  return Math.max(MIN_PROACTIVE_DELAY_MS, remainingMs - PROACTIVE_REFRESH_LEAD_MS);
}

export function buildRoomPlayerKey({
  isBilingualRoom,
  movieId,
  season,
  episode,
  cutKey,
  fallbackUrl,
}: {
  isBilingualRoom: boolean;
  movieId?: string | number | null;
  season?: number | null;
  episode?: number | null;
  cutKey?: string | null;
  fallbackUrl?: string | null;
}): string {
  if (isBilingualRoom) {
    return `bilingual:${movieId || 'unknown'}:${season || 0}:${episode || 0}:${cutKey || 'default'}`;
  }
  return fallbackUrl || 'default-player';
}

export function mergeRefreshedBilingualData(
  prev: RoomBilingualData | null,
  next: RoomBilingualData | null | undefined,
  sameCut: boolean
): RoomBilingualData | null {
  if (!next) return prev;
  if (
    sameCut &&
    prev &&
    (prev.viCandidates.length > 0 || prev.enCandidates.length > 0)
  ) {
    return {
      ...next,
      viCandidates: prev.viCandidates,
      enCandidates: prev.enCandidates,
      cutKey: prev.cutKey || next.cutKey,
    };
  }
  return next;
}
