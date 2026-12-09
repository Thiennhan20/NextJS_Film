'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getBilingualApiBaseUrl,
  extractTokenExpiryMsFromUrl,
  normalizeBilingualSubMode,
  type BilingualResolveResponse,
  type BilingualServerKey,
  type BilingualServerSlot,
  type BilingualSubDisplayMode,
  type SavedBilingualMeta,
} from '@/lib/bilingual';

export type BilingualResolveStatus = 'idle' | 'available' | 'loading' | 'ready' | 'empty' | 'error';

interface CacheEntry {
  expiresAt: number;
  data: BilingualResolveResponse;
}

const POSITIVE_CACHE_TTL_MS = 10 * 60 * 1000;
const NEGATIVE_CACHE_TTL_MS = 90 * 1000;
const clientCache = new Map<string, CacheEntry>();

export function getClientExpiry(result: BilingualResolveResponse, now = Date.now()) {
  let expiry = now + (result.available ? POSITIVE_CACHE_TTL_MS : NEGATIVE_CACHE_TTL_MS);
  for (const slot of result.servers) {
    const deadlines = [slot.expiresAt, extractTokenExpiryMsFromUrl(slot.rawUrl),
      ...(slot.qualities || []).map(q => extractTokenExpiryMsFromUrl(q.rawUrl))];
    for (const sub of [slot.viSub, slot.enSub, ...slot.extraViSubs, ...slot.extraEnSubs]) {
      if (sub) deadlines.push(sub.expiresAt || extractTokenExpiryMsFromUrl(sub.url));
    }
    for (const deadline of deadlines) {
      if (deadline && deadline > 0) expiry = Math.min(expiry, deadline - 45_000);
    }
  }
  return expiry;
}

const EMPTY_SLOTS: BilingualServerSlot[] = [1, 2, 3].map((n) => ({
  slot: `bilingual-${n}` as BilingualServerKey,
  number: n as 1 | 2 | 3,
  label: `Server ${n}`,
  available: false,
  playableUrl: '',
  rawUrl: '',
  quality: '',
  viSub: null,
  enSub: null,
  extraViSubs: [],
  extraEnSubs: [],
}));

export function getFirstAvailableBilingualSlot(
  data: BilingualResolveResponse | null
): BilingualServerSlot | null {
  if (!data?.servers) return null;
  return data.servers.find((s) => s.available && Boolean(s.playableUrl)) || null;
}

interface UseBilingualSourcesOptions {
  type: 'movie' | 'tv';
  tmdbId: number | string | undefined;
  season?: number;
  episode?: number;
  enabled?: boolean;
  savedMeta?: SavedBilingualMeta | null;
  savedTime?: number;
  waitForSavedProgress?: boolean;
  preferQuickCheck?: boolean;
}

