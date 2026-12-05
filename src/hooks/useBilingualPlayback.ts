'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildAlignedBilingualCues,
  parseSubtitleText,
  stripSdhAndSpeakerLabels,
  type AlignedBilingualCue,
  type BilingualOrder,
  type SubtitleCue,
} from '@/lib/vttBilingual';
import {
  normalizeBilingualSubMode,
  subModeToAudioKey,
  type BilingualAudioKey,
  type BilingualSubDisplayMode,
  type BilingualSubtitleCandidate,
  type SavedBilingualMeta,
} from '@/lib/bilingual';

export type BilingualSyncTarget = 'all' | 'vi' | 'en';

export interface BilingualInitialPreferences {
  originGroup?: string;
  originHost?: string;
  stackOrder?: BilingualOrder;
  offsetSec?: number;
  viOffsetSec?: number;
  enOffsetSec?: number;
  viTrackId?: string;
  enTrackId?: string;
  viTrackIdx?: number;
  enTrackIdx?: number;
}

export interface BilingualSavedProgressLike {
  subMode?: string | null;
  subStackOrder?: string | null;
  subOffset?: number;
  subViOffset?: number;
  subEnOffset?: number;
  subViTrack?: number;
  subEnTrack?: number;
  bilingualMeta?: SavedBilingualMeta | null;
}

function buildInitialPreferenceSignature(prefs?: BilingualInitialPreferences): string {
  if (!prefs) return '';
  return JSON.stringify([
    prefs.originGroup || '',
    prefs.originHost || '',
    prefs.stackOrder || '',
    prefs.offsetSec ?? '',
    prefs.viOffsetSec ?? '',
    prefs.enOffsetSec ?? '',
    prefs.viTrackId || '',
    prefs.enTrackId || '',
    prefs.viTrackIdx ?? '',
    prefs.enTrackIdx ?? '',
  ]);
}

/**
 * Memoizes bilingual player preferences while ignoring transient `subMode` changes
 * so toggling subtitle visibility never resets tracks, offsets, or paused playback time.
 */
export function useBilingualPreferences(
  savedProgress: BilingualSavedProgressLike | null | undefined,
  hasLoadedSavedProgress: boolean
): BilingualInitialPreferences | undefined {
  const hasSaved = Boolean(savedProgress);
  const subStackOrder = savedProgress?.subStackOrder;
  const originGroup = savedProgress?.bilingualMeta?.originGroup;
  const rawUrl = savedProgress?.bilingualMeta?.rawUrl;
  const subOffset = savedProgress?.subOffset;
  const subViOffset = savedProgress?.subViOffset;
  const subEnOffset = savedProgress?.subEnOffset;
  const viTrackId = savedProgress?.bilingualMeta?.viSub?.id;
  const enTrackId = savedProgress?.bilingualMeta?.enSub?.id;
  const subViTrack = savedProgress?.subViTrack;
  const subEnTrack = savedProgress?.subEnTrack;

  return useMemo(() => {
    if (!hasSaved || !hasLoadedSavedProgress) return undefined;
    let originHost = '';
    try {
      if (rawUrl) {
        originHost = new URL(rawUrl).hostname.toLowerCase();
      }
    } catch {
      // ignore malformed URL
    }
    return {
      stackOrder: subStackOrder === 'vi-top' || subStackOrder === 'en-top' ? subStackOrder : undefined,
      originGroup,
      originHost: originHost || undefined,
      offsetSec: subOffset,
      viOffsetSec: subViOffset,
      enOffsetSec: subEnOffset,
      viTrackId,
      enTrackId,
      viTrackIdx: subViTrack,
      enTrackIdx: subEnTrack,
    };
  }, [
    hasSaved,
    hasLoadedSavedProgress,
    subStackOrder,
    originGroup,
    rawUrl,
    subOffset,
    subViOffset,
    subEnOffset,
    viTrackId,
    enTrackId,
    subViTrack,
    subEnTrack,
  ]);
}

export interface UseBilingualSubModeOptions {
  isBilingualMode: boolean;
  audioFromUrl: string | null;
  hasLoadedSavedProgress: boolean;
  savedSubMode: string | null | undefined;
  progressKey: string;
  bilingualStatus: string;
  hasViSub: boolean | undefined;
  hasEnSub: boolean | undefined;
  hasBilingualData: boolean;
}

/**
 * Coordinates bilingual display mode across URL query params and saved progress without
 * letting in-flight `router.replace` updates snap the UI back to a previous track mode.
 */
