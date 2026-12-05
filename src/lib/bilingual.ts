export type StandardServerKey = 'server1' | 'server2' | 'server3';
export type BilingualServerKey = 'bilingual-1' | 'bilingual-2' | 'bilingual-3';
export type WatchServerKey = StandardServerKey | BilingualServerKey;

export type StandardAudioKey = 'vietsub' | 'dubbed';
export type BilingualAudioKey = 'bilingual' | 'bilingual-vi' | 'bilingual-en' | 'bilingual-off';
export type BilingualSubDisplayMode = 'both' | 'vi' | 'en' | 'off';

export interface BilingualSubtitleCandidate {
  id: string;
  lang: 'vi' | 'en';
  label: string;
  url: string;
  proxiedUrl?: string;
  referer?: string;
  expiresAt?: number;
  autoOffsetSec?: number;
  sourceSig?: string;
}

export type BilingualSubtitleSyncTarget = 'all' | 'vi' | 'en';
export type BilingualSubPosition = 'bottom' | 'raised' | 'top';

export interface BilingualSubtitleSettings {
  visible: boolean;
  canToggleStackOrder: boolean;
  subMode?: BilingualSubDisplayMode;
  onSubModeChange?: (mode: BilingualSubDisplayMode) => void;
  stackOrder: 'en-top' | 'vi-top';
  onToggleStackOrder: () => void;
  syncTarget: BilingualSubtitleSyncTarget;
  onSyncTargetChange: (target: BilingualSubtitleSyncTarget) => void;
  displayedOffsetSec: number;
  viOffsetSec: number;
  enOffsetSec: number;
  onNudgeOffset: (deltaSec: number) => void;
  onResetOffset: () => void;
  viCandidates: BilingualSubtitleCandidate[];
  enCandidates: BilingualSubtitleCandidate[];
  activeViIdx: number;
  activeEnIdx: number;
  onSelectViTrack: (idx: number) => void;
  onSelectEnTrack: (idx: number) => void;
  viLoadedCount?: number;
  enLoadedCount?: number;
  position?: BilingualSubPosition;
  onPositionChange?: (position: BilingualSubPosition) => void;
}

export interface BilingualServerMeta {
  provider: string;
  viaAdapter: string;
  streamId: string;
  originHost: string;
  audio: string;
}

export interface BilingualQualityVariant {
  quality: string;
  height: number;
  playableUrl: string;
  rawUrl: string;
  sourceSig?: string;
}

export interface BilingualFallbackCandidate {
  id: string;
  playableUrl: string;
  rawUrl: string;
  referer?: string;
  needsProxy?: boolean;
  apid?: number;
  sourceSig?: string;
  expiresAt?: number;
  quality: string;
  qualities?: BilingualQualityVariant[];
  viSub?: BilingualSubtitleCandidate | null;
  enSub?: BilingualSubtitleCandidate | null;
  meta?: BilingualServerMeta | null;
}

export interface BilingualServerSlot {
  slot: BilingualServerKey;
  number: 1 | 2 | 3;
  label: string;
  available: boolean;
  playableUrl: string;
  rawUrl: string;
  referer?: string;
  needsProxy?: boolean;
  apid?: number;
  sourceSig?: string;
  expiresAt?: number;
  quality: string;
  qualities?: BilingualQualityVariant[];
  fallbacks?: BilingualFallbackCandidate[];
  viSub: BilingualSubtitleCandidate | null;
  enSub: BilingualSubtitleCandidate | null;
  extraViSubs: BilingualSubtitleCandidate[];
  extraEnSubs: BilingualSubtitleCandidate[];
  meta?: BilingualServerMeta | null;
}