export function useBilingualSources({
  type,
  tmdbId,
  season = 1,
  episode = 1,
  enabled = true,
  savedMeta = null,
  savedTime = 0,
  waitForSavedProgress = false,
  preferQuickCheck = false,
}: UseBilingualSourcesOptions) {
  const cleanId = tmdbId ? String(tmdbId).trim() : '';
  const normSeason = type === 'tv' ? Math.max(1, Number(season) || 1) : 1;
  const normEpisode = type === 'tv' ? Math.max(1, Number(episode) || 1) : 1;
  const cacheKey = `${type}:${cleanId}:${normSeason}:${normEpisode}`;

  const savedMetaRef = useRef<SavedBilingualMeta | null>(savedMeta);
  savedMetaRef.current = savedMeta;
  const savedTimeRef = useRef<number>(savedTime);
  savedTimeRef.current = savedTime;
  const savedMetaUrlKey = savedMeta?.rawUrl || '';

  const [state, setState] = useState<{
    key: string;
    status: BilingualResolveStatus;
    data: BilingualResolveResponse | null;
    fromForcedRefresh?: boolean;
  } | null>(null);
  const [request, setRequest] = useState({ key: '', sequence: 0 });
  const lastCompleted = useRef(0);
  const refetch = useCallback(() => {
    clientCache.delete(cacheKey);
    setRequest(previous => ({ key: cacheKey, sequence: previous.sequence + 1 }));
  }, [cacheKey]);

  useEffect(() => {
    if (!/^\d+$/.test(cleanId)) return;
    const force = request.key === cacheKey && request.sequence !== lastCompleted.current;
    const cached = clientCache.get(cacheKey);
    const update = (
      status: BilingualResolveStatus,
      data: BilingualResolveResponse | null = null,
      fromForcedRefresh = false
    ) => setState({ key: cacheKey, status, data, fromForcedRefresh });
    if (!force && cached && cached.expiresAt > Date.now()) {
      update(cached.data.available ? 'ready' : 'empty', cached.data, false);
      return;
    }
    if (enabled && waitForSavedProgress && !force) {
      update('loading');
      return;
    }
    const controller = new AbortController();
    const signal = controller.signal;
    const base = getBilingualApiBaseUrl();
    const qs = new URLSearchParams({ type, tmdbId: cleanId, season: String(normSeason), episode: String(normEpisode) });
    async function fetchJsonWithTimeout<T>(url: string, init: RequestInit, timeoutMs: number): Promise<T> {
      const reqController = new AbortController();
      const onParentAbort = () => reqController.abort();
      if (signal.aborted) {
        reqController.abort();
      } else {
        signal.addEventListener('abort', onParentAbort, { once: true });
      }
      const timer = setTimeout(() => reqController.abort(), timeoutMs);
      try {
        const res = await fetch(url, { ...init, signal: reqController.signal });
        if (!res.ok) throw new Error('Source lookup failed');
        return (await res.json()) as T;
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', onParentAbort);
      }
    }
    async function fetchResolveWithRetry(isForced: boolean): Promise<BilingualResolveResponse> {
      const resolveUrl = base + '/bilingual/resolve?' + qs;
      const attemptFetch = () =>
        fetchJsonWithTimeout<BilingualResolveResponse>(resolveUrl, { cache: 'no-store' }, 32_000);
      try {
        return await attemptFetch();
      } catch (err) {
        if (signal.aborted || isForced) throw err;
        await new Promise((r) => setTimeout(r, 400));
        if (signal.aborted) throw err;
        return await attemptFetch();
      }
    }
    async function load() {
      if (!enabled && !force) {
        update('idle');
        qs.set('availability', '1');
        const preview = await fetchJsonWithTimeout<{ available?: boolean | null }>(
          base + '/bilingual/resolve?' + qs,
          { cache: 'no-store' },
          8_000
        );
        if (!signal.aborted) update(preview.available === true ? 'available' : preview.available === false ? 'empty' : 'idle');
        return;
      }
      update('loading');
      if (force) qs.set('refresh', '1');
      const saved = savedMetaRef.current;
      let result: BilingualResolveResponse;
      if (!force && preferQuickCheck && saved?.rawUrl) {
        try {
          const quickPayload = await fetchJsonWithTimeout<BilingualResolveResponse>(
            base + '/bilingual/quick-check',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                type,
                tmdbId: cleanId,
                season: normSeason,
                episode: normEpisode,
                savedMeta: saved,
                savedTime: Math.max(0, Number(savedTimeRef.current) || 0),
              }),
            },
            32_000
          );
          if (!quickPayload.available && quickPayload.quickChecked) {
            throw new Error('Quick-check incomplete');
          }
          result = quickPayload;
        } catch {
          if (signal.aborted) return;
          result = await fetchResolveWithRetry(false);
        }
      } else {
        result = await fetchResolveWithRetry(force);
      }
      if (signal.aborted) return;
      const expiresAt = getClientExpiry(result);
      if (clientCache.size >= 200) clientCache.delete(clientCache.keys().next().value!);
      if (expiresAt > Date.now()) clientCache.set(cacheKey, { data: result, expiresAt });
      if (force) lastCompleted.current = request.sequence;
      const isFreshFull = force || result.quickStatus === 'full_fallback';
      update(result.available ? 'ready' : 'empty', result, isFreshFull);
    }
    load().catch(() => { if (!signal.aborted) update('error'); });
    return () => controller.abort();
  }, [cacheKey, cleanId, enabled, normEpisode, normSeason, preferQuickCheck, request, savedMetaUrlKey, type, waitForSavedProgress]);

  const data = state?.key === cacheKey ? state.data : null;
  const status = state?.key === cacheKey ? state.status : enabled ? 'loading' : 'idle';
  const canAutoFullResolve = !(
    state?.key === cacheKey &&
    (state.fromForcedRefresh || data?.quickStatus === 'full_fallback')
  );
  const slots = data?.servers && data.servers.length > 0 ? data.servers : EMPTY_SLOTS;
  const primarySlot = getFirstAvailableBilingualSlot(data);

  return {
    data,
    slots,
    primarySlot,
    status,
    canAutoFullResolve,
    refetch,
    refetchFull: refetch,
  };
}

export function useBilingualDetailSelection(opts: {
  type: 'movie' | 'tv';
  tmdbId: number | string | undefined;
  season?: number;
}) {
  const { data, slots, primarySlot, status, refetch } = useBilingualSources({
    type: opts.type,
    tmdbId: opts.tmdbId,
    season: opts.season,
    episode: 1,
    enabled: false,
  });

  const [selectedServer, setSelectedServer] = useState<BilingualServerKey>('bilingual-1');
  const [selectedSubMode, setSelectedSubMode] = useState<BilingualSubDisplayMode>('both');

  useEffect(() => {
    if (status !== 'ready' || !data) return;
    setSelectedServer('bilingual-1');
    setSelectedSubMode((prev) => {
      if (prev === 'off') return 'off';
      if (prev === 'both' && data.hasViSub && data.hasEnSub) return 'both';
      if (prev === 'vi' && data.hasViSub) return 'vi';
      if (prev === 'en' && data.hasEnSub) return 'en';
      return normalizeBilingualSubMode(undefined, data.hasViSub, data.hasEnSub);
    });
  }, [status, data]);

  const isBilingualReady = status === 'available' || Boolean(
    status === 'ready' &&
    data?.available &&
    data?.isBilingualReady &&
    data?.hasViSub &&
    data?.hasEnSub
  );

  return {
    data,
    slots,
    primarySlot,
    status,
    refetch,
    hasViSub: isBilingualReady && (data?.hasViSub ?? true),
    hasEnSub: isBilingualReady && (data?.hasEnSub ?? true),
    available: isBilingualReady,
    isBilingualReady,
    selectedServer,
    setSelectedServer,
    selectedSubMode,
    setSelectedSubMode,
  };
}