export function useBilingualSubMode({
  isBilingualMode,
  audioFromUrl,
  hasLoadedSavedProgress,
  savedSubMode,
  progressKey,
  bilingualStatus,
  hasViSub,
  hasEnSub,
  hasBilingualData,
}: UseBilingualSubModeOptions) {
  const [subMode, setSubMode] = useState<BilingualSubDisplayMode>(() =>
    normalizeBilingualSubMode(audioFromUrl, true, true)
  );
  const appliedSavedKeyRef = useRef('');
  const pendingAudioKeyRef = useRef<BilingualAudioKey | null>(null);

  useEffect(() => {
    if (bilingualStatus !== 'ready' || !hasBilingualData) return;
    setSubMode((prev) => {
      if (prev === 'off') return 'off';
      return normalizeBilingualSubMode(subModeToAudioKey(prev), hasViSub, hasEnSub);
    });
  }, [bilingualStatus, hasBilingualData, hasViSub, hasEnSub]);

  useEffect(() => {
    if (!isBilingualMode) {
      pendingAudioKeyRef.current = null;
      return;
    }

    const pendingAudio = pendingAudioKeyRef.current;
    if (pendingAudio) {
      if (audioFromUrl !== pendingAudio) {
        return;
      }
      pendingAudioKeyRef.current = null;
      return;
    }

    const isExplicitTrackUrl =
      audioFromUrl === 'bilingual-vi' ||
      audioFromUrl === 'bilingual-en' ||
      audioFromUrl === 'bilingual-off';

    if (
      !isExplicitTrackUrl &&
      hasLoadedSavedProgress &&
      appliedSavedKeyRef.current !== progressKey &&
      (savedSubMode === 'vi' || savedSubMode === 'en' || savedSubMode === 'off' || savedSubMode === 'both')
    ) {
      appliedSavedKeyRef.current = progressKey;
      setSubMode(savedSubMode);
      return;
    }

    if (isExplicitTrackUrl || !hasLoadedSavedProgress || !savedSubMode) {
      setSubMode(
        normalizeBilingualSubMode(
          audioFromUrl,
          hasBilingualData ? hasViSub : true,
          hasBilingualData ? hasEnSub : true
        )
      );
    }
  }, [
    isBilingualMode,
    audioFromUrl,
    hasBilingualData,
    hasViSub,
    hasEnSub,
    savedSubMode,
    hasLoadedSavedProgress,
    progressKey,
  ]);

  const selectSubMode = useCallback(
    (mode: BilingualSubDisplayMode): BilingualAudioKey => {
      const nextAudioKey = subModeToAudioKey(mode);
      pendingAudioKeyRef.current = audioFromUrl !== nextAudioKey ? nextAudioKey : null;
      setSubMode(mode);
      return nextAudioKey;
    },
    [audioFromUrl]
  );

  return { subMode, selectSubMode };
}

const PREFS_STORAGE_KEY = 'bilingual-sub-prefs-v1';

interface StoredSubPrefs {
  stackOrder?: BilingualOrder;
}

function readStoredOrder(): BilingualOrder {
  if (typeof window === 'undefined') return 'en-top';
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return 'en-top';
    const parsed = JSON.parse(raw) as StoredSubPrefs;
    return parsed?.stackOrder === 'vi-top' ? 'vi-top' : 'en-top';
  } catch {
    return 'en-top';
  }
}

async function fetchSubtitleTextWithFallback(
  candidates: Array<string | undefined>,
  signal: AbortSignal,
  langTag: string
): Promise<SubtitleCue[]> {
  const unique = Array.from(new Set(candidates.map((u) => (u || '').trim()).filter(Boolean)));
  for (const url of unique) {
    try {
      const res = await fetch(url, { signal });
      if (!res.ok) continue;
      const text = await res.text();
      if (text && text.trim().length > 0 && !/^\s*<!doctype|^\s*<html/i.test(text)) {
        const cues = parseSubtitleText(text, langTag);
        if (cues.length) return cues;
      }
    } catch {
      if (signal.aborted) return [];
      // Try next URL (e.g. backend HLS/VTT proxy)
    }
  }
  return [];
}