export interface BilingualResolveResponse {
  ok: boolean;
  cached?: boolean;
  quickChecked?: boolean;
  quickStatus?: string;
  totalMs?: number;
  tmdbId: string;
  type: 'movie' | 'tv';
  season: number;
  episode: number;
  originalLanguage?: string;
  available: boolean;
  hasViSub: boolean;
  hasEnSub: boolean;
  isBilingualReady: boolean;
  servers: BilingualServerSlot[];
  fallbacks?: BilingualFallbackCandidate[];
  viSubtitles: BilingualSubtitleCandidate[];
  enSubtitles: BilingualSubtitleCandidate[];
}

export interface SavedBilingualSubMeta {
  id?: string;
  label?: string;
  url: string;
  referer?: string;
  autoOffsetSec?: number;
  sourceSig?: string;
}

export interface SavedBilingualMeta {
  rawUrl: string;
  referer?: string;
  needsProxy?: boolean;
  apid?: number;
  sourceSig?: string;
  quality?: string;
  provider?: string;
  originGroup?: string;
  originalLanguage?: string;
  expiresAt?: number;
  viSub?: SavedBilingualSubMeta | null;
  enSub?: SavedBilingualSubMeta | null;
}

export const BILINGUAL_SERVER_KEYS: readonly BilingualServerKey[] = [
  'bilingual-1',
  'bilingual-2',
  'bilingual-3',
] as const;

export function isBilingualServer(server?: string | null): server is BilingualServerKey {
  return server === 'bilingual-1' || server === 'bilingual-2' || server === 'bilingual-3';
}

export function isStandardServer(server?: string | null): server is StandardServerKey {
  return server === 'server1' || server === 'server2' || server === 'server3';
}

export function isBilingualAudio(audio?: string | null): audio is BilingualAudioKey {
  return audio === 'bilingual' || audio === 'bilingual-vi' || audio === 'bilingual-en' || audio === 'bilingual-off';
}

export function resolveInitialWatchServer(serverParam?: string | null): WatchServerKey {
  if (isStandardServer(serverParam)) return serverParam;
  if (isBilingualServer(serverParam)) return 'bilingual-1';
  return 'server1';
}

export interface ContinueWatchingNavItem {
  id: string;
  server?: string;
  audio?: string;
  isTVShow?: boolean;
  season?: number;
  episode?: number;
}

export function buildContinueWatchingUrl(item: ContinueWatchingNavItem): string {
  const isBilingualEntry = isBilingualServer(item.server) || isBilingualAudio(item.audio);
  const server = isBilingualEntry
    ? (isBilingualServer(item.server) ? item.server : 'bilingual-1')
    : (item.server || 'server1');
  const params = new URLSearchParams();
  if (item.isTVShow) {
    params.set('season', String(item.season || 1));
    params.set('episode', String(item.episode || 1));
  }
  params.set('server', server);
  if (isBilingualEntry) {
    if (item.audio === 'bilingual-vi' || item.audio === 'bilingual-en' || item.audio === 'bilingual-off') {
      params.set('audio', item.audio);
    }
  } else {
    params.set('audio', item.audio || 'vietsub');
  }
  const basePath = item.isTVShow ? `/tvshows/${item.id}/watch` : `/movies/${item.id}/watch`;
  return `${basePath}?${params.toString()}`;
}

export interface LocalWatchProgressEntry {
  id: string;
  server: string;
  audio: string;
  currentTime: number;
  duration?: number;
  title?: string;
  poster?: string;
  lastWatched?: string;
  isTVShow?: boolean;
  season?: number;
  episode?: number;
  watchUrl?: string;
}

type StorageLike = Pick<Storage, 'length' | 'key' | 'getItem' | 'removeItem'>;

function detectMovieAudioFromKey(rawId: string): string {
  if (rawId.endsWith('-bilingual-vi')) return 'bilingual-vi';
  if (rawId.endsWith('-bilingual-en')) return 'bilingual-en';
  if (rawId.endsWith('-bilingual-off')) return 'bilingual-off';
  if (rawId.endsWith('-bilingual')) return 'bilingual';
  if (rawId.endsWith('-dubbed')) return 'dubbed';
  return 'vietsub';
}

