'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { motion } from 'framer-motion';
import { ArrowPathIcon, ExclamationTriangleIcon, ServerIcon } from '@heroicons/react/24/outline';
import { useTranslations } from 'next-intl';
import EnhancedMoviePlayer from '@/components/common/video-player/EnhancedMoviePlayer';
import { LiveBilingualSubtitleOverlay } from './BilingualSubtitleOverlay';
import {
  buildSavedBilingualMeta,
  type BilingualServerKey,
  type BilingualServerSlot,
  type BilingualSubDisplayMode,
  type BilingualSubtitleSettings,
} from '@/lib/bilingual';
import { isAppleTouchDevice } from '@/components/common/video-player/fullscreenUtils';
import { buildNativeBilingualCues } from '@/lib/vttBilingual';
import { useBilingualPlayback, type BilingualInitialPreferences } from '@/hooks/useBilingualPlayback';
import type { AudioSettings } from '@/lib/audioUtils';
import type { BilingualResolveStatus } from '@/hooks/useBilingualSources';

interface BilingualWatchPlayerProps {
  mediaId: number;
  type: 'movie' | 'tv';
  title: string;
  poster?: string;
  season?: number;
  episode?: number;
  userId?: string;
  selectedServer: BilingualServerKey;
  status: BilingualResolveStatus;
  activeSlot: BilingualServerSlot | null;
  slots?: BilingualServerSlot[];
  hasLoadedSavedProgress: boolean;
  savedTime?: number;
  savedWatchUrl?: string;
  subMode: BilingualSubDisplayMode;
  videoEl: HTMLVideoElement | null;
  preferences?: BilingualInitialPreferences;
  savedDuration?: number;
  position: BilingualSubtitleSettings['position'];
  onPositionChange: BilingualSubtitleSettings['onPositionChange'];
  onVideoRef: (node: HTMLVideoElement | null) => void;
  onSelectServer?: (server: BilingualServerKey) => void;
  onSwitchToServer1: () => void;
  onVideoEnded?: () => void;
  endOverlay?: React.ReactNode;
  originalLanguage?: string;
  audioSettings?: AudioSettings;
  onAudioSettingsChange?: Dispatch<SetStateAction<AudioSettings>>;
  isQuickChecked?: boolean;
  canAutoFullResolve?: boolean;
  onRequireFullResolve?: () => void;
}

