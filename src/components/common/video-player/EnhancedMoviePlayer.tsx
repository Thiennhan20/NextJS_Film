"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, forwardRef, type Dispatch, type SetStateAction } from "react";
import { useRouter } from 'next/navigation';
import Hls, { Level } from "hls.js";
import { PlayIcon, PauseIcon, ArrowsPointingOutIcon, ArrowsPointingInIcon } from "@heroicons/react/24/solid";
import PlayerSettings from "./PlayerSettings";
import {
  enterNativeVideoFullscreen,
  exitNativeFullscreen,
  getNativeFullscreenElement,
  isAnyNativeFullscreen,
  isAppleTouchDevice,
  isSafariOrAppleMobile,
  isVideoElementNativeFullscreen,
  requestContainerFullscreenWithFallback,
  shouldPreferNativeHls,
  syncManagedNativeTextTrack,
  type ManagedTextTrackLike,
  type WebKitVideoLike,
} from "./fullscreenUtils";
import type { NativeTextTrackCueItem } from "@/lib/vttBilingual";
import api from '@/lib/axios';
import { createClientCleanPlaylistUrl } from '@/lib/hlsProxy';
import { useRecentlyWatchedStore } from '@/store/useRecentlyWatchedStore';
import useAuthStore from '@/store/useAuthStore';
import { useTranslations } from 'next-intl';
import type { AudioSettings } from '@/lib/audioUtils';
import type { BilingualSubtitleSettings, BilingualSubDisplayMode, SavedBilingualMeta } from '@/lib/bilingual';
import {
  extractBufferedRanges,
  findRecoverableBufferGapTarget,
  shouldTriggerResumeHlsReload,
} from '@/lib/hlsRecoveryUtils';
import { resolvePlayerKeyboardAction } from '@/lib/watchPartyPlaybackLock';

// ─── Types ────────────────────────────────────────────────────────
type AvailableSpeed = 0.5 | 0.75 | 1 | 1.25 | 1.5 | 1.75 | 2;

type HlsWithAudioOption = Hls & {
  setAudioOption?: (opt: { lang?: string; name?: string }) => void;
};

interface NativeAudioTrack {
  enabled: boolean;
  label?: string;
  language?: string;
}

type VideoWithNativeAudioTracks = HTMLVideoElement & {
  audioTracks?: ArrayLike<NativeAudioTrack>;
};

function applyHlsAudioOption(hlsInstance: Hls | null, opt: { lang?: string; name?: string }): void {
  const hlsTyped = hlsInstance as HlsWithAudioOption | null;
  if (hlsTyped && typeof hlsTyped.setAudioOption === 'function') {
    hlsTyped.setAudioOption({
      lang: opt.lang,
      name: opt.name,
    });
  }
}

export interface ExternalSubtitleTrack {
  id?: string;
  url: string;
  proxiedUrl?: string;
  lang: string;
  label?: string;
}

export interface EnhancedMoviePlayerProps {
  src: string;
  poster?: string;
  autoPlay?: boolean;
  onError?: () => void;
  movieId?: number;
  server?: string;
  audio?: string;
  title?: string;
  season?: number;
  episode?: number;
  isTVShow?: boolean;
  userId?: string;
  /** When true, disables play/pause/seek controls (for watch party viewers) */
  viewerMode?: boolean;
  /** Callback to toggle chat panel visibility (used in streaming room) */
  onToggleChat?: () => void;
  /** When true, shows Chat button instead of Stream button */
  isStreamingRoom?: boolean;
  /** External container ref to use for fullscreen (e.g. player+chat wrapper) */
  fullscreenTarget?: React.RefObject<HTMLDivElement>;
  /** When true in viewerMode, allows play/pause (host has started playing at least once) */
  hostHasPlayed?: boolean;
  /** Number of unread chat messages (shown on chat button badge) */
  chatUnreadCount?: number;
  /** When true, shows loading spinner on play button (viewer waiting for host sync) */
  waitingForHost?: boolean;
  /** Reason why viewer is waiting for host */
  waitReason?: 'host_paused' | 'syncing' | 'host_buffering' | null;
  /** Callback fired when video playback ends (used for auto-next-episode) */
  onVideoEnded?: () => void;
  /** Custom overlay rendered inside the player container (visible in fullscreen) */
  endOverlay?: React.ReactNode;
  /** Original m3u8 URL (pre-proxy) from Server 1. Used to detect link changes and reset progress. */
  watchUrl?: string;
  /** When true, fetches and removes ad segments from the HLS playlist in the browser. */
  cleanHlsInBrowser?: boolean;
  latestWatchUrl?: string;
  savedDuration?: number;
  savedTime?: number;
  savedWatchUrl?: string;
  onUpdateSource?: (newUrl: string) => void;
  onSkipUpdateSource?: (newUrl: string) => void;
  hasLoadedSavedProgress?: boolean;
  /** Audio enhancement settings (passed through to PlayerSettings) */
  audioSettings?: AudioSettings;
  /** Callback to update audio enhancement settings */
  onAudioSettingsChange?: Dispatch<SetStateAction<AudioSettings>>;
  /** Callback to toggle playlist panel visibility (used in streaming room) */
  onTogglePlaylist?: () => void;
  /** When true, indicates that the playlist panel is currently visible */
  showPlaylist?: boolean;
  /** Optional external WebVTT subtitle tracks (e.g. VSMOV / K20 soft-sub streams) */
  externalSubtitles?: ExternalSubtitleTrack[];
  /** Optional custom subtitle DOM overlay rendered inside the player fullscreen wrapper */
  subtitleOverlay?: React.ReactNode;
  /** Suppress embedded HLS WebVTT captions when custom subtitle overlay is managing captions */
  disableNativeSubtitles?: boolean;
  /** Merged plain-text cues injected into an HTML5 TextTrack during iOS native AVPlayer fullscreen */
  nativeBilingualCues?: NativeTextTrackCueItem[];
  /** Opt-in resolution picker inside PlayerSettings when multiple visually distinct qualities exist */
  enableQualityMenu?: boolean;
  /** External per-quality stream labels for providers serving separate URLs per resolution */
  externalQualityOptions?: Array<{ index: number; label: string }>;
  /** Selected index inside externalQualityOptions */
  activeExternalQualityIndex?: number;
  /** Callback when user chooses an option from externalQualityOptions */
  onExternalQualityChange?: (index: number) => void;
  /** Optional Bilingual subtitle customization settings surfaced in Settings -> Subtitles */
  bilingualSubtitleSettings?: BilingualSubtitleSettings;
  /** Current bilingual subtitle display mode ('both' | 'vi' | 'en' | 'off') */
  subMode?: BilingualSubDisplayMode;
  /** Compact bilingual stream + subtitle snapshot persisted alongside progress for instant quick-check on resume */
  bilingualMeta?: SavedBilingualMeta | null;
  /** Original movie/show language (e.g. 'ja', 'ko', 'zh', 'en') for auto-selecting native audio track */
  originalLanguage?: string;
  /** Optional hook called when mid-stream 401/403/410 token expiration is detected */
  onStreamExpired?: () => void;
  /** When true, swapping src mid-playback preserves paused state instead of forcing play */
  preservePlayStateOnSrcChange?: boolean;
  /** When true (e.g., Watch Party host left room), stops and hard-locks all playback controls and shortcuts */
  playbackLocked?: boolean;
  /** Optional title rendered inside the player when playback is hard-locked */
  playbackLockedTitle?: string;
  /** Optional description rendered inside the player when playback is hard-locked */
  playbackLockedDescription?: string;
}

// ─── Constants ────────────────────────────────────────────────────
const HLS_CONFIG = {
  enableWorker: true,
  maxBufferLength: 60,                // 60s forward buffer (was 30) — more runway before stall
  maxMaxBufferLength: 120,            // Allow up to 2 min buffer when bandwidth allows
  maxBufferSize: 90 * 1000 * 1000,   // 90MB — handles 1080p high bitrate
  maxBufferHole: 0.8,                 // Tolerate 0.8s gaps (was 0.5) — less stall triggers
  backBufferLength: 30,               // 30s back buffer — backward seeks within 30s use cache instead of re-downloading from CDN
  startLevel: -1,
  abrEwmaDefaultEstimate: 1000000,
  abrBandWidthFactor: 0.8,           // Leave 20% headroom to avoid stalling on slight throughput dips
  abrBandWidthUpFactor: 0.7,         // Step up conservatively through proxy to avoid 4K oscillation
  capLevelToPlayerSize: false,       // Handled via computeSizeAwareAutoCap so >=720p floor & codec caps remain intact
  fragLoadingTimeOut: 35000,          // 35s (was 15s) — allow heavy 3.7MB segments to finish downloading on slow networks without infinite abort/retry loops
  fragLoadingMaxRetry: 6,             // 6 retries — more chances for weak networks
  fragLoadingRetryDelay: 1500,        // 1.5s between retries — give network time
  manifestLoadingTimeOut: 20000,
  manifestLoadingMaxRetry: 4,         // 4 retries
  manifestLoadingRetryDelay: 500,
  levelLoadingTimeOut: 20000,
  levelLoadingMaxRetry: 4,            // 4 retries
  lowLatencyMode: false,
  testBandwidth: true,
  startFragPrefetch: false,          // Default off (safe for weak networks) — toggled dynamically by adaptive prefetch logic below
  progressive: true,
  nudgeOffset: 0.2,                   // Auto-skip small buffer holes instead of stalling
  nudgeMaxRetry: 5,                   // Retry nudge up to 5 times
};

const RESUME_SKIP_DELAY_MS = 5000;
const RESUME_STUCK_NOTICE_DELAY_MS = 25000;         // Show stuck notice if resume fails to progress after 25s
const RESUME_HARD_TIMEOUT_MS = 15000;
const RESUME_PLAY_RETRY_INTERVAL_MS = 1000;
const RESUME_HLS_RELOAD_INTERVAL_MS = 2500;
const RESUME_HLS_RELOAD_MAX_ATTEMPTS = 3;
const SEEK_UI_UPDATE_INTERVAL_MS = 120;

// ─── Smooth playback constants ───────────────────────────────────
const BUFFERING_DEBOUNCE_MS = 500;           // Delay before showing spinner (hide micro-stalls)
const STALL_WINDOW_MS = 30_000;              // Time window to count stalls
const STALL_THRESHOLD = 3;                   // Stalls in window before quality drop
const QUALITY_RECOVERY_MS = 120_000;         // 2 min smooth → restore auto quality
const FATAL_NETWORK_MAX_RETRIES = 5;         // Max fatal network error retries
const FATAL_NETWORK_BASE_DELAY_MS = 1000;    // Base delay for exponential backoff
const ADAPTIVE_PREFETCH_BW_THRESHOLD = 12_000_000; // 12 Mbps — only prefetch direct CDN streams above 12 Mbps; avoid parallel proxy contention
const PLAYER_ANTI_COPY_STYLE: React.CSSProperties & {
  WebkitTouchCallout?: string;
  WebkitTapHighlightColor?: string;
} = {
  userSelect: 'none',
  WebkitUserSelect: 'none',
  WebkitTouchCallout: 'none',
  WebkitTapHighlightColor: 'transparent',
};