/**
 * Collect guest watch-progress entries from localStorage, purging items past their 24h expiry
 * and sorting newest-first by lastWatched before callers slice for display or pagination.
 */
export function collectLocalWatchProgressItems(
  storage: StorageLike | null = typeof window !== 'undefined' ? window.localStorage : null,
  nowMs = Date.now()
): LocalWatchProgressEntry[] {
  if (!storage) return [];
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const k = storage.key(i);
    if (k && (k.startsWith('movie-progress-') || k.startsWith('tvshow-progress-'))) {
      keys.push(k);
    }
  }

  const items: LocalWatchProgressEntry[] = [];
  for (const key of keys) {
    const raw = storage.getItem(key);
    if (!raw) continue;
    let pd: Record<string, unknown>;
    try {
      pd = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      continue;
    }

    const expMs = typeof pd?.expiresAt === 'string' || typeof pd?.expiresAt === 'number'
      ? Date.parse(String(pd.expiresAt))
      : NaN;
    if (Number.isFinite(expMs) && nowMs > expMs) {
      storage.removeItem(key);
      continue;
    }

    const currentTime = typeof pd?.currentTime === 'number' ? pd.currentTime : 0;
    if (!currentTime || currentTime <= 0) continue;

    const lastWatched = typeof pd.lastWatched === 'string' ? pd.lastWatched : new Date(nowMs).toISOString();
    const duration = typeof pd.duration === 'number' ? pd.duration : undefined;
    const title = typeof pd.title === 'string' ? pd.title : undefined;
    const poster = typeof pd.poster === 'string' ? pd.poster : undefined;
    const watchUrl = typeof pd.watchUrl === 'string' && pd.watchUrl ? pd.watchUrl : undefined;
    const server = typeof pd.server === 'string' && pd.server ? pd.server : 'server1';

    if (key.startsWith('movie-progress-')) {
      const rawId = key.slice('movie-progress-'.length);
      const id = rawId.replace(/-(vietsub|dubbed|bilingual(?:-vi|-en|-off)?)$/i, '');
      const audio = (typeof pd.audio === 'string' && pd.audio) ? pd.audio : detectMovieAudioFromKey(rawId);
      items.push({
        id,
        server,
        audio,
        currentTime,
        duration,
        title,
        poster,
        lastWatched,
        isTVShow: false,
        watchUrl,
      });
    } else if (key.startsWith('tvshow-progress-')) {
      const keyParts = key.slice('tvshow-progress-'.length).split('-');
      if (keyParts.length < 3) continue;
      const [id, seasonStr, episodeStr, ...restAudio] = keyParts;
      const detectedAudio = restAudio.join('-') || 'vietsub';
      const audio = (typeof pd.audio === 'string' && pd.audio) ? pd.audio : detectedAudio;
      items.push({
        id,
        server,
        audio,
        currentTime,
        duration,
        title,
        poster,
        lastWatched,
        isTVShow: true,
        season: parseInt(seasonStr, 10),
        episode: parseInt(episodeStr, 10),
        watchUrl,
      });
    }
  }

  return items.sort(
    (a, b) => (Date.parse(b.lastWatched || '') || 0) - (Date.parse(a.lastWatched || '') || 0)
  );
}

export function removeLocalWatchProgressItem(
  item: Pick<LocalWatchProgressEntry, 'id' | 'isTVShow' | 'season' | 'episode' | 'audio'>,
  storage: Pick<Storage, 'removeItem'> | null = typeof window !== 'undefined' ? window.localStorage : null
): void {
  if (!storage) return;
  const keyWithAudio = item.isTVShow && item.season && item.episode
    ? `tvshow-progress-${item.id}-${item.season}-${item.episode}-${item.audio}`
    : `movie-progress-${item.id}-${item.audio}`;
  const keyFallback = item.isTVShow && item.season && item.episode
    ? `tvshow-progress-${item.id}-${item.season}-${item.episode}`
    : `movie-progress-${item.id}`;
  storage.removeItem(keyWithAudio);
  if (!item.audio || item.audio === 'vietsub') {
    storage.removeItem(keyFallback);
  }
}

