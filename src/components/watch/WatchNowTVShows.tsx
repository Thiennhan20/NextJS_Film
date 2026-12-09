'use client'

import { useEffect, useState, useRef, useMemo, useCallback } from 'react'
import { motion } from 'framer-motion'
import { useSearchParams, useRouter } from 'next/navigation'
import EnhancedMoviePlayer from '@/components/common/video-player/EnhancedMoviePlayer'
import useAuthStore from '@/store/useAuthStore'
import {
  applyAudioSettings,
  cleanupAudioNodes,
  DEFAULT_AUDIO_SETTINGS,
  detectBestPresetId,
  AUDIO_PRESETS,
  setupAudioNodes,
  type AudioNodes,
  type AudioSettings,
} from '@/lib/audioUtils'
import { extractOriginalUrl, prepareHlsPlayerSource } from '@/lib/hlsProxy'

import WatchNowTVShowsServer1 from './WatchNowTVShowsServer1'
import WatchNowTVShowsServer2 from './WatchNowTVShowsServer2'
import WatchNowTVShowsServer3 from './WatchNowTVShowsServer3'
import BilingualWatchPlayer from './BilingualWatchPlayer'
import BilingualSidebarSection from './BilingualSidebarSection'
import { useBilingualSources } from '@/hooks/useBilingualSources'
import { useBilingualPreferences, useBilingualSubMode } from '@/hooks/useBilingualPlayback'
import {
  isBilingualServer,
  isStandardServer,
  resolveInitialWatchServer,
  subModeToAudioKey,
  type BilingualServerKey,
  type BilingualSubDisplayMode,
  type BilingualSubPosition,
  type SavedBilingualMeta,
  type WatchServerKey,
} from '@/lib/bilingual'
import {
  buildRoomBilingualDataFromSlot,
  saveBilingualLobbyPayload,
} from '@/lib/bilingualStreaming'
import { SignalIcon as Radio, ForwardIcon as SkipForward, ArrowPathIcon as Loader2, ServerIcon, InformationCircleIcon } from '@heroicons/react/24/outline'
import { useTranslations } from 'next-intl'
import api from '@/lib/axios'

// Định nghĩa kiểu TVShow
interface TVShow {
  id: number
  name: string
  duration: string
  year: number | ''
  firstAirDate?: string
  creator: string
  cast: unknown[]
  genre: string
  description: string
  poster: string
  backdrop: string
  trailer: string
  tvShowUrl: string
  scenes: string[]
  totalSeasons?: number
  totalEpisodes?: number
  originalLanguage?: string
}

interface Episode {
  id: number
  name: string
  episode_number: number
  season_number: number
  still_path?: string
  overview?: string
  air_date?: string
}

interface WatchNowTVShowsProps {
  tvShow: TVShow;
  selectedSeason: number;
  selectedEpisode: number;
  episodes: Episode[];
}