export default function BilingualWatchPlayer(props: BilingualWatchPlayerProps) {
  const { type, mediaId, season, episode, activeSlot, slots, status, hasLoadedSavedProgress,
    onSwitchToServer1, isQuickChecked, canAutoFullResolve = false, onRequireFullResolve } = props;
  const t = useTranslations('Watch');
  const [failedKeys, setFailedKeys] = useState<string[]>([]);
  const [pendingFullResolveScope, setPendingFullResolveScope] = useState<string | null>(null);
  const scopeKey = `${type}:${mediaId}:${season || 1}:${episode || 1}`;
  const hasRequestedFullResolveRef = useRef(false);
  const lastScopeForFullRef = useRef(scopeKey);
  if (lastScopeForFullRef.current !== scopeKey) {
    lastScopeForFullRef.current = scopeKey;
    hasRequestedFullResolveRef.current = false;
  }

  const failoverProgress = useRef<{ time: number; duration: number; url: string } | null>(null);
  const playbackCandidates = useMemo(() => {
    const available = [activeSlot, ...(slots || [])].filter((slot): slot is BilingualServerSlot =>
      Boolean(slot?.available && slot.playableUrl));
    // Full responses also include backup slots. Retain fallback-only responses from older servers.
    const candidates = [...available, ...(activeSlot?.fallbacks || [])];
    return candidates.filter((candidate, i) => candidate.playableUrl &&
      candidates.findIndex(other => other.playableUrl === candidate.playableUrl) === i);
  }, [activeSlot, slots]);

  const currentCandidateIdx = playbackCandidates.findIndex(
    (c) => !failedKeys.includes(`${scopeKey}:${c.playableUrl}`)
  );
  const currentCandidate = currentCandidateIdx >= 0 ? playbackCandidates[currentCandidateIdx] : null;
  const candidatePreferences = useMemo(() => {
    const saved = props.preferences;
    if (!saved || !currentCandidate) return undefined;
    const groupMatches = saved.originGroup
      ? saved.originGroup === currentCandidate.meta?.provider
      : currentCandidateIdx === 0;
    const hostMatches =
      !saved.originHost ||
      !currentCandidate.meta?.originHost ||
      saved.originHost === currentCandidate.meta.originHost;
    return groupMatches && hostMatches ? saved : { stackOrder: saved.stackOrder };
  }, [props.preferences, currentCandidate, currentCandidateIdx]);
  const shouldTriggerFullFallback =
    hasLoadedSavedProgress &&
    status === 'ready' &&
    Boolean(activeSlot?.available && activeSlot.playableUrl) &&
    !currentCandidate &&
    Boolean(isQuickChecked || canAutoFullResolve) &&
    Boolean(onRequireFullResolve) &&
    !hasRequestedFullResolveRef.current;

  useEffect(() => {
    if (shouldTriggerFullFallback && onRequireFullResolve) {
      hasRequestedFullResolveRef.current = true;
      setPendingFullResolveScope(scopeKey);
      setFailedKeys((prev) => prev.filter((k) => !k.startsWith(`${scopeKey}:`)));
      onRequireFullResolve();
    }
  }, [shouldTriggerFullFallback, onRequireFullResolve, scopeKey]);

  useEffect(() => {
    if (pendingFullResolveScope && (pendingFullResolveScope !== scopeKey || status !== 'ready')) {
      setFailedKeys((prev) => prev.filter((k) => !k.startsWith(`${scopeKey}:`)));
      setPendingFullResolveScope(null);
    }
  }, [pendingFullResolveScope, scopeKey, status]);

  if (!hasLoadedSavedProgress || status === 'loading' || status === 'idle' || status === 'available' || shouldTriggerFullFallback || pendingFullResolveScope === scopeKey) {
    return (
      <div className="flex items-center justify-center h-full text-white">
        <div className="flex flex-col items-center gap-4">
          <motion.div
            animate={{ rotate: 360 }}
            transition={{ repeat: Infinity, duration: 1.5, ease: 'linear' }}
            className="w-12 h-12 border-4 border-cyan-400 border-t-transparent rounded-full"
          />
          <p className="text-sm text-gray-300">{t('bilingualStatusChecking')}</p>
        </div>
      </div>
    );
  }

  if (!activeSlot || !activeSlot.available || !activeSlot.playableUrl) {
    return (
      <div className="flex items-center justify-center h-full text-white p-6">
        <div className="flex flex-col items-center gap-3 text-center max-w-md">
          <div className="rounded-full border border-rose-400/30 bg-rose-500/10 px-3 py-1 text-xs font-bold text-rose-300">
            {t(status === 'error' ? 'bilingualStatusLookupError' : 'bilingualStatusUnavailable')}
          </div>
          <p className="text-base sm:text-lg font-bold text-white">{t('bilingualGroupTitle')}</p>
          {status === 'error' ? (
            <button type="button" onClick={onRequireFullResolve} className="rounded-xl border border-white/20 px-4 py-2 text-sm font-bold">
              {t('bilingualCheckAgain')}
            </button>
          ) : (
            <p className="text-xs sm:text-sm text-gray-400 leading-relaxed">{t('bilingualUnavailableDesc')}</p>
          )}
          <button
            type="button"
            onClick={onSwitchToServer1}
            className="mt-2 inline-flex items-center gap-2 rounded-xl bg-yellow-400 px-4 py-2 text-xs sm:text-sm font-black text-black hover:bg-yellow-300 transition"
          >
            <ServerIcon className="h-4 w-4" />
            <span>{t('bilingualSwitchToServer1')}</span>
          </button>
        </div>
      </div>
    );
  }


  const isPlaybackFailed = !currentCandidate;

  if (isPlaybackFailed) {
    return (
      <div className="flex items-center justify-center h-full text-white p-6">
        <div className="flex flex-col items-center gap-3 text-center max-w-md">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-500/10 px-3 py-1 text-xs font-bold text-amber-300">
            <ExclamationTriangleIcon className="h-4 w-4" />
            <span>{t('bilingualSingleServer')}</span>
          </div>
          <p className="text-base sm:text-lg font-bold text-white">{t('bilingualPlaybackErrorTitle')}</p>
          <p className="text-xs sm:text-sm text-gray-400 leading-relaxed">{t('bilingualPlaybackErrorDesc')}</p>
          <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => {
                setFailedKeys((prev) => prev.filter((k) => !k.startsWith(`${scopeKey}:`)));
                if (onRequireFullResolve) {
                  hasRequestedFullResolveRef.current = true;
                  onRequireFullResolve();
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-3.5 py-2 text-xs sm:text-sm font-bold text-white hover:bg-white/20 transition"
            >
              <ArrowPathIcon className="h-4 w-4" />
              <span>{t('bilingualRetryServer')}</span>
            </button>
            <button
              type="button"
              onClick={onSwitchToServer1}
              className="inline-flex items-center gap-1.5 rounded-xl bg-yellow-400 px-3.5 py-2 text-xs sm:text-sm font-black text-black hover:bg-yellow-300 transition"
            >
              <ServerIcon className="h-4 w-4" />
              <span>{t('bilingualSwitchToServer1')}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <BilingualSourcePlayback
      {...props}
      key={currentCandidate.playableUrl}
      candidate={currentCandidate}
      preferences={candidatePreferences}
      autoPlayAfterFailover={Boolean(failoverProgress.current)}
      savedTime={failoverProgress.current?.time ?? props.savedTime}
      savedDuration={failoverProgress.current?.duration ?? props.savedDuration}
      savedWatchUrl={failoverProgress.current?.url ?? props.savedWatchUrl}
      onFailure={(url) => {
        const video = props.videoEl;
        if (video && video.currentTime > 0) {
          failoverProgress.current = { time: video.currentTime, duration: video.duration, url };
        }
        const failureKey = scopeKey + ':' + currentCandidate.playableUrl;
        setFailedKeys(prev => prev.includes(failureKey) ? prev : [...prev, failureKey]);
      }}
    />
  );
}

type SourcePlaybackProps = BilingualWatchPlayerProps & {
  candidate: BilingualServerSlot | NonNullable<BilingualServerSlot['fallbacks']>[number];
  autoPlayAfterFailover?: boolean;
  onFailure: (watchUrl: string) => void;
};

function BilingualSourcePlayback({ candidate, videoEl, preferences, subMode, position, onPositionChange,
  mediaId, type, season, episode, title, poster, selectedServer, userId, onVideoRef, audioSettings,
  onAudioSettingsChange, originalLanguage, onVideoEnded, endOverlay, savedTime, savedWatchUrl,
  savedDuration, hasLoadedSavedProgress, autoPlayAfterFailover, onFailure }: SourcePlaybackProps) {
  const [selectedQualityUrl, setSelectedQualityUrl] = useState('');
  const viCandidates = useMemo(() => 'extraViSubs' in candidate && candidate.extraViSubs.length
    ? candidate.extraViSubs : candidate.viSub ? [candidate.viSub] : [], [candidate]);
  const enCandidates = useMemo(() => 'extraEnSubs' in candidate && candidate.extraEnSubs.length
    ? candidate.extraEnSubs : candidate.enSub ? [candidate.enSub] : [], [candidate]);
  const playback = useBilingualPlayback({
    videoEl, sourceKey: candidate.playableUrl, viCandidates, enCandidates, isActive: true,
    subMode, initialPreferences: preferences,
  });
  const [isIosClient, setIsIosClient] = useState(false);
  useEffect(() => {
    setIsIosClient(isAppleTouchDevice(navigator));
  }, []);
  const nativeBilingualCues = useMemo(
    () =>
      isIosClient
        ? buildNativeBilingualCues({
            mode: subMode,
            order: playback.stackOrder,
            alignedSegments: playback.alignedSegments,
            viCues: playback.viCues,
            enCues: playback.enCues,
            viOffsetSec: playback.viOffsetSec,
            enOffsetSec: playback.enOffsetSec,
          })
        : undefined,
    [
      isIosClient,
      subMode,
      playback.stackOrder,
      playback.alignedSegments,
      playback.viCues,
      playback.enCues,
      playback.viOffsetSec,
      playback.enOffsetSec,
    ]
  );
  const bilingualSubtitleSettings: BilingualSubtitleSettings = useMemo(() => ({
    visible: subMode !== 'off',
    canToggleStackOrder: subMode === 'both',
    stackOrder: playback.stackOrder,
    onToggleStackOrder: playback.toggleStackOrder,
    syncTarget: playback.syncTarget,
    onSyncTargetChange: playback.setSyncTarget,
    displayedOffsetSec: playback.displayedOffsetSec,
    onNudgeOffset: playback.nudgeOffset,
    onResetOffset: playback.resetOffset,
    viLoadedCount: playback.viLoadedCount,
    enLoadedCount: playback.enLoadedCount,
    viLoading: playback.viLoading,
    enLoading: playback.enLoading,
    viCandidates,
    enCandidates,
    activeViIdx: playback.activeViIdx,
    activeEnIdx: playback.activeEnIdx,
    onSelectViTrack: playback.setSelectedViIdx,
    onSelectEnTrack: playback.setSelectedEnIdx,
    viOffsetSec: playback.viOffsetSec,
    enOffsetSec: playback.enOffsetSec,
    position,
    onPositionChange,
  }), [
    subMode,
    playback.stackOrder,
    playback.toggleStackOrder,
    playback.syncTarget,
    playback.setSyncTarget,
    playback.displayedOffsetSec,
    playback.nudgeOffset,
    playback.resetOffset,
    playback.viLoadedCount,
    playback.enLoadedCount,
    playback.viLoading,
    playback.enLoading,
    viCandidates,
    enCandidates,
    playback.activeViIdx,
    playback.activeEnIdx,
    playback.setSelectedViIdx,
    playback.setSelectedEnIdx,
    playback.viOffsetSec,
    playback.enOffsetSec,
    position,
    onPositionChange,
  ]);
  const slotQualities = useMemo(
    () => (candidate.qualities || []).filter((q) => Boolean(q.playableUrl) && (!q.height || q.height >= 720)),
    [candidate.qualities]
  );
  const hasExternalQualities = slotQualities.length >= 2;
  const matchedQualityIdx = hasExternalQualities && selectedQualityUrl
    ? slotQualities.findIndex((q) => q.playableUrl === selectedQualityUrl)
    : -1;
  const effectiveVariant = hasExternalQualities && matchedQualityIdx >= 0 ? slotQualities[matchedQualityIdx] : null;
  const effectiveSrc = effectiveVariant?.playableUrl || candidate.playableUrl;
  const externalQualityOptions = useMemo(
    () =>
      hasExternalQualities
        ? [
            { index: -1, label: 'Auto' },
            ...slotQualities.map((q, idx) => ({ index: idx, label: q.quality })),
          ]
        : undefined,
    [hasExternalQualities, slotQualities]
  );

  const handleExternalQualitySelect = useCallback(
    (idx: number) => {
      setSelectedQualityUrl(slotQualities[idx]?.playableUrl || '');
    },
    [slotQualities]
  );
  const onExternalQualityChange = hasExternalQualities ? handleExternalQualitySelect : undefined;

  const activeBilingualMeta = useMemo(() => buildSavedBilingualMeta({
    playableUrl: effectiveSrc,
    rawUrl: effectiveVariant?.rawUrl || candidate.rawUrl,
    referer: effectiveVariant ? undefined : candidate.referer,
    needsProxy: effectiveVariant ? undefined : candidate.needsProxy,
    apid: effectiveVariant ? undefined : candidate.apid,
    sourceSig: effectiveVariant?.sourceSig || candidate.sourceSig,
    expiresAt: candidate.expiresAt,
    quality: effectiveVariant?.quality || candidate.quality,
    meta: candidate.meta,
    viSub: viCandidates[playback.activeViIdx] ?? candidate.viSub,
    enSub: enCandidates[playback.activeEnIdx] ?? candidate.enSub,
    originalLanguage,
  }), [
    effectiveSrc,
    effectiveVariant,
    candidate,
    viCandidates,
    playback.activeViIdx,
    enCandidates,
    playback.activeEnIdx,
    originalLanguage,
  ]);
  const realWatchUrl = activeBilingualMeta?.rawUrl || candidate.rawUrl || effectiveSrc;
  const onFailureRef = useRef(onFailure);
  onFailureRef.current = onFailure;
  const realWatchUrlRef = useRef(realWatchUrl);
  realWatchUrlRef.current = realWatchUrl;
  const handlePlayerError = useCallback(() => {
    onFailureRef.current(realWatchUrlRef.current);
  }, []);

  const subtitleOverlay = useMemo(
    () => (
      <LiveBilingualSubtitleOverlay
        subscribe={playback.subscribeActiveTexts}
        getSnapshot={playback.getActiveTextsSnapshot}
        stackOrder={playback.stackOrder}
        mode={subMode}
      />
    ),
    [playback.subscribeActiveTexts, playback.getActiveTextsSnapshot, playback.stackOrder, subMode]
  );

  return (
    <EnhancedMoviePlayer
      ref={onVideoRef}
      src={effectiveSrc}
      poster={poster}
      autoPlay={Boolean(autoPlayAfterFailover)}
      originalLanguage={originalLanguage}
      enableQualityMenu={true}
      externalQualityOptions={externalQualityOptions}
      activeExternalQualityIndex={hasExternalQualities ? matchedQualityIdx : undefined}
      onExternalQualityChange={onExternalQualityChange}
      bilingualSubtitleSettings={bilingualSubtitleSettings}
      bilingualMeta={activeBilingualMeta}
      onError={handlePlayerError}
      movieId={mediaId}
      server={selectedServer}
      audio="bilingual"
      title={title}
      season={season}
      episode={episode}
      isTVShow={type === 'tv'}
      userId={userId}
      onVideoEnded={onVideoEnded}
      endOverlay={endOverlay}
      watchUrl={realWatchUrl}
      cleanHlsInBrowser={false}
      savedTime={savedTime}
      savedDuration={savedDuration}
      savedWatchUrl={savedWatchUrl}
      hasLoadedSavedProgress={hasLoadedSavedProgress}
      disableNativeSubtitles={true}
      audioSettings={audioSettings}
      onAudioSettingsChange={onAudioSettingsChange}
      subMode={subMode}
      subtitleOverlay={subtitleOverlay}
      nativeBilingualCues={nativeBilingualCues}
    />
  );
}