export function normalizeBilingualSubMode(
  audioFromUrl?: string | null,
  hasVi?: boolean,
  hasEn?: boolean
): BilingualSubDisplayMode {
  if (audioFromUrl === 'bilingual-off') return 'off';
  if (audioFromUrl === 'bilingual-vi' && hasVi) return 'vi';
  if (audioFromUrl === 'bilingual-en' && hasEn) return 'en';
  if (audioFromUrl === 'bilingual' && hasVi && hasEn) return 'both';
  if (hasVi && hasEn) return 'both';
  if (hasEn) return 'en';
  if (hasVi) return 'vi';
  return 'off';
}

export function subModeToAudioKey(mode: BilingualSubDisplayMode): BilingualAudioKey {
  if (mode === 'off') return 'bilingual-off';
  if (mode === 'vi') return 'bilingual-vi';
  if (mode === 'en') return 'bilingual-en';
  return 'bilingual';
}

export function getBilingualApiBaseUrl(): string {
  if (typeof window !== 'undefined') {
    const host = window.location.hostname;
    if (host === 'localhost' || host === '127.0.0.1') {
      return 'http://localhost:3001/api';
    }
  }
  return (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api').replace(/\/+$/, '');
}

export function formatWatchProgressServerLabel(server?: string, locale?: string): string {
  const isEn = String(locale || '').toLowerCase().startsWith('en');
  if (isBilingualServer(server)) return isEn ? 'Server 1' : 'Máy chủ 1';
  return server || 'server1';
}

export function formatWatchProgressAudioLabel(audio?: string, locale?: string): string {
  const isEn = String(locale || '').toLowerCase().startsWith('en');
  if (audio === 'bilingual') return isEn ? 'Bilingual' : 'Song ngữ';
  if (audio === 'bilingual-vi') return isEn ? 'Bilingual · VI' : 'Song ngữ · Việt';
  if (audio === 'bilingual-en') return isEn ? 'Bilingual · EN' : 'Song ngữ · Anh';
  if (audio === 'bilingual-off') return isEn ? 'Bilingual · Off' : 'Song ngữ · Tắt';
  return audio || 'vietsub';
}

export function buildStableBilingualWatchKey(opts: {
  type: 'movie' | 'tv';
  tmdbId: number | string;
  season?: number;
  episode?: number;
  server?: BilingualServerKey;
}): string {
  return opts.type === 'tv'
    ? `bilingual:tv:${opts.tmdbId}:s${opts.season || 1}:e${opts.episode || 1}:bilingual-1`
    : `bilingual:movie:${opts.tmdbId}:bilingual-1`;
}

export function extractProxyMetadataFromUrl(urlStr?: string): {
  rawUrl: string;
  referer: string;
  needsProxy: boolean;
  apid: number;
} {
  const clean = String(urlStr || '').trim();
  if (!clean) return { rawUrl: '', referer: '', needsProxy: false, apid: 0 };
  try {
    const parsed = new URL(clean);
    if (/\/hls-proxy$/i.test(parsed.pathname) && parsed.searchParams.get('url')) {
      return {
        rawUrl: parsed.searchParams.get('url') || clean,
        referer: parsed.searchParams.get('ref') || '',
        needsProxy: true,
        apid: Number(parsed.searchParams.get('apid') || 0) || 0,
      };
    }
  } catch {
    // non-proxy or malformed URL
  }
  return { rawUrl: clean, referer: '', needsProxy: false, apid: 0 };
}

export function extractTokenExpiryMsFromUrl(urlStr?: string): number {
  const clean = String(urlStr || '').trim();
  if (!clean) return 0;
  const toMs = (raw: unknown): number => {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n < 1e12 ? Math.floor(n * 1000) : Math.floor(n);
  };
  try {
    const parsed = new URL(clean);
    const tokenParam = parsed.searchParams.get('token');
    if (tokenParam) {
      for (const seg of tokenParam.split('.').slice(0, 2)) {
        if (!seg || seg.length < 8) continue;
        try {
          const b64 = seg.replace(/-/g, '+').replace(/_/g, '/');
          const decoded = JSON.parse(atob(b64));
          const expMs = toMs(decoded?.expires ?? decoded?.exp ?? decoded?.expiry);
          if (expMs > 0) return expMs;
        } catch {
          // signature segment or non-JSON
        }
      }
    }
    for (const key of ['expires', 'exp', 'expiry', 'e']) {
      const expMs = toMs(parsed.searchParams.get(key));
      if (expMs > 0) return expMs;
    }
    const hdnts = parsed.searchParams.get('hdnts') || '';
    const match = hdnts.match(/(?:^|~)exp=(\d+)/i);
    if (match) {
      const expMs = toMs(match[1]);
      if (expMs > 0) return expMs;
    }
  } catch {
    return 0;
  }
  return 0;
}

function buildSavedSubMeta(sub?: BilingualSubtitleCandidate | null): SavedBilingualSubMeta | null {
  if (!sub?.url) return null;
  const proxyInfo = extractProxyMetadataFromUrl(sub.proxiedUrl);
  return {
    id: sub.id || '',
    label: sub.label || '',
    url: sub.url,
    referer: sub.referer || proxyInfo.referer || '',
    autoOffsetSec: typeof sub.autoOffsetSec === 'number' ? sub.autoOffsetSec : 0,
    ...(sub.sourceSig ? { sourceSig: sub.sourceSig } : {}),
  };
}

export function buildSavedBilingualMeta(opts: {
  playableUrl: string;
  rawUrl?: string;
  referer?: string;
  needsProxy?: boolean;
  apid?: number;
  sourceSig?: string;
  expiresAt?: number;
  quality?: string;
  meta?: BilingualServerMeta | null;
  viSub?: BilingualSubtitleCandidate | null;
  enSub?: BilingualSubtitleCandidate | null;
  originalLanguage?: string;
}): SavedBilingualMeta | null {
  const fromPlayable = extractProxyMetadataFromUrl(opts.playableUrl);
  const rawUrl = (opts.rawUrl && !/\/hls-proxy\?/i.test(opts.rawUrl) ? opts.rawUrl : '') || fromPlayable.rawUrl;
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return null;

  const referer = opts.referer ?? fromPlayable.referer;
  const needsProxy = typeof opts.needsProxy === 'boolean' ? opts.needsProxy : fromPlayable.needsProxy;
  const apid = typeof opts.apid === 'number' && opts.apid > 0 ? opts.apid : fromPlayable.apid;
  const viSub = buildSavedSubMeta(opts.viSub);
  const enSub = buildSavedSubMeta(opts.enSub);

  const expiries = [
    opts.expiresAt || 0,
    extractTokenExpiryMsFromUrl(rawUrl),
    viSub ? extractTokenExpiryMsFromUrl(viSub.url) : 0,
    enSub ? extractTokenExpiryMsFromUrl(enSub.url) : 0,
  ].filter((x) => x > 0);

  return {
    rawUrl,
    referer: referer || '',
    needsProxy,
    apid: apid || 0,
    ...(opts.sourceSig ? { sourceSig: opts.sourceSig } : {}),
    quality: opts.quality || 'HD',
    provider: opts.meta?.viaAdapter || '',
    originGroup: opts.meta?.provider || '',
    originalLanguage: opts.originalLanguage || '',
    expiresAt: expiries.length > 0 ? Math.min(...expiries) : 0,
    viSub,
    enSub,
  };
}