// ─── Helpers ──────────────────────────────────────────────────────
function formatTime(seconds: number): string {
  if (!isFinite(seconds) || seconds < 0) return "00:00";
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Get the video element from forwarded ref or inner ref */
function getVideo(ref: React.ForwardedRef<HTMLVideoElement>, innerRef: React.RefObject<HTMLVideoElement | null>): HTMLVideoElement | null {
  return (ref && typeof ref === "object" && ref !== null
    ? (ref as React.MutableRefObject<HTMLVideoElement | null>).current
    : innerRef.current) as HTMLVideoElement | null;
}

const noopSubscribe = () => () => {};

const PlayerTimeDisplay = React.memo(function PlayerTimeDisplay({
  subscribeTime,
  getTimeSnapshot,
  active,
  duration,
}: {
  subscribeTime: (listener: () => void) => () => void;
  getTimeSnapshot: () => number;
  active: boolean;
  duration: number;
}) {
  const time = useSyncExternalStore(active ? subscribeTime : noopSubscribe, getTimeSnapshot, getTimeSnapshot);
  return (
    <span className="text-[10px] sm:text-xs text-gray-200 tabular-nums" aria-live="polite">
      {formatTime(duration > 0 ? Math.min(time, duration) : time)} / {formatTime(duration)}
    </span>
  );
});

const PlayerProgressBar = React.memo(function PlayerProgressBar({
  subscribeTime,
  getTimeSnapshot,
  active,
  duration,
  viewerMode,
  onSeekTo,
  onBeginSeek,
  onUpdateSeekPreview,
  onFinishSeek,
}: {
  subscribeTime: (listener: () => void) => () => void;
  getTimeSnapshot: () => number;
  active: boolean;
  duration: number;
  viewerMode: boolean;
  onSeekTo: (pct: number) => void;
  onBeginSeek: () => void;
  onUpdateSeekPreview: (time: number, force?: boolean) => void;
  onFinishSeek: () => void;
}) {
  const time = useSyncExternalStore(active ? subscribeTime : noopSubscribe, getTimeSnapshot, getTimeSnapshot);
  const progressPct = duration > 0 ? `${(Math.min(time, duration) / duration) * 100}%` : '0%';
  return (
    <div
      className={`relative w-full h-5 flex items-center group ${viewerMode ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}
      role="slider"
      aria-valuenow={Math.floor(time)}
      aria-valuemin={0}
      aria-valuemax={Math.floor(duration)}
      aria-label="Video progress"
      onClick={(e) => {
        e.stopPropagation();
        if (viewerMode || !duration || !isFinite(duration)) return;
        const rect = e.currentTarget.getBoundingClientRect();
        onSeekTo((e.clientX - rect.left) / rect.width);
      }}
      onMouseDown={(e) => {
        e.stopPropagation();
        if (viewerMode || !duration || !isFinite(duration)) return;
        const bar = e.currentTarget;
        onBeginSeek();
        const onMove = (ev: MouseEvent) => {
          const rect = bar.getBoundingClientRect();
          const x = Math.max(0, Math.min(ev.clientX - rect.left, rect.width));
          const pct = x / rect.width;
          onUpdateSeekPreview(pct * duration);
        };
        const onUp = () => {
          onFinishSeek();
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup', onUp);
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
      }}
      onTouchStart={(e) => {
        e.stopPropagation();
        if (viewerMode || !duration || !isFinite(duration)) return;
        const bar = e.currentTarget;
        onBeginSeek();
        const onTouchMove = (ev: TouchEvent) => {
          ev.preventDefault(); // Prevent page scroll while seeking
          const touch = ev.touches[0];
          const rect = bar.getBoundingClientRect();
          const x = Math.max(0, Math.min(touch.clientX - rect.left, rect.width));
          const pct = x / rect.width;
          onUpdateSeekPreview(pct * duration);
        };
        const onTouchEnd = () => {
          onFinishSeek();
          document.removeEventListener('touchmove', onTouchMove);
          document.removeEventListener('touchend', onTouchEnd);
        };
        document.addEventListener('touchmove', onTouchMove, { passive: false });
        document.addEventListener('touchend', onTouchEnd);
      }}
    >
      <div className="absolute left-0 right-0 h-1 group-hover:h-1.5 rounded-full bg-white/20 transition-[height]" />
      <div className="absolute left-0 h-1 group-hover:h-1.5 rounded-full bg-red-500 transition-[height]" style={{ width: progressPct }} />
      <div className="absolute w-3 h-3 sm:w-3.5 sm:h-3.5 rounded-full bg-red-500 shadow-lg opacity-0 group-hover:opacity-100 transition-opacity -translate-x-1/2" style={{ left: progressPct }} />
    </div>
  );
});

function safeDecodeUrl(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function normalizePlaybackUrl(value?: string): string {
  let current = (value || '').trim().replace(/&amp;/g, '&');
  if (!current) return '';
  if (/^blob:/i.test(current)) return '';

  for (let i = 0; i < 2; i += 1) {
    const decoded = safeDecodeUrl(current).trim().replace(/&amp;/g, '&');
    if (/^https?:\/\//i.test(decoded)) {
      current = decoded;
    }
    if (/^blob:/i.test(current)) return '';

    try {
      const url = new URL(current);
      const wrappedUrl = url.searchParams.get('url') || url.searchParams.get('source');
      if (wrappedUrl && /^https?:\/\//i.test(safeDecodeUrl(wrappedUrl))) {
        current = safeDecodeUrl(wrappedUrl).trim().replace(/&amp;/g, '&');
        continue;
      }

      url.hash = '';
      const sortedParams = Array.from(url.searchParams.entries())
        .sort(([keyA, valueA], [keyB, valueB]) => keyA === keyB
          ? valueA.localeCompare(valueB)
          : keyA.localeCompare(keyB));

      url.search = '';
      for (const [key, paramValue] of sortedParams) {
        url.searchParams.append(key, paramValue);
      }

      return url.toString();
    } catch {
      return current;
    }
  }

  return current;
}

const VOLATILE_AUTH_QUERY_PARAMS = new Set([
  'expires',
  'expiry',
  'exp',
  'signature',
  'sig',
  'token',
  'nonce',
  'hdnts',
  'md5',
  't',
  'ts',
  'hash',
  'headers',
  'ref',
  'referer',
  'origin',
  'autoplay',
]);

function normalizeCanonicalCompareUrl(value?: string): string {
  const normalized = normalizePlaybackUrl(value);
  if (!normalized) return '';
  try {
    const url = new URL(normalized);
    const kept = Array.from(url.searchParams.entries()).filter(
      ([k]) => !VOLATILE_AUTH_QUERY_PARAMS.has(k.toLowerCase())
    );
    url.search = '';
    for (const [k, v] of kept) {
      url.searchParams.append(k, v);
    }
    return url.toString();
  } catch {
    return normalized;
  }
}

function arePlaybackUrlsEqual(left?: string, right?: string): boolean {
  const normalizedLeft = normalizeCanonicalCompareUrl(left);
  const normalizedRight = normalizeCanonicalCompareUrl(right);
  return !!normalizedLeft && !!normalizedRight && normalizedLeft === normalizedRight;
}

/** Parse quality levels from HLS manifest */
function parseQualities(levels: Level[]): Array<{ index: number; label: string }> {
  const q = levels
    .map((lvl, idx) => ({
      index: idx,
      height: lvl.height || 0,
      label: lvl.height ? `${lvl.height}p` : `${Math.round((lvl.bitrate || 0) / 1000)}k`
    }))
    .filter((v, i, arr) => v.height && i === arr.findIndex((x) => x.height === v.height))
    .sort((a, b) => b.height - a.height)
    .map(({ index, label }) => ({ index, label }));
  return [{ index: -1, label: "Auto" }, ...q];
}

function isHlsLevelCodecSupported(lvl: Level): boolean {
  const codec = String(lvl.videoCodec || '').trim();
  if (!codec || typeof MediaSource === 'undefined' || typeof MediaSource.isTypeSupported !== 'function') {
    return true;
  }
  try {
    return MediaSource.isTypeSupported(`video/mp4; codecs="${codec}"`);
  } catch {
    return true;
  }
}

function getLevelVideoCodecFamily(lvl: Level): string {
  const codec = String(lvl.videoCodec || '').trim().toLowerCase();
  if (!codec) return 'avc';
  if (codec.startsWith('avc')) return 'avc';
  if (codec.startsWith('hvc') || codec.startsWith('hev')) return 'hevc';
  if (codec.startsWith('vp09') || codec.startsWith('vp9')) return 'vp9';
  if (codec.startsWith('av01')) return 'av01';
  return codec.split('.')[0] || 'unknown';
}

function getLevelCodecSignature(lvl: Level): string {
  return `${lvl.height || 0}|${getLevelVideoCodecFamily(lvl)}`;
}

async function verifyLevelMediaCapabilities(lvl: Level): Promise<boolean> {
  if (!isHlsLevelCodecSupported(lvl)) return false;
  const codec = String(lvl.videoCodec || '').trim();
  if (
    !codec ||
    typeof navigator === 'undefined' ||
    !navigator.mediaCapabilities ||
    typeof navigator.mediaCapabilities.decodingInfo !== 'function'
  ) {
    return true;
  }

  const attrs = ((lvl.attrs as unknown) as Record<string, string> | undefined) || {};
  const isHdrPq = String(attrs['VIDEO-RANGE'] || '').toUpperCase() === 'PQ';
  const rawFps = Number(attrs['FRAME-RATE'] || 24);
  const framerate = Number.isFinite(rawFps) && rawFps > 0 ? rawFps : 24;
  const baseVideo: NonNullable<MediaDecodingConfiguration['video']> = {
    contentType: `video/mp4; codecs="${codec}"`,
    width: lvl.width || 1920,
    height: lvl.height || 1080,
    bitrate: lvl.bitrate || 8_000_000,
    framerate,
  };

  try {
    const info = await navigator.mediaCapabilities.decodingInfo({
      type: 'media-source',
      video: isHdrPq ? { ...baseVideo, transferFunction: 'pq', colorGamut: 'rec2020' } : baseVideo,
    });
    return Boolean(info?.supported);
  } catch {
    try {
      const fallbackInfo = await navigator.mediaCapabilities.decodingInfo({
        type: 'media-source',
        video: baseVideo,
      });
      return Boolean(fallbackInfo?.supported);
    } catch {
      return isHlsLevelCodecSupported(lvl);
    }
  }
}

interface HlsQualitySelectionPlan {
  menuQualities: Array<{ index: number; label: string }>;
  minLevelIndex: number;
  minBitrate: number;
  lockedSingleLevelIndex: number | null;
  autoCapLevelIndex: number | null;
  levelFamilies: Record<number, string>;
  levelSignatures: Record<number, string>;
  belowMinHd?: boolean;
}

function analyzePreferredHlsLevels(
  levels: Level[],
  rejectedSignatures?: Set<string>
): HlsQualitySelectionPlan {
  const supported = levels
    .map((lvl, idx) => {
      const family = getLevelVideoCodecFamily(lvl);
      const signature = getLevelCodecSignature(lvl);
      return {
        index: idx,
        height: lvl.height || 0,
        bitrate: lvl.bitrate || 0,
        family,
        signature,
        label: lvl.height ? `${lvl.height}p` : '',
        supported: isHlsLevelCodecSupported(lvl) && !rejectedSignatures?.has(signature),
      };
    })
    .filter((v) => v.supported && v.height > 0 && Boolean(v.label))
    .sort((a, b) => b.height - a.height || b.bitrate - a.bitrate);

  if (!supported.length) {
    return {
      menuQualities: [],
      minLevelIndex: 0,
      minBitrate: 0,
      lockedSingleLevelIndex: null,
      autoCapLevelIndex: null,
      levelFamilies: {},
      levelSignatures: {},
    };
  }

  // Strictly drop all < 720p levels (360p/480p/540p); preserve all >= 720p tiers (4K/1080p/720p).
  const highTierOnly = supported.filter((v) => v.height >= 720);
  if (!highTierOnly.length) {
    return {
      menuQualities: [],
      minLevelIndex: 0,
      minBitrate: 0,
      lockedSingleLevelIndex: null,
      autoCapLevelIndex: null,
      levelFamilies: {},
      levelSignatures: {},
      belowMinHd: true,
    };
  }

  const kept: typeof highTierOnly = [];
  for (const item of highTierOnly) {
    if (kept.every((k) => Math.abs(k.height - item.height) >= 120)) {
      kept.push(item);
    }
  }

  const levelFamilies: Record<number, string> = {};
  const levelSignatures: Record<number, string> = {};
  for (const item of kept) {
    levelFamilies[item.index] = item.family;
    levelSignatures[item.index] = item.signature;
  }

  const avcLevels = kept.filter((v) => v.family === 'avc');
  const autoCandidates = avcLevels.length > 0 ? avcLevels : kept;
  const lowestAuto = autoCandidates[autoCandidates.length - 1] || kept[kept.length - 1];
  const highestAuto = autoCandidates[0] || kept[0];
  const minLevelIndex = lowestAuto ? lowestAuto.index : 0;
  const minBitrate = lowestAuto ? lowestAuto.bitrate : 0;

  // Cap ABR within the primary codec family so Auto mode never hot-switches codecs (e.g. avc1 -> hvc1) mid-stream.
  const hasMixedCodecs = kept.some((v) => v.family !== lowestAuto.family);
  const autoCapLevelIndex = hasMixedCodecs && highestAuto ? highestAuto.index : null;

  if (kept.length < 2 || (kept[0].height - kept[kept.length - 1].height) < 240) {
    return {
      menuQualities: [],
      minLevelIndex,
      minBitrate,
      lockedSingleLevelIndex: kept[0]?.index ?? minLevelIndex,
      autoCapLevelIndex,
      levelFamilies,
      levelSignatures,
    };
  }

  return {
    menuQualities: [{ index: -1, label: "Auto" }, ...kept.map(({ index, label }) => ({ index, label }))],
    minLevelIndex,
    minBitrate,
    lockedSingleLevelIndex: null,
    autoCapLevelIndex,
    levelFamilies,
    levelSignatures,
  };
}

function computeSizeAwareAutoCap(
  levels: Level[],
  containerEl: HTMLElement | null,
  minSafeLevel: number,
  codecCapLevel: number | null
): number {
  if (!levels.length) return codecCapLevel ?? -1;
  const upperBound =
    codecCapLevel !== null
      ? Math.max(0, Math.min(codecCapLevel, levels.length - 1))
      : levels.length - 1;
  const safeMin = Math.max(0, Math.min(minSafeLevel, upperBound));

  const rect = containerEl?.getBoundingClientRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) {
    return codecCapLevel !== null ? upperBound : -1;
  }

  const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
  const maxPixelWidth = rect.width * dpr;
  const maxPixelHeight = rect.height * dpr;

  let chosen = -1;
  for (let i = safeMin; i <= upperBound; i += 1) {
    const lvl = levels[i];
    const lvlH = lvl?.height || 0;
    const lvlW = lvl?.width || Math.round((lvlH * 16) / 9);
    if (lvlH > 0 && lvlW >= maxPixelWidth && lvlH >= maxPixelHeight) {
      chosen = i;
      break;
    }
  }

  if (chosen < 0) {
    chosen = upperBound;
  }

  return Math.max(safeMin, Math.min(chosen, upperBound));
}

// ─── Component ────────────────────────────────────────────────────
const EnhancedMoviePlayer = forwardRef<HTMLVideoElement, EnhancedMoviePlayerProps>(
  ({ src, poster, autoPlay = false, onError, movieId, server, audio, title, season, episode, isTVShow = false, userId, viewerMode = false, onToggleChat, isStreamingRoom = false, fullscreenTarget, hostHasPlayed = false, chatUnreadCount = 0, waitingForHost = false, waitReason, onVideoEnded, endOverlay, watchUrl, cleanHlsInBrowser = false, latestWatchUrl, savedDuration, savedTime, savedWatchUrl, onUpdateSource, onSkipUpdateSource, hasLoadedSavedProgress, audioSettings, onAudioSettingsChange, onTogglePlaylist, showPlaylist = false, externalSubtitles, subtitleOverlay, disableNativeSubtitles = false, nativeBilingualCues, enableQualityMenu = false, externalQualityOptions, activeExternalQualityIndex, onExternalQualityChange, bilingualSubtitleSettings, subMode, bilingualMeta, originalLanguage, onStreamExpired, preservePlayStateOnSrcChange = false, playbackLocked = false, playbackLockedTitle, playbackLockedDescription }, ref) => {
    const innerRef = useRef<HTMLVideoElement>(null);
    const hlsRef = useRef<Hls | null>(null);
    const innerContainerRef = useRef<HTMLDivElement>(null);
    const effectiveViewerMode = Boolean(viewerMode || playbackLocked);
    const isPlayActionBlocked = Boolean(playbackLocked || (viewerMode && !hostHasPlayed));
    const playbackLockedRef = useRef(Boolean(playbackLocked));
    playbackLockedRef.current = Boolean(playbackLocked);
    const isPlayActionBlockedRef = useRef(isPlayActionBlocked);
    isPlayActionBlockedRef.current = isPlayActionBlocked;
    const onErrorRef = useRef(onError);
    onErrorRef.current = onError;
    const onStreamExpiredRef = useRef(onStreamExpired);
    onStreamExpiredRef.current = onStreamExpired;
    const preservePlayStateOnSrcChangeRef = useRef(preservePlayStateOnSrcChange);
    preservePlayStateOnSrcChangeRef.current = preservePlayStateOnSrcChange;
    const hasExternalSubtitlesRef = useRef(Boolean((externalSubtitles && externalSubtitles.length > 0) || disableNativeSubtitles));
    hasExternalSubtitlesRef.current = Boolean((externalSubtitles && externalSubtitles.length > 0) || disableNativeSubtitles);
    const enableQualityMenuRef = useRef(Boolean(enableQualityMenu));
    enableQualityMenuRef.current = Boolean(enableQualityMenu);
    const minQualityLevelRef = useRef<number>(0);
    const lockedSingleLevelRef = useRef<number | null>(null);
    const [qualityReloadNonce, setQualityReloadNonce] = useState(0);
    const prevStreamSrcRef = useRef<string>(src);
    const requestedQualityOnReloadRef = useRef<number | null>(null);
    const qualitySwitchResumeRef = useRef<{ time: number; wasPlaying: boolean } | null>(null);
    const rejectedCodecSignaturesRef = useRef<Set<string>>(new Set());
    const activeLevelFamiliesRef = useRef<Record<number, string>>({});
    const activeLevelSignaturesRef = useRef<Record<number, string>>({});
    const activeQualityFamilyRef = useRef<string>('');
    const activeAutoCapLevelRef = useRef<number | null>(null);

    // Track bilingual subtitle state for progress saving
    const subSettingsRef = useRef<{
      subMode?: string | null;
      subStackOrder?: string | null;
      subOffset?: number;
      subViOffset?: number;
      subEnOffset?: number;
      subViTrack?: number;
      subEnTrack?: number;
    }>({});

    const bilingualMetaRef = useRef<SavedBilingualMeta | null | undefined>(bilingualMeta);
    bilingualMetaRef.current = bilingualMeta;

    useEffect(() => {
      if (audio === 'bilingual') {
        subSettingsRef.current = {
          subMode: subMode || (bilingualSubtitleSettings?.visible ? 'both' : null),
          subStackOrder: bilingualSubtitleSettings?.stackOrder || null,
          subViOffset: bilingualSubtitleSettings?.viOffsetSec,
          subEnOffset: bilingualSubtitleSettings?.enOffsetSec,
          subOffset: bilingualSubtitleSettings?.displayedOffsetSec ?? 0,
          subViTrack: bilingualSubtitleSettings?.activeViIdx ?? 0,
          subEnTrack: bilingualSubtitleSettings?.activeEnIdx ?? 0,
        };
      } else {
        subSettingsRef.current = {};
      }
    }, [audio, subMode, bilingualSubtitleSettings]);
    const applyExternalSubtitleModesRef = useRef<(() => void) | null>(null);
    const nativeBilingualTrackRef = useRef<TextTrack | null>(null);
    const lastSyncedNativeCuesRef = useRef<readonly NativeTextTrackCueItem[] | null>(null);
    const syncNativeBilingualTrackRef = useRef<((forceShowing?: boolean) => void) | null>(null);
    const t = useTranslations('Watch');
    const router = useRouter();

    // Source change and update refs
    const shouldPlayOnLoadRef = useRef(false);
    const isConfirmUpdateRef = useRef(false);
    const isFirstLoadRef = useRef(true);

    // ─── State ──────────────────────────────────────────────
    const [isPlaying, setIsPlaying] = useState(false);
    const [duration, setDuration] = useState(0);
    const currentTimeValueRef = useRef(0);
    const currentTimeListenersRef = useRef(new Set<() => void>());
    const emitCurrentTime = useCallback((nextTime: number) => {
      const normalized = Number.isFinite(nextTime) ? Math.max(0, nextTime) : 0;
      if (Math.abs(currentTimeValueRef.current - normalized) < 0.001) return;
      currentTimeValueRef.current = normalized;
      currentTimeListenersRef.current.forEach((listener) => listener());
    }, []);
    const subscribeCurrentTime = useCallback((listener: () => void) => {
      currentTimeListenersRef.current.add(listener);
      return () => {
        currentTimeListenersRef.current.delete(listener);
      };
    }, []);
    const getCurrentTimeSnapshot = useCallback(() => currentTimeValueRef.current, []);
    const setVideoElementRef = useCallback((node: HTMLVideoElement | null) => {
      (innerRef as React.MutableRefObject<HTMLVideoElement | null>).current = node;
      if (node && playbackLockedRef.current && !node.paused) {
        node.pause();
      }
      if (typeof ref === "function") ref(node);
      else if (ref && typeof ref === "object") (ref as React.MutableRefObject<HTMLVideoElement | null>).current = node;
    }, [ref]);
    const [isEnded, setIsEnded] = useState(false);
    const [speed, setSpeed] = useState<AvailableSpeed>(1);
    const [qualities, setQualities] = useState<Array<{ index: number; label: string }>>([]);
    const [currentQuality, setCurrentQuality] = useState(-1);
    const [showSettings, setShowSettings] = useState(false);
    const [resolvedSubtitles, setResolvedSubtitles] = useState<Array<{ id: string; lang: string; label: string; blobUrl: string }>>([]);
    const [hlsSubTracks, setHlsSubTracks] = useState<Array<{ id: number; lang: string; label: string }>>([]);
    const [hlsAudioTracks, setHlsAudioTracks] = useState<Array<{ id: number; name: string; lang: string }>>([]);
    const [currentAudioTrack, setCurrentAudioTrack] = useState<number>(-1);
    const userSelectedAudioTrackRef = useRef(false);
    const audioAutoAssertCountRef = useRef(0);
    const origLangRef = useRef(originalLanguage);
    origLangRef.current = originalLanguage;
    const syncAudioTracksRef = useRef<((hlsInstance: Hls | null) => void) | null>(null);
    const lastStreamSrcForAudioRef = useRef<string>(src);
    if (lastStreamSrcForAudioRef.current !== src) {
      lastStreamSrcForAudioRef.current = src;
      userSelectedAudioTrackRef.current = false;
      audioAutoAssertCountRef.current = 0;
    }

    // Keep origLangRef updated and re-sync audio if originalLanguage arrives asynchronously
    useEffect(() => {
      origLangRef.current = originalLanguage;
      if (hlsRef.current && !userSelectedAudioTrackRef.current && originalLanguage) {
        syncAudioTracksRef.current?.(hlsRef.current);
      }
    }, [originalLanguage]);

    const matchAudioTrack = useCallback((tracks: Array<{ id: number; name: string; lang: string }>, origLang?: string): number => {
      if (!tracks || tracks.length === 0 || !origLang) return -1;

      const LANG_ALIASES: Record<string, string[]> = {
        ja: ['ja', 'jp', 'jpn'],
        ko: ['ko', 'kr', 'kor'],
        zh: ['zh', 'cn', 'chi', 'zho', 'cmn', 'yue'],
        en: ['en', 'eng'],
        vi: ['vi', 'vn', 'vie'],
        fr: ['fr', 'fra', 'fre'],
        es: ['es', 'spa'],
        de: ['de', 'deu', 'ger'],
        ru: ['ru', 'rus'],
        th: ['th', 'tha'],
        te: ['te', 'tel'],
        hi: ['hi', 'hin'],
        it: ['it', 'ita'],
        pt: ['pt', 'por'],
        id: ['id', 'ind'],
        ar: ['ar', 'ara'],
        tr: ['tr', 'tur'],
        sv: ['sv', 'swe'],
        da: ['da', 'dan'],
        no: ['no', 'nor', 'nb', 'nn'],
        pl: ['pl', 'pol'],
        nl: ['nl', 'nld', 'dut'],
      };

      const rawTarget = origLang.toLowerCase().trim().split(/[-_]/)[0];
      const canonicalTarget = Object.entries(LANG_ALIASES).find(([, codes]) => codes.includes(rawTarget))?.[0] || rawTarget;
      const targetCodes = LANG_ALIASES[canonicalTarget] || [canonicalTarget];

      const isCommentary = (name: string) => /commentary|bình luận|director|audio description/i.test(name);

      const matchesLang = (l: string) => {
        if (!l) return false;
        const base = l.toLowerCase().trim().split(/[-_]/)[0];
        if (!base) return false;
        return base === canonicalTarget || targetCodes.includes(base);
      };

      // 1. Direct lang code match: prefer non-commentary track first
      const exactNonComm = tracks.findIndex((tr) => matchesLang(tr.lang || '') && !isCommentary(tr.name || ''));
      if (exactNonComm >= 0) return exactNonComm;

      const exactLangIdx = tracks.findIndex((tr) => matchesLang(tr.lang || ''));
      if (exactLangIdx >= 0) return exactLangIdx;

      // 2. Name-based keyword match: prefer non-commentary track first
      const langKeywords: Record<string, string[]> = {
        ja: ['japan', 'nhật', 'jpn'],
        ko: ['korea', 'hàn', 'kor'],
        zh: ['chin', 'trung', 'mandarin', 'cantonese'],
        en: ['eng', 'anh'],
        vi: ['vietnam', 'tiếng việt', 'vie'],
        fr: ['french', 'pháp', 'fra'],
        es: ['spanish', 'tây ban nha', 'esp'],
        de: ['german', 'đức', 'ger', 'deu'],
        ru: ['russian', 'nga', 'rus'],
        th: ['thai', 'thái'],
        hi: ['hindi', 'tamil', 'telugu', 'ấn'],
        it: ['italian', 'ita'],
        pt: ['portugu', 'por'],
      };
      const keywords = langKeywords[canonicalTarget] || [canonicalTarget];

      const nameNonComm = tracks.findIndex((tr) => {
        const name = (tr.name || '').toLowerCase();
        return keywords.some((kw) => name.includes(kw)) && !isCommentary(name);
      });
      if (nameNonComm >= 0) return nameNonComm;

      const nameMatchIdx = tracks.findIndex((tr) => {
        const name = (tr.name || '').toLowerCase();
        return keywords.some((kw) => name.includes(kw));
      });
      if (nameMatchIdx >= 0) return nameMatchIdx;

      return -1;
    }, []);

    const handleAudioTrackChange = useCallback((trackId: number) => {
      if (!hlsRef.current || !hlsRef.current.audioTracks) return;
      userSelectedAudioTrackRef.current = true;
      const tracks = hlsRef.current.audioTracks;
      if (trackId >= 0 && trackId < tracks.length) {
        const picked = tracks[trackId];
        applyHlsAudioOption(hlsRef.current, {
          lang: picked.lang,
          name: picked.name,
        });
      }
      hlsRef.current.audioTrack = trackId;
      setCurrentAudioTrack(trackId);
    }, []);

    const [activeSubIndex, setActiveSubIndex] = useState<number>(0);
    const [showSubMenu, setShowSubMenu] = useState(false);
    const subMenuRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
      if (!showSubMenu) return;
      const handleOutsideClick = (event: MouseEvent | TouchEvent) => {
        if (subMenuRef.current && !subMenuRef.current.contains(event.target as Node)) {
          setShowSubMenu(false);
        }
      };
      document.addEventListener('mousedown', handleOutsideClick);
      document.addEventListener('touchstart', handleOutsideClick);
      return () => {
        document.removeEventListener('mousedown', handleOutsideClick);
        document.removeEventListener('touchstart', handleOutsideClick);
      };
    }, [showSubMenu]);
    const [isBuffering, setIsBuffering] = useState(false);
    const [isSeeking, setIsSeeking] = useState(false);
    const userSeekingRef = useRef(false);
    const seekPositionRef = useRef(0);
    const lastSeekUiUpdateRef = useRef(0);
    // HLS discontinuity correction: track offset between intended position and video.currentTime
    const timeOffsetRef = useRef(0);
    const pendingSeekRef = useRef<number | null>(null);
    const lastSeekTimestampRef = useRef(0); // When last user seek occurred — used to ignore post-seek stalls for quality drop

    // ─── Smooth playback refs ────────────────────────────────
    const bufferingDebounceRef = useRef<NodeJS.Timeout | null>(null);
    const stallTimestamps = useRef<number[]>([]);
    const forcedQualityLevel = useRef<number | null>(null);
    const qualityRecoveryTimer = useRef<NodeJS.Timeout | null>(null);
    const [showControls, setShowControls] = useState(true);
    const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
    const [isNativeVideoFullscreen, setIsNativeVideoFullscreen] = useState(false);
    const [isPseudoFullscreen, setIsPseudoFullscreen] = useState(false);
    const isFullscreen = isNativeFullscreen || isPseudoFullscreen;
    const preferPseudoFullscreen = Boolean(subtitleOverlay || disableNativeSubtitles);
    const pseudoFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [volume, setVolume] = useState(1);
    const [isMuted, setIsMuted] = useState(false);
    const [showVolume, setShowVolume] = useState(false);
    const hideControlsTimer = useRef<NodeJS.Timeout | null>(null);
    const hideVolumeTimer = useRef<NodeJS.Timeout | null>(null);
    const mouseMoveThrottleRef = useRef<NodeJS.Timeout | null>(null);

    // ─── Double-click fullscreen & long-press edge 2x speed ──
    const clickTimerRef = useRef<NodeJS.Timeout | null>(null);
    const lastClickTimeRef = useRef(0);
    const edgeHoldTimerRef = useRef<NodeJS.Timeout | null>(null);
    const edgeHoldActiveRef = useRef(false);
    const savedSpeedRef = useRef(1);
    const [isEdgeHolding, setIsEdgeHolding] = useState<'left' | 'right' | null>(null);

    // Resume popup
    const [resumePopup, setResumePopup] = useState<{ show: boolean; savedTime: number }>({ show: false, savedTime: 0 });
    const [controlsReady, setControlsReady] = useState(!movieId || !server || !audio);
    const [resumeSeekPending, setResumeSeekPending] = useState(false);
    const [showResumeSkip, setShowResumeSkip] = useState(false);
    const [resumeStuckNotice, setResumeStuckNotice] = useState(false);
    const resumeStuckTimerRef = useRef<NodeJS.Timeout | null>(null);
    const resumeTimeoutRef = useRef<NodeJS.Timeout | null>(null);
    const resumeSkipTimerRef = useRef<NodeJS.Timeout | null>(null);
    const resumeCheckIntervalRef = useRef<NodeJS.Timeout | null>(null);
    const lastResumeTargetRef = useRef<number>(0);
    const hasCheckedResumeRef = useRef(false);
    const isFragLoadingRef = useRef(false);
    const confirmedDeadFragAtRef = useRef(0);
    const gapSkipTimestampsRef = useRef<number[]>([]);
    const [isAndroid, setIsAndroid] = useState(false);
    const [isPiPActive, setIsPiPActive] = useState(false);
    const [isPiPSupported, setIsPiPSupported] = useState(false);

    useEffect(() => {
      if (typeof window !== 'undefined') {
        setIsAndroid(/Android/i.test(navigator.userAgent));
        const hasStandardPiP = typeof document !== 'undefined' && 'pictureInPictureEnabled' in document && Boolean(document.pictureInPictureEnabled);
        const v = getVideo(ref, innerRef) as (HTMLVideoElement & {
          webkitSupportsPresentationMode?: (mode: string) => boolean;
        }) | null;
        const hasWebKitPiP = !!(v && typeof v.webkitSupportsPresentationMode === 'function' && v.webkitSupportsPresentationMode('picture-in-picture'));
        setIsPiPSupported(Boolean(hasStandardPiP || hasWebKitPiP));
      }
    }, [ref]);

    // Update source popup states & ref
    const [showUpdatePopup, setShowUpdatePopup] = useState(false);
    const [popupNewStreamUrl, setPopupNewStreamUrl] = useState('');
    const dismissedUpdateUrlRef = useRef('');
    const saveUrlRef = useRef(normalizePlaybackUrl(watchUrl));

    useEffect(() => {
      const normalizedWatchUrl = normalizePlaybackUrl(watchUrl);
      if (normalizedWatchUrl) {
        saveUrlRef.current = normalizedWatchUrl;
      }
    }, [watchUrl]);

    const startHlsLoadAt = useCallback((position: number) => {
      const hls = hlsRef.current;
      if (!hls) return;
      try {
        hls.stopLoad();
        hls.startLoad(Math.max(position, 0));
      } catch {
        // hls.js can throw if the instance is already destroyed during a route change.
      }
    }, []);

    const saveProgressAtStart = useCallback((nextWatchUrl?: string) => {
      if (!movieId || !server || !audio) return;

      const normalizedNextWatchUrl = normalizePlaybackUrl(nextWatchUrl);
      const watchUrlToSave = normalizedNextWatchUrl || saveUrlRef.current || '';
      if (normalizedNextWatchUrl) {
        saveUrlRef.current = normalizedNextWatchUrl;
      }

      const subData = audio === 'bilingual' ? subSettingsRef.current : {};
      const bilingualPayload = audio === 'bilingual' && bilingualMetaRef.current
        ? { bilingualMeta: bilingualMetaRef.current }
        : {};

      if (userId) {
        useRecentlyWatchedStore.getState().upsertItem({
          id: String(movieId), server: server || '', audio: audio || '',
          currentTime: 0, duration: 0,
          title: title || '', poster: poster || '',
          isTVShow: !!isTVShow, season, episode,
          ...subData,
        });
        api.post('/recently-watched', {
          contentId: String(movieId), isTVShow: !!isTVShow,
          season: isTVShow ? season : null, episode: isTVShow ? episode : null,
          server, audio, currentTime: 0, duration: 0,
          title: title || '', poster: poster || '',
          watchUrl: watchUrlToSave,
          ...subData,
          ...bilingualPayload,
        }).catch(() => {});
      } else {
        const targetAudio = audio || 'vietsub';
        const key = isTVShow && season && episode
          ? `tvshow-progress-${movieId}-${season}-${episode}-${targetAudio}`
          : `movie-progress-${movieId}-${targetAudio}`;
        localStorage.setItem(key, JSON.stringify({
          currentTime: 0, duration: 0, title: title || '', poster: poster || '',
          server: server || '', audio: audio || targetAudio,
          watchUrl: watchUrlToSave,
          lastWatched: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
          ...(isTVShow && season && episode ? { season, episode } : {}),
          ...subData,
          ...bilingualPayload,
        }));
      }
    }, [movieId, server, audio, title, poster, season, episode, isTVShow, userId]);

    const playFromStart = useCallback((video: HTMLVideoElement) => {
      timeOffsetRef.current = 0;
      pendingSeekRef.current = 0;
      startHlsLoadAt(0);
      emitCurrentTime(0);
      setIsEnded(false);

      video.play().catch(() => {});
      video.currentTime = 0;
      video.play().catch(() => {});

      window.setTimeout(() => {
        if (video.paused || (video.currentTime || 0) > 1) {
          pendingSeekRef.current = 0;
          startHlsLoadAt(0);
          video.currentTime = 0;
          video.play().catch(() => {});
        }
      }, 500);
    }, [startHlsLoadAt, emitCurrentTime]);

    const [playerWidth, setPlayerWidth] = useState<number>(0);
    const [playerHeight, setPlayerHeight] = useState<number>(0);

    // Track player container width & height for responsive settings collapsing
    useEffect(() => {
      const container = innerContainerRef.current;
      if (!container) return;

      const observer = new ResizeObserver((entries) => {
        for (const entry of entries) {
          setPlayerWidth(entry.contentRect.width);
          setPlayerHeight(entry.contentRect.height);
        }
        const activeHls = hlsRef.current;
        if (
          activeHls &&
          activeHls.levels?.length > 1 &&
          activeHls.currentLevel === -1 &&
          lockedSingleLevelRef.current === null
        ) {
          const minSafe = enableQualityMenuRef.current ? minQualityLevelRef.current : 0;
          const codecCap = enableQualityMenuRef.current ? activeAutoCapLevelRef.current : null;
          const nextCap = computeSizeAwareAutoCap(activeHls.levels, container, minSafe, codecCap);
          if (activeHls.autoLevelCapping !== nextCap) {
            activeHls.autoLevelCapping = nextCap;
          }
        }
      });

      observer.observe(container);
      return () => {
        observer.disconnect();
      };
    }, []);

    useEffect(() => {
      const normalizedLatestUrl = normalizeCanonicalCompareUrl(latestWatchUrl);
      const normalizedCurrentUrl = normalizeCanonicalCompareUrl(watchUrl);
      const normalizedPopupUrl = normalizeCanonicalCompareUrl(popupNewStreamUrl);
      const shouldPromptUpdate = hasLoadedSavedProgress &&
        normalizedLatestUrl &&
        normalizedCurrentUrl &&
        normalizedLatestUrl !== normalizedCurrentUrl &&
        normalizedLatestUrl !== dismissedUpdateUrlRef.current &&
        normalizedLatestUrl !== normalizedPopupUrl;

      if (shouldPromptUpdate) {
        const video = getVideo(ref, innerRef);
        if (video) {
          video.pause();
          setIsPlaying(false);
        }
        setPopupNewStreamUrl(latestWatchUrl || '');
        setShowUpdatePopup(true);
      } else if (showUpdatePopup && normalizedPopupUrl && normalizedPopupUrl === normalizedCurrentUrl) {
        setShowUpdatePopup(false);
        setPopupNewStreamUrl('');
      }
    }, [latestWatchUrl, watchUrl, popupNewStreamUrl, showUpdatePopup, hasLoadedSavedProgress, ref]);

    const handleConfirmUpdate = useCallback(() => {
      setShowUpdatePopup(false);
      
      // Set update refs to force immediate play from 0 when HLS loads the new source
      shouldPlayOnLoadRef.current = true;
      isConfirmUpdateRef.current = true;
      
      // Dismiss the resume time popup entirely
      setResumePopup({ show: false, savedTime: 0 });
      setControlsReady(true);

      if (popupNewStreamUrl) {
        saveProgressAtStart(popupNewStreamUrl);
      }

      if (onUpdateSource && popupNewStreamUrl) {
        onUpdateSource(popupNewStreamUrl);
      }

      const video = getVideo(ref, innerRef);
      if (video) {
        playFromStart(video);
      }
    }, [onUpdateSource, playFromStart, popupNewStreamUrl, ref, saveProgressAtStart]);

    const handleCancelUpdate = useCallback(() => {
      dismissedUpdateUrlRef.current = normalizePlaybackUrl(popupNewStreamUrl);
      setShowUpdatePopup(false);
      setPopupNewStreamUrl('');
      const video = getVideo(ref, innerRef);
      if (video) {
        video.play().catch(() => {});
      }
      if (onSkipUpdateSource && popupNewStreamUrl) {
        onSkipUpdateSource(popupNewStreamUrl);
      }
    }, [onSkipUpdateSource, popupNewStreamUrl, ref]);

    // Cleanup resume timeouts and intervals on unmount
    useEffect(() => {
      return () => {
        if (resumeTimeoutRef.current) clearTimeout(resumeTimeoutRef.current);
        if (resumeSkipTimerRef.current) clearTimeout(resumeSkipTimerRef.current);
        if (resumeCheckIntervalRef.current) clearInterval(resumeCheckIntervalRef.current);
        if (resumeStuckTimerRef.current) clearTimeout(resumeStuckTimerRef.current);
      };
    }, []);

    // Derived state (no useEffect needed)
    const isLoading = isBuffering || isSeeking;
    const hasEndOverlay = !!endOverlay;

    // ─── Auto-hide controls ─────────────────────────────────
    useEffect(() => {
      if (isPlaying && showControls && !showSubMenu && !showSettings) {
        if (hideControlsTimer.current) clearTimeout(hideControlsTimer.current);
        const hideDelay = isFullscreen ? 1500 : 3000;
        hideControlsTimer.current = setTimeout(() => setShowControls(false), hideDelay);
      } else if (!isPlaying || showSubMenu || showSettings) {
        setShowControls(true);
        if (hideControlsTimer.current) clearTimeout(hideControlsTimer.current);
      }
      return () => { if (hideControlsTimer.current) clearTimeout(hideControlsTimer.current); };
    }, [isPlaying, showControls, isFullscreen, showSubMenu, showSettings]);

    // Show controls on user interaction (throttled for mousemove)
    const handleUserInteraction = useCallback(() => {
      if (mouseMoveThrottleRef.current) return;
      mouseMoveThrottleRef.current = setTimeout(() => { mouseMoveThrottleRef.current = null; }, 50);

      setShowControls(true);
      if (isPlaying && !showSubMenu && !showSettings) {
        if (hideControlsTimer.current) clearTimeout(hideControlsTimer.current);
        const hideDelay = isFullscreen ? 1500 : 3000;
        hideControlsTimer.current = setTimeout(() => setShowControls(false), hideDelay);
      }
    }, [isPlaying, isFullscreen, showSubMenu, showSettings]);

    const handleMouseLeave = useCallback(() => {
      if (isPlaying && !showSubMenu && !showSettings) {
        if (hideControlsTimer.current) clearTimeout(hideControlsTimer.current);
        setShowControls(false);
      }
    }, [isPlaying, showSubMenu, showSettings]);

    // ─── Fullscreen listeners ───────────────────────────────
    useEffect(() => {
      const video = getVideo(ref, innerRef);
      const handleFullscreenChange = () => {
        const currentVideo = (getVideo(ref, innerRef) || video) as WebKitVideoLike | null;
        const videoFs = isVideoElementNativeFullscreen(currentVideo);
        const fs = Boolean(getNativeFullscreenElement(document) || videoFs);
        if (fs) {
          if (pseudoFallbackTimerRef.current) {
            clearTimeout(pseudoFallbackTimerRef.current);
            pseudoFallbackTimerRef.current = null;
          }
          setIsPseudoFullscreen(false);
        }
        setIsNativeVideoFullscreen(videoFs);
        setIsNativeFullscreen(fs);
      };
      document.addEventListener('fullscreenchange', handleFullscreenChange);
      document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
      document.addEventListener('mozfullscreenchange', handleFullscreenChange);
      document.addEventListener('MSFullscreenChange', handleFullscreenChange);
      document.addEventListener('webkitbeginfullscreen', handleFullscreenChange);
      document.addEventListener('webkitendfullscreen', handleFullscreenChange);
      if (video) {
        video.addEventListener('webkitbeginfullscreen', handleFullscreenChange);
        video.addEventListener('webkitendfullscreen', handleFullscreenChange);
      }
      return () => {
        document.removeEventListener('fullscreenchange', handleFullscreenChange);
        document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
        document.removeEventListener('mozfullscreenchange', handleFullscreenChange);
        document.removeEventListener('MSFullscreenChange', handleFullscreenChange);
        document.removeEventListener('webkitbeginfullscreen', handleFullscreenChange);
        document.removeEventListener('webkitendfullscreen', handleFullscreenChange);
        if (video) {
          video.removeEventListener('webkitbeginfullscreen', handleFullscreenChange);
          video.removeEventListener('webkitendfullscreen', handleFullscreenChange);
        }
      };
    }, [ref]);

    // Sync document root flag for CSS pseudo-fullscreen (hides outer chrome & locks scroll)
    useEffect(() => {
      if (typeof document === 'undefined') return;
      const root = document.documentElement;
      if (isPseudoFullscreen) {
        root.setAttribute('data-player-pseudo-fullscreen', 'true');
        return () => {
          root.removeAttribute('data-player-pseudo-fullscreen');
        };
      }
      root.removeAttribute('data-player-pseudo-fullscreen');
    }, [isPseudoFullscreen]);

    useEffect(() => {
      return () => {
        if (pseudoFallbackTimerRef.current) {
          clearTimeout(pseudoFallbackTimerRef.current);
          pseudoFallbackTimerRef.current = null;
        }
      };
    }, []);

    // ─── Safari fixes ───────────────────────────────────────
    useEffect(() => {
      const video = getVideo(ref, innerRef);
      if (!video) return;

      const isSafari = isSafariOrAppleMobile(navigator);

      video.setAttribute('webkit-playsinline', 'true');
      video.setAttribute('playsinline', 'true');
      video.setAttribute('webkit-allow-fullscreen', 'true');
      video.setAttribute('allowfullscreen', 'true');

      if (isSafari) {
        video.setAttribute('x5-playsinline', 'true');
        video.setAttribute('x5-video-player-type', 'h5');
        video.setAttribute('x5-video-player-fullscreen', 'true');
        video.controls = false;

        video.style.appearance = 'none';
        video.style.webkitAppearance = 'none';
        video.style.userSelect = 'none';
        video.style.webkitUserSelect = 'none';
        (video.style as CSSStyleDeclaration & { webkitTouchCallout?: string; webkitTapHighlightColor?: string }).webkitTouchCallout = 'none';
        (video.style as CSSStyleDeclaration & { webkitTouchCallout?: string; webkitTapHighlightColor?: string }).webkitTapHighlightColor = 'transparent';

        if (!isAppleTouchDevice(navigator)) {
          const preventDefault = (e: Event) => { e.preventDefault(); e.stopPropagation(); };
          video.addEventListener('webkitbeginfullscreen', preventDefault);
          video.addEventListener('webkitendfullscreen', preventDefault);
          return () => {
            video.removeEventListener('webkitbeginfullscreen', preventDefault);
            video.removeEventListener('webkitendfullscreen', preventDefault);
          };
        }
      }
    }, [ref]);

    // ─── Initialize HLS ─────────────────────────────────────
    useEffect(() => {
      const video = getVideo(ref, innerRef);
      if (!video) return;

      if (prevStreamSrcRef.current !== src) {
        prevStreamSrcRef.current = src;
        rejectedCodecSignaturesRef.current.clear();
        requestedQualityOnReloadRef.current = null;
        qualitySwitchResumeRef.current = null;
        activeQualityFamilyRef.current = '';
      }

      const wasPlayingBeforeSrcChange = !video.paused && !video.ended;

      // Determine target time to resume playback at (e.g. for audio or cross-codec quality switches)
      let targetResumeTime = 0;
      const qualitySwitchResume = qualitySwitchResumeRef.current;
      qualitySwitchResumeRef.current = null;
      if (qualitySwitchResume) {
        isFirstLoadRef.current = false;
        targetResumeTime = qualitySwitchResume.time;
        if (qualitySwitchResume.wasPlaying) {
          shouldPlayOnLoadRef.current = true;
        }
      } else if (isFirstLoadRef.current) {
        isFirstLoadRef.current = false;
      } else if (isConfirmUpdateRef.current) {
        isConfirmUpdateRef.current = false;
        targetResumeTime = 0;
      } else {
        // This is a manual audio switch or silent stream token renewal! Resume from current time
        targetResumeTime = Math.max(
          (video.currentTime || 0) - timeOffsetRef.current,
          videoProgressRef.current.currentTime || 0
        );
      }
      const initialHlsStartPos = targetResumeTime > 0 ? targetResumeTime : 0;

      // Reset seek positions and offsets on stream source change
      timeOffsetRef.current = 0;
      pendingSeekRef.current = null;
      emitCurrentTime(targetResumeTime);
      setDuration(0);

      // Load saved volume
      const savedVol = parseFloat(localStorage.getItem('player-volume') || '1');
      video.volume = savedVol;
      setVolume(savedVol);

      let hls: Hls | null = null;
      let cancelled = false;
      let preparedCleanup: (() => void) | null = null;
      let onLoadedMetadataForResume: (() => void) | null = null;
      let networkErrorRetries = 0;
      let frameWatchAnchor: { time: number; frames: number; triggered: boolean } | null = null;
      let stallsAtMinLevel = 0;
      let smoothProgressAnchorTime = -1;
      isFragLoadingRef.current = false;
      confirmedDeadFragAtRef.current = 0;
      gapSkipTimestampsRef.current = [];

      const trySkipConfirmedDeadGap = () => {
        const now = Date.now();
        if (now - confirmedDeadFragAtRef.current > 30_000) return false;
        const recentSkips = gapSkipTimestampsRef.current.filter((t) => now - t < 60_000);
        gapSkipTimestampsRef.current = recentSkips;
        const lastSkipAt = recentSkips.length > 0 ? recentSkips[recentSkips.length - 1] : 0;
        if (recentSkips.length >= 2 || (lastSkipAt > 0 && now - lastSkipAt < 10_000)) {
          return false;
        }
        const target = findRecoverableBufferGapTarget({
          currentTime: video.currentTime || 0,
          bufferedRanges: extractBufferedRanges(video.buffered),
        });
        if (target === null) return false;
        gapSkipTimestampsRef.current = [...recentSkips, now];
        pendingSeekRef.current = target;
        lastSeekTimestampRef.current = now;
        stallsAtMinLevel = 0;
        video.currentTime = target;
        if (!playbackLockedRef.current) {
          video.play().catch(() => {});
        }
        return true;
      };

      const rollbackCrossCodecToAuto = (badLevelIndex?: number) => {
        if (!enableQualityMenuRef.current || cancelled) return;
        const activeHls = hls || hlsRef.current;
        const badIdx = typeof badLevelIndex === 'number' && badLevelIndex >= 0
          ? badLevelIndex
          : (activeHls?.currentLevel ?? -1);
        const sig = badIdx >= 0
          ? (activeLevelSignaturesRef.current[badIdx] || (activeHls?.levels[badIdx] ? getLevelCodecSignature(activeHls.levels[badIdx]) : ''))
          : '';
        if (sig) {
          rejectedCodecSignaturesRef.current.add(sig);
        }
        const curTime = Math.max((video.currentTime || 0) - timeOffsetRef.current, videoProgressRef.current.currentTime || 0);
        qualitySwitchResumeRef.current = {
          time: Math.max(0, curTime),
          wasPlaying: !video.paused && !video.ended,
        };
        requestedQualityOnReloadRef.current = -1;
        setQualityReloadNonce((n) => n + 1);
      };

      const applyResumeOrAutoplay = () => {
        if (playbackLockedRef.current) {
          if (targetResumeTime > 0) {
            pendingSeekRef.current = targetResumeTime;
            video.currentTime = targetResumeTime;
            emitCurrentTime(targetResumeTime);
          }
          if (!video.paused) video.pause();
          return;
        }
        if (targetResumeTime > 0) {
          pendingSeekRef.current = targetResumeTime;
          video.currentTime = targetResumeTime;
          emitCurrentTime(targetResumeTime);
          if (!preservePlayStateOnSrcChangeRef.current || wasPlayingBeforeSrcChange) {
            video.play().catch(() => {});
          }
        } else if (autoPlay || shouldPlayOnLoadRef.current) {
          video.play().catch(() => { });
          shouldPlayOnLoadRef.current = false;
        }
      };

      const reportNativeError = () => {
        if (video.readyState >= 2 && onStreamExpiredRef.current) {
          onStreamExpiredRef.current();
          return;
        }
        onErrorRef.current?.();
      };
      const loadPlaybackSource = (playbackSrc: string) => {
        if (cancelled) return;
        const isProxiedPlayback = /(?:\/hls-proxy\b|\/api\/bilingual\/session\/)/i.test(playbackSrc);
        const preferNativeHls = shouldPreferNativeHls({
          navigator: typeof navigator !== 'undefined' ? navigator : undefined,
          canPlayAppleHls: video.canPlayType("application/vnd.apple.mpegurl"),
          playbackSrc,
          cleanHlsInBrowser,
        });

        if (!preferNativeHls && Hls.isSupported()) {
          const hasExtSubs = hasExternalSubtitlesRef.current;
          const targetLang = origLangRef.current;
          hls = new Hls({
            ...HLS_CONFIG,
            ...(isProxiedPlayback
              ? {
                  maxBufferLength: 30,
                  maxMaxBufferLength: 45,
                  maxBufferSize: 35 * 1000 * 1000,
                  backBufferLength: 20,
                }
              : {}),
            ...(initialHlsStartPos > 0 ? { startPosition: initialHlsStartPos } : {}),
            ...(targetLang ? { audioPreference: { lang: targetLang } } : {}),
            ...(hasExtSubs
              ? {
                  enableWebVTT: false,
                  enableIMSC1: false,
                  enableCEA708Captions: false,
                  renderTextTracksNatively: false,
                }
              : {}),
          });
          hls.loadSource(playbackSrc);
          hls.attachMedia(video);

          // Track media error recovery attempts
          let mediaErrorRecoveries = 0;
          // Track consecutive non-fatal fragment failures and startLoad restarts
          let consecutiveFragErrors = 0;
          let consecutiveFragRestarts = 0;
          let expiredHttpErrors = 0;
          let nonAvcErrors = 0;

          hls.on(Hls.Events.MANIFEST_PARSED, (_, data: { levels: Level[] }) => {
            networkErrorRetries = 0;
            mediaErrorRecoveries = 0;
            consecutiveFragErrors = 0;
            consecutiveFragRestarts = 0;
            nonAvcErrors = 0;
            frameWatchAnchor = null;

            if (enableQualityMenuRef.current) {
              const plan = analyzePreferredHlsLevels(data.levels, rejectedCodecSignaturesRef.current);
              if (plan.belowMinHd) {
                onErrorRef.current?.();
                hls?.destroy();
                hlsRef.current = null;
                return;
              }
              minQualityLevelRef.current = plan.minLevelIndex;
              lockedSingleLevelRef.current = plan.lockedSingleLevelIndex;
              activeLevelFamiliesRef.current = plan.levelFamilies;
              activeLevelSignaturesRef.current = plan.levelSignatures;
              activeAutoCapLevelRef.current = plan.autoCapLevelIndex;
              setQualities(plan.menuQualities);

              const requestedLevel = requestedQualityOnReloadRef.current;
              requestedQualityOnReloadRef.current = null;

              if (
                requestedLevel !== null &&
                requestedLevel >= 0 &&
                data.levels[requestedLevel] &&
                !rejectedCodecSignaturesRef.current.has(getLevelCodecSignature(data.levels[requestedLevel]))
              ) {
                hls!.autoLevelCapping = -1;
                hls!.startLevel = requestedLevel;
                hls!.currentLevel = requestedLevel;
                hls!.nextLevel = requestedLevel;
                activeQualityFamilyRef.current = plan.levelFamilies[requestedLevel] || getLevelVideoCodecFamily(data.levels[requestedLevel]);
                setCurrentQuality(requestedLevel);
              } else if (plan.lockedSingleLevelIndex !== null) {
                hls!.autoLevelCapping = -1;
                hls!.startLevel = plan.lockedSingleLevelIndex;
                hls!.currentLevel = plan.lockedSingleLevelIndex;
                hls!.nextLevel = plan.lockedSingleLevelIndex;
                activeQualityFamilyRef.current = plan.levelFamilies[plan.lockedSingleLevelIndex] || 'avc';
                // Keep UI selected as Auto (-1) while playback stays locked to the sole supported tier
                setCurrentQuality(-1);
              } else {
                hls!.autoLevelCapping = computeSizeAwareAutoCap(
                  data.levels,
                  innerContainerRef.current,
                  plan.minLevelIndex,
                  plan.autoCapLevelIndex
                );
                if (plan.minBitrate > 0) {
                  hls!.config.minAutoBitrate = Math.max(1, plan.minBitrate - 5000);
                }
                hls!.startLevel = plan.minLevelIndex;
                activeQualityFamilyRef.current = plan.levelFamilies[plan.minLevelIndex] || 'avc';
                setCurrentQuality(-1);
                if (forcedQualityLevel.current !== null && forcedQualityLevel.current >= plan.minLevelIndex) {
                  hls!.currentLevel = forcedQualityLevel.current;
                }
              }

              // Async refine codec support via MediaCapabilities.decodingInfo() (e.g. catch unsupported 10-bit PQ HEVC profiles)
              const levelsSnapshot = data.levels;
              Promise.all(
                levelsSnapshot.map(async (lvl, idx) => ({
                  idx,
                  sig: getLevelCodecSignature(lvl),
                  ok: rejectedCodecSignaturesRef.current.has(getLevelCodecSignature(lvl))
                    ? false
                    : await verifyLevelMediaCapabilities(lvl),
                }))
              ).then((checks) => {
                if (cancelled || !hlsRef.current) return;
                let changed = false;
                for (const c of checks) {
                  if (!c.ok && !rejectedCodecSignaturesRef.current.has(c.sig)) {
                    rejectedCodecSignaturesRef.current.add(c.sig);
                    changed = true;
                  }
                }
                if (!changed) return;
                const refined = analyzePreferredHlsLevels(levelsSnapshot, rejectedCodecSignaturesRef.current);
                if (refined.belowMinHd) {
                  hlsRef.current.destroy();
                  hlsRef.current = null;
                  onErrorRef.current?.();
                  return;
                }
                minQualityLevelRef.current = refined.minLevelIndex;
                lockedSingleLevelRef.current = refined.lockedSingleLevelIndex;
                activeLevelFamiliesRef.current = refined.levelFamilies;
                activeLevelSignaturesRef.current = refined.levelSignatures;
                activeAutoCapLevelRef.current = refined.autoCapLevelIndex;
                setQualities(refined.menuQualities);

                const activeLvl = hlsRef.current.currentLevel;
                const activeSig = activeLvl >= 0 ? getLevelCodecSignature(levelsSnapshot[activeLvl]) : '';
                if (activeSig && rejectedCodecSignaturesRef.current.has(activeSig)) {
                  rollbackCrossCodecToAuto(activeLvl);
                } else if (hlsRef.current.currentLevel === -1 && refined.lockedSingleLevelIndex === null) {
                  hlsRef.current.autoLevelCapping = computeSizeAwareAutoCap(
                    levelsSnapshot,
                    innerContainerRef.current,
                    refined.minLevelIndex,
                    refined.autoCapLevelIndex
                  );
                }
              }).catch(() => { /* keep initial sync plan */ });
            } else {
              minQualityLevelRef.current = 0;
              lockedSingleLevelRef.current = null;
              activeAutoCapLevelRef.current = null;
              activeQualityFamilyRef.current = '';
              setQualities(parseQualities(data.levels));
              setCurrentQuality(-1);
              if (data.levels.length > 1 && hls) {
                hls.autoLevelCapping = computeSizeAwareAutoCap(
                  data.levels,
                  innerContainerRef.current,
                  0,
                  null
                );
              }
              // Restore forced quality level if it was set before manifest reload
              if (forcedQualityLevel.current !== null && hls) {
                hls.currentLevel = forcedQualityLevel.current;
              }
            }
            if (hasExtSubs) {
              requestAnimationFrame(() => applyExternalSubtitleModesRef.current?.());
            }
            syncAudioTracksFromHls(hls);
            applyResumeOrAutoplay();
          });

          hls.on(Hls.Events.LEVEL_SWITCHING, (_, data) => {
            if (!enableQualityMenuRef.current || !hls) return;
            if (hls.currentLevel === -1 && data.height > 0 && data.height < 720) {
              hls.nextLevel = minQualityLevelRef.current;
            }
          });

          hls.on(Hls.Events.SUBTITLE_TRACK_SWITCH, () => {
            if (hasExternalSubtitlesRef.current) {
              requestAnimationFrame(() => applyExternalSubtitleModesRef.current?.());
            }
          });

          hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, (_, data) => {
            if (hasExternalSubtitlesRef.current) {
              requestAnimationFrame(() => applyExternalSubtitleModesRef.current?.());
              return;
            }
            if (!Array.isArray(data?.subtitleTracks)) return;
            const mapped = data.subtitleTracks.map((tr, idx) => ({
              id: typeof tr.id === 'number' ? tr.id : idx,
              lang: tr.lang || 'und',
              label: tr.name || tr.lang || `Subtitle ${idx + 1}`,
            }));
            setHlsSubTracks(mapped);
          });

          const syncAudioTracksFromHls = (hlsInstance: Hls | null) => {
            if (!hlsInstance) return;
            const tracks = hlsInstance.audioTracks || [];
            if (tracks.length === 0) {
              setHlsAudioTracks((prev) => (prev.length === 0 ? prev : []));
              setCurrentAudioTrack((prev) => (prev === -1 ? prev : -1));
              return;
            }
            const mapped = tracks.map((tr, idx) => ({
              id: typeof tr.id === 'number' ? tr.id : idx,
              name: tr.name || tr.lang || `Track ${idx + 1}`,
              lang: tr.lang || '',
            }));
            setHlsAudioTracks((prev) => {
              if (
                prev.length === mapped.length &&
                prev.every((tr, idx) => tr.id === mapped[idx].id && tr.name === mapped[idx].name && tr.lang === mapped[idx].lang)
              ) {
                return prev;
              }
              return mapped;
            });

            // Auto-switch to original language if user hasn't explicitly selected one
            const targetLang = origLangRef.current;
            if (!userSelectedAudioTrackRef.current && targetLang) {
              const matchedIdx = matchAudioTrack(mapped, targetLang);
              if (matchedIdx >= 0) {
                const matchedTrack = mapped[matchedIdx];
                applyHlsAudioOption(hlsInstance, {
                  lang: matchedTrack.lang || (targetLang === 'cn' ? 'zh' : targetLang),
                  name: matchedTrack.name,
                });
                if (hlsInstance.audioTrack !== matchedIdx) {
                  console.log(`[AudioTrack] Auto-switching audio track from ${hlsInstance.audioTrack} to ${matchedIdx} for language "${targetLang}"`);
                  hlsInstance.audioTrack = matchedIdx;
                }
                setCurrentAudioTrack((prev) => (prev === matchedIdx ? prev : matchedIdx));
                return;
              }
            }

            const activeId = hlsInstance.audioTrack;
            const resolvedActiveId = activeId >= 0 ? activeId : 0;
            setCurrentAudioTrack((prev) => (prev === resolvedActiveId ? prev : resolvedActiveId));
          };
          syncAudioTracksRef.current = syncAudioTracksFromHls;

          hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => {
            if (hlsRef.current) {
              syncAudioTracksFromHls(hlsRef.current);
            }
          });

          hls.on(Hls.Events.LEVEL_LOADED, () => {
            if (hlsRef.current && !userSelectedAudioTrackRef.current) {
              syncAudioTracksFromHls(hlsRef.current);
            }
          });

          hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, (_, data) => {
            if (typeof data?.id === 'number') {
              setCurrentAudioTrack(data.id);
              // If Hls.js auto-switched to a default track (e.g. English) but user didn't select it,
              // re-assert the original language track up to 2 times if different.
              if (!userSelectedAudioTrackRef.current && origLangRef.current && hlsRef.current && audioAutoAssertCountRef.current < 2) {
                const tracks = hlsRef.current.audioTracks || [];
                const mapped = tracks.map((tr, idx) => ({
                  id: typeof tr.id === 'number' ? tr.id : idx,
                  name: tr.name || tr.lang || `Track ${idx + 1}`,
                  lang: tr.lang || '',
                }));
                const matchedIdx = matchAudioTrack(mapped, origLangRef.current);
                if (matchedIdx >= 0 && data.id !== matchedIdx) {
                  audioAutoAssertCountRef.current += 1;
                  const targetTrack = mapped[matchedIdx];
                  applyHlsAudioOption(hlsRef.current, {
                    lang: targetTrack.lang || (origLangRef.current === 'cn' ? 'zh' : origLangRef.current),
                    name: targetTrack.name,
                  });
                  hlsRef.current.audioTrack = matchedIdx;
                  setCurrentAudioTrack(matchedIdx);
                }
              }
            }
          });

          hls.on(Hls.Events.FRAG_LOADING, () => {
            isFragLoadingRef.current = true;
          });

          hls.on(Hls.Events.FRAG_LOAD_EMERGENCY_ABORTED, () => {
            isFragLoadingRef.current = false;
          });

          hls.on(Hls.Events.FRAG_LOADED, () => {
            isFragLoadingRef.current = false;
            // Fragment loaded successfully — reset consecutive error counters
            consecutiveFragErrors = 0;
            consecutiveFragRestarts = 0;
            // Adaptive prefetch: avoid parallel segment contention when going through proxy;
            // allow prefetch only for direct CDN streams above 12 Mbps.
            if (hls) {
              const bwBps = hls.bandwidthEstimate || 0; // bits per second
              hls.config.startFragPrefetch = !isProxiedPlayback && bwBps > ADAPTIVE_PREFETCH_BW_THRESHOLD;
            }
          });

          hls.on(Hls.Events.ERROR, (_event, data) => {
            // Protect against frozen non-AVC (e.g. HEVC 2160p) append/decode errors by rolling back to clean AVC
            const isNonAvcActive =
              enableQualityMenuRef.current &&
              hls &&
              hls.currentLevel >= 0 &&
              activeQualityFamilyRef.current !== '' &&
              activeQualityFamilyRef.current !== 'avc';

            if (
              isNonAvcActive &&
              (data.details === Hls.ErrorDetails.BUFFER_APPEND_ERROR ||
                data.details === Hls.ErrorDetails.BUFFER_ADD_CODEC_ERROR ||
                (data.fatal && data.type === Hls.ErrorTypes.MEDIA_ERROR))
            ) {
              nonAvcErrors += 1;
              if (data.fatal || nonAvcErrors >= 2) {
                rollbackCrossCodecToAuto(hls!.currentLevel);
                return;
              }
            }

            const handleFatalGiveUp = () => {
              console.error(
                '[EnhancedMoviePlayer] Fatal HLS error:',
                data.type,
                data.details,
                data.reason || data.error?.message || ''
              );
              onErrorRef.current?.();
              hls?.destroy();
            };

            const errorHttpCode = Number(data.response?.code || 0);
            const isAuthExpiredHttp =
              (data.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR ||
                data.details === Hls.ErrorDetails.LEVEL_LOAD_ERROR ||
                data.details === Hls.ErrorDetails.FRAG_LOAD_ERROR ||
                data.details === Hls.ErrorDetails.KEY_LOAD_ERROR) &&
              (errorHttpCode === 401 || errorHttpCode === 403 || errorHttpCode === 410);

            if (isAuthExpiredHttp && onStreamExpiredRef.current) {
              expiredHttpErrors += 1;
              if (data.fatal || errorHttpCode === 410 || expiredHttpErrors >= 2) {
                onStreamExpiredRef.current();
                if (data.fatal) {
                  hls?.destroy();
                }
                return;
              }
            }

            // ── Non-fatal error handling ──
            if (!data.fatal) {
              const nonFatalHttpCode = Number(data.response?.code || 0);
              if (
                data.details === Hls.ErrorDetails.FRAG_LOAD_ERROR ||
                data.details === Hls.ErrorDetails.FRAG_LOAD_TIMEOUT ||
                data.details === Hls.ErrorDetails.KEY_LOAD_ERROR ||
                data.details === Hls.ErrorDetails.KEY_LOAD_TIMEOUT
              ) {
                isFragLoadingRef.current = false;
              }
              if (
                data.details === Hls.ErrorDetails.FRAG_PARSING_ERROR ||
                data.details === Hls.ErrorDetails.FRAG_GAP ||
                (data.details === Hls.ErrorDetails.FRAG_LOAD_ERROR &&
                  (nonFatalHttpCode === 404 || nonFatalHttpCode === 410 || nonFatalHttpCode === 502))
              ) {
                confirmedDeadFragAtRef.current = Date.now();
              }
              if (data.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR) {
                if (trySkipConfirmedDeadGap()) {
                  return;
                }
              }
              const isDeadSingleLevelFrag =
                (data.details === Hls.ErrorDetails.FRAG_LOAD_ERROR ||
                  data.details === Hls.ErrorDetails.KEY_LOAD_ERROR) &&
                (nonFatalHttpCode === 401 || nonFatalHttpCode === 403 || nonFatalHttpCode === 404 || nonFatalHttpCode === 410) &&
                (hls?.levels?.length || 0) <= 1 &&
                video.readyState < 2;
              if (isDeadSingleLevelFrag) {
                handleFatalGiveUp();
                return;
              }
              // Track consecutive fragment/key load failures; kick-start at most once so Hls.js can still escalate to fatal
              if (
                data.details === Hls.ErrorDetails.FRAG_LOAD_ERROR ||
                data.details === Hls.ErrorDetails.FRAG_LOAD_TIMEOUT ||
                data.details === Hls.ErrorDetails.KEY_LOAD_ERROR ||
                data.details === Hls.ErrorDetails.KEY_LOAD_TIMEOUT
              ) {
                consecutiveFragErrors += 1;
                if (consecutiveFragErrors >= 3 && hls && consecutiveFragRestarts < 1) {
                  consecutiveFragErrors = 0;
                  consecutiveFragRestarts += 1;
                  hls.startLoad();
                }
              }
              // Buffer stall while an active fragment is still downloading must NOT call hls.startLoad(),
              // because hls.js startLoad() invokes stopLoad() and aborts the in-flight segment request.
              return;
            }

            // ── Fatal error handling ──
            switch (data.type) {
              case Hls.ErrorTypes.NETWORK_ERROR: {
                const httpCode = Number(data.response?.code || 0);
                const isDeadAssetError =
                  (data.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR ||
                    data.details === Hls.ErrorDetails.LEVEL_LOAD_ERROR ||
                    data.details === Hls.ErrorDetails.FRAG_LOAD_ERROR ||
                    data.details === Hls.ErrorDetails.KEY_LOAD_ERROR) &&
                  (httpCode === 403 || httpCode === 404 || httpCode === 410);
                if (isDeadAssetError) {
                  handleFatalGiveUp();
                  break;
                }
                const isPrePlaybackHardNetworkFail =
                  video.readyState < 2 &&
                  (httpCode === 502 ||
                    httpCode === 503 ||
                    httpCode === 504 ||
                    (httpCode === 0 && (typeof navigator === 'undefined' || navigator.onLine !== false)));
                const maxNetworkRetries = isPrePlaybackHardNetworkFail ? 1 : FATAL_NETWORK_MAX_RETRIES;
                networkErrorRetries += 1;
                if (networkErrorRetries <= maxNetworkRetries) {
                  // Exponential backoff: 1s, 2s, 4s, 8s, 16s
                  const delay = FATAL_NETWORK_BASE_DELAY_MS * Math.pow(2, networkErrorRetries - 1);
                  setTimeout(() => {
                    if (cancelled || !hls) return;
                    // Reload manifest from scratch (-1) in case segments expired
                    hls.startLoad(-1);
                  }, delay);
                } else {
                  handleFatalGiveUp();
                }
                break;
              }
              case Hls.ErrorTypes.MEDIA_ERROR: {
                networkErrorRetries = 0;
                mediaErrorRecoveries += 1;
                if (mediaErrorRecoveries <= 1) {
                  // First attempt: standard recovery
                  hls?.recoverMediaError();
                } else if (mediaErrorRecoveries <= 2) {
                  // Second attempt: swap audio codec then recover
                  hls?.swapAudioCodec();
                  hls?.recoverMediaError();
                } else {
                  // Give up after 2 recovery attempts
                  handleFatalGiveUp();
                }
                break;
              }
              default:
                handleFatalGiveUp();
                break;
            }
          });
          hlsRef.current = hls;
        } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
          video.addEventListener('error', reportNativeError, { once: true });
          video.src = playbackSrc;
          const selectNativeAudioTrack = () => {
            const nativeVideo = video as VideoWithNativeAudioTracks;
            const nativeTracks = nativeVideo.audioTracks;
            const targetLang = origLangRef.current;
            if (!nativeTracks || nativeTracks.length <= 1 || !targetLang || userSelectedAudioTrackRef.current) return;
            const mapped = Array.from({ length: nativeTracks.length }, (_, idx) => ({
              id: idx,
              name: nativeTracks[idx]?.label || nativeTracks[idx]?.language || `Track ${idx + 1}`,
              lang: nativeTracks[idx]?.language || '',
            }));
            const matchedIdx = matchAudioTrack(mapped, targetLang);
            if (matchedIdx >= 0) {
              for (let i = 0; i < nativeTracks.length; i += 1) {
                nativeTracks[i].enabled = i === matchedIdx;
              }
            }
          };
          onLoadedMetadataForResume = () => {
            if (onLoadedMetadataForResume) {
              video.removeEventListener('loadedmetadata', onLoadedMetadataForResume);
            }
            selectNativeAudioTrack();
            if (hasExternalSubtitlesRef.current) {
              applyExternalSubtitleModesRef.current?.();
            }
            if (targetResumeTime > 0) {
              applyResumeOrAutoplay();
            }
          };
          video.addEventListener('loadedmetadata', onLoadedMetadataForResume);
          if (targetResumeTime <= 0) {
            applyResumeOrAutoplay();
          }
        }
      };

      const prepareAndLoadSource = async () => {
        let playbackSrc = src;

        if (cleanHlsInBrowser) {
          try {
            const prepared = await createClientCleanPlaylistUrl(src);
            if (cancelled) {
              prepared.cleanup();
              return;
            }
            playbackSrc = prepared.url;
            preparedCleanup = prepared.cleanup;
          } catch (error) {
            console.warn('Unable to clean HLS playlist in browser, using original source:', error);
          }
        }

        loadPlaybackSource(playbackSrc);
      };

      prepareAndLoadSource();

      const onLoadedMetadata = () => {
        const dur = video.duration || 0;
        setDuration(dur);
        if (hasExternalSubtitlesRef.current) {
          applyExternalSubtitleModesRef.current?.();
        }
      };
      const onTimeUpdate = () => {
        if (userSeekingRef.current) return;
        const rawTime = video.currentTime || 0;

        // HLS discontinuity correction: after a seek, calibrate offset
        if (pendingSeekRef.current !== null) {
          timeOffsetRef.current = rawTime - pendingSeekRef.current;
          pendingSeekRef.current = null;
        }

        const correctedTime = rawTime - timeOffsetRef.current;
        emitCurrentTime(correctedTime);
        setIsBuffering(false);
        if (!video.paused) {
          if (smoothProgressAnchorTime < 0) {
            smoothProgressAnchorTime = rawTime;
          } else if (rawTime - smoothProgressAnchorTime >= 10) {
            stallsAtMinLevel = 0;
            smoothProgressAnchorTime = rawTime;
          }
        }

        // Runtime frozen-video guard for cross-codec levels (e.g. HEVC 2160p audio plays while video frame stays frozen)
        if (
          enableQualityMenuRef.current &&
          hls &&
          hls.currentLevel >= 0 &&
          activeQualityFamilyRef.current !== '' &&
          activeQualityFamilyRef.current !== 'avc' &&
          !video.paused &&
          video.readyState >= 2
        ) {
          const totalFrames =
            typeof video.getVideoPlaybackQuality === 'function'
              ? video.getVideoPlaybackQuality().totalVideoFrames
              : -1;
          if (totalFrames >= 0) {
            if (!frameWatchAnchor) {
              frameWatchAnchor = { time: rawTime, frames: totalFrames, triggered: false };
            } else if (!frameWatchAnchor.triggered && rawTime - frameWatchAnchor.time >= 2.5) {
              if (totalFrames - frameWatchAnchor.frames <= 1 || video.videoWidth === 0) {
                frameWatchAnchor.triggered = true;
                rollbackCrossCodecToAuto(hls.currentLevel);
              }
            }
          }
        } else {
          frameWatchAnchor = null;
        }
      };
      // ── Debounced buffering: hide micro-stalls under 500ms ──
      const onWaiting = () => {
        // Clear any pending clear-buffering timeout
        if (bufferingDebounceRef.current) { clearTimeout(bufferingDebounceRef.current); bufferingDebounceRef.current = null; }
        // Delay showing spinner — if canplay/timeupdate fires within BUFFERING_DEBOUNCE_MS, skip it
        bufferingDebounceRef.current = setTimeout(() => {
          bufferingDebounceRef.current = null;
          if (trySkipConfirmedDeadGap()) {
            setIsBuffering(false);
            return;
          }
          setIsBuffering(true);

          // ── Reactive quality drop: track stall timestamps ──
          const now = Date.now();
          // Don't count buffering within 3s of a user seek as a stall.
          // Seeking naturally fires 'waiting' events; recording them as stalls
          // triggers unnecessary quality drops that compound the lag.
          const POST_SEEK_GRACE_MS = 3000;
          if (now - lastSeekTimestampRef.current < POST_SEEK_GRACE_MS) return;
          stallTimestamps.current.push(now);
          // Keep only stalls within the window
          stallTimestamps.current = stallTimestamps.current.filter(t => now - t < STALL_WINDOW_MS);

          if (stallTimestamps.current.length >= STALL_THRESHOLD) {
            // Too many stalls — force lower quality, or fail over if already stuck at minimum HD level
            const hls = hlsRef.current;
            let dropped = false;
            if (hls && hls.levels.length > 1) {
              const minSafeLvl = enableQualityMenuRef.current ? minQualityLevelRef.current : 0;
              const currentLevel = hls.currentLevel === -1 ? hls.loadLevel : hls.currentLevel;
              // Drop one level below current, clamped above low-quality tiers in Bilingual mode
              const newLevel = Math.max(minSafeLvl, currentLevel - 1);
              if (newLevel < currentLevel && (forcedQualityLevel.current === null || newLevel < forcedQualityLevel.current)) {
                forcedQualityLevel.current = newLevel;
                hls.currentLevel = newLevel;
                hls.nextLevel = newLevel;
                setCurrentQuality(newLevel);
                dropped = true;
                stallsAtMinLevel = 0;
              }
            }
            // Reset stall counter after applying drop or recording a sustained min-level stall cycle
            stallTimestamps.current = [];

            if (!dropped && enableQualityMenuRef.current && !video.paused && !video.ended) {
              stallsAtMinLevel += 1;
              smoothProgressAnchorTime = video.currentTime || 0;
              if (stallsAtMinLevel >= 2) {
                console.warn('[EnhancedMoviePlayer] Repeated buffering stalls at minimum HD tier; failing over to backup source.');
                onErrorRef.current?.();
                hls?.destroy();
                return;
              }
            }

            // Reset recovery timer
            if (qualityRecoveryTimer.current) { clearTimeout(qualityRecoveryTimer.current); qualityRecoveryTimer.current = null; }
          }
        }, BUFFERING_DEBOUNCE_MS);
      };
      const onCanPlay = () => {
        // Cancel pending spinner show
        if (bufferingDebounceRef.current) { clearTimeout(bufferingDebounceRef.current); bufferingDebounceRef.current = null; }
        setIsBuffering(false);

        // ── Quality recovery: after smooth playback, restore auto ──
        if (forcedQualityLevel.current !== null) {
          // Reset any existing recovery timer
          if (qualityRecoveryTimer.current) clearTimeout(qualityRecoveryTimer.current);
          qualityRecoveryTimer.current = setTimeout(() => {
            qualityRecoveryTimer.current = null;
            // Only restore if no recent stalls
            const now = Date.now();
            const recentStalls = stallTimestamps.current.filter(t => now - t < QUALITY_RECOVERY_MS);
            if (recentStalls.length === 0) {
              forcedQualityLevel.current = null;
              const hls = hlsRef.current;
              if (hls) {
                const locked = enableQualityMenuRef.current ? lockedSingleLevelRef.current : null;
                if (locked !== null) {
                  hls.currentLevel = locked;
                  setCurrentQuality(-1);
                } else {
                  const minSafe = enableQualityMenuRef.current ? minQualityLevelRef.current : 0;
                  const codecCap = enableQualityMenuRef.current ? activeAutoCapLevelRef.current : null;
                  hls.autoLevelCapping = computeSizeAwareAutoCap(
                    hls.levels || [],
                    innerContainerRef.current,
                    minSafe,
                    codecCap
                  );
                  hls.currentLevel = -1; // Restore ABR auto
                  setCurrentQuality(-1);
                }
              }
            }
          }, QUALITY_RECOVERY_MS);
        }
      };
      const onSeeking = () => {
        setIsSeeking(true);
        lastSeekTimestampRef.current = Date.now();
        stallsAtMinLevel = 0;
        smoothProgressAnchorTime = -1;
      };
      const onSeeked = () => {
        setIsSeeking(false);
        userSeekingRef.current = false;
        // When HLS finishes seeking, the next timeupdate will calibrate the offset
      };
      const onPlay = () => {
        if (playbackLockedRef.current) {
          if (!video.paused) video.pause();
          setIsPlaying(false);
          setIsBuffering(false);
          return;
        }
        setIsPlaying(true);
        setIsEnded(false);
      };
      const onPause = () => { setIsPlaying(false); setIsBuffering(false); setIsSeeking(false); };
      const onEnded = () => { setIsPlaying(false); setIsEnded(true); onVideoEnded?.(); };
      const onEnterPiP = () => setIsPiPActive(true);
      const onLeavePiP = () => setIsPiPActive(false);
      const onWebKitPresentationMode = () => {
        const mode = (video as unknown as { webkitPresentationMode?: string }).webkitPresentationMode;
        setIsPiPActive(mode === "picture-in-picture");
        if (mode === "picture-in-picture") {
          setIsNativeVideoFullscreen(false);
          setIsPseudoFullscreen(false);
        } else if (mode === "fullscreen") {
          setIsNativeVideoFullscreen(true);
          setIsPseudoFullscreen(false);
          setIsNativeFullscreen(true);
        } else if (mode === "inline") {
          setIsNativeVideoFullscreen(false);
          setIsNativeFullscreen(Boolean(getNativeFullscreenElement(document)));
        }
      };

      const hasStandardPiP = typeof document !== 'undefined' && 'pictureInPictureEnabled' in document && Boolean(document.pictureInPictureEnabled);
      const hasWebKit = typeof (video as unknown as { webkitSupportsPresentationMode?: (m: string) => boolean }).webkitSupportsPresentationMode === 'function' &&
        (video as unknown as { webkitSupportsPresentationMode: (m: string) => boolean }).webkitSupportsPresentationMode('picture-in-picture');
      setIsPiPSupported(Boolean(hasStandardPiP || hasWebKit));

      video.addEventListener("loadedmetadata", onLoadedMetadata);
      video.addEventListener("timeupdate", onTimeUpdate);
      video.addEventListener("play", onPlay);
      video.addEventListener("pause", onPause);
      video.addEventListener("ended", onEnded);
      video.addEventListener("waiting", onWaiting);
      video.addEventListener("canplay", onCanPlay);
      video.addEventListener("seeking", onSeeking);
      video.addEventListener("seeked", onSeeked);
      video.addEventListener("enterpictureinpicture", onEnterPiP);
      video.addEventListener("leavepictureinpicture", onLeavePiP);
      video.addEventListener("webkitpresentationmodechanged", onWebKitPresentationMode);

      return () => {
        video.removeEventListener('error', reportNativeError);
        cancelled = true;
        video.removeEventListener("loadedmetadata", onLoadedMetadata);
        video.removeEventListener("timeupdate", onTimeUpdate);
        video.removeEventListener("play", onPlay);
        video.removeEventListener("pause", onPause);
        video.removeEventListener("ended", onEnded);
        video.removeEventListener("waiting", onWaiting);
        video.removeEventListener("canplay", onCanPlay);
        video.removeEventListener("seeking", onSeeking);
        video.removeEventListener("seeked", onSeeked);
        video.removeEventListener("enterpictureinpicture", onEnterPiP);
        video.removeEventListener("leavepictureinpicture", onLeavePiP);
        video.removeEventListener("webkitpresentationmodechanged", onWebKitPresentationMode);
        if (onLoadedMetadataForResume) {
          video.removeEventListener('loadedmetadata', onLoadedMetadataForResume);
        }
        // Clean up smooth playback timers
        if (bufferingDebounceRef.current) { clearTimeout(bufferingDebounceRef.current); bufferingDebounceRef.current = null; }
        if (qualityRecoveryTimer.current) { clearTimeout(qualityRecoveryTimer.current); qualityRecoveryTimer.current = null; }
        forcedQualityLevel.current = null;
        stallTimestamps.current = [];
        isFragLoadingRef.current = false;
        confirmedDeadFragAtRef.current = 0;
        gapSkipTimestampsRef.current = [];
        syncAudioTracksRef.current = null;
        if (hls) hls.destroy();
        hlsRef.current = null;
        setHlsSubTracks([]);
        if (preparedCleanup) preparedCleanup();
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [src, autoPlay, ref, cleanHlsInBrowser, qualityReloadNonce]);

    // ─── Load external WebVTT subtitles into same-origin Blob URLs ───
    useEffect(() => {
      if (!externalSubtitles || externalSubtitles.length === 0) {
        setResolvedSubtitles([]);
        setActiveSubIndex(0);
        return;
      }

      let cancelled = false;
      const createdBlobUrls: string[] = [];

      const fetchSubtitleText = async (track: ExternalSubtitleTrack): Promise<string | null> => {
        const candidates = [track.url, track.proxiedUrl].filter((u): u is string => Boolean(u));
        for (const candidateUrl of candidates) {
          try {
            const resp = await fetch(candidateUrl, { cache: 'force-cache' });
            if (!resp.ok) continue;
            const rawText = await resp.text();
            if (rawText && rawText.trim().length > 0) {
              return /^\s*WEBVTT/i.test(rawText) ? rawText : `WEBVTT\n\n${rawText}`;
            }
          } catch {
            // Try next URL candidate (e.g. backend proxy if CDN blocks direct CORS)
          }
        }
        return null;
      };

      (async () => {
        const loaded: Array<{ id: string; lang: string; label: string; blobUrl: string }> = [];
        for (let i = 0; i < externalSubtitles.length; i += 1) {
          const item = externalSubtitles[i];
          const vttText = await fetchSubtitleText(item);
          if (cancelled || !vttText) continue;
          const blobUrl = URL.createObjectURL(new Blob([vttText], { type: 'text/vtt;charset=utf-8' }));
          createdBlobUrls.push(blobUrl);
          loaded.push({
            id: item.id || `ext-sub-${i}`,
            lang: item.lang || 'vi',
            label: item.label || (item.lang?.toLowerCase().startsWith('vi') ? t('bilingualSubVi') : item.lang?.toUpperCase() || `Sub ${i + 1}`),
            blobUrl,
          });
        }

        if (cancelled) {
          for (const url of createdBlobUrls) URL.revokeObjectURL(url);
          return;
        }

        const viIndex = loaded.findIndex((s) => s.lang.toLowerCase().startsWith('vi'));
        setResolvedSubtitles(loaded);
        setActiveSubIndex(loaded.length > 0 ? (viIndex >= 0 ? viIndex : 0) : -1);
      })();

      return () => {
        cancelled = true;
        for (const url of createdBlobUrls) URL.revokeObjectURL(url);
      };
    }, [externalSubtitles, t]);

    // ─── Sync iOS native TextTrack cues for AVPlayer fullscreen/PiP ──
    useEffect(() => {
      const video = getVideo(ref, innerRef);
      if (!video) return;

      const applySync = (forceShowing = false) => {
        const existingTrack = nativeBilingualTrackRef.current;
        const tracksArray = Array.from(video.textTracks || []);
        const attached = Boolean(existingTrack && tracksArray.includes(existingTrack));

        if (!nativeBilingualCues) {
          if (existingTrack && attached) {
            existingTrack.mode = 'disabled';
          }
          lastSyncedNativeCuesRef.current = null;
          return;
        }

        if (!forceShowing && video.readyState < 1) {
          // Defer attaching TextTrack cues until media metadata is ready so initial HLS load stays unobstructed on iOS.
          return;
        }

        if (typeof VTTCue === 'undefined' || typeof video.addTextTrack !== 'function') {
          return;
        }

        let track = attached ? existingTrack : null;
        if (!track) {
          track = video.addTextTrack('subtitles', 'Song ngữ (EN/VI)', subMode === 'en' ? 'en' : 'vi');
          nativeBilingualTrackRef.current = track;
          lastSyncedNativeCuesRef.current = null;
        }

        const isNativeDisplayActive =
          forceShowing ||
          isNativeVideoFullscreen ||
          isPiPActive ||
          isVideoElementNativeFullscreen(video as unknown as WebKitVideoLike);

        const desiredMode: 'showing' | 'hidden' | 'disabled' =
          subMode === 'off' || nativeBilingualCues.length === 0
            ? 'disabled'
            : isNativeDisplayActive
              ? 'showing'
              : 'hidden';

        const syncCues = lastSyncedNativeCuesRef.current !== nativeBilingualCues;
        syncManagedNativeTextTrack({
          track: track as unknown as ManagedTextTrackLike<TextTrackCue>,
          cues: nativeBilingualCues,
          desiredMode,
          createCue: (start, end, text) => new VTTCue(start, end, text),
          syncCues,
        });
        lastSyncedNativeCuesRef.current = nativeBilingualCues;
      };

      syncNativeBilingualTrackRef.current = applySync;
      applySync(false);

      return () => {
        if (syncNativeBilingualTrackRef.current === applySync) {
          syncNativeBilingualTrackRef.current = null;
        }
      };
    }, [nativeBilingualCues, isNativeVideoFullscreen, isPiPActive, subMode, src, ref]);

    // ─── Sync HTML5 TextTracks / HLS subtitleTrack mode ──────────
    useEffect(() => {
      const video = getVideo(ref, innerRef);
      if (!video) return;

      const syncTextTracks = () => {
        if (disableNativeSubtitles) {
          const tracks = video.textTracks;
          for (let i = 0; i < tracks.length; i += 1) {
            const tr = tracks[i];
            if (tr === nativeBilingualTrackRef.current) continue;
            if (tr.mode !== 'disabled') {
              tr.mode = 'disabled';
            }
          }
          if (hlsRef.current) {
            hlsRef.current.subtitleDisplay = false;
            hlsRef.current.subtitleTrack = -1;
          }
          syncNativeBilingualTrackRef.current?.(false);
          return;
        }
        if (resolvedSubtitles.length > 0) {
          const tracks = video.textTracks;
          const targetSub = activeSubIndex >= 0 ? resolvedSubtitles[activeSubIndex] : null;
          for (let i = 0; i < tracks.length; i += 1) {
            const tr = tracks[i];
            if (tr.kind !== 'subtitles' && tr.kind !== 'captions') continue;
            const isActive = Boolean(
              targetSub && (tr.label === targetSub.label || i === activeSubIndex)
            );
            const desiredMode = isActive ? 'showing' : 'disabled';
            if (tr.mode !== desiredMode) {
              tr.mode = desiredMode;
            }
          }
        } else if (hlsRef.current && hlsSubTracks.length > 0) {
          hlsRef.current.subtitleDisplay = activeSubIndex >= 0;
          hlsRef.current.subtitleTrack = activeSubIndex >= 0 ? activeSubIndex : -1;
        }
      };

      applyExternalSubtitleModesRef.current = syncTextTracks;
      syncTextTracks();
      const rafId = requestAnimationFrame(syncTextTracks);
      video.textTracks?.addEventListener?.('addtrack', syncTextTracks);
      video.textTracks?.addEventListener?.('change', syncTextTracks);
      return () => {
        cancelAnimationFrame(rafId);
        video.textTracks?.removeEventListener?.('addtrack', syncTextTracks);
        video.textTracks?.removeEventListener?.('change', syncTextTracks);
        if (applyExternalSubtitleModesRef.current === syncTextTracks) {
          applyExternalSubtitleModesRef.current = null;
        }
      };
    }, [resolvedSubtitles, activeSubIndex, hlsSubTracks, src, ref, disableNativeSubtitles]);

    // ─── Resume: check saved props → show popup ────────────────────
    const handleResumeContinue = useCallback(() => {
      setResumePopup({ show: false, savedTime: 0 });
      setResumeSeekPending(true);
      setShowResumeSkip(false);
      setControlsReady(true);

      const video = getVideo(ref, innerRef);
      if (!video) { setResumeSeekPending(false); return; }

      let finished = false;
      let hasProgressedPastSeek = false;
      let seekApplied = false;
      let target = resumePopup.savedTime || lastResumeTargetRef.current;
      if (target > 0) {
        lastResumeTargetRef.current = target;
      }
      let playRetryTimer: NodeJS.Timeout | null = null;
      let lastObservedTime = -1;
      let stagnantRetries = 0;
      let nudgeAttempts = 0;
      let lastNudgedTarget: number | null = null;
      let timeAtResumeStart = 0;
      let hlsReloadAttempts = 0;
      let lastHlsReloadAt = 0;

      const clearPlayRetry = () => {
        if (playRetryTimer) {
          clearTimeout(playRetryTimer);
          playRetryTimer = null;
        }
      };

      const hasAdvancedPastResume = (rawTime: number) => {
        const baseline = lastNudgedTarget ?? target;
        return rawTime > baseline + 0.25;
      };

      const retryPlayAfterSeek = () => {
        clearPlayRetry();
        playRetryTimer = setTimeout(() => {
          if (finished || !seekApplied) return;
          const rawTime = video.currentTime || 0;
          if (hasAdvancedPastResume(rawTime) && !video.paused) {
            finish();
            return;
          }

          if (video.seeking) {
            // Do not abort downloads or re-seek while the browser is actively completing an existing seek.
            retryPlayAfterSeek();
            return;
          }

          if (Math.abs(rawTime - lastObservedTime) < 0.05) {
            stagnantRetries += 1;
          } else {
            lastObservedTime = rawTime;
            stagnantRetries = 0;
          }

          const loadPosition = rawTime > 0 ? rawTime : target;
          const now = Date.now();
          const hasSeekDrift = Math.abs(rawTime - target) > 5;
          const canReloadHls = Boolean(hlsRef.current) &&
            video.readyState >= 1 &&
            shouldTriggerResumeHlsReload({
              isFragmentActivelyLoading: isFragLoadingRef.current,
              hasSeekDrift,
              stagnantRetries,
              hlsReloadAttempts,
              maxAttempts: RESUME_HLS_RELOAD_MAX_ATTEMPTS,
              elapsedSinceLastReloadMs: now - lastHlsReloadAt,
              minIntervalMs: Math.max(RESUME_HLS_RELOAD_INTERVAL_MS, 6000),
            });

          if (canReloadHls) {
            hlsReloadAttempts += 1;
            lastHlsReloadAt = now;
            startHlsLoadAt(loadPosition);
          }

          if (stagnantRetries >= 5 && nudgeAttempts < 2 && video.readyState >= 2) {
            nudgeAttempts += 1;
            stagnantRetries = 0;
            const nudgedTarget = Math.min(
              Math.max(loadPosition + 0.05, target),
              (Number.isFinite(video.duration) && video.duration > 1) ? video.duration - 0.5 : loadPosition + 0.05
            );
            pendingSeekRef.current = nudgedTarget;
            lastNudgedTarget = nudgedTarget;
            video.currentTime = nudgedTarget;
          }

          video.play().catch(() => {});
          retryPlayAfterSeek();
        }, RESUME_PLAY_RETRY_INTERVAL_MS);
      };

      function clearAllResumeTimers(clearStuckTimer: boolean) {
        if (resumeTimeoutRef.current) { clearTimeout(resumeTimeoutRef.current); resumeTimeoutRef.current = null; }
        if (resumeSkipTimerRef.current) { clearTimeout(resumeSkipTimerRef.current); resumeSkipTimerRef.current = null; }
        if (resumeCheckIntervalRef.current) { clearInterval(resumeCheckIntervalRef.current); resumeCheckIntervalRef.current = null; }
        if (clearStuckTimer && resumeStuckTimerRef.current) {
          clearTimeout(resumeStuckTimerRef.current);
          resumeStuckTimerRef.current = null;
        }
      }

      function removeResumeListeners() {
        if (!video) return;
        video.removeEventListener('seeked', onSeeked);
        video.removeEventListener('playing', onPlaying);
        video.removeEventListener('timeupdate', onTimeUpdate);
        video.removeEventListener('canplay', onCanPlay);
        video.removeEventListener('loadeddata', onCanPlay);
        video.removeEventListener('loadedmetadata', handleMetaDataLoaded);
        video.removeEventListener('durationchange', handleMetaDataLoaded);
        video.removeEventListener('loadeddata', handleMetaDataLoaded);
      }

      function finish(opts?: { preserveStuckNoticeCheck?: boolean }) {
        if (!video) return;
        if (!opts?.preserveStuckNoticeCheck) {
          clearAllResumeTimers(true);
        }
        if (finished) return;
        finished = true;
        clearPlayRetry();
        clearAllResumeTimers(!opts?.preserveStuckNoticeCheck);
        if (!opts?.preserveStuckNoticeCheck) {
          removeResumeListeners();
        }
        setResumeSeekPending(false);
        setShowResumeSkip(false);
      }

      function finishIfPlaybackStarted() {
        if (!seekApplied || !video || video.paused) return;
        const rawTime = video.currentTime || 0;
        if (hasAdvancedPastResume(rawTime)) {
          hasProgressedPastSeek = true;
          removeResumeListeners();
          finish();
        }
      }

      function onSeeked() {
        if (finished || !seekApplied) return;
        video?.play().catch(() => {});
      }

      function onPlaying() {
        finishIfPlaybackStarted();
      }

      function onTimeUpdate() {
        finishIfPlaybackStarted();
      }

      function onCanPlay() {
        if (finished || !seekApplied) return;
        video?.play().catch(() => {});
      }

      function doSeek() {
        if (seekApplied || !video) return;

        video.removeEventListener('loadedmetadata', handleMetaDataLoaded);
        video.removeEventListener('durationchange', handleMetaDataLoaded);
        video.removeEventListener('loadeddata', handleMetaDataLoaded);
        if (resumeCheckIntervalRef.current) { clearInterval(resumeCheckIntervalRef.current); resumeCheckIntervalRef.current = null; }

        const dur = video.duration;
        target = resumePopup.savedTime || lastResumeTargetRef.current;
        if (target > 0) {
          lastResumeTargetRef.current = target;
        }
        if (dur && isFinite(dur) && dur > 0) {
          if (audio === 'bilingual' && savedDuration && savedWatchUrl &&
              !arePlaybackUrlsEqual(savedWatchUrl, watchUrl) &&
              Math.abs(dur - savedDuration) > Math.max(60, savedDuration * 0.03)) {
            video.currentTime = 0;
            finish();
            return;
          }
          if (resumePopup.savedTime >= dur * 0.98) {
            finish();
            return;
          }
          target = Math.min(resumePopup.savedTime, dur - 1);
          setDuration(dur);
        }
        seekApplied = true;
        pendingSeekRef.current = target;
        emitCurrentTime(target);
        timeAtResumeStart = target; // Ghi nhận mốc tua tới

        startHlsLoadAt(target);
        video.currentTime = target;
        video.play().catch(() => {});
        retryPlayAfterSeek();
      }

      function handleMetaDataLoaded() {
        doSeek();
      }

      video.addEventListener('seeked', onSeeked);
      video.addEventListener('playing', onPlaying);
      video.addEventListener('timeupdate', onTimeUpdate);
      video.addEventListener('canplay', onCanPlay);
      video.addEventListener('loadeddata', onCanPlay);

      // Show "skip" option after 5s
      resumeSkipTimerRef.current = setTimeout(() => setShowResumeSkip(true), RESUME_SKIP_DELAY_MS);
      // Hard timeout 15s — fail over / surface stuck feedback if no metadata loaded, otherwise keep stuck monitor alive
      resumeTimeoutRef.current = setTimeout(() => {
        if (video.readyState === 0) {
          finish();
          if (enableQualityMenuRef.current && hlsRef.current) {
            onErrorRef.current?.();
            hlsRef.current.destroy();
            hlsRef.current = null;
          } else {
            setResumeStuckNotice(true);
          }
          return;
        }
        finish({ preserveStuckNoticeCheck: true });
      }, RESUME_HARD_TIMEOUT_MS);

      // Fail-safe: nếu sau 25s vẫn kẹt không phát được thì hiển thị thông báo rõ ràng thay vì màn hình đen
      resumeStuckTimerRef.current = setTimeout(() => {
        removeResumeListeners();
        if (hasProgressedPastSeek) return;
        const timeNow = video.currentTime || 0;
        const isStuck = !seekApplied || video.paused || (timeNow - timeAtResumeStart) < 1.0;

        if (isStuck) {
          finish();
          if (enableQualityMenuRef.current && hlsRef.current && onErrorRef.current) {
            onErrorRef.current();
            hlsRef.current.destroy();
            hlsRef.current = null;
          } else {
            setResumeStuckNotice(true);
          }
        }
      }, RESUME_STUCK_NOTICE_DELAY_MS);

      if (video.readyState >= 1) {
        doSeek();
      } else {
        if (!hlsRef.current || (hlsRef.current.levels && hlsRef.current.levels.length > 0)) {
          startHlsLoadAt(resumePopup.savedTime);
        }
        video.play().catch(() => {});
        video.addEventListener('loadedmetadata', handleMetaDataLoaded);
        video.addEventListener('durationchange', handleMetaDataLoaded);
        video.addEventListener('loadeddata', handleMetaDataLoaded);

        resumeCheckIntervalRef.current = setInterval(() => {
          if (video.readyState >= 1) {
            doSeek();
          }
        }, 200);
      }
    }, [resumePopup.savedTime, ref, startHlsLoadAt, audio, savedDuration, savedWatchUrl, watchUrl, emitCurrentTime]);

    useEffect(() => {
      // If Recently Watched progress hasn't loaded yet, keep controls hidden and don't check resume
      if (hasLoadedSavedProgress === false) {
        setControlsReady(false);
        return;
      }

      if (hasCheckedResumeRef.current) return;

      // If video is already playing, skip resume check
      const video = getVideo(ref, innerRef);
      if (video && !video.paused) {
        hasCheckedResumeRef.current = true;
        setControlsReady(true);
        return;
      }

      let activeSavedTime = savedTime || 0;

      // Check if watch URL has changed (ignore volatile auth tokens and legacy bilingual virtual keys)
      if (audio !== 'bilingual' && savedWatchUrl && watchUrl) {
        const isLegacyBilingualMigration = savedWatchUrl.startsWith('bilingual:') && !watchUrl.startsWith('bilingual:');
        if (!isLegacyBilingualMigration && !arePlaybackUrlsEqual(savedWatchUrl, watchUrl)) {
          activeSavedTime = 0; // Reset progress — link phim đã thay đổi
        }
      }

      hasCheckedResumeRef.current = true;

      if (activeSavedTime > 10) {
        setControlsReady(false);
        setResumePopup({ show: true, savedTime: activeSavedTime });
      } else {
        setControlsReady(true);
      }
    }, [savedTime, savedWatchUrl, watchUrl, ref, hasLoadedSavedProgress, isAndroid, audio]);

    const handleResumeStartOver = useCallback(() => {
      setResumePopup({ show: false, savedTime: 0 });
      setControlsReady(true);
      setResumeSeekPending(false);
      setShowResumeSkip(false);
      if (resumeTimeoutRef.current) { clearTimeout(resumeTimeoutRef.current); resumeTimeoutRef.current = null; }
      if (resumeSkipTimerRef.current) { clearTimeout(resumeSkipTimerRef.current); resumeSkipTimerRef.current = null; }
      if (resumeCheckIntervalRef.current) { clearInterval(resumeCheckIntervalRef.current); resumeCheckIntervalRef.current = null; }
      if (resumeStuckTimerRef.current) { clearTimeout(resumeStuckTimerRef.current); resumeStuckTimerRef.current = null; }
      saveProgressAtStart();

      const video = getVideo(ref, innerRef);
      if (video) {
        playFromStart(video);
      }
    }, [playFromStart, ref, saveProgressAtStart]);

    const handleResumeSkip = useCallback(() => {
      setResumeSeekPending(false);
      setShowResumeSkip(false);
      if (resumeTimeoutRef.current) { clearTimeout(resumeTimeoutRef.current); resumeTimeoutRef.current = null; }
      if (resumeSkipTimerRef.current) { clearTimeout(resumeSkipTimerRef.current); resumeSkipTimerRef.current = null; }
      if (resumeCheckIntervalRef.current) { clearInterval(resumeCheckIntervalRef.current); resumeCheckIntervalRef.current = null; }
      if (resumeStuckTimerRef.current) { clearTimeout(resumeStuckTimerRef.current); resumeStuckTimerRef.current = null; }
      saveProgressAtStart();
      const video = getVideo(ref, innerRef);
      if (video) {
        playFromStart(video);
      }
    }, [playFromStart, ref, saveProgressAtStart]);

    // ─── Save progress (5 triggers: interval 10s, pause, seek single, seek debounce, pagehide) ──
    const lastSavedTimeRef = useRef(0);
    const videoProgressRef = useRef<{ currentTime: number; duration: number }>({ currentTime: 0, duration: 0 });
    const hasEverPlayedRef = useRef(false);
    const seekDebounceRef = useRef<NodeJS.Timeout | null>(null);

    useEffect(() => {
      if (!movieId || !server || !audio) return;
      const video = getVideo(ref, innerRef);
      if (!video) return;

      // When logged in, migrate matching guest localStorage progress to DB and remove only after server confirms
      if (userId) {
        const targetAudio = audio || 'vietsub';
        const includeLegacyFallback = targetAudio === 'vietsub';
        const candidateKeys = isTVShow
          ? (season && episode
              ? [
                  `tvshow-progress-${movieId}-${season}-${episode}-${targetAudio}`,
                  ...(includeLegacyFallback ? [`tvshow-progress-${movieId}-${season}-${episode}`] : []),
                ]
              : [])
          : [
              `movie-progress-${movieId}-${targetAudio}`,
              ...(includeLegacyFallback ? [`movie-progress-${movieId}`] : []),
            ];

        const matchedKey = candidateKeys.find((key) => Boolean(localStorage.getItem(key))) || null;
        const guestData = matchedKey ? localStorage.getItem(matchedKey) : null;
        if (matchedKey && guestData) {
          try {
            const pd = JSON.parse(guestData);
            if (typeof pd?.currentTime === 'number' && pd.currentTime > 10) {
              void api.post('/recently-watched', {
                contentId: String(movieId), isTVShow: !!isTVShow,
                season: isTVShow ? season : null, episode: isTVShow ? episode : null,
                server, audio, currentTime: pd.currentTime, duration: pd.duration || 0,
                title: pd.title || title || '', poster: pd.poster || poster || '',
                watchUrl: pd.watchUrl || '',
                subMode: pd.subMode,
                subStackOrder: pd.subStackOrder,
                subOffset: pd.subOffset,
                subViOffset: pd.subViOffset,
                subEnOffset: pd.subEnOffset,
                subViTrack: pd.subViTrack,
                subEnTrack: pd.subEnTrack,
                ...(pd.bilingualMeta ? { bilingualMeta: pd.bilingualMeta } : {}),
              })
                .then(() => {
                  try {
                    localStorage.removeItem(matchedKey);
                  } catch { /* ignore storage errors */ }
                })
                .catch(() => { /* preserve guest progress in localStorage on failure */ });
            }
          } catch { /* ignore parse errors */ }
        }
      }

      hasEverPlayedRef.current = false;
      const onPlayMark = () => { hasEverPlayedRef.current = true; };
      video.addEventListener('play', onPlayMark);
      // If video is already playing (e.g. userId changed mid-watch), mark immediately
      if (!video.paused) {
        hasEverPlayedRef.current = true;
      }

      // Track currentTime/duration continuously (including during seek)
      const onTimeUpdateTrack = () => {
        // Apply offset correction so saved progress uses presentation time
        const corrected = (video.currentTime || 0) - timeOffsetRef.current;
        videoProgressRef.current = { currentTime: corrected, duration: video.duration };
      };
      video.addEventListener('timeupdate', onTimeUpdateTrack);

      const buildPayload = (ct: number, dur: number) => {
        const subData = audio === 'bilingual'
        ? {
            ...subSettingsRef.current,
            ...(bilingualMetaRef.current ? { bilingualMeta: bilingualMetaRef.current } : {}),
          }
        : {};
        return {
          contentId: String(movieId), isTVShow: !!isTVShow,
          season: isTVShow ? season : null, episode: isTVShow ? episode : null,
          server, audio, currentTime: ct, duration: dur,
          title: title || '', poster: poster || '',
          watchUrl: saveUrlRef.current || '',
          ...subData,
        };
      };

      const saveToLocalStorage = (ct: number, dur: number) => {
        const targetAudio = audio || 'vietsub';
        const key = isTVShow && season && episode
          ? `tvshow-progress-${movieId}-${season}-${episode}-${targetAudio}`
          : `movie-progress-${movieId}-${targetAudio}`;
        const subData = audio === 'bilingual'
        ? {
            ...subSettingsRef.current,
            ...(bilingualMetaRef.current ? { bilingualMeta: bilingualMetaRef.current } : {}),
          }
        : {};
        localStorage.setItem(key, JSON.stringify({
          currentTime: ct, duration: dur, title: title || '', poster: poster || '',
          server: server || '', audio: audio || targetAudio,
          watchUrl: saveUrlRef.current || '',
          lastWatched: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
          ...(isTVShow && season && episode ? { season, episode } : {}),
          ...subData,
        }));
      };

      // ── Core save function ──
      // skipDedup: bypass the 5s dedup check (used for seek saves where position matters)
      const save = (useBeacon = false, skipDedup = false) => {
        if (!hasEverPlayedRef.current) return;
        const { currentTime: ct, duration: dur } = videoProgressRef.current;
        if (ct > 0 && dur > 0) {
          const clampedCt = Math.min(ct, dur);
          if (!skipDedup && Math.abs(clampedCt - lastSavedTimeRef.current) < 5) return;
          lastSavedTimeRef.current = clampedCt;
          if (userId) {
            const subData = audio === 'bilingual' ? subSettingsRef.current : {};
            // Update Zustand cache so Home/RecentlyWatched pages reflect latest progress
            useRecentlyWatchedStore.getState().upsertItem({
              id: String(movieId), server: server || '', audio: audio || '',
              currentTime: clampedCt, duration: dur,
              title: title || '', poster: poster || '',
              isTVShow: !!isTVShow, season, episode,
              ...subData,
            });
            if (useBeacon) {
              // Use fetch with keepalive instead of sendBeacon (sendBeacon can't send auth headers)
              let fetchBaseURL = process.env.NEXT_PUBLIC_API_URL || '';
              if (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
                fetchBaseURL = 'http://localhost:3001/api';
              }
              const token = useAuthStore.getState().token;
              fetch(`${fetchBaseURL}/recently-watched`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...(token ? { 'Authorization': `Bearer ${token}` } : {}) },
                body: JSON.stringify(buildPayload(clampedCt, dur)),
                keepalive: true,
                credentials: 'include',
              }).catch(() => { });
            } else {
              api.post('/recently-watched', buildPayload(clampedCt, dur)).catch(() => { });
            }
          } else { saveToLocalStorage(clampedCt, dur); }
        }
      };

      // ── 1) Interval 10s — save while playing ──
      const intervalId = setInterval(() => {
        if (!hasEverPlayedRef.current) return;
        if (video.paused || video.ended) return;
        save();
      }, 10_000);

      // ── 2) Pause — save immediately ──
      const onPauseSave = () => save();
      video.addEventListener('pause', onPauseSave);

      // ── 3+4) Seek — single seek → API ngay, continuous scrub → debounce 0.5s → API ──
      const onSeekedSave = () => {
        if (!hasEverPlayedRef.current) return;

        // Clear any pending debounce
        if (seekDebounceRef.current) clearTimeout(seekDebounceRef.current);

        // Wait 500ms — if no more seeks come in, save
        seekDebounceRef.current = setTimeout(() => {
          // Update progress to latest corrected position after seek settled
          const corrected = (video.currentTime || 0) - timeOffsetRef.current;
          videoProgressRef.current = { currentTime: corrected, duration: video.duration };
          save(false, true); // skipDedup since seek position matters
          seekDebounceRef.current = null;
        }, 500);
      };
      video.addEventListener('seeked', onSeekedSave);

      // ── 5) Đóng tab — sendBeacon (no pause needed, just read currentTime) ──
      const onPageHide = () => {
        // Grab latest corrected position right now
        const corrected = (video.currentTime || 0) - timeOffsetRef.current;
        videoProgressRef.current = { currentTime: corrected, duration: video.duration };
        save(true, true);
      };
      window.addEventListener('pagehide', onPageHide);

      return () => {
        clearInterval(intervalId);
        if (seekDebounceRef.current) clearTimeout(seekDebounceRef.current);
        // HLS may already be detached when navigating away. Keep the last valid position.
        if (Number.isFinite(video.duration) && video.currentTime > 0) onTimeUpdateTrack();
        save(true, true);
        video.removeEventListener('play', onPlayMark);
        video.removeEventListener('timeupdate', onTimeUpdateTrack);
        video.removeEventListener('pause', onPauseSave);
        video.removeEventListener('seeked', onSeekedSave);
        window.removeEventListener('pagehide', onPageHide);
      };
    }, [movieId, server, audio, ref, title, poster, season, episode, isTVShow, userId, watchUrl]);

    // ─── Handlers ───────────────────────────────────────────
    const togglePlay = useCallback(() => {
      if (playbackLockedRef.current || isPlayActionBlockedRef.current) {
        const lockedVideo = getVideo(ref, innerRef);
        if (playbackLockedRef.current && lockedVideo && !lockedVideo.paused) {
          lockedVideo.pause();
        }
        return;
      }
      const v = getVideo(ref, innerRef);
      if (!v) return;
      if (v.paused) v.play().catch(() => { }); else v.pause();
    }, [ref]);

    const handleReplay = useCallback(() => {
      if (playbackLockedRef.current || isPlayActionBlockedRef.current) return;
      const v = getVideo(ref, innerRef);
      if (!v) return;
      pendingSeekRef.current = 0;
      v.currentTime = 0; setIsEnded(false); v.play().catch(() => { });
    }, [ref]);

    const changeSpeed = useCallback((s: AvailableSpeed) => {
      if (playbackLockedRef.current || viewerMode) return;
      const v = getVideo(ref, innerRef);
      if (!v) return;
      v.playbackRate = s; setSpeed(s); setShowSettings(false);
    }, [ref, viewerMode]);

    const changeQuality = useCallback((level: number) => {
      const hls = hlsRef.current;
      if (!hls) return;

      if (enableQualityMenuRef.current) {
        const autoFamily = activeLevelFamiliesRef.current[minQualityLevelRef.current] || 'avc';
        const targetFamily = level === -1
          ? autoFamily
          : (activeLevelFamiliesRef.current[level] || autoFamily);
        const currentFamily = activeQualityFamilyRef.current || autoFamily;

        if (targetFamily !== currentFamily) {
          const video = getVideo(ref, innerRef);
          const curTime = video
            ? Math.max((video.currentTime || 0) - timeOffsetRef.current, videoProgressRef.current.currentTime || 0)
            : videoProgressRef.current.currentTime;
          const wasPlaying = Boolean(video && !video.paused && !video.ended);
          qualitySwitchResumeRef.current = {
            time: Math.max(0, curTime),
            wasPlaying,
          };
          requestedQualityOnReloadRef.current = level;
          setShowSettings(false);
          setQualityReloadNonce((n) => n + 1);
          return;
        }

        if (level === -1) {
          if (lockedSingleLevelRef.current !== null) {
            hls.autoLevelCapping = -1;
            hls.currentLevel = lockedSingleLevelRef.current;
            setCurrentQuality(-1);
            setShowSettings(false);
            return;
          }
          hls.autoLevelCapping = computeSizeAwareAutoCap(
            hls.levels || [],
            innerContainerRef.current,
            minQualityLevelRef.current,
            activeAutoCapLevelRef.current
          );
        }
      } else if (level === -1) {
        hls.autoLevelCapping = computeSizeAwareAutoCap(
          hls.levels || [],
          innerContainerRef.current,
          0,
          null
        );
      }

      hls.currentLevel = level;
      setCurrentQuality(level);
      setShowSettings(false);
    }, [ref]);

    const requestPiP = useCallback(async () => {
      const v = getVideo(ref, innerRef);
      if (!v) return;
      const ve = v as HTMLVideoElement & {
        disablePictureInPicture?: boolean;
        requestPictureInPicture?: () => Promise<PictureInPictureWindow>;
        webkitSetPresentationMode?: (mode: string) => void;
        webkitPresentationMode?: string;
      };

      try {
        if (typeof document !== 'undefined' && document.pictureInPictureElement) {
          await document.exitPictureInPicture();
          return;
        }
        if (playbackLockedRef.current) {
          if (ve.webkitSetPresentationMode && ve.webkitPresentationMode === 'picture-in-picture') {
            ve.webkitSetPresentationMode('inline');
          }
          return;
        }
        if (typeof document !== 'undefined' && document.pictureInPictureEnabled && !ve.disablePictureInPicture && ve.requestPictureInPicture) {
          await ve.requestPictureInPicture();
        } else if (ve.webkitSetPresentationMode) {
          const mode = ve.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture';
          if (mode === 'picture-in-picture') {
            syncNativeBilingualTrackRef.current?.(true);
          }
          ve.webkitSetPresentationMode(mode);
        }
      } catch (err) {
        console.warn('PiP toggle failed:', err);
      }
    }, [ref]);

    const toggleFullscreen = useCallback(() => {
      const container = fullscreenTarget?.current || innerContainerRef.current;
      if (!container) return;

      if (pseudoFallbackTimerRef.current) {
        clearTimeout(pseudoFallbackTimerRef.current);
        pseudoFallbackTimerRef.current = null;
      }

      const video = getVideo(ref, innerRef) as WebKitVideoLike | null;

      if (isPseudoFullscreen) {
        setIsPseudoFullscreen(false);
        return;
      }

      if (exitNativeFullscreen(document, video)) {
        return;
      }

      const activateFallback = () => {
        if (pseudoFallbackTimerRef.current) {
          clearTimeout(pseudoFallbackTimerRef.current);
          pseudoFallbackTimerRef.current = null;
        }
        const isIos = typeof navigator !== 'undefined' && isAppleTouchDevice(navigator);
        if (isIos) {
          // Approach B on iOS: use native AVPlayer fullscreen and expose merged EN/VI VTTCue track.
          syncNativeBilingualTrackRef.current?.(true);
          if (enterNativeVideoFullscreen(video)) {
            return;
          }
        }
        if (preferPseudoFullscreen) {
          setIsPseudoFullscreen(true);
        } else {
          enterNativeVideoFullscreen(video);
        }
      };

      const attempt = requestContainerFullscreenWithFallback(container, document, activateFallback);
      if (attempt === 'sync') {
        // Legacy Safari may expose webkitRequestFullscreen without returning a Promise and silently ignore it.
        pseudoFallbackTimerRef.current = setTimeout(() => {
          pseudoFallbackTimerRef.current = null;
          if (!isAnyNativeFullscreen(document, getVideo(ref, innerRef) as WebKitVideoLike | null)) {
            activateFallback();
          }
        }, 200);
      }
    }, [ref, fullscreenTarget, isPseudoFullscreen, preferPseudoFullscreen]);

    const toggleMute = useCallback(() => {
      const v = getVideo(ref, innerRef);
      if (!v) return;
      v.muted = !v.muted;
      setIsMuted(v.muted);
      if (v.muted) { setVolume(0); }
      else { const saved = parseFloat(localStorage.getItem('player-volume') || '1'); v.volume = saved > 0 ? saved : 1; setVolume(v.volume); }
    }, [ref]);

    const changeVolume = useCallback((newVol: number) => {
      const v = getVideo(ref, innerRef);
      if (!v) return;
      const clamped = Math.max(0, Math.min(1, newVol));
      v.volume = clamped; v.muted = clamped === 0;
      setVolume(clamped); setIsMuted(clamped === 0);
      if (clamped > 0) localStorage.setItem('player-volume', String(clamped));
    }, [ref]);

    const toggleSettings = useCallback(() => {
      setShowSettings((prev) => {
        if (!prev) setShowSubMenu(false);
        return !prev;
      });
    }, []);

    // ─── Keyboard shortcuts ─────────────────────────────────
    useEffect(() => {
      const handler = (e: KeyboardEvent) => {
        if (!innerContainerRef.current) return;
        const target = e.target as HTMLElement | null;
        const action = resolvePlayerKeyboardAction({
          key: e.key,
          code: e.code,
          targetTagName: target?.tagName,
          isContentEditable: target?.isContentEditable,
          playbackLocked: Boolean(playbackLocked),
          effectiveViewerMode,
          isPlayActionBlocked,
          controlsReady,
          resumeSeekPending,
          showUpdatePopup,
          hasEndOverlay,
        });

        if (action === 'ignore') return;
        if (action === 'block') {
          e.preventDefault();
          e.stopPropagation();
          if (playbackLockedRef.current) {
            const v = getVideo(ref, innerRef);
            if (v && !v.paused) v.pause();
          }
          return;
        }

        switch (action) {
          case 'toggle_play':
            e.preventDefault();
            togglePlay();
            break;
          case 'seek_forward': {
            const v = getVideo(ref, innerRef);
            if (v) {
              v.currentTime = Math.min(v.currentTime + 10, v.duration || v.currentTime + 10);
              emitCurrentTime(Math.min((v.currentTime || 0) - timeOffsetRef.current, duration || Infinity));
            }
            break;
          }
          case 'seek_back': {
            const v = getVideo(ref, innerRef);
            if (v) {
              v.currentTime = Math.max(v.currentTime - 10, 0);
              emitCurrentTime(Math.max((v.currentTime || 0) - timeOffsetRef.current, 0));
            }
            break;
          }
          case 'fullscreen':
            toggleFullscreen();
            break;
          case 'mute':
            toggleMute();
            break;
          case 'escape':
            if (showSettings) setShowSettings(false);
            else if (showSubMenu) setShowSubMenu(false);
            else if (isPseudoFullscreen) setIsPseudoFullscreen(false);
            break;
        }
      };
      window.addEventListener("keydown", handler);
      return () => window.removeEventListener("keydown", handler);
    }, [togglePlay, toggleFullscreen, toggleMute, ref, playbackLocked, effectiveViewerMode, isPlayActionBlocked, controlsReady, resumeSeekPending, duration, hasEndOverlay, showUpdatePopup, emitCurrentTime, isPseudoFullscreen, showSettings, showSubMenu]);

    const updateSeekPreview = useCallback((time: number, force = false) => {
      seekPositionRef.current = time;
      const now = performance.now();
      if (force || now - lastSeekUiUpdateRef.current >= SEEK_UI_UPDATE_INTERVAL_MS) {
        lastSeekUiUpdateRef.current = now;
        emitCurrentTime(time);
      }
    }, [emitCurrentTime]);

    const beginUserSeek = useCallback(() => {
      if (playbackLockedRef.current || viewerMode) return;
      userSeekingRef.current = true;
    }, [viewerMode]);

    const finishUserSeek = useCallback(() => {
      if (playbackLockedRef.current || viewerMode) {
        userSeekingRef.current = false;
        return;
      }
      const v = getVideo(ref, innerRef);
      if (v && duration > 0) {
        pendingSeekRef.current = seekPositionRef.current;
        v.currentTime = seekPositionRef.current;
        updateSeekPreview(seekPositionRef.current, true);
      }
      userSeekingRef.current = false;
    }, [duration, ref, updateSeekPreview, viewerMode]);

    const hasExternalQualities = useMemo(
      () =>
        Boolean(
          enableQualityMenu &&
          externalQualityOptions &&
          externalQualityOptions.filter((q) => q.index !== -1).length >= 2
        ),
      [enableQualityMenu, externalQualityOptions]
    );

    const handleSettingsSpeedChange = useCallback(
      (val: number) => changeSpeed(val as AvailableSpeed),
      [changeSpeed]
    );

    const handleSettingsQualityChange = useCallback(
      (level: number) => {
        if (hasExternalQualities) {
          onExternalQualityChange?.(level);
          setShowSettings(false);
        } else {
          changeQuality(level);
        }
      },
      [hasExternalQualities, onExternalQualityChange, changeQuality]
    );

    // ─── Seek helper (guard duration) ───────────────────────
    const seekTo = useCallback((pct: number) => {
      if (playbackLockedRef.current || viewerMode) return;
      if (!duration || !isFinite(duration) || duration === 0) return;
      const v = getVideo(ref, innerRef);
      if (!v) return;
      const time = pct * duration;
      pendingSeekRef.current = time; // Calibrate offset after seek
      userSeekingRef.current = true;
      v.currentTime = time;
      updateSeekPreview(time, true);
    }, [duration, ref, updateSeekPreview, viewerMode]);

    // ─── Track whether controls were visible when pointer went down ──
    const controlsVisibleOnPointerDownRef = useRef(false);

    // Capture controls visibility at pointerdown (before handleUserInteraction shows them)
    const handlePointerDown = useCallback(() => {
      controlsVisibleOnPointerDownRef.current = showControls;
    }, [showControls]);

    // ─── Double-click fullscreen toggle ─────────────────────
    const handleVideoAreaClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement;
      if (target.closest('button') || target.closest('input') || target.closest('[data-no-toggle]') || target.closest('[data-controls-bar]')) return;
      if (effectiveViewerMode) return;
      if (!controlsReady || resumeSeekPending) return;
      if (hasEndOverlay) return;
      // If edge-hold was just active, skip this click
      if (edgeHoldActiveRef.current) { edgeHoldActiveRef.current = false; return; }

      // If controls were hidden when pointer went down, only show controls — don't toggle play/pause
      if (!controlsVisibleOnPointerDownRef.current) return;

      const now = Date.now();
      const timeSinceLastClick = now - lastClickTimeRef.current;
      lastClickTimeRef.current = now;

      if (timeSinceLastClick < 300) {
        // Double-click detected → toggle fullscreen
        if (clickTimerRef.current) { clearTimeout(clickTimerRef.current); clickTimerRef.current = null; }
        toggleFullscreen();
      } else {
        // Single-click → delay to check if double-click follows
        if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
        clickTimerRef.current = setTimeout(() => {
          togglePlay();
          clickTimerRef.current = null;
        }, 300);
      }
    }, [effectiveViewerMode, controlsReady, resumeSeekPending, hasEndOverlay, toggleFullscreen, togglePlay]);

    // ─── Edge hold 2x speed ─────────────────────────────────
    const handleEdgeHoldStart = useCallback((clientX: number, containerRect: DOMRect) => {
      if (effectiveViewerMode || !controlsReady || resumeSeekPending || hasEndOverlay) return;
      const relativeX = (clientX - containerRect.left) / containerRect.width;
      const side: 'left' | 'right' | null = relativeX <= 0.2 ? 'left' : relativeX >= 0.8 ? 'right' : null;
      if (!side) return;

      if (edgeHoldTimerRef.current) clearTimeout(edgeHoldTimerRef.current);
      edgeHoldTimerRef.current = setTimeout(() => {
        if (playbackLockedRef.current || effectiveViewerMode) return;
        const v = getVideo(ref, innerRef);
        if (!v) return;
        edgeHoldActiveRef.current = true;
        savedSpeedRef.current = v.playbackRate;
        v.playbackRate = 2;
        setIsEdgeHolding(side);
        // If paused, play temporarily for the fast-forward/rewind effect
        if (v.paused) v.play().catch(() => {});
      }, 500);
    }, [effectiveViewerMode, controlsReady, resumeSeekPending, hasEndOverlay, ref]);

    const handleEdgeHoldEnd = useCallback(() => {
      if (edgeHoldTimerRef.current) { clearTimeout(edgeHoldTimerRef.current); edgeHoldTimerRef.current = null; }
      if (!edgeHoldActiveRef.current) return;
      const v = getVideo(ref, innerRef);
      if (v) v.playbackRate = savedSpeedRef.current;
      setIsEdgeHolding(null);
      // Keep edgeHoldActiveRef.current = true briefly so the upcoming click event is skipped
      setTimeout(() => { edgeHoldActiveRef.current = false; }, 50);
    }, [ref]);

    // Cleanup edge hold timer on unmount
    useEffect(() => {
      return () => {
        if (edgeHoldTimerRef.current) clearTimeout(edgeHoldTimerRef.current);
        if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
      };
    }, []);

    // Ironclad DOM/PiP/MediaSession lock when host is absent or room closed
    useEffect(() => {
      const video = getVideo(ref, innerRef) as (HTMLVideoElement & {
        disablePictureInPicture?: boolean;
        webkitPresentationMode?: string;
        webkitSetPresentationMode?: (mode: string) => void;
        webkitDisplayingFullscreen?: boolean;
        webkitExitFullscreen?: () => void;
      }) | null;

      if (!playbackLocked) {
        if (video) {
          video.disablePictureInPicture = false;
        }
        return;
      }

      if (clickTimerRef.current) {
        clearTimeout(clickTimerRef.current);
        clickTimerRef.current = null;
      }
      handleEdgeHoldEnd();
      setIsPlaying(false);
      setIsBuffering(false);
      setIsSeeking(false);

      if (video) {
        if (!video.paused) video.pause();
        video.disablePictureInPicture = true;

        if (typeof document !== 'undefined' && document.pictureInPictureElement === video) {
          document.exitPictureInPicture().catch(() => {});
        }
        if (video.webkitPresentationMode === 'picture-in-picture' && video.webkitSetPresentationMode) {
          try {
            video.webkitSetPresentationMode('inline');
          } catch {}
        }
        if (video.webkitDisplayingFullscreen && video.webkitExitFullscreen) {
          try {
            video.webkitExitFullscreen();
          } catch {}
        }
      }

      const enforceLockPause = () => {
        if (!playbackLockedRef.current || !video) return;
        if (!video.paused) video.pause();
        setIsPlaying(false);
        setIsBuffering(false);
      };

      if (video) {
        video.addEventListener('play', enforceLockPause, true);
        video.addEventListener('playing', enforceLockPause, true);
      }

      const blockedMediaActions: MediaSessionAction[] = ['play', 'pause', 'seekbackward', 'seekforward', 'seekto'];
      const hasMediaSession = typeof navigator !== 'undefined' && 'mediaSession' in navigator;
      if (hasMediaSession) {
        try {
          navigator.mediaSession.playbackState = 'paused';
          for (const action of blockedMediaActions) {
            navigator.mediaSession.setActionHandler(action, () => {
              if (playbackLockedRef.current && video && !video.paused) {
                video.pause();
              }
            });
          }
        } catch {}
      }

      return () => {
        if (video) {
          video.removeEventListener('play', enforceLockPause, true);
          video.removeEventListener('playing', enforceLockPause, true);
          video.disablePictureInPicture = false;
        }
        if (hasMediaSession) {
          try {
            for (const action of blockedMediaActions) {
              navigator.mediaSession.setActionHandler(action, null);
            }
          } catch {}
        }
      };
    }, [playbackLocked, ref, src, handleEdgeHoldEnd]);

    const hasBilingualSubModeToggle = Boolean(bilingualSubtitleSettings?.onSubModeChange);
    const activeBilingualSubMode: BilingualSubDisplayMode = bilingualSubtitleSettings?.subMode ?? subMode ?? 'both';
    const hasSubMenuOptions = hasBilingualSubModeToggle || resolvedSubtitles.length > 0 || hlsSubTracks.length > 0;
    const isSubActive = hasBilingualSubModeToggle ? activeBilingualSubMode !== 'off' : activeSubIndex >= 0;

    // ─── Render ─────────────────────────────────────────────
    return (
      <div
        ref={innerContainerRef}
        className={`${
          isPseudoFullscreen
            ? 'player-pseudo-fullscreen'
            : 'relative w-full h-full'
        } bg-black overflow-hidden select-none ${showControls ? 'cursor-default' : 'cursor-none'}`}
        style={PLAYER_ANTI_COPY_STYLE}
        onMouseDown={handlePointerDown}
        onMouseMove={handleUserInteraction}
        onTouchStart={() => { handlePointerDown(); handleUserInteraction(); }}
        onContextMenu={(e) => e.preventDefault()}
        onCopy={(e) => e.preventDefault()}
        onCut={(e) => e.preventDefault()}
        onSelect={(e) => e.preventDefault()}
        onDragStart={(e) => e.preventDefault()}
        onClick={handleVideoAreaClick}
        onMouseLeave={() => {
          handleMouseLeave();
          handleEdgeHoldEnd();
        }}
      >
        <video
          ref={setVideoElementRef}
          className="w-full h-full object-contain select-none"
          poster={poster}
          playsInline
          preload="auto"
          controls={false}
          controlsList="nodownload noplaybackrate noremoteplayback"
          disablePictureInPicture={Boolean(playbackLocked)}
          disableRemotePlayback
          draggable={false}
          onContextMenu={(e) => e.preventDefault()}
          onSelect={(e) => e.preventDefault()}
          onDragStart={(e) => e.preventDefault()}
          style={{ ...PLAYER_ANTI_COPY_STYLE, WebkitAppearance: 'none', WebkitOverflowScrolling: 'touch', objectFit: 'contain', backgroundColor: '#000' }}
        >
          {resolvedSubtitles.map((sub, idx) => (
            <track
              key={sub.id}
              kind="subtitles"
              src={sub.blobUrl}
              srcLang={sub.lang}
              label={sub.label}
              default={idx === activeSubIndex}
            />
          ))}
        </video>

        {subtitleOverlay && !isNativeVideoFullscreen ? (
          <div
            className="pointer-events-none absolute inset-x-0 z-[8] flex justify-center px-4 sm:px-8"
            style={{
              bottom: bilingualSubtitleSettings?.position === 'top'
                ? undefined
                : isPseudoFullscreen
                  ? `calc(${bilingualSubtitleSettings?.position === 'raised' ? '6.75rem' : '4.25rem'} + env(safe-area-inset-bottom, 0px))`
                  : bilingualSubtitleSettings?.position === 'raised'
                    ? '6.75rem'
                    : '4.25rem',
              top: bilingualSubtitleSettings?.position === 'top'
                ? isPseudoFullscreen
                  ? 'calc(4.25rem + env(safe-area-inset-top, 0px))'
                  : '4.25rem'
                : undefined,
              left: 0,
              right: 0,
            }}
          >
            {subtitleOverlay}
          </div>
        ) : null}

        {/* Edge-hold 2x speed zones — invisible, left/right 20% of player */}
        {!effectiveViewerMode && controlsReady && !resumeSeekPending && !hasEndOverlay && (
          <>
            {/* Left edge zone */}
            <div
              className="absolute top-0 left-0 w-[20%] h-[calc(100%-56px)] z-[5]"
              onMouseDown={(e) => {
                if (e.button !== 0) return;
                const rect = innerContainerRef.current?.getBoundingClientRect();
                if (rect) handleEdgeHoldStart(e.clientX, rect);
              }}
              onMouseUp={handleEdgeHoldEnd}
              onTouchStart={(e) => {
                const touch = e.touches[0];
                const rect = innerContainerRef.current?.getBoundingClientRect();
                if (rect) handleEdgeHoldStart(touch.clientX, rect);
              }}
              onTouchEnd={handleEdgeHoldEnd}
              onTouchCancel={handleEdgeHoldEnd}
            />
            {/* Right edge zone */}
            <div
              className="absolute top-0 right-0 w-[20%] h-[calc(100%-56px)] z-[5]"
              onMouseDown={(e) => {
                if (e.button !== 0) return;
                const rect = innerContainerRef.current?.getBoundingClientRect();
                if (rect) handleEdgeHoldStart(e.clientX, rect);
              }}
              onMouseUp={handleEdgeHoldEnd}
              onTouchStart={(e) => {
                const touch = e.touches[0];
                const rect = innerContainerRef.current?.getBoundingClientRect();
                if (rect) handleEdgeHoldStart(touch.clientX, rect);
              }}
              onTouchEnd={handleEdgeHoldEnd}
              onTouchCancel={handleEdgeHoldEnd}
            />
          </>
        )}

        {/* 2x Speed Indicator */}
        {isEdgeHolding && (
          <div className="absolute inset-0 pointer-events-none z-[6] flex items-center justify-center animate-fade-in">
            <div className={`flex items-center gap-2 px-4 py-2 rounded-full bg-black/60 backdrop-blur-sm border border-white/10 shadow-lg transition-all duration-200 ${isEdgeHolding === 'left' ? 'mr-auto ml-8' : 'ml-auto mr-8'}`}>
              {isEdgeHolding === 'left' && (
                <svg className="w-4 h-4 text-yellow-400 rotate-180" fill="currentColor" viewBox="0 0 24 24"><path d="M4 18l8.5-6L4 6v12zm9-12v12l8.5-6L13 6z"/></svg>
              )}
              <span className="text-yellow-400 font-bold text-sm tabular-nums">2x</span>
              {isEdgeHolding === 'right' && (
                <svg className="w-4 h-4 text-yellow-400" fill="currentColor" viewBox="0 0 24 24"><path d="M4 18l8.5-6L4 6v12zm9-12v12l8.5-6L13 6z"/></svg>
              )}
            </div>
          </div>
        )}
        {src && controlsReady && isStreamingRoom && (
          <div className={`absolute top-3 right-3 sm:top-4 sm:right-4 z-[8] flex items-center gap-2 transition-all duration-500 ease-in-out ${showControls ? 'translate-y-0 opacity-100' : '-translate-y-full opacity-0'}`}>
            {isTVShow && isFullscreen && (
              <button
                onClick={(e) => { e.stopPropagation(); onTogglePlaylist?.(); }}
                className={`relative flex items-center gap-1.5 px-3 py-2 sm:px-4 sm:py-2.5 rounded-lg text-xs sm:text-sm font-semibold transition-all duration-200 shadow-lg hover:scale-105 ${
                  showPlaylist
                    ? 'bg-blue-600 hover:bg-blue-500 text-white hover:shadow-blue-500/50'
                    : 'bg-gradient-to-r from-blue-500 to-indigo-500 hover:from-blue-400 hover:to-indigo-400 text-white hover:shadow-blue-500/50'
                }`}
                aria-label="Toggle Episode List" title="Toggle Episode List"
              >
                <svg className="w-4 h-4 sm:w-5 sm:h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 10h16M4 14h16M4 18h16" />
                </svg>
                <span className="hidden sm:inline">Episodes</span>
              </button>
            )}

            <button
              onClick={(e) => { e.stopPropagation(); onToggleChat?.(); }}
              className="relative flex items-center gap-2 px-3 py-2 sm:px-4 sm:py-2.5 rounded-lg bg-gradient-to-r from-yellow-500 to-amber-500 hover:from-yellow-400 hover:to-amber-400 text-black text-xs sm:text-sm font-semibold transition-all duration-200 shadow-lg hover:shadow-yellow-500/50 hover:scale-105"
              aria-label="Toggle Chat" title="Toggle Chat"
            >
              <svg className="w-4 h-4 sm:w-5 sm:h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
              </svg>
              <span className="hidden sm:inline">Chat</span>
              {chatUnreadCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] flex items-center justify-center px-1 text-[10px] font-bold bg-gradient-to-r from-red-600 to-rose-600 text-white rounded-full shadow-md shadow-red-900/40 animate-pulse">
                  {chatUnreadCount > 99 ? '99+' : chatUnreadCount}
                </span>
              )}
            </button>
          </div>
        )}

        {/* Loading */}
        {isLoading && controlsReady && !resumeSeekPending && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="pointer-events-auto flex items-center justify-center w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-black/50 text-white">
              <svg
                className="animate-spin h-8 w-8 sm:h-10 sm:w-10 text-white"
                viewBox="0 0 24 24"
                fill="none"
                style={{ willChange: 'transform', transform: 'translateZ(0)' }}
              >
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
              </svg>
            </div>
          </div>
        )}

        {/* Resume Popup */}
        {resumePopup.show && (
          <div className="absolute inset-0 flex items-center justify-center z-20 bg-black/70 p-2 sm:p-4" data-no-toggle>
            <div className="w-full max-w-[300px] sm:max-w-[400px] bg-gray-900/95 border border-gray-700 rounded-xl sm:rounded-2xl px-4 py-3.5 sm:px-6 sm:py-5 flex flex-col items-center gap-2.5 sm:gap-4 shadow-2xl max-h-full overflow-y-auto backdrop-blur-sm">
              <h3 className="text-white text-xs sm:text-lg font-bold tracking-wide">{t('notification')}</h3>
              <p className="text-gray-300 text-xs sm:text-base text-center leading-snug">
                {t('stoppedAt')}{' '}
                <span className="inline-block bg-gray-800 border border-gray-600 text-yellow-400 font-mono font-bold px-2 py-0.5 sm:px-2.5 rounded text-xs sm:text-base">
                  {Math.floor(resumePopup.savedTime / 60)} {t('minutes')} {Math.floor(resumePopup.savedTime % 60)} {t('seconds')}
                </span>
              </p>
              <div className="grid grid-cols-2 gap-2 sm:gap-3 w-full mt-0.5 sm:mt-1">
                <button onClick={handleResumeContinue} className="w-full px-3 py-2 sm:px-4 sm:py-2.5 rounded-lg bg-green-600 hover:bg-green-500 text-white font-semibold text-xs sm:text-sm whitespace-nowrap transition-colors shadow-lg hover:shadow-green-500/30 cursor-pointer">{t('resumeWatching')}</button>
                <button onClick={handleResumeStartOver} className="w-full px-3 py-2 sm:px-4 sm:py-2.5 rounded-lg bg-yellow-600 hover:bg-yellow-500 text-white font-semibold text-xs sm:text-sm whitespace-nowrap transition-colors shadow-lg hover:shadow-yellow-500/30 cursor-pointer">{t('watchFromBeginning')}</button>
              </div>
            </div>
          </div>
        )}

        {/* Resume Seek Loading */}
        {resumeSeekPending && (
          <div className="absolute inset-0 flex items-center justify-center z-20 bg-black/70 p-2 sm:p-4" data-no-toggle>
            <div className="flex flex-col items-center gap-2 sm:gap-4 max-h-full overflow-y-auto px-2 text-center">
              <svg
                className="animate-spin h-8 w-8 sm:h-14 sm:w-14 text-white shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                style={{ willChange: 'transform', transform: 'translateZ(0)' }}
              >
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
              </svg>
              <p className="text-xs sm:text-sm text-gray-300">{t('loadingToLastWatched')}</p>
              {showResumeSkip && (
                <button
                  onClick={(e) => { e.stopPropagation(); handleResumeSkip(); }}
                  className="px-3 py-1.5 sm:px-4 sm:py-2 rounded-lg bg-yellow-600 hover:bg-yellow-500 text-white text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors shadow-lg"
                >
                  {t('skipWatchFromBeginning')}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Resume Stuck Notice — shown only when browser fails to load/resume after 25s */}
        {resumeStuckNotice && (
          <div className="absolute inset-0 flex items-center justify-center z-20 bg-black/80 backdrop-blur-sm animate-fade-in p-2 sm:p-4" data-no-toggle>
            <div className="relative bg-gray-900/95 border border-gray-700 rounded-xl sm:rounded-2xl px-4 py-3 sm:px-8 sm:py-6 flex flex-col items-center gap-2 sm:gap-4 shadow-2xl max-w-full sm:max-w-sm max-h-full overflow-y-auto backdrop-blur-sm animate-scale-up">
              {/* Close button X */}
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setResumeStuckNotice(false);
                  const video = getVideo(ref, innerRef);
                  if (video) video.play().catch(() => {});
                }}
                className="absolute top-2 right-2 sm:top-3 sm:right-3 p-1 rounded-lg text-gray-400 hover:text-white hover:bg-white/10 transition-colors"
                aria-label={t('close')}
                title={t('close')}
              >
                <svg className="w-4 h-4 sm:w-5 sm:h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>

              <svg className="w-7 h-7 sm:w-12 sm:h-12 text-yellow-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4.5c-.77-.833-2.694-.833-3.464 0L3.34 16.5c-.77.833.192 2.5 1.732 2.5z" />
              </svg>

              <p className="text-gray-200 text-xs sm:text-base text-center leading-snug sm:leading-relaxed font-medium px-4 sm:px-0">
                {t('resumeStuckMessage')}
              </p>

              <div className="flex flex-row gap-2 sm:gap-2.5 w-full mt-0.5 sm:mt-1">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setResumeStuckNotice(false);
                    const video = getVideo(ref, innerRef);
                    if (!video) return;
                    const targetPos = Math.max(video.currentTime || 0, lastResumeTargetRef.current || 0);
                    const activeHls = hlsRef.current as (Hls & { resumeBuffering?: () => void }) | null;
                    if (activeHls) {
                      activeHls.resumeBuffering?.();
                      startHlsLoadAt(targetPos);
                    } else if (video.readyState === 0) {
                      video.load();
                    }
                    if (targetPos > 0 && Math.abs((video.currentTime || 0) - targetPos) > 2) {
                      pendingSeekRef.current = targetPos;
                      video.currentTime = targetPos;
                    }
                    video.play().catch(() => {});
                  }}
                  className="flex-1 px-3 py-1.5 sm:px-4 sm:py-2.5 rounded-lg bg-yellow-500 hover:bg-yellow-400 text-black font-bold text-xs sm:text-sm whitespace-nowrap transition-all duration-200 shadow-md hover:shadow-yellow-500/20 active:scale-[0.97]"
                >
                  {t('tryAgain')}
                </button>
                <button
                  onClick={(e) => { e.stopPropagation(); setResumeStuckNotice(false); router.back(); }}
                  className="flex-1 px-3 py-1.5 sm:px-4 sm:py-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-white font-semibold text-xs sm:text-sm whitespace-nowrap transition-all duration-200 active:scale-[0.97]"
                >
                  {t('resumeStuckGoBack')}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Update Source Glassmorphic Popup */}
        {showUpdatePopup && (
          <div className="absolute inset-0 flex items-center justify-center z-30 bg-black/75 backdrop-blur-sm transition-all duration-300 animate-fade-in p-2 sm:p-4" data-no-toggle>
            <div className="bg-gray-950/90 border border-white/10 rounded-xl px-3.5 py-2.5 sm:px-6 sm:py-5 flex flex-col items-center gap-2 sm:gap-3.5 shadow-2xl max-w-[290px] sm:max-w-sm max-h-full overflow-y-auto backdrop-blur-xl transition-all animate-scale-up">
              <h3 className="text-white text-xs sm:text-base font-extrabold tracking-wide text-center flex items-center gap-1.5">
                <svg className="w-4 h-4 sm:w-5 sm:h-5 text-blue-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
                {t('updatePlaybackSource')}
              </h3>
              <p className="text-gray-300 text-[11px] sm:text-xs text-center leading-snug sm:leading-relaxed font-medium">
                {t('updatePlaybackSourceDesc')}
              </p>
              <div className="flex flex-row gap-2 sm:gap-2.5 w-full mt-0.5 sm:mt-1">
                <button
                  onClick={handleConfirmUpdate}
                  className="flex-1 px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold text-[11px] sm:text-xs whitespace-nowrap transition-all duration-200 shadow-md hover:shadow-blue-500/20 active:scale-[0.97]"
                >
                  {t('updateNewSource')}
                </button>
                <button
                  onClick={handleCancelUpdate}
                  className="flex-1 px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-lg bg-white/5 hover:bg-white/10 text-white border border-white/10 font-semibold text-[11px] sm:text-xs whitespace-nowrap transition-all duration-200 active:scale-[0.97]"
                >
                  {t('continueOldSource')}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Center Play/Pause — replaced by lock overlay when hard-locked, hidden during resume popup or end overlay */}
        {playbackLocked ? (
          playbackLockedTitle ? (
            <div
              className="absolute inset-0 z-[7] flex items-center justify-center bg-black/60 backdrop-blur-[2px] px-4 pointer-events-auto"
              data-no-toggle
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex flex-col items-center text-center max-w-sm rounded-2xl bg-gray-950/90 border border-white/10 px-5 py-4 shadow-2xl">
                <div className="w-11 h-11 rounded-full bg-amber-500/15 border border-amber-400/30 flex items-center justify-center mb-2.5 text-amber-300">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                  </svg>
                </div>
                <p className="text-sm sm:text-base font-semibold text-white">{playbackLockedTitle}</p>
                {playbackLockedDescription && (
                  <p className="text-xs text-gray-300 mt-1 leading-relaxed">{playbackLockedDescription}</p>
                )}
              </div>
            </div>
          ) : null
        ) : (
        <div className={`absolute inset-0 z-[7] flex items-center justify-center pointer-events-none ${!controlsReady || resumeSeekPending || hasEndOverlay ? 'hidden' : ''}`}>
          {!isPlaying ? (
            <div className="pointer-events-auto flex items-center gap-4">
              {!isEnded && (
                <>
                  {/* Rewind 10s */}
                  <button
                    onClick={(e) => { e.stopPropagation(); if (effectiveViewerMode) return; const v = getVideo(ref, innerRef); if (v) { v.currentTime = Math.max(v.currentTime - 10, 0); emitCurrentTime(Math.max((v.currentTime || 0) - timeOffsetRef.current, 0)); } }}
                    disabled={effectiveViewerMode}
                    className={`flex items-center justify-center w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-white/15 hover:bg-white/25 text-white transition ${effectiveViewerMode ? 'opacity-40 cursor-not-allowed' : ''}`}
                    aria-label="Rewind 10 seconds" title="Rewind 10 seconds"
                  >
                    <svg className="w-6 h-6 sm:w-7 sm:h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12.066 11.2a1 1 0 000 1.6l5.334 4A1 1 0 0019 16V8a1 1 0 00-1.6-.8l-5.334 4zM4.066 11.2a1 1 0 000 1.6l5.334 4A1 1 0 0011 16V8a1 1 0 00-1.6-.8l-5.334 4z" />
                    </svg>
                  </button>

                  {/* Play */}
                  <button
                    onClick={(e) => { e.stopPropagation(); if (isPlayActionBlocked) return; togglePlay(); }}
                    disabled={isPlayActionBlocked}
                    className={`flex items-center justify-center w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-white/15 hover:bg-white/25 text-white transition ${isPlayActionBlocked ? 'opacity-40 cursor-not-allowed' : ''}`}
                    aria-label={isPlayActionBlocked ? 'Waiting for host' : 'Play'}
                    title={isPlayActionBlocked ? 'Waiting for host to play' : 'Play'}
                  >
                    {isPlayActionBlocked ? (
                      <svg className="w-7 h-7 sm:w-9 sm:h-9 animate-pulse" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                    ) : waitingForHost && waitReason === 'host_paused' ? (
                      /* Host paused: show Pause icon ⏸️ instead of spinning loader */
                      <PauseIcon className="w-8 h-8 sm:w-10 sm:h-10 text-yellow-400" />
                    ) : waitingForHost ? (
                      /* Host buffering or syncing: Hardware-accelerated SVG Spinner */
                      <svg
                        className="w-8 h-8 sm:w-10 sm:h-10 text-yellow-400 animate-spin"
                        viewBox="0 0 24 24"
                        fill="none"
                        style={{ willChange: 'transform', transform: 'translateZ(0)' }}
                      >
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                      </svg>
                    ) : (
                      <PlayIcon className="w-8 h-8 sm:w-10 sm:h-10" />
                    )}
                  </button>

                  {/* Forward 10s */}
                  <button
                    onClick={(e) => { e.stopPropagation(); if (effectiveViewerMode) return; const v = getVideo(ref, innerRef); if (v) { v.currentTime = Math.min(v.currentTime + 10, v.duration || v.currentTime + 10); emitCurrentTime(Math.min((v.currentTime || 0) - timeOffsetRef.current, duration || Infinity)); } }}
                    disabled={effectiveViewerMode}
                    className={`flex items-center justify-center w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-white/15 hover:bg-white/25 text-white transition ${effectiveViewerMode ? 'opacity-40 cursor-not-allowed' : ''}`}
                    aria-label="Forward 10 seconds" title="Forward 10 seconds"
                  >
                    <svg className="w-6 h-6 sm:w-7 sm:h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11.934 12.8a1 1 0 000-1.6L6.6 7.2a1 1 0 00-1.6.8v8a1 1 0 001.6.8l5.334-4zM19.934 12.8a1 1 0 000-1.6L14.6 7.2a1 1 0 00-1.6.8v8a1 1 0 001.6.8l5.334-4z" />
                    </svg>
                  </button>
                </>
              )}
              {isEnded && (
                <button
                  onClick={(e) => { e.stopPropagation(); if (isPlayActionBlocked) return; handleReplay(); }}
                  disabled={isPlayActionBlocked}
                  className={`flex items-center justify-center w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-white/15 hover:bg-white/25 text-white transition ${isPlayActionBlocked ? 'opacity-40 cursor-not-allowed' : ''}`}
                  aria-label="Replay"
                  title="Replay"
                >
                  <svg className="w-8 h-8 sm:w-10 sm:h-10" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
                </button>
              )}
            </div>
          ) : (
            <div className={`flex items-center gap-4 ${showControls ? 'pointer-events-auto' : 'pointer-events-none'}`}>
              {/* Rewind 10s */}
              <button
                onClick={(e) => { e.stopPropagation(); if (effectiveViewerMode) return; const v = getVideo(ref, innerRef); if (v) { v.currentTime = Math.max(v.currentTime - 10, 0); emitCurrentTime(Math.max((v.currentTime || 0) - timeOffsetRef.current, 0)); } }}
                disabled={effectiveViewerMode}
                className={`flex items-center justify-center w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-transparent hover:bg-white/10 text-white transition ${showControls ? 'opacity-100' : 'opacity-0'} ${effectiveViewerMode ? 'opacity-40 cursor-not-allowed' : ''}`}
                aria-label="Rewind 10 seconds" title="Rewind 10 seconds"
              >
                <svg className="w-6 h-6 sm:w-7 sm:h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12.066 11.2a1 1 0 000 1.6l5.334 4A1 1 0 0019 16V8a1 1 0 00-1.6-.8l-5.334 4zM4.066 11.2a1 1 0 000 1.6l5.334 4A1 1 0 0011 16V8a1 1 0 00-1.6-.8l-5.334 4z" />
                </svg>
              </button>

              {/* Pause */}
              <button
                onClick={(e) => { e.stopPropagation(); if (isPlayActionBlocked) return; togglePlay(); }}
                disabled={isPlayActionBlocked}
                className={`flex items-center justify-center w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-transparent hover:bg-white/10 text-white transition ${showControls ? 'opacity-100' : 'opacity-0'} ${isPlayActionBlocked ? 'opacity-40 cursor-not-allowed' : ''}`}
                aria-label="Pause" title="Pause"
              >
                <PauseIcon className="w-8 h-8 sm:w-10 sm:h-10" />
              </button>

              {/* Forward 10s */}
              <button
                onClick={(e) => { e.stopPropagation(); if (effectiveViewerMode) return; const v = getVideo(ref, innerRef); if (v) { v.currentTime = Math.min(v.currentTime + 10, v.duration || v.currentTime + 10); emitCurrentTime(Math.min((v.currentTime || 0) - timeOffsetRef.current, duration || Infinity)); } }}
                disabled={effectiveViewerMode}
                className={`flex items-center justify-center w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-transparent hover:bg-white/10 text-white transition ${showControls ? 'opacity-100' : 'opacity-0'} ${effectiveViewerMode ? 'opacity-40 cursor-not-allowed' : ''}`}
                aria-label="Forward 10 seconds" title="Forward 10 seconds"
              >
                <svg className="w-6 h-6 sm:w-7 sm:h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11.934 12.8a1 1 0 000-1.6L6.6 7.2a1 1 0 00-1.6.8v8a1 1 0 001.6.8l5.334-4zM19.934 12.8a1 1 0 000-1.6L14.6 7.2a1 1 0 00-1.6.8v8a1 1 0 001.6.8l5.334-4z" />
                </svg>
              </button>
            </div>
          )}
        </div>
        )}

        {/* Controls bar */}
        <div
          data-controls-bar
          className={`absolute inset-x-0 bottom-0 z-10 p-2 sm:p-3 flex flex-col gap-1.5 sm:gap-2 transition-all duration-500 ease-in-out transform ${!controlsReady || hasEndOverlay ? 'translate-y-full opacity-0 pointer-events-none' : showControls ? 'translate-y-0 opacity-100' : 'translate-y-full opacity-0'}`}
          style={
            isPseudoFullscreen
              ? {
                  paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom, 0px))',
                  paddingLeft: 'max(0.75rem, env(safe-area-inset-left, 0px))',
                  paddingRight: 'max(0.75rem, env(safe-area-inset-right, 0px))',
                }
              : undefined
          }
        >
          {/* Progress bar */}
          <PlayerProgressBar
            subscribeTime={subscribeCurrentTime}
            getTimeSnapshot={getCurrentTimeSnapshot}
            active={showControls}
            duration={duration}
            viewerMode={effectiveViewerMode}
            onSeekTo={seekTo}
            onBeginSeek={beginUserSeek}
            onUpdateSeekPreview={updateSeekPreview}
            onFinishSeek={finishUserSeek}
          />

          <div className="flex items-center justify-between gap-1.5 sm:gap-2">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <button
                onClick={(e) => { e.stopPropagation(); if (isPlayActionBlocked) return; togglePlay(); }}
                disabled={isPlayActionBlocked}
                className={`p-1.5 sm:p-2 rounded bg-white/10 hover:bg-white/20 text-white ${isPlayActionBlocked ? 'opacity-40 cursor-not-allowed' : ''}`}
                aria-label={isPlaying ? "Pause" : "Play"}
              >
                {isPlaying ? <PauseIcon className="w-4 h-4 sm:w-5 sm:h-5" /> : <PlayIcon className="w-4 h-4 sm:w-5 sm:h-5" />}
              </button>

              {/* Volume */}
              <div className="relative flex items-center"
                onMouseEnter={() => { if (hideVolumeTimer.current) clearTimeout(hideVolumeTimer.current); setShowVolume(true); }}
                onMouseLeave={() => { hideVolumeTimer.current = setTimeout(() => setShowVolume(false), 300); }}
              >
                <button onClick={toggleMute} className="p-1.5 sm:p-2 rounded bg-white/10 hover:bg-white/20 text-white" aria-label={isMuted ? "Unmute" : "Mute"} title={isMuted ? "Unmute (M)" : "Mute (M)"}>
                  {isMuted || volume === 0 ? (
                    <svg className="w-4 h-4 sm:w-5 sm:h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2" /></svg>
                  ) : volume < 0.5 ? (
                    <svg className="w-4 h-4 sm:w-5 sm:h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.536 8.464a5 5 0 010 7.072" /></svg>
                  ) : (
                    <svg className="w-4 h-4 sm:w-5 sm:h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.536 8.464a5 5 0 010 7.072M18.364 5.636a9 9 0 010 12.728" /></svg>
                  )}
                </button>
                <div className={`flex items-center overflow-hidden transition-all duration-200 ${showVolume ? 'w-20 sm:w-24 ml-1 opacity-100' : 'w-0 opacity-0'}`}>
                  <input type="range" min={0} max={1} step={0.05} value={volume} onChange={(e) => changeVolume(parseFloat(e.target.value))}
                    className="volume-slider w-full h-1.5 cursor-pointer appearance-none rounded-full" aria-label="Volume"
                    style={{ background: `linear-gradient(to right, #e0e0e0 0%, #e0e0e0 ${volume * 100}%, rgba(255,255,255,0.2) ${volume * 100}%, rgba(255,255,255,0.2) 100%)`, WebkitAppearance: 'none' }} />
                </div>
              </div>

              <PlayerTimeDisplay
                subscribeTime={subscribeCurrentTime}
                getTimeSnapshot={getCurrentTimeSnapshot}
                active={showControls}
                duration={duration}
              />
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2">
              {hasSubMenuOptions && (
                <div ref={subMenuRef} data-no-toggle className="relative">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowSubMenu((prev) => !prev);
                      setShowSettings(false);
                    }}
                    className={`px-2 py-1 sm:px-2.5 sm:py-1.5 rounded text-[11px] sm:text-xs font-bold border transition-colors ${
                      hasBilingualSubModeToggle && isSubActive
                        ? 'bg-cyan-500/25 text-cyan-200 border-cyan-400/50 hover:bg-cyan-500/35'
                        : !hasBilingualSubModeToggle && isSubActive
                          ? 'bg-amber-400 text-black border-amber-300'
                          : 'bg-white/10 hover:bg-white/20 text-white border-white/15'
                    }`}
                    aria-label={t('playerSettings.subtitles')}
                    title={t('playerSettings.subtitles')}
                  >
                    CC
                  </button>
                  {showSubMenu && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="absolute right-0 bottom-full mb-2 w-44 rounded-xl border border-white/15 bg-gray-950/95 backdrop-blur-md p-1.5 shadow-2xl z-30 text-xs"
                    >
                      <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-white/50">
                        {t('playerSettings.subtitles')}
                      </div>
                      {hasBilingualSubModeToggle ? (
                        (
                          [
                            { mode: 'both', label: t('bilingualSubBothShort') },
                            { mode: 'vi', label: t('bilingualSubVi') },
                            { mode: 'en', label: t('bilingualSubEn') },
                            { mode: 'off', label: t('bilingualSubOff') },
                          ] as Array<{ mode: BilingualSubDisplayMode; label: string }>
                        ).map((opt) => (
                          <button
                            key={opt.mode}
                            type="button"
                            onClick={() => {
                              bilingualSubtitleSettings?.onSubModeChange?.(opt.mode);
                              setShowSubMenu(false);
                            }}
                            className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between transition-colors ${
                              activeBilingualSubMode === opt.mode
                                ? 'bg-cyan-500/20 text-cyan-200 font-semibold'
                                : 'text-white/80 hover:bg-white/10'
                            }`}
                          >
                            <span className="truncate">{opt.label}</span>
                            {activeBilingualSubMode === opt.mode ? <span>✓</span> : null}
                          </button>
                        ))
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => { setActiveSubIndex(-1); setShowSubMenu(false); }}
                            className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between ${
                              activeSubIndex < 0 ? 'bg-amber-400/20 text-amber-300 font-semibold' : 'text-white/80 hover:bg-white/10'
                            }`}
                          >
                            <span>{t('playerSettings.subtitlesOff')}</span>
                            {activeSubIndex < 0 ? <span>✓</span> : null}
                          </button>
                          {(resolvedSubtitles.length > 0 ? resolvedSubtitles : hlsSubTracks).map((sub, idx) => (
                            <button
                              key={sub.id}
                              type="button"
                              onClick={() => { setActiveSubIndex(idx); setShowSubMenu(false); }}
                              className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between ${
                                activeSubIndex === idx ? 'bg-amber-400/20 text-amber-300 font-semibold' : 'text-white/80 hover:bg-white/10'
                              }`}
                            >
                              <span className="truncate">{sub.label}</span>
                              {activeSubIndex === idx ? <span>✓</span> : null}
                            </button>
                          ))}
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}

              <PlayerSettings
                show={showSettings} speed={speed}
                qualities={hasExternalQualities ? externalQualityOptions! : qualities}
                currentQuality={hasExternalQualities ? (activeExternalQualityIndex ?? 0) : currentQuality}
                showQualityOptions={Boolean(enableQualityMenu)}
                onSpeedChange={handleSettingsSpeedChange}
                onQualityChange={handleSettingsQualityChange}
                onToggle={toggleSettings}
                disabled={effectiveViewerMode && !bilingualSubtitleSettings}
                disableSpeed={effectiveViewerMode}
                containerWidth={playerWidth}
                containerHeight={playerHeight}
                audioSettings={audioSettings}
                onAudioSettingsChange={onAudioSettingsChange}
                isPiPSupported={isPiPSupported && !playbackLocked}
                isPiPActive={isPiPActive}
                onTogglePiP={requestPiP}
                bilingualSubtitleSettings={bilingualSubtitleSettings}
                audioTracks={hlsAudioTracks}
                currentAudioTrack={currentAudioTrack}
                onAudioTrackChange={handleAudioTrackChange}
              />

              {/* PiP on desktop control bar — only shown when supported and not locked */}
              {isPiPSupported && !playbackLocked && (
                <button
                  onClick={requestPiP}
                  className={`p-1.5 sm:p-2 rounded transition-all duration-200 hidden sm:inline-flex ${
                    isPiPActive
                      ? 'bg-blue-600 hover:bg-blue-500 text-white shadow-md shadow-blue-500/30'
                      : 'bg-white/10 hover:bg-white/20 text-white'
                  }`}
                  aria-label="Picture in Picture"
                  title={isPiPActive ? t('playerSettings.closePiP') : t('playerSettings.openPiP')}
                >
                  <svg className="w-4 h-4 sm:w-5 sm:h-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6h-8a2 2 0 0 0-2 2v6H5a2 2 0 0 1-2-2V5z" opacity=".35" /><rect x="12" y="11" width="9" height="7" rx="1.5" /></svg>
                </button>
              )}

              {/* Fullscreen */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleFullscreen();
                }}
                className="p-1.5 sm:p-2 rounded bg-white/10 hover:bg-white/20 text-white"
                aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
                title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
              >
                {isFullscreen ? (
                  <ArrowsPointingInIcon className="w-4 h-4 sm:w-5 sm:h-5" />
                ) : (
                  <ArrowsPointingOutIcon className="w-4 h-4 sm:w-5 sm:h-5" />
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Custom end overlay (e.g. next-episode popup) — inside container so it works in fullscreen */}
        {endOverlay}
      </div>
    );
  }
);

EnhancedMoviePlayer.displayName = "EnhancedMoviePlayer";
export default React.memo(EnhancedMoviePlayer);