async function loadBestTrackFromCandidates(
  candidates: BilingualSubtitleCandidate[],
  startIndex: number,
  langTag: 'vi' | 'en',
  signal: AbortSignal
): Promise<{ cues: SubtitleCue[]; resolvedIndex: number }> {
  if (!candidates.length) return { cues: [], resolvedIndex: -1 };
  const first = candidates[startIndex] ? startIndex : 0;
  const order = [first, ...candidates.map((_, idx) => idx).filter(idx => idx !== first)];

  for (const idx of order) {
    if (signal.aborted) return { cues: [], resolvedIndex: -1 };
    const candidate = candidates[idx];
    const parsed = await fetchSubtitleTextWithFallback([
      candidate.proxiedUrl,
      candidate.url,
    ], signal, langTag);
    if (signal.aborted) return { cues: [], resolvedIndex: -1 };
    if (parsed.length > 0) {
      const autoOffset = typeof candidate.autoOffsetSec === 'number' ? candidate.autoOffsetSec : 0;
      const adjustedCues = autoOffset !== 0
        ? parsed
            .map((c) => ({
              ...c,
              start: Math.max(0, c.start + autoOffset),
              end: c.end + autoOffset,
            }))
            .filter((c) => c.end > c.start + 0.04)
        : parsed;
      return { cues: adjustedCues, resolvedIndex: idx };
    }
  }

  return { cues: [], resolvedIndex: -1 };
}

function areStringArraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function computeActiveSubtitleWindow(params: {
  timeSec: number;
  subMode: BilingualSubDisplayMode;
  alignedSegments: AlignedBilingualCue[];
  viCues: SubtitleCue[];
  enCues: SubtitleCue[];
  viOffsetSec: number;
  enOffsetSec: number;
}): { vi: string[]; en: string[]; validFrom: number; validUntil: number } {
  const { timeSec, subMode, alignedSegments, viCues, enCues, viOffsetSec, enOffsetSec } = params;
  if (subMode === 'off' || !Number.isFinite(timeSec)) {
    return { vi: [], en: [], validFrom: -Infinity, validUntil: Infinity };
  }

  if (subMode === 'both') {
    if (!alignedSegments.length) {
      return { vi: [], en: [], validFrom: -Infinity, validUntil: Infinity };
    }
    let lo = 0;
    let hi = alignedSegments.length - 1;
    let upper = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (alignedSegments[mid].start <= timeSec) {
        upper = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    let validFrom = -Infinity;
    let validUntil = upper + 1 < alignedSegments.length ? alignedSegments[upper + 1].start : Infinity;
    if (upper < 0) {
      return { vi: [], en: [], validFrom, validUntil };
    }

    const active: AlignedBilingualCue[] = [];
    for (let i = upper; i >= 0 && upper - i < 8; i -= 1) {
      const seg = alignedSegments[i];
      if (timeSec >= seg.start && timeSec <= seg.end) {
        active.unshift(seg);
        if (seg.start > validFrom) validFrom = seg.start;
        if (seg.end < validUntil) validUntil = seg.end;
      } else {
        if (seg.end < timeSec && seg.end > validFrom) validFrom = seg.end;
        if (timeSec - seg.start > 20) break;
      }
    }

    return {
      vi: active.map((seg) => seg.viText).filter(Boolean),
      en: active.map((seg) => seg.enText).filter(Boolean),
      validFrom,
      validUntil,
    };
  }

  const cues = subMode === 'vi' ? viCues : enCues;
  const offsetSec = subMode === 'vi' ? viOffsetSec : enOffsetSec;
  if (!cues.length) {
    return { vi: [], en: [], validFrom: -Infinity, validUntil: Infinity };
  }

  const lookupTime = timeSec - offsetSec;
  let lo = 0;
  let hi = cues.length - 1;
  let upper = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (cues[mid].start <= lookupTime) {
      upper = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  let validFromLookup = -Infinity;
  let validUntilLookup = upper + 1 < cues.length ? cues[upper + 1].start : Infinity;
  if (upper >= 0) {
    const active: SubtitleCue[] = [];
    for (let i = upper; i >= 0 && upper - i < 24; i -= 1) {
      const c = cues[i];
      if (lookupTime >= c.start && lookupTime <= c.end) {
        active.unshift(c);
        if (c.start > validFromLookup) validFromLookup = c.start;
        if (c.end < validUntilLookup) validUntilLookup = c.end;
      } else {
        if (c.end < lookupTime && c.end > validFromLookup) validFromLookup = c.end;
        if (lookupTime - c.start > 35) break;
      }
    }

    const texts = active.map((c) => stripSdhAndSpeakerLabels(c.text)).filter(Boolean);
    const validFrom = Number.isFinite(validFromLookup) ? validFromLookup + offsetSec : -Infinity;
    const validUntil = Number.isFinite(validUntilLookup) ? validUntilLookup + offsetSec : Infinity;
    return subMode === 'vi'
      ? { vi: texts, en: [], validFrom, validUntil }
      : { vi: [], en: texts, validFrom, validUntil };
  }

  const validUntil = Number.isFinite(validUntilLookup) ? validUntilLookup + offsetSec : Infinity;
  return { vi: [], en: [], validFrom: -Infinity, validUntil };
}

interface UseBilingualPlaybackOptions {
  videoEl: HTMLVideoElement | null;
  isActive: boolean;
  sourceKey: string;
  viCandidates: BilingualSubtitleCandidate[];
  enCandidates: BilingualSubtitleCandidate[];
  subMode: BilingualSubDisplayMode;
  initialPreferences?: BilingualInitialPreferences;
}

export function useBilingualPlayback({
  videoEl,
  isActive,
  sourceKey,
  viCandidates,
  enCandidates,
  subMode,
  initialPreferences,
}: UseBilingualPlaybackOptions) {
  const [selectedViIdx, setSelectedViIdx] = useState(0);
  const [selectedEnIdx, setSelectedEnIdx] = useState(0);
  const [activeViIdx, setActiveViIdx] = useState(-1);
  const [activeEnIdx, setActiveEnIdx] = useState(-1);
  const [viCues, setViCues] = useState<SubtitleCue[]>([]);
  const [enCues, setEnCues] = useState<SubtitleCue[]>([]);
  const [viLoading, setViLoading] = useState(false);
  const [enLoading, setEnLoading] = useState(false);

  const [stackOrder, setStackOrder] = useState<BilingualOrder>(() => {
    if (initialPreferences?.stackOrder) return initialPreferences.stackOrder;
    return readStoredOrder();
  });
  const [syncTarget, setSyncTarget] = useState<BilingualSyncTarget>('all');
  const [viOffsetSec, setViOffsetSec] = useState(0);
  const [enOffsetSec, setEnOffsetSec] = useState(0);
  const currentTimeRef = useRef(0);
  const activeTextsRef = useRef<{ vi: string[]; en: string[] }>({ vi: [], en: [] });
  const activeWindowRef = useRef<{ validFrom: number; validUntil: number } | null>(null);
  const activeListenersRef = useRef(new Set<() => void>());
  const lastSourceKeyRef = useRef<string | null>(null);

  const subscribeActiveTexts = useCallback((listener: () => void) => {
    activeListenersRef.current.add(listener);
    return () => {
      activeListenersRef.current.delete(listener);
    };
  }, []);

  const getActiveTextsSnapshot = useCallback(() => activeTextsRef.current, []);

  const publishActiveTexts = useCallback((next: { vi: string[]; en: string[] }) => {
    const prev = activeTextsRef.current;
    if (areStringArraysEqual(prev.vi, next.vi) && areStringArraysEqual(prev.en, next.en)) {
      return;
    }
    activeTextsRef.current = next;
    activeListenersRef.current.forEach((listener) => listener());
  }, []);
  const lastCandKeyRef = useRef<string>('');
  const lastPrefSigRef = useRef<string>('');

  const viCandKey = useMemo(() => viCandidates.map((c) => c.id || c.url).join('|'), [viCandidates]);
  const enCandKey = useMemo(() => enCandidates.map((c) => c.id || c.url).join('|'), [enCandidates]);
  const prefSignature = useMemo(
    () => buildInitialPreferenceSignature(initialPreferences),
    [initialPreferences]
  );

  useEffect(() => {
    const sourceChanged = lastSourceKeyRef.current !== sourceKey;
    const candKey = `${viCandKey}::${enCandKey}`;
    const candidatesChanged = lastCandKeyRef.current !== candKey;
    const prefChanged = lastPrefSigRef.current !== prefSignature;
    if (!sourceChanged && !candidatesChanged && !prefChanged) return;

    lastSourceKeyRef.current = sourceKey;
    lastCandKeyRef.current = candKey;
    lastPrefSigRef.current = prefSignature;

    const indexFor = (tracks: BilingualSubtitleCandidate[], id?: string, legacyIndex = 0) =>
      id ? Math.max(0, tracks.findIndex(track => track.id === id)) : legacyIndex;
    setSelectedViIdx(indexFor(viCandidates, initialPreferences?.viTrackId, initialPreferences?.viTrackIdx));
    setSelectedEnIdx(indexFor(enCandidates, initialPreferences?.enTrackId, initialPreferences?.enTrackIdx));
    setViOffsetSec(initialPreferences?.viOffsetSec ?? initialPreferences?.offsetSec ?? 0);
    setEnOffsetSec(initialPreferences?.enOffsetSec ?? initialPreferences?.offsetSec ?? 0);
    if (initialPreferences?.stackOrder) setStackOrder(initialPreferences.stackOrder);
    if (sourceChanged) {
      currentTimeRef.current = videoEl && Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : 0;
    }
  }, [sourceKey, viCandKey, enCandKey, prefSignature, viCandidates, enCandidates, initialPreferences, videoEl]);

  // Persist user reading order preference across sessions/episodes
  useEffect(() => {
    try {
      localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ stackOrder }));
    } catch {
      // ignore storage quota errors
    }
  }, [stackOrder]);

  // Load Vietnamese VTT track (with automatic fallback through candidate list)
  useEffect(() => {
    if (!isActive || viCandidates.length === 0) {
      setViCues([]);
      setActiveViIdx(-1);
      setViLoading(false);
      return;
    }

    const controller = new AbortController();
    setViLoading(true);
    loadBestTrackFromCandidates(viCandidates, selectedViIdx, 'vi', controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setViCues(res.cues);
        setActiveViIdx(res.resolvedIndex);
      })
      .finally(() => {
        if (!controller.signal.aborted) setViLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [isActive, viCandidates, selectedViIdx]);

  // Load English VTT track (with automatic fallback through candidate list)
  useEffect(() => {
    if (!isActive || enCandidates.length === 0) {
      setEnCues([]);
      setActiveEnIdx(-1);
      setEnLoading(false);
      return;
    }

    const controller = new AbortController();
    setEnLoading(true);
    loadBestTrackFromCandidates(enCandidates, selectedEnIdx, 'en', controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setEnCues(res.cues);
        setActiveEnIdx(res.resolvedIndex);
      })
      .finally(() => {
        if (!controller.signal.aborted) setEnLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [isActive, enCandidates, selectedEnIdx]);

  const alignedSegments = useMemo(
    () =>
      buildAlignedBilingualCues({
        viCues,
        enCues,
        viOffsetSec,
        enOffsetSec,
        flattenLines: true,
        stripSdh: true,
      }),
    [viCues, enCues, viOffsetSec, enOffsetSec]
  );

  const playbackStateRef = useRef({
    subMode,
    alignedSegments,
    viCues,
    enCues,
    viOffsetSec,
    enOffsetSec,
  });
  playbackStateRef.current = {
    subMode,
    alignedSegments,
    viCues,
    enCues,
    viOffsetSec,
    enOffsetSec,
  };

  // Update active cue state immediately when cues, offsets, or display mode change
  useEffect(() => {
    if (!isActive) {
      activeWindowRef.current = null;
      publishActiveTexts({ vi: [], en: [] });
      return;
    }
    const timeSec =
      videoEl && Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : currentTimeRef.current;
    currentTimeRef.current = timeSec;
    activeWindowRef.current = null;
    const win = computeActiveSubtitleWindow({
      timeSec,
      subMode,
      alignedSegments,
      viCues,
      enCues,
      viOffsetSec,
      enOffsetSec,
    });
    activeWindowRef.current = { validFrom: win.validFrom, validUntil: win.validUntil };
    publishActiveTexts({ vi: win.vi, en: win.en });
  }, [isActive, videoEl, subMode, alignedSegments, viCues, enCues, viOffsetSec, enOffsetSec, publishActiveTexts]);

  // Frame-accurate cue tracking without parent React re-renders or per-frame allocations inside active window
  useEffect(() => {
    if (!isActive || !videoEl) return;

    let rafId: number | null = null;
    const syncTime = (force = false) => {
      const timeSec = videoEl.currentTime || 0;
      currentTimeRef.current = timeSec;
      const cachedWin = activeWindowRef.current;
      if (!force && cachedWin && timeSec > cachedWin.validFrom && timeSec < cachedWin.validUntil) {
        return;
      }
      const state = playbackStateRef.current;
      const win = computeActiveSubtitleWindow({
        timeSec,
        subMode: state.subMode,
        alignedSegments: state.alignedSegments,
        viCues: state.viCues,
        enCues: state.enCues,
        viOffsetSec: state.viOffsetSec,
        enOffsetSec: state.enOffsetSec,
      });
      activeWindowRef.current = { validFrom: win.validFrom, validUntil: win.validUntil };
      publishActiveTexts({ vi: win.vi, en: win.en });
    };

    const tick = () => {
      syncTime(false);
      if (!videoEl.paused && !videoEl.ended) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    };

    const onPlay = () => {
      syncTime(false);
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(tick);
    };

    const onPauseOrEnd = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      syncTime(true);
    };

    const onForceSync = () => syncTime(true);
    const onWebKitEndFullscreen = () => {
      syncTime(true);
      if (!videoEl.paused && !videoEl.ended) {
        if (rafId !== null) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(tick);
      }
    };
    const onTimeUpdateSync = () => syncTime(false);

    syncTime(true);
    if (!videoEl.paused && !videoEl.ended) {
      rafId = requestAnimationFrame(tick);
    }

    videoEl.addEventListener('timeupdate', onTimeUpdateSync);
    videoEl.addEventListener('seeked', onForceSync);
    videoEl.addEventListener('seeking', onForceSync);
    videoEl.addEventListener('loadeddata', onForceSync);
    videoEl.addEventListener('webkitendfullscreen', onWebKitEndFullscreen);
    videoEl.addEventListener('play', onPlay);
    videoEl.addEventListener('playing', onPlay);
    videoEl.addEventListener('pause', onPauseOrEnd);
    videoEl.addEventListener('ended', onPauseOrEnd);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      videoEl.removeEventListener('timeupdate', onTimeUpdateSync);
      videoEl.removeEventListener('seeked', onForceSync);
      videoEl.removeEventListener('seeking', onForceSync);
      videoEl.removeEventListener('loadeddata', onForceSync);
      videoEl.removeEventListener('webkitendfullscreen', onWebKitEndFullscreen);
      videoEl.removeEventListener('play', onPlay);
      videoEl.removeEventListener('playing', onPlay);
      videoEl.removeEventListener('pause', onPauseOrEnd);
      videoEl.removeEventListener('ended', onPauseOrEnd);
    };
  }, [isActive, videoEl, publishActiveTexts]);

  const toggleStackOrder = useCallback(() => {
    setStackOrder((prev) => (prev === 'en-top' ? 'vi-top' : 'en-top'));
  }, []);

  const nudgeOffset = useCallback(
    (deltaSec: number) => {
      const roundOffset = (val: number) => Math.round((val + deltaSec) * 10) / 10;
      if (syncTarget === 'all' || syncTarget === 'vi') {
        setViOffsetSec(roundOffset);
      }
      if (syncTarget === 'all' || syncTarget === 'en') {
        setEnOffsetSec(roundOffset);
      }
    },
    [syncTarget]
  );

  const resetOffset = useCallback(() => {
    if (syncTarget === 'all' || syncTarget === 'vi') setViOffsetSec(0);
    if (syncTarget === 'all' || syncTarget === 'en') setEnOffsetSec(0);
  }, [syncTarget]);

  const setStackOrderExplicit = useCallback((order: BilingualOrder) => {
    setStackOrder(order === 'vi-top' ? 'vi-top' : 'en-top');
  }, []);

  const setOffsetSecExplicit = useCallback((offsetSec: number) => {
    const rounded = Math.round(offsetSec * 10) / 10;
    setViOffsetSec(rounded);
    setEnOffsetSec(rounded);
  }, []);

  const displayedOffsetSec = useMemo(() => {
    if (syncTarget === 'en') return enOffsetSec;
    return viOffsetSec;
  }, [syncTarget, viOffsetSec, enOffsetSec]);

  return {
    viOffsetSec,
    enOffsetSec,
    subscribeActiveTexts,
    getActiveTextsSnapshot,
    alignedSegments,
    viCues,
    enCues,
    viLoadedCount: viCues.length,
    enLoadedCount: enCues.length,
    viLoading,
    enLoading,
    activeViIdx: activeViIdx >= 0 ? activeViIdx : selectedViIdx,
    activeEnIdx: activeEnIdx >= 0 ? activeEnIdx : selectedEnIdx,
    setSelectedViIdx,
    setSelectedEnIdx,
    stackOrder,
    setStackOrder: setStackOrderExplicit,
    toggleStackOrder,
    syncTarget,
    setSyncTarget,
    displayedOffsetSec,
    setOffsetSec: setOffsetSecExplicit,
    nudgeOffset,
    resetOffset,
  };
}