export default function WatchNowTVShows({
  tvShow,
  selectedSeason,
  selectedEpisode,
  episodes
}: WatchNowTVShowsProps) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const userId = useAuthStore((s) => (s.user as any)?.id || (s.user as any)?._id)
  const isAuthChecked = useAuthStore((s) => s.isAuthChecked)
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  const [streamPopup, setStreamPopup] = useState<{ type: 'auth' } | { type: 'duplicate', roomId: string } | null>(null)
  const [isCheckingStream, setIsCheckingStream] = useState(false)
  const searchParams = useSearchParams();
  const router = useRouter();
  const t = useTranslations('Watch');
  const tStreaming = useTranslations('StreamingLobby');

  const [selectedServer, setSelectedServer] = useState<WatchServerKey>(() =>
    resolveInitialWatchServer(searchParams.get('server'))
  );
  const hasInitialized = useRef(false);
  const tvPlayerWrapperRef = useRef<HTMLDivElement>(null);

  // Read audio parameter from URL
  const audioFromUrl = searchParams.get('audio');
  const isBilingualMode = isBilingualServer(selectedServer);

  const [selectedAudio, setSelectedAudio] = useState<'vietsub' | 'dubbed' | null>(() => {
    if (audioFromUrl === 'dubbed' || audioFromUrl === 'vietsub') {
      return audioFromUrl;
    }
    return null;
  });

  // Instant Playback States (declared before useBilingualSources so quick-check can inspect saved bilingualMeta)
  const [savedProgress, setSavedProgress] = useState<{
    currentTime: number;
    watchUrl: string;
    audio?: string;
    subMode?: string | null;
    subStackOrder?: string | null;
    subOffset?: number;
    duration?: number;
    subViOffset?: number;
    subEnOffset?: number;
    subViTrack?: number;
    subEnTrack?: number;
    bilingualMeta?: SavedBilingualMeta | null;
  } | null>(null);
  const isBilingualTarget = isBilingualMode || isBilingualServer(searchParams.get('server'));
  const targetAudio = isBilingualTarget ? 'bilingual'
    : selectedAudio || (audioFromUrl === 'dubbed' ? 'dubbed' : 'vietsub');
  const progressKey = [tvShow.id, selectedSeason, selectedEpisode, targetAudio, userId || 'guest'].join(':');
  const [loadedProgressKey, setLoadedProgressKey] = useState('');
  const hasLoadedSavedProgress = isAuthChecked && loadedProgressKey === progressKey;


  const bilingual = useBilingualSources({
    type: 'tv',
    tmdbId: selectedSeason > 0 && selectedEpisode > 0 ? tvShow.id : undefined,
    season: selectedSeason,
    episode: selectedEpisode,
    enabled: isBilingualMode,
    savedMeta: hasLoadedSavedProgress && isBilingualMode ? (savedProgress?.bilingualMeta || null) : null,
    savedTime: hasLoadedSavedProgress && isBilingualMode ? (savedProgress?.currentTime || 0) : 0,
    waitForSavedProgress: !isAuthChecked || !hasLoadedSavedProgress,
    preferQuickCheck: isBilingualMode && Boolean(savedProgress?.bilingualMeta?.rawUrl),
  });

  const [subPosition, setSubPosition] = useState<BilingualSubPosition>(() => {
    if (typeof window !== 'undefined') {
      try {
        const stored = localStorage.getItem('ntn_sub_position');
        if (stored === 'bottom' || stored === 'raised' || stored === 'top') return stored;
      } catch {}
    }
    return 'bottom';
  });

  const handlePositionChange = useCallback((pos: BilingualSubPosition) => {
    setSubPosition(pos);
    try {
      localStorage.setItem('ntn_sub_position', pos);
    } catch {}
  }, []);

  const { subMode: bilingualSubMode, selectSubMode: applyBilingualSubMode } = useBilingualSubMode({
    isBilingualMode,
    audioFromUrl,
    hasLoadedSavedProgress,
    savedSubMode: savedProgress?.subMode,
    progressKey,
    bilingualStatus: bilingual.status,
    hasViSub: bilingual.data?.hasViSub,
    hasEnSub: bilingual.data?.hasEnSub,
    hasBilingualData: Boolean(bilingual.data),
  });


  const [server2Link, setServer2Link] = useState('');
  const [server2Loading, setServer2Loading] = useState(true);
  const [server2Error, setServer2Error] = useState(false);

  // Listen to potential stream error messages posted from iframe proxy
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.data?.type === 'VIDSRC_STREAM_ERROR') {
        setServer2Error(true);
        setServer2Loading(false);
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);
  const [tvShowLinksLoading, setTVShowLinksLoading] = useState(false);
  const [apiSearchCompleted, setApiSearchCompleted] = useState(false);
  const [dataReady, setDataReady] = useState(false);

  // Video Ref
  const videoRef = useRef<HTMLVideoElement>(null);
  const [audioVideoElement, setAudioVideoElement] = useState<HTMLVideoElement | null>(null);
  const [audioSettings, setAudioSettings] = useState<AudioSettings>({ ...DEFAULT_AUDIO_SETTINGS });
  const audioSettingsRef = useRef(audioSettings);
  const audioNodesRef = useRef<AudioNodes | null>(null);

  // Auto-detect best audio preset on mount and on audio device changes
  useEffect(() => {
    let active = true;
    async function applyDetectedPreset() {
      const bestPresetId = await detectBestPresetId();
      if (!active) return;
      const matchedPreset = AUDIO_PRESETS.find(p => p.id === bestPresetId);
      if (matchedPreset) {
        setAudioSettings(prev => ({ ...prev, ...matchedPreset.settings }));
      }
    }
    applyDetectedPreset();
    const handleDeviceChange = () => { applyDetectedPreset(); };
    if (typeof window !== 'undefined' && navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
      navigator.mediaDevices.addEventListener('devicechange', handleDeviceChange);
    }
    return () => {
      active = false;
      if (typeof window !== 'undefined' && navigator.mediaDevices && navigator.mediaDevices.removeEventListener) {
        navigator.mediaDevices.removeEventListener('devicechange', handleDeviceChange);
      }
    };
  }, []);

  const handlePlayerRef = useCallback((node: HTMLVideoElement | null) => {
    videoRef.current = node;
    setAudioVideoElement(node);
  }, []);

  // TV Show Links State
  const [tvShowLinks, setTVShowLinks] = useState({
    embed: '',
    m3u8: '',
    vietsub: '', // Link cho Vietsub
    dubbed: '', // Link cho Lồng Tiếng
    seasonChanged: false,
    currentSeason: 0, // Lưu season hiện tại đã tìm kiếm
  });

  // Instant Playback Active URL States
  const [activeWatchUrl, setActiveWatchUrl] = useState<string>('');
  const [isSavedLinkFatalError, setIsSavedLinkFatalError] = useState(false);


  // Load Saved Progress once auth state is settled and on episode / targetAudio change
  useEffect(() => {
    if (!isAuthChecked) return;
    let cancelled = false;
    async function loadProgress() {
      let savedTime = 0;
      let savedWatchUrl = '';
      let savedAudio = '';
      let savedSubMode: string | null = null;
      let savedSubStackOrder: string | null = null;
      let savedSubOffset = 0;
      let savedDuration = 0;
      let viOffset: number | undefined;
      let enOffset: number | undefined;
      let savedSubViTrack = 0;
      let savedSubEnTrack = 0;
      let savedBilingualMeta: SavedBilingualMeta | null = null;

      if (userId) {
        try {
          const params: Record<string, string> = {
            contentId: String(tvShow.id),
            isTVShow: 'true',
            season: String(selectedSeason),
            episode: String(selectedEpisode)
          };
          if (targetAudio) {
            params.audio = targetAudio;
          }
          const resp = await api.get('/recently-watched', { params });
          if (cancelled) return;
          const item = resp.data?.item;
          savedTime = item?.currentTime || 0;
          savedWatchUrl = item?.watchUrl || '';
          savedAudio = item?.audio || '';
          savedSubMode = item?.subMode ?? null;
          savedSubStackOrder = item?.subStackOrder ?? null;
          savedDuration = item?.duration || 0;
          viOffset = item?.subViOffset;
          enOffset = item?.subEnOffset;
          savedSubOffset = typeof item?.subOffset === 'number' ? item.subOffset : 0;
          savedSubViTrack = typeof item?.subViTrack === 'number' ? item.subViTrack : 0;
          savedSubEnTrack = typeof item?.subEnTrack === 'number' ? item.subEnTrack : 0;
          savedBilingualMeta = item?.bilingualMeta || null;
        } catch { /* ignore */ }
      } else {
        const keyWithAudio = `tvshow-progress-${tvShow.id}-${selectedSeason}-${selectedEpisode}-${targetAudio}`;
        const keyFallback = `tvshow-progress-${tvShow.id}-${selectedSeason}-${selectedEpisode}`;
        let saved = localStorage.getItem(keyWithAudio);
        if (!saved && targetAudio === 'vietsub') {
          const fallbackData = localStorage.getItem(keyFallback);
          if (fallbackData) {
            try {
              const pd = JSON.parse(fallbackData);
              if (!pd.audio || pd.audio === 'vietsub') {
                saved = fallbackData;
              }
            } catch {
              saved = fallbackData;
            }
          }
        }
        if (saved) {
          try {
            const pd = JSON.parse(saved);
            savedTime = pd.currentTime || 0;
            savedWatchUrl = pd.watchUrl || '';
            savedAudio = pd.audio || targetAudio;
            savedSubMode = pd.subMode ?? null;
            savedSubStackOrder = pd.subStackOrder ?? null;
            savedDuration = pd.duration || 0;
            viOffset = pd.subViOffset;
            enOffset = pd.subEnOffset;
            savedSubOffset = typeof pd.subOffset === 'number' ? pd.subOffset : 0;
            savedSubViTrack = typeof pd.subViTrack === 'number' ? pd.subViTrack : 0;
            savedSubEnTrack = typeof pd.subEnTrack === 'number' ? pd.subEnTrack : 0;
            savedBilingualMeta = pd.bilingualMeta || null;
            if (pd.expiresAt && new Date() > new Date(pd.expiresAt)) {
              localStorage.removeItem(keyWithAudio);
              if (targetAudio === 'vietsub') localStorage.removeItem(keyFallback);
              savedTime = 0;
              savedWatchUrl = '';
              savedAudio = '';
              savedSubMode = null;
              savedSubStackOrder = null;
              savedSubOffset = 0;
              savedSubViTrack = 0;
              savedSubEnTrack = 0;
              savedBilingualMeta = null;
            }
          } catch {
            savedTime = parseFloat(saved) || 0;
            savedAudio = targetAudio;
          }
        }
      }

      if (cancelled) return;
      if (savedTime > 0 || savedWatchUrl || savedBilingualMeta) {
        setSavedProgress({
          currentTime: savedTime,
          watchUrl: savedWatchUrl,
          audio: savedAudio || targetAudio,
          subMode: savedSubMode,
          subStackOrder: savedSubStackOrder,
          duration: savedDuration,
          subViOffset: viOffset,
          subEnOffset: enOffset,
          subOffset: savedSubOffset,
          subViTrack: savedSubViTrack,
          subEnTrack: savedSubEnTrack,
          bilingualMeta: savedBilingualMeta,
        });
        if (savedWatchUrl) {
          setActiveWatchUrl(savedWatchUrl);
        } else {
          setActiveWatchUrl('');
        }

      } else {
        setSavedProgress(null);
        setActiveWatchUrl('');
      }
      setLoadedProgressKey(progressKey);
    }

    if (selectedSeason && selectedEpisode) {
      loadProgress();
    }
    return () => {
      cancelled = true;
    };
  }, [tvShow.id, selectedSeason, selectedEpisode, userId, isAuthChecked, targetAudio, progressKey]);

  // Auto-swap on fatal error when background search completes
  useEffect(() => {
    let videoSrc = '';
    if (selectedAudio === 'vietsub' && tvShowLinks.vietsub) {
      videoSrc = tvShowLinks.vietsub;
    } else if (selectedAudio === 'dubbed' && tvShowLinks.dubbed) {
      videoSrc = tvShowLinks.dubbed;
    } else if (tvShowLinks.vietsub) {
      videoSrc = tvShowLinks.vietsub;
    } else if (tvShowLinks.dubbed) {
      videoSrc = tvShowLinks.dubbed;
    } else {
      videoSrc = tvShowLinks.m3u8;
    }

    if (apiSearchCompleted && isSavedLinkFatalError && videoSrc) {
      setActiveWatchUrl(videoSrc);
      setIsSavedLinkFatalError(false);
      const rawVideoSrc = extractOriginalUrl(videoSrc);

      // Update savedProgress to new working source at 0
      setSavedProgress(prev => prev ? { ...prev, watchUrl: rawVideoSrc, currentTime: 0 } : { watchUrl: rawVideoSrc, currentTime: 0 });

      // Save it immediately in database or localStorage
      if (userId) {
        api.post('/recently-watched', {
          contentId: String(tvShow.id), isTVShow: true,
          season: selectedSeason, episode: selectedEpisode,
          server: selectedServer, audio: selectedAudio || '',
          currentTime: 0, duration: 0,
          title: tvShow.name, poster: tvShow.poster,
          watchUrl: rawVideoSrc
        }).catch(() => {});
      } else {
        const key = `tvshow-progress-${tvShow.id}-${selectedSeason}-${selectedEpisode}-${selectedAudio || 'vietsub'}`;
        localStorage.setItem(key, JSON.stringify({
          currentTime: 0, duration: 0, title: tvShow.name, poster: tvShow.poster,
          server: selectedServer, audio: selectedAudio || '',
          watchUrl: rawVideoSrc,
          lastWatched: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
          season: selectedSeason,
          episode: selectedEpisode
        }));
      }
    }
  }, [apiSearchCompleted, isSavedLinkFatalError, tvShowLinks, selectedAudio, userId, tvShow.id, tvShow.name, tvShow.poster, selectedSeason, selectedEpisode, selectedServer]);

  // Server 3 states
  const [server3Links, setServer3Links] = useState({ vietsub: '', dubbed: '', m3u8: '' });
  const [server3M3u8Proxy, setServer3M3u8Proxy] = useState({ vietsub: '', dubbed: '' });
  const [server3Loading, setServer3Loading] = useState(false);
  const [server3SearchCompleted, setServer3SearchCompleted] = useState(false);

  // Detect iOS for native video playback
  const [isIOS, setIsIOS] = useState(false);
  useEffect(() => {
    const ua = navigator.userAgent;
    const ios = /iphone|ipod|ipad/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    setIsIOS(ios);
  }, []);

  // ── Auto Next Episode states ──
  const [autoNextEnabled, setAutoNextEnabled] = useState(false);
  const [showNextEpisodePopup, setShowNextEpisodePopup] = useState(false);
  const [nextEpisodeCountdown, setNextEpisodeCountdown] = useState(5);
  const countdownIntervalRef = useRef<NodeJS.Timeout | null>(null);

  const streamBtnRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (streamBtnRef.current && !streamBtnRef.current.contains(event.target as Node)) {
        setStreamPopup(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    audioSettingsRef.current = audioSettings;
    if (audioNodesRef.current) {
      applyAudioSettings(audioNodesRef.current, audioSettings);
    }
  }, [audioSettings]);

  // Khởi tạo AudioContext cho trình phát inline của server 1 hoặc chế độ song ngữ
  useEffect(() => {
    const canUseAudioEnhance = selectedServer === 'server1' || isBilingualMode;
    if (!canUseAudioEnhance || !audioVideoElement) return;
    let cancelled = false;

    (async () => {
      try {
        const nodes = await setupAudioNodes(audioVideoElement, audioSettingsRef.current);
        if (cancelled) {
          cleanupAudioNodes(nodes);
          return;
        }

        audioNodesRef.current = nodes;
      } catch (error) {
        if (!cancelled) {
          console.warn('Unable to setup audio controls:', error);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (audioNodesRef.current) {
        cleanupAudioNodes(audioNodesRef.current);
        audioNodesRef.current = null;
      }
    };
  }, [audioVideoElement, selectedServer, isBilingualMode]);

  const updateServerInUrl = (server: WatchServerKey, overrideSubMode?: BilingualSubDisplayMode) => {
    const params = new URLSearchParams(searchParams.toString());
    const currentServer = searchParams.get('server');

    params.set('server', server);
    if (isBilingualServer(server)) {
      params.set('audio', subModeToAudioKey(overrideSubMode ?? bilingualSubMode));
    } else if (server === 'server1' || server === 'server3') {
      const nextAudio = selectedAudio || (tvShowLinks.vietsub ? 'vietsub' : tvShowLinks.dubbed ? 'dubbed' : 'vietsub');
      params.set('audio', nextAudio);
    }

    const newUrl = `${window.location.pathname}${params.toString() ? '?' + params.toString() : ''}`;

    if (currentServer !== server || isBilingualServer(server)) {
      if (currentServer !== 'server1' && server === 'server1') {
        router.replace(newUrl, { scroll: false });
      } else {
        router.push(newUrl, { scroll: false });
      }
    }
  };

  // Cập nhật server và URL
  const handleServerChange = (server: WatchServerKey) => {
    if (selectedServer !== server) {
      setSelectedServer(server);
      updateServerInUrl(server);
    }
  };

  const handleSelectBilingualSubMode = (mode: BilingualSubDisplayMode) => {
    const nextAudioKey = applyBilingualSubMode(mode);
    setSavedProgress((prev) => (prev ? { ...prev, subMode: mode } : prev));
    if (isBilingualMode) {
      const params = new URLSearchParams(searchParams.toString());
      params.set('server', selectedServer);
      params.set('audio', nextAudioKey);
      router.replace(`${window.location.pathname}?${params.toString()}`, { scroll: false });
    }
  };

  // Đọc server từ URL khi component mount hoặc URL thay đổi
  useEffect(() => {
    const serverFromUrl = searchParams.get('server');
    if (isStandardServer(serverFromUrl)) {
      setSelectedServer(serverFromUrl);
      hasInitialized.current = true;
    } else if (isBilingualServer(serverFromUrl)) {
      setSelectedServer('bilingual-1');
      hasInitialized.current = true;
    } else {
      // Nếu không có tham số server, mặc định về server1
      setSelectedServer('server1');
      hasInitialized.current = true;
    }
  }, [searchParams]);

  // If URL requested bilingual mode but confirmed full resolve fails strict criteria, fall back to server1
  useEffect(() => {
    if (!isBilingualMode || !isAuthChecked || !hasLoadedSavedProgress) return;
    if (bilingual.data?.quickChecked) return;
    const isUnavailableOrIncomplete =
      bilingual.status === 'empty' ||
      (bilingual.status === 'ready' &&
        !(
          bilingual.data?.available &&
          bilingual.data?.isBilingualReady &&
          bilingual.data?.hasViSub &&
          bilingual.data?.hasEnSub
        ));
    if (!isUnavailableOrIncomplete) return;

    setSelectedServer('server1');
    const params = new URLSearchParams(searchParams.toString());
    params.set('server', 'server1');
    const fallbackAudio = selectedAudio || (tvShowLinks.vietsub ? 'vietsub' : tvShowLinks.dubbed ? 'dubbed' : 'vietsub');
    params.set('audio', fallbackAudio);
    router.replace(`${window.location.pathname}?${params.toString()}`, { scroll: false });
  }, [isBilingualMode, isAuthChecked, hasLoadedSavedProgress, bilingual.status, bilingual.data, selectedAudio, tvShowLinks.vietsub, tvShowLinks.dubbed, searchParams, router]);

  // Sync selectedAudio when audioFromUrl changes
  useEffect(() => {
    const currentLinks = selectedServer === 'server3' ? server3Links : tvShowLinks;
    if (audioFromUrl === 'vietsub' && currentLinks.vietsub && selectedAudio !== 'vietsub') {
      setSelectedAudio('vietsub');
    } else if (audioFromUrl === 'dubbed' && currentLinks.dubbed && selectedAudio !== 'dubbed') {
      setSelectedAudio('dubbed');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioFromUrl, tvShowLinks.vietsub, tvShowLinks.dubbed, server3Links.vietsub, server3Links.dubbed, selectedAudio, selectedServer]);

  // Tự động chọn audio khi có sẵn, ưu tiên từ URL
  useEffect(() => {
    const currentLinks = selectedServer === 'server3' ? server3Links : tvShowLinks;
    if (!selectedAudio) {
      // Nếu URL có tham số audio, ưu tiên sử dụng audio từ URL
      if (audioFromUrl === 'dubbed' && currentLinks.dubbed) {
        setSelectedAudio('dubbed');
        return;
      }
      if (audioFromUrl === 'vietsub' && currentLinks.vietsub) {
        setSelectedAudio('vietsub');
        return;
      }

      // Nếu không có audio từ URL hoặc audio từ URL không khả dụng, chọn mặc định
      if (currentLinks.vietsub && currentLinks.dubbed) {
        setSelectedAudio('vietsub'); // Default to vietsub
        return;
      }

      // Nếu chỉ có một loại audio, tự động chọn
      if (currentLinks.vietsub && !currentLinks.dubbed) {
        setSelectedAudio('vietsub');
        return;
      }
      if (currentLinks.dubbed && !currentLinks.vietsub) {
        setSelectedAudio('dubbed');
        return;
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tvShowLinks.vietsub, tvShowLinks.dubbed, server3Links.vietsub, server3Links.dubbed, selectedAudio, audioFromUrl, selectedServer]);

  // Stream URL hiệu lực cho nút Stream (chỉ Server 1)
  const effectiveStreamUrl = useMemo(() => {
    if (selectedServer !== 'server1') return '';
    if (!apiSearchCompleted || tvShowLinksLoading || !dataReady) return '';
    if (selectedAudio === 'vietsub' && tvShowLinks.vietsub) return tvShowLinks.vietsub;
    if (selectedAudio === 'dubbed' && tvShowLinks.dubbed) return tvShowLinks.dubbed;
    if (tvShowLinks.vietsub) return tvShowLinks.vietsub;
    if (tvShowLinks.dubbed) return tvShowLinks.dubbed;
    return tvShowLinks.m3u8;
  }, [selectedServer, apiSearchCompleted, tvShowLinksLoading, dataReady, selectedAudio, tvShowLinks.vietsub, tvShowLinks.dubbed, tvShowLinks.m3u8]);

  // ── Auto Next Episode Logic ──
  const hasNextEpisode = useMemo(() => {
    if (!episodes || episodes.length === 0) return false;
    const maxEp = Math.max(...episodes.map(ep => ep.episode_number));
    return selectedEpisode < maxEp;
  }, [episodes, selectedEpisode]);

  const goToNextEpisode = useCallback(() => {
    if (!hasNextEpisode) return;
    const nextEp = selectedEpisode + 1;
    setShowNextEpisodePopup(false);
    setNextEpisodeCountdown(5);
    if (countdownIntervalRef.current) { clearInterval(countdownIntervalRef.current); countdownIntervalRef.current = null; }
    // Navigate via URL params
    const params = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '');
    params.set('season', String(selectedSeason));
    params.set('episode', String(nextEp));
    if (typeof window !== 'undefined') {
      window.history.pushState({}, '', `${window.location.pathname}?${params.toString()}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  }, [hasNextEpisode, selectedEpisode, selectedSeason]);

  const handleVideoEnded = useCallback(() => {
    if (selectedServer !== 'server1' && !isBilingualMode) return;
    if (!hasNextEpisode) return;
    setShowNextEpisodePopup(true);
    setNextEpisodeCountdown(5);
    if (autoNextEnabled) {
      countdownIntervalRef.current = setInterval(() => {
        setNextEpisodeCountdown(prev => {
          if (prev <= 1) {
            if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    }
  }, [selectedServer, isBilingualMode, hasNextEpisode, autoNextEnabled]);

  // Auto-navigate when countdown reaches 0
  useEffect(() => {
    if (autoNextEnabled && nextEpisodeCountdown === 0 && showNextEpisodePopup) {
      goToNextEpisode();
    }
  }, [autoNextEnabled, nextEpisodeCountdown, showNextEpisodePopup, goToNextEpisode]);

  // Cleanup countdown on unmount or episode change
  useEffect(() => {
    return () => {
      if (countdownIntervalRef.current) { clearInterval(countdownIntervalRef.current); countdownIntervalRef.current = null; }
    };
  }, [selectedEpisode]);

  // Hide popup when episode changes
  useEffect(() => {
    setShowNextEpisodePopup(false);
    setNextEpisodeCountdown(5);
  }, [selectedEpisode]);

  const handleDismissPopup = useCallback(() => {
    setShowNextEpisodePopup(false);
    setNextEpisodeCountdown(5);
    if (countdownIntervalRef.current) { clearInterval(countdownIntervalRef.current); countdownIntervalRef.current = null; }
  }, []);

  const activeBilingualSlot = useMemo(() => {
    if (!isBilingualMode) return null;
    return bilingual.primarySlot || bilingual.slots.find((s) => s.available) || bilingual.slots[0] || null;
  }, [isBilingualMode, bilingual.primarySlot, bilingual.slots]);

  const canStreamBilingual =
    isBilingualMode &&
    bilingual.status === 'ready' &&
    Boolean(activeBilingualSlot?.available && activeBilingualSlot.playableUrl);
  const canStreamCurrentSource =
    (selectedServer === 'server1' && Boolean(effectiveStreamUrl)) || canStreamBilingual;

  // Handler cho nút Stream: Chuyển hướng trực tiếp sang Sảnh để tạo phòng
  const handleStreamClick = async () => {
    if (!isAuthenticated) {
      setStreamPopup({ type: 'auth' });
      return;
    }

    const isStreamingBilingual = canStreamBilingual && Boolean(activeBilingualSlot);
    const targetStreamUrl = isStreamingBilingual
      ? activeBilingualSlot?.playableUrl || ''
      : effectiveStreamUrl;
    if (!targetStreamUrl) return;

    // Determine effective audio for streaming
    const streamAudio = isStreamingBilingual
      ? 'bilingual'
      : selectedAudio || (tvShowLinks.vietsub ? 'vietsub' : tvShowLinks.dubbed ? 'dubbed' : '');

    // Check for duplicate room first
    setIsCheckingStream(true);
    try {
      const res = await api.get(`/rooms/check-duplicate?movieId=${tvShow.id}&audio=${streamAudio}&season=${selectedSeason}`);
      if (res.data.duplicate) {
        setStreamPopup({ type: 'duplicate', roomId: res.data.existing_room_id });
        setIsCheckingStream(false);
        return; // Don't navigate
      }
    } catch (error) {
      console.error('Error checking duplicate room:', error);
      // Proceed to lobby if check fails
    }
    setIsCheckingStream(false);

    let playlistKey = '';
    if (typeof window !== 'undefined') {
      if (isStreamingBilingual && Array.isArray(episodes) && episodes.length > 0) {
        playlistKey = `watch-party-tvshow-${tvShow.id}-${selectedSeason}-${Date.now()}`;
        try {
          sessionStorage.setItem(
            playlistKey,
            JSON.stringify({
              movieId: String(tvShow.id),
              season: selectedSeason,
              currentEpisode: selectedEpisode,
              title: tvShow.name,
              episodes: episodes.map((ep) => ({
                id: String(ep.id),
                name: ep.name,
                episode_number: ep.episode_number,
                season_number: ep.season_number || selectedSeason,
                still_path: ep.still_path || '',
                air_date: ep.air_date || '',
              })),
            })
          );
        } catch {
          playlistKey = '';
        }
      } else {
        const prefix = `watch-party-tvshow-${tvShow.id}-${selectedSeason}-`;
        let newestMatchedTime = 0;
        for (let i = 0; i < sessionStorage.length; i++) {
          const key = sessionStorage.key(i) || '';
          if (key.startsWith(prefix)) {
            const timestamp = Number(key.split('-').pop()) || 0;
            if (timestamp > newestMatchedTime) {
              newestMatchedTime = timestamp;
              playlistKey = key;
            }
          }
        }
      }
    }

    const params = new URLSearchParams({
      streamUrl: targetStreamUrl,
      title: `${tvShow.name} - S${selectedSeason} E${selectedEpisode}`,
      movieId: String(tvShow.id),
      poster: tvShow.poster || '',
      type: 'tvshow',
      season: String(selectedSeason),
      episode: String(selectedEpisode),
      audio: streamAudio,
    });
    if (playlistKey) {
      params.set('playlistKey', playlistKey);
    }
    if (isStreamingBilingual && activeBilingualSlot) {
      const bilingualData = buildRoomBilingualDataFromSlot(activeBilingualSlot, tvShow.originalLanguage);
      const bilingualKey = saveBilingualLobbyPayload({
        bilingualData,
        movieId: String(tvShow.id),
        season: selectedSeason,
        episode: selectedEpisode,
      });
      if (bilingualKey) {
        params.set('bilingualKey', bilingualKey);
      }
    }
    router.push(`/streaming-lobby?${params.toString()}`);
  };

  const preferences = useBilingualPreferences(savedProgress, hasLoadedSavedProgress);


  const nextEpisodeOverlay = showNextEpisodePopup && hasNextEpisode ? (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/80 backdrop-blur-sm p-2 sm:p-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        className="bg-gray-900/95 border border-gray-600 rounded-xl sm:rounded-2xl px-4 py-2.5 sm:px-8 sm:py-6 flex flex-col items-center gap-1.5 sm:gap-4 shadow-2xl max-w-full sm:max-w-sm max-h-full overflow-y-auto"
      >
        <SkipForward className="w-5 h-5 sm:w-8 sm:h-8 text-emerald-400 shrink-0" />
        <h3 className="text-white text-xs sm:text-lg font-bold text-center leading-tight">
          {t('nextEpisode')}: {selectedEpisode + 1}
        </h3>

        {autoNextEnabled ? (
          <>
            <p className="text-gray-300 text-[11px] sm:text-sm text-center">
              {t('playingNextIn')}
            </p>
            <div className="relative w-10 h-10 sm:w-16 sm:h-16 flex items-center justify-center shrink-0">
              <svg className="absolute inset-0 w-full h-full -rotate-90" viewBox="0 0 64 64">
                <circle cx="32" cy="32" r="28" fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="4" />
                <circle
                  cx="32" cy="32" r="28" fill="none" stroke="url(#countdownGradient)" strokeWidth="4"
                  strokeLinecap="round"
                  strokeDasharray={`${2 * Math.PI * 28}`}
                  strokeDashoffset={`${2 * Math.PI * 28 * (1 - nextEpisodeCountdown / 5)}`}
                  style={{ transition: 'stroke-dashoffset 1s linear' }}
                />
                <defs>
                  <linearGradient id="countdownGradient" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#10b981" />
                    <stop offset="100%" stopColor="#14b8a6" />
                  </linearGradient>
                </defs>
              </svg>
              <span className="text-base sm:text-2xl font-bold text-white">{nextEpisodeCountdown}</span>
            </div>
            <div className="flex flex-wrap justify-center gap-2 sm:gap-3">
              <button
                onClick={goToNextEpisode}
                className="px-3 py-1.5 sm:px-5 sm:py-2.5 rounded-lg bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-white font-semibold text-xs sm:text-sm whitespace-nowrap transition-all shadow-lg hover:shadow-emerald-500/30"
              >
                {t('playNow')}
              </button>
              <button
                onClick={handleDismissPopup}
                className="px-3 py-1.5 sm:px-5 sm:py-2.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-white font-semibold text-xs sm:text-sm whitespace-nowrap transition-colors"
              >
                {t('cancel')}
              </button>
            </div>
          </>
        ) : (
          <div className="flex flex-wrap justify-center gap-2 sm:gap-3">
            <button
              onClick={goToNextEpisode}
              className="px-3 py-1.5 sm:px-5 sm:py-2.5 rounded-lg bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-white font-semibold text-xs sm:text-sm whitespace-nowrap transition-all shadow-lg hover:shadow-emerald-500/30 flex items-center gap-1.5 sm:gap-2"
            >
              <SkipForward className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              {t('nextEpisode')}
            </button>
            <button
              onClick={handleDismissPopup}
              className="px-3 py-1.5 sm:px-5 sm:py-2.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-white font-semibold text-xs sm:text-sm whitespace-nowrap transition-colors"
            >
              {t('dismiss')}
            </button>
          </div>
        )}
      </motion.div>
    </div>
  ) : undefined;

  const shouldMountStandardCrawlers = !isBilingualMode || bilingual.status !== 'loading';

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2 text-white">

      {/* Hidden Server Loaders (deferred while bilingual lookup initializes to avoid network contention) */}
      {shouldMountStandardCrawlers && (
      <div className="hidden">
        <WatchNowTVShowsServer1
          tvShow={tvShow}
          selectedSeason={selectedSeason}
          selectedEpisode={selectedEpisode}
          onLinksChange={(links) => {
            setTVShowLinks(prev => ({ ...prev, ...links }))
          }}
          onLoadingChange={(loading) => {
            setTVShowLinksLoading(loading)
          }}
          onSearchComplete={(completed) => {
            setApiSearchCompleted(completed)
          }}
          onDataReadyChange={(ready) => {
            setDataReady(ready)
          }}
          onEpisodeStreamsChange={(episodes) => {
            if (typeof window !== 'undefined' && Array.isArray(episodes) && episodes.length > 0) {
              const key = `watch-party-tvshow-${tvShow.id}-${selectedSeason}-${Date.now()}`;
              sessionStorage.setItem(key, JSON.stringify({
                movieId: String(tvShow.id),
                season: selectedSeason,
                currentEpisode: selectedEpisode,
                episodes: episodes,
                title: tvShow.name,
              }));
            }
          }}
        />

        <WatchNowTVShowsServer2
          tvShow={tvShow}
          selectedSeason={selectedSeason}
          selectedEpisode={selectedEpisode}
          onLinkChange={setServer2Link}
          onLoadingChange={setServer2Loading}
          onErrorChange={setServer2Error}
        />

        <WatchNowTVShowsServer3
          tvShow={tvShow}
          selectedSeason={selectedSeason}
          selectedEpisode={selectedEpisode}
          server1Ready={apiSearchCompleted}
          onLinksChange={(links) => {
            setServer3Links(links)
          }}
          onM3u8ProxyChange={(m3u8Proxy) => {
            setServer3M3u8Proxy(m3u8Proxy)
          }}
          onLoadingChange={(loading) => {
            setServer3Loading(loading)
          }}
          onSearchComplete={(completed) => {
            setServer3SearchCompleted(completed)
          }}
        />
      </div>
      )}

      {/* 2-Column Responsive Layout on Desktop / Stacked on Mobile */}
      <div className="grid grid-cols-1 lg:grid-cols-12 lg:gap-6 items-start">
        {/* Left Column: Player & Title */}
        <div className="lg:col-span-8 space-y-2">

      {/* Header ngoài player, co giãn theo khung hình */}
      {selectedEpisode > 0 && (
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h3 className="text-white text-xs sm:text-sm md:text-base font-semibold truncate" title={`${tvShow.name} - S${selectedSeason} E${selectedEpisode}`}>
              {tvShow.name} - Season {selectedSeason} Episode {selectedEpisode}
            </h3>
            {((selectedServer === 'server1' && (tvShowLinks.vietsub || tvShowLinks.dubbed)) ||
              (selectedServer === 'server3' && (server3Links.vietsub || server3Links.dubbed))) && (
                <span className="px-2 py-0.5 text-[10px] sm:text-xs font-semibold rounded bg-gradient-to-r from-fuchsia-600 to-pink-600 text-white whitespace-nowrap">
                  {selectedAudio === 'vietsub' ? t('vietsub') :
                    selectedAudio === 'dubbed' ? t('vietnameseDubbed') :
                      (selectedServer === 'server1' ? tvShowLinks.vietsub : server3Links.vietsub) ? t('vietsub') : t('vietnameseDubbed')}
                </span>
              )}
            {isBilingualMode && (
              <span className="px-2 py-0.5 text-[10px] sm:text-xs font-bold rounded bg-gradient-to-r from-cyan-500 to-emerald-500 text-black whitespace-nowrap">
                {bilingualSubMode === 'vi'
                  ? t('bilingualSubVi')
                  : bilingualSubMode === 'en'
                    ? t('bilingualSubEn')
                    : bilingualSubMode === 'off'
                      ? t('bilingualSubOff')
                      : t('bilingualSubBothShort')}
              </span>
            )}
          </div>

          {/* Auto Next + Stream Buttons */}
          {(selectedServer === 'server1' || isBilingualMode) && (
            <div className="flex items-center gap-2">
              {/* Auto Next Toggle */}
              {hasNextEpisode && (
                <button
                  onClick={() => setAutoNextEnabled(prev => !prev)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition-all duration-300 whitespace-nowrap ${
                    autoNextEnabled
                      ? 'bg-gradient-to-r from-emerald-500 to-teal-500 text-white shadow-lg shadow-emerald-500/20 hover:shadow-emerald-500/40'
                      : 'bg-gray-700 text-gray-300 hover:bg-gray-600'
                  }`}
                  title={autoNextEnabled ? t('autoNextOn') : t('autoNextOff')}
                >
                  <SkipForward className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                  <span className="hidden sm:inline">{t('autoNext')}</span>
                </button>
              )}

              {/* Stream Button */}
              {canStreamCurrentSource && (
                <div className="relative" ref={streamBtnRef}>
                  <button
                    onClick={handleStreamClick}
                    disabled={isCheckingStream}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gradient-to-r from-yellow-500 to-amber-500 text-black text-xs sm:text-sm font-semibold hover:from-yellow-400 hover:to-amber-400 disabled:opacity-70 transition-all duration-300 shadow-lg shadow-yellow-500/20 hover:shadow-yellow-500/40 whitespace-nowrap"
                    title={t('startWatchParty')}
                  >
                    {isCheckingStream ? <Loader2 className="h-3.5 w-3.5 sm:h-4 sm:w-4 animate-spin" /> : <Radio className="h-3.5 w-3.5 sm:h-4 sm:w-4" />}
                    <span className="hidden sm:inline">{t('stream')}</span>
                  </button>

                  {/* Auth/Duplicate notification dropdown */}
                  {streamPopup && (
                    <div className="absolute top-full right-0 mt-2 p-3 bg-gray-900/95 backdrop-blur-sm border border-yellow-500/30 rounded-xl shadow-2xl z-50 w-64 md:w-72">
                      {streamPopup.type === 'auth' ? (
                        <>
                          <p className="text-sm text-white mb-2.5">{t('signInRequired')}</p>
                          <div className="flex gap-2">
                            <button
                              onClick={() => router.push('/login')}
                              className="flex-1 px-3 py-1.5 bg-yellow-500 text-black text-xs font-semibold rounded-lg hover:bg-yellow-400 transition-colors"
                            >
                              {t('signIn')}
                            </button>
                            <button
                              onClick={() => setStreamPopup(null)}
                              className="px-3 py-1.5 bg-gray-700 text-white text-xs font-semibold rounded-lg hover:bg-gray-600 transition-colors"
                            >
                              ✕
                            </button>
                          </div>
                        </>
                      ) : streamPopup.type === 'duplicate' ? (
                        <>
                          <p className="text-sm text-red-400 mb-2.5 font-medium leading-tight">{tStreaming('duplicateRoomError')}</p>
                          <div className="flex gap-2">
                            <button
                              onClick={() => {
                                if (!isAuthenticated) {
                                  setStreamPopup({ type: 'auth' });
                                  return;
                                }
                                router.push(`/streaming-room?room=${streamPopup.roomId}`);
                              }}
                              className="flex-1 px-3 py-1.5 bg-gradient-to-r from-yellow-500 to-amber-500 text-black text-xs font-semibold rounded-lg hover:from-yellow-400 hover:to-amber-400 transition-colors flex items-center justify-center gap-1.5"
                            >
                              <Radio className="w-3 h-3" />
                              {tStreaming('goToExistingRoom')}
                            </button>
                            <button
                              onClick={() => setStreamPopup(null)}
                              className="px-3 py-1.5 bg-gray-700 text-white text-xs font-semibold rounded-lg hover:bg-gray-600 transition-colors"
                            >
                              ✕
                            </button>
                          </div>
                        </>
                      ) : null}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div ref={tvPlayerWrapperRef} className="watch-player-wrapper relative w-full rounded-lg bg-black/50 aspect-video">
        {selectedEpisode === 0 ? (
          <div className="flex items-center justify-center h-full text-white">
            <div className="flex flex-col items-center gap-4">
              <svg className="w-12 h-12 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 4V2a1 1 0 011-1h8a1 1 0 011 1v2h4a1 1 0 110 2h-1v12a2 2 0 01-2 2H6a2 2 0 01-2-2V6H3a1 1 0 110-2h4z" />
              </svg>
              <p className="text-lg font-semibold">{t('selectEpisodeFirst')}</p>
              <p className="text-sm text-gray-400">{t('chooseEpisode')}</p>
            </div>
          </div>
        ) : isBilingualMode ? (
          <BilingualWatchPlayer
            key={progressKey}
            mediaId={tvShow.id}
            type="tv"
            title={`${tvShow.name} - S${selectedSeason}E${selectedEpisode}`}
            poster={tvShow.poster}
            season={selectedSeason}
            episode={selectedEpisode}
            userId={typeof userId === 'string' ? userId : undefined}
            selectedServer={selectedServer as BilingualServerKey}
            status={bilingual.status}
            activeSlot={activeBilingualSlot}
            slots={bilingual.slots}
            hasLoadedSavedProgress={hasLoadedSavedProgress}
            savedTime={savedProgress?.currentTime}
            savedWatchUrl={savedProgress?.watchUrl}
            subMode={bilingualSubMode}
            onVideoRef={handlePlayerRef}
            onSelectServer={(srv) => handleServerChange(srv)}
            onSwitchToServer1={() => handleServerChange('server1')}
            onVideoEnded={handleVideoEnded}
            endOverlay={nextEpisodeOverlay}
            audioSettings={audioSettings}
            onAudioSettingsChange={setAudioSettings}
            originalLanguage={tvShow.originalLanguage || bilingual.data?.originalLanguage}
            isQuickChecked={Boolean(bilingual.data?.quickChecked)}
            canAutoFullResolve={bilingual.canAutoFullResolve}
            onRequireFullResolve={bilingual.refetchFull}
            preferences={preferences}
            position={subPosition}
            onPositionChange={handlePositionChange}
            videoEl={audioVideoElement}
            savedDuration={savedProgress?.duration}
          />
        ) : selectedServer === 'server1' ? (
          (() => {
            const currentAudio = selectedAudio || (audioFromUrl === 'dubbed' || audioFromUrl === 'vietsub' ? audioFromUrl : null);
            let videoSrc = '';
            let effectiveAudio: 'vietsub' | 'dubbed' | null = null;
            if (currentAudio === 'vietsub' && tvShowLinks.vietsub) {
              videoSrc = tvShowLinks.vietsub;
              effectiveAudio = 'vietsub';
            } else if (currentAudio === 'dubbed' && tvShowLinks.dubbed) {
              videoSrc = tvShowLinks.dubbed;
              effectiveAudio = 'dubbed';
            } else if (!currentAudio && tvShowLinks.vietsub) {
              videoSrc = tvShowLinks.vietsub;
              effectiveAudio = 'vietsub';
            } else if (!currentAudio && tvShowLinks.dubbed) {
              videoSrc = tvShowLinks.dubbed;
              effectiveAudio = 'dubbed';
            } else if (tvShowLinks.vietsub) {
              videoSrc = tvShowLinks.vietsub;
              effectiveAudio = 'vietsub';
            } else if (tvShowLinks.dubbed) {
              videoSrc = tvShowLinks.dubbed;
              effectiveAudio = 'dubbed';
            } else {
              videoSrc = tvShowLinks.m3u8;
              effectiveAudio = null;
            }

            const canPlaySaved = activeWatchUrl && !isSavedLinkFatalError;

            if (!hasLoadedSavedProgress || (!canPlaySaved && (!apiSearchCompleted || tvShowLinksLoading || !dataReady))) {
              if (isSavedLinkFatalError) {
                return (
                  <div className="flex items-center justify-center h-full text-white">
                    <div className="flex flex-col items-center gap-4">
                      <motion.div
                        animate={{ rotate: 360 }}
                        transition={{ repeat: Infinity, duration: 1.5, ease: 'linear' }}
                        className="w-12 h-12 border-4 border-yellow-500 border-t-transparent rounded-full"
                      />
                      <p className="text-sm text-gray-400">{t('oldSourceExpired')}</p>
                    </div>
                  </div>
                );
              }
              return (
                <div className="flex items-center justify-center h-full text-white">
                  <div className="flex flex-col items-center gap-4">
                    <motion.div
                      animate={{ rotate: 360 }}
                      transition={{ repeat: Infinity, duration: 1.5, ease: 'linear' }}
                      className="w-12 h-12 border-4 border-red-500 border-t-transparent rounded-full"
                    />
                    <p className="text-sm text-gray-400">{t('pleaseWait')}</p>
                  </div>
                </div>
              );
            }

            const playUrl = activeWatchUrl || videoSrc;
            const hasVideoSource = playUrl || tvShowLinks.vietsub || tvShowLinks.dubbed || tvShowLinks.m3u8;

            if (!hasVideoSource) {
              return (
                <div className="flex items-center justify-center h-full text-white">
                  <div className="flex flex-col items-center gap-4">
                    <svg className="w-12 h-12 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <p className="text-lg font-semibold">{t('noVideoSource')}</p>
                    <p className="text-sm text-gray-400">{t('tryAnotherServer')}</p>
                  </div>
                </div>
              );
            }

            const playerAudio = effectiveAudio || currentAudio || 'vietsub';

            return playUrl ? (
              (() => {
                const preparedPlaySource = prepareHlsPlayerSource(playUrl);

                return (
              <EnhancedMoviePlayer
                key={`${selectedSeason}-${selectedEpisode}-${playerAudio}`}
                ref={handlePlayerRef}
                src={preparedPlaySource.src}
                poster={tvShow.poster}
                autoPlay={false}
                originalLanguage={tvShow.originalLanguage || bilingual.data?.originalLanguage}
                movieId={tvShow.id}
                server={selectedServer}
                audio={playerAudio}
                title={tvShow.name}
                season={selectedSeason}
                episode={selectedEpisode}
                isTVShow={true}
                userId={typeof userId === 'string' ? userId : undefined}
                onVideoEnded={handleVideoEnded}
                watchUrl={preparedPlaySource.watchUrl}
                cleanHlsInBrowser={preparedPlaySource.cleanHlsInBrowser}
                latestWatchUrl={apiSearchCompleted ? extractOriginalUrl(videoSrc) : undefined}
                savedTime={savedProgress?.currentTime}
                savedWatchUrl={savedProgress?.watchUrl}
                hasLoadedSavedProgress={hasLoadedSavedProgress}
                onUpdateSource={(newUrl) => {
                  const rawUrl = extractOriginalUrl(newUrl);
                  setActiveWatchUrl(rawUrl);
                  setSavedProgress(prev => prev ? { ...prev, watchUrl: rawUrl, currentTime: 0 } : { watchUrl: rawUrl, currentTime: 0 });
                }}
                onError={() => {
                  if (activeWatchUrl && !apiSearchCompleted) {
                    setIsSavedLinkFatalError(true);
                  }
                }}
                audioSettings={selectedServer === 'server1' ? audioSettings : undefined}
                onAudioSettingsChange={selectedServer === 'server1' ? setAudioSettings : undefined}
                endOverlay={nextEpisodeOverlay}
              />
                );
              })()
            ) : (
              <div className="flex items-center justify-center h-full text-white text-lg font-semibold">
                {t('noVideoSource')}
              </div>
            );
          })()
        ) : selectedServer === 'server2' ? (
          (() => {
            if (server2Loading) {
              return (
                <div className="flex items-center justify-center h-full text-white">
                  <div className="flex flex-col items-center gap-4">
                    <motion.div
                      animate={{ rotate: 360 }}
                      transition={{ repeat: Infinity, duration: 1.5, ease: 'linear' }}
                      className="w-12 h-12 border-4 border-amber-500 border-t-transparent rounded-full"
                    />
                    <div className="text-center">
                      <p className="text-sm font-medium text-white">{t('connectingToServer2')}</p>
                      <p className="text-xs text-gray-400 mt-1">{t('pleaseWait')}</p>
                    </div>
                  </div>
                </div>
              );
            }

            if (server2Error) {
              return (
                <div className="flex items-center justify-center h-full text-white">
                  <div className="flex flex-col items-center gap-4 text-center px-4">
                    <svg className="w-12 h-12 text-amber-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <p className="text-lg font-semibold">{t('noVideoSource')}</p>
                    <p className="text-sm text-gray-400">{t('tryAnotherServer')}</p>
                  </div>
                </div>
              );
            }

            if (!server2Link) {
              return (
                <div className="flex items-center justify-center h-full text-white">
                  <div className="flex flex-col items-center gap-4">
                    <motion.div
                      animate={{ rotate: 360 }}
                      transition={{ repeat: Infinity, duration: 1.5, ease: 'linear' }}
                      className="w-12 h-12 border-4 border-amber-500 border-t-transparent rounded-full"
                    />
                    <p className="text-sm text-gray-400">{t('pleaseWait')}</p>
                  </div>
                </div>
              );
            }

            // Unwrap embed-proxy if present (ensures direct player playback even with cached proxy links)
            let finalServer2Link = server2Link;
            if (server2Link && server2Link.includes('/api/vidsrc/embed-proxy')) {
              try {
                const u = new URL(server2Link, typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000');
                const original = u.searchParams.get('url');
                if (original) finalServer2Link = original;
              } catch {}
            }

            return (
              <iframe
                key={`${finalServer2Link}-${selectedSeason}-${selectedEpisode}`}
                src={finalServer2Link}
                className="w-full h-full"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                allowFullScreen
                title={`${tvShow.name} - Season ${selectedSeason} Episode ${selectedEpisode} - Server 2`}
                referrerPolicy="origin"
                style={{ minWidth: '100%', minHeight: '100%', border: 'none' }}
              />
            );
          })()
        ) : selectedServer === 'server3' ? (
          (() => {
            if (!server3SearchCompleted || server3Loading) {
              return (
                <div className="flex items-center justify-center h-full text-white">
                  <div className="flex flex-col items-center gap-4">
                    <motion.div
                      animate={{ rotate: 360 }}
                      transition={{ repeat: Infinity, duration: 1.5, ease: 'linear' }}
                      className="w-12 h-12 border-4 border-red-500 border-t-transparent rounded-full"
                    />
                    <p className="text-sm text-gray-400">{t('pleaseWait')}</p>
                  </div>
                </div>
              );
            }

            const hasVideoSource = server3Links.vietsub || server3Links.dubbed || server3Links.m3u8;
            if (server3SearchCompleted && !server3Loading && !hasVideoSource) {
              return (
                <div className="flex items-center justify-center h-full text-white">
                  <div className="flex flex-col items-center gap-4">
                    <svg className="w-12 h-12 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <p className="text-lg font-semibold">{t('noVideoSource')}</p>
                    <p className="text-sm text-gray-400">{t('tryAnotherServer')}</p>
                  </div>
                </div>
              );
            }

            // Server 3 sử dụng iframe 100%
            let embedSrc = '';
            if (selectedAudio === 'vietsub' && server3Links.vietsub) {
              embedSrc = server3Links.vietsub;
            } else if (selectedAudio === 'dubbed' && server3Links.dubbed) {
              embedSrc = server3Links.dubbed;
            } else if (server3Links.vietsub) {
              embedSrc = server3Links.vietsub;
            } else if (server3Links.dubbed) {
              embedSrc = server3Links.dubbed;
            } else {
              embedSrc = server3Links.m3u8;
            }

            // Unwrap embed-proxy if present (ensures direct player playback even with cached proxy links)
            let finalEmbedSrc = embedSrc;
            if (embedSrc && embedSrc.includes('/api/server3/embed-proxy')) {
              try {
                const u = new URL(embedSrc, typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000');
                const original = u.searchParams.get('url');
                if (original) finalEmbedSrc = original;
              } catch {}
            }

            // On iOS: use native <video> with proxied M3U8 URL if available
            if (isIOS) {
              let m3u8Src = '';
              if (selectedAudio === 'vietsub' && server3M3u8Proxy.vietsub) {
                m3u8Src = server3M3u8Proxy.vietsub;
              } else if (selectedAudio === 'dubbed' && server3M3u8Proxy.dubbed) {
                m3u8Src = server3M3u8Proxy.dubbed;
              } else if (server3M3u8Proxy.vietsub) {
                m3u8Src = server3M3u8Proxy.vietsub;
              } else if (server3M3u8Proxy.dubbed) {
                m3u8Src = server3M3u8Proxy.dubbed;
              }

              if (m3u8Src) {
                return (
                  <video
                    key={`${selectedSeason}-${selectedEpisode}-${m3u8Src}`}
                    src={m3u8Src}
                    className="w-full h-full bg-black"
                    controls
                    autoPlay
                    playsInline
                    title={`${tvShow.name} - Season ${selectedSeason} Episode ${selectedEpisode} - Server 3`}
                  />
                );
              }
            }

            // Embed iframe for Server 3
            return finalEmbedSrc ? (
              <iframe
                key={`${selectedSeason}-${selectedEpisode}-${finalEmbedSrc}`}
                src={finalEmbedSrc}
                className="w-full h-full"
                sandbox="allow-scripts allow-same-origin allow-forms allow-presentation"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                allowFullScreen
                title={`${tvShow.name} - Season ${selectedSeason} Episode ${selectedEpisode} - Server 3`}
                referrerPolicy="origin"
                style={{ minWidth: '100%', minHeight: '100%', border: 'none' }}
              />
            ) : (
              <div className="flex items-center justify-center h-full text-white text-lg font-semibold">
                {t('noVideoSource')}
              </div>
            );
          })()
        ) : (
          <div className="flex items-center justify-center h-full text-white">
            <div className="flex flex-col items-center gap-4">
              <motion.div
                animate={{ rotate: 360 }}
                transition={{ repeat: Infinity, duration: 1.5, ease: 'linear' }}
                className="w-12 h-12 border-4 border-red-500 border-t-transparent rounded-full"
              />
              <p className="text-sm text-gray-400">{t('loading')}</p>
            </div>
          </div>
        )}
      </div>
        </div>

        {/* Right Column: Sleek Server & Audio Control Sidebar Card */}
        <div className="mt-3 lg:mt-6 lg:col-span-4">
          <div className="rounded-2xl border border-white/[0.08] bg-[#111318] p-4 sm:p-5 shadow-2xl shadow-black/40 space-y-4">
            {/* Header Bar */}
            <div className="flex items-center gap-2 border-b border-white/[0.07] pb-3">
              <ServerIcon className="h-4 w-4 sm:h-5 sm:w-5 text-yellow-300 shrink-0" />
              <h3 className="text-sm sm:text-base font-black text-white">{t('serverSelection')}</h3>
            </div>

            {/* Tier 1: Vietsub / Dubbed */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h4 className={`text-xs sm:text-sm font-black ${!isBilingualMode ? 'text-yellow-300' : 'text-white/85'}`}>
                  {t('standardGroupTitle')}
                </h4>
                {!isBilingualMode && (
                  <span className="rounded-full bg-yellow-400/15 border border-yellow-400/30 px-2 py-0.5 text-[10px] font-bold text-yellow-300">
                    {t('bilingualSelected')}
                  </span>
                )}
              </div>

              {/* Server Buttons */}
              <div>
                <div className="mb-2 text-xs font-bold text-white/60">
                  {t('servers')}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className={`rounded-xl px-3.5 py-2 text-xs font-black transition-all ${
                      selectedServer === 'server1'
                        ? 'border border-yellow-400/70 bg-yellow-400/15 text-yellow-300 shadow-lg shadow-yellow-400/10'
                        : 'bg-[#1b1e24] text-white/70 hover:bg-[#22252c] hover:text-white border border-white/10'
                    }`}
                    onClick={() => handleServerChange('server1')}
                  >
                    {t('server1')}
                  </button>

                  <button
                    type="button"
                    className={`rounded-xl px-3.5 py-2 text-xs font-black transition-all ${
                      selectedServer === 'server2'
                        ? 'border border-yellow-400/70 bg-yellow-400/15 text-yellow-300 shadow-lg shadow-yellow-400/10'
                        : 'bg-[#1b1e24] text-white/70 hover:bg-[#22252c] hover:text-white border border-white/10'
                    }`}
                    onClick={() => handleServerChange('server2')}
                  >
                    {t('server2')}
                  </button>

                  <button
                    type="button"
                    className={`rounded-xl px-3.5 py-2 text-xs font-black transition-all ${
                      selectedServer === 'server3'
                        ? 'border border-yellow-400/70 bg-yellow-400/15 text-yellow-300 shadow-lg shadow-yellow-400/10'
                        : 'bg-[#1b1e24] text-white/70 hover:bg-[#22252c] hover:text-white border border-white/10'
                    }`}
                    onClick={() => handleServerChange('server3')}
                  >
                    {t('server3')}
                  </button>
                </div>
              </div>
            </div>

            {/* Audio Options */}
            {selectedServer === 'server1' && (
              <div>
                <div className="mb-2 text-xs font-bold text-white/60">
                  {t('audio')}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {tvShowLinks.vietsub && (
                    <button
                      type="button"
                      className={`rounded-xl px-3.5 py-2 text-xs font-black transition-all ${
                        (selectedAudio === 'vietsub' || (!selectedAudio && (audioFromUrl === 'vietsub' || !audioFromUrl)))
                          ? 'border border-pink-500/50 bg-pink-500/[0.08] text-pink-300 shadow-lg shadow-pink-500/10'
                          : 'bg-[#1b1e24] text-white/70 hover:bg-[#22252c] hover:text-white border border-white/10'
                      }`}
                      onClick={() => {
                        setSelectedAudio('vietsub');
                        const params = new URLSearchParams(searchParams.toString());
                        params.set('audio', 'vietsub');
                        router.push(`${window.location.pathname}?${params.toString()}`, { scroll: false });
                      }}
                    >
                      {t('vietsub')}
                    </button>
                  )}
                  {tvShowLinks.dubbed && (
                    <button
                      type="button"
                      className={`rounded-xl px-3.5 py-2 text-xs font-black transition-all ${
                        (selectedAudio === 'dubbed' || (!selectedAudio && audioFromUrl === 'dubbed'))
                          ? 'border border-pink-500/50 bg-pink-500/[0.08] text-pink-300 shadow-lg shadow-pink-500/10'
                          : 'bg-[#1b1e24] text-white/70 hover:bg-[#22252c] hover:text-white border border-white/10'
                      }`}
                      onClick={() => {
                        setSelectedAudio('dubbed');
                        const params = new URLSearchParams(searchParams.toString());
                        params.set('audio', 'dubbed');
                        router.push(`${window.location.pathname}?${params.toString()}`, { scroll: false });
                      }}
                    >
                      {t('dubbed')}
                    </button>
                  )}
                  {!tvShowLinks.vietsub && !tvShowLinks.dubbed && (
                    <span className="rounded-xl px-3.5 py-2 text-xs font-black bg-[#1b1e24] text-white/40 border border-white/10">
                      None
                    </span>
                  )}
                </div>
              </div>
            )}

            {selectedServer === 'server2' && (
              <div className="space-y-3">
                <div>
                  <div className="mb-2 text-xs font-bold text-white/60">
                    {t('audio')}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-xl px-3.5 py-2 text-xs font-black bg-[#1b1e24] text-white/40 border border-white/10">
                      None
                    </span>
                  </div>
                </div>

                {/* Server 2 Subtitle Tip */}
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/20 bg-amber-500/[0.07] p-2.5 text-xs text-amber-200/90 backdrop-blur-md">
                  <InformationCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  <span className="leading-relaxed">{t('server2SubtitleTip')}</span>
                </div>
              </div>
            )}

            {selectedServer === 'server3' && (
              <div className="space-y-3">
                {(server3Links.vietsub || server3Links.dubbed) && (
                  <div>
                    <div className="mb-2 text-xs font-bold text-white/60">
                      {t('audio')}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {server3Links.vietsub && (
                        <button
                          type="button"
                          className={`rounded-xl px-3.5 py-2 text-xs font-black transition-all ${
                            (selectedAudio === 'vietsub' || (!selectedAudio && (audioFromUrl === 'vietsub' || !audioFromUrl)))
                              ? 'border border-pink-500/50 bg-pink-500/[0.08] text-pink-300 shadow-lg shadow-pink-500/10'
                              : 'bg-[#1b1e24] text-white/70 hover:bg-[#22252c] hover:text-white border border-white/10'
                          }`}
                          onClick={() => {
                            setSelectedAudio('vietsub');
                            const params = new URLSearchParams(searchParams.toString());
                            params.set('audio', 'vietsub');
                            router.push(`${window.location.pathname}?${params.toString()}`, { scroll: false });
                          }}
                        >
                          {t('vietsub')}
                        </button>
                      )}
                      {server3Links.dubbed && (
                        <button
                          type="button"
                          className={`rounded-xl px-3.5 py-2 text-xs font-black transition-all ${
                            (selectedAudio === 'dubbed' || (!selectedAudio && audioFromUrl === 'dubbed'))
                              ? 'border border-pink-500/50 bg-pink-500/[0.08] text-pink-300 shadow-lg shadow-pink-500/10'
                              : 'bg-[#1b1e24] text-white/70 hover:bg-[#22252c] hover:text-white border border-white/10'
                          }`}
                          onClick={() => {
                            setSelectedAudio('dubbed');
                            const params = new URLSearchParams(searchParams.toString());
                            params.set('audio', 'dubbed');
                            router.push(`${window.location.pathname}?${params.toString()}`, { scroll: false });
                          }}
                        >
                          {t('dubbed')}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Server 3 Adblock Tip */}
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/20 bg-amber-500/[0.07] p-2.5 text-xs text-amber-200/90 backdrop-blur-md">
                  <InformationCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  <span className="leading-relaxed">{t('server3AdblockTip')}</span>
                </div>
              </div>
            )}

            {/* Tier 2: Song ngữ Anh-Việt (Always visible) */}
            <BilingualSidebarSection
              onCheck={() => bilingual.refetch()}
              isActive={isBilingualMode}
              selectedServer={selectedServer}
              status={bilingual.status}
              slots={bilingual.slots}
              hasViSub={bilingual.status === 'available' || Boolean(bilingual.data?.hasViSub)}
              hasEnSub={bilingual.status === 'available' || Boolean(bilingual.data?.hasEnSub)}
              subMode={bilingualSubMode}
              onSelectServer={(srv) => handleServerChange(srv)}
              onSelectSubMode={handleSelectBilingualSubMode}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
