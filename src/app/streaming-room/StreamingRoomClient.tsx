'use client';

import { useEffect, useRef, useState, useCallback, useMemo, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import Image from 'next/image';
import {
  ClipboardDocumentIcon as Copy, CheckIcon as Check, ArrowLeftIcon as ArrowLeft, UsersIcon as Users, HashtagIcon as Hash,
  StarIcon as Crown, LockClosedIcon as Lock, LockOpenIcon as Unlock, ArrowRightOnRectangleIcon as LogOut, SignalIcon as Radio, ClockIcon as Clock, ExclamationTriangleIcon as AlertTriangle, ShareIcon as Share2, ChevronDownIcon as ChevronDown,
  EyeIcon, EyeSlashIcon, UserMinusIcon as UserMinus, PlusIcon as Plus
} from '@heroicons/react/24/outline';
import InviteFriendsModal from '@/components/streaming/InviteFriendsModal';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import useAuthStore from '@/store/useAuthStore';
import EnhancedMoviePlayer from '@/components/common/video-player/EnhancedMoviePlayer';
import { LiveBilingualSubtitleOverlay } from '@/components/watch/BilingualSubtitleOverlay';
import { isAppleTouchDevice } from '@/components/common/video-player/fullscreenUtils';
import { prepareHlsPlayerSource } from '@/lib/hlsProxy';
import {
  getBilingualApiBaseUrl,
  type BilingualResolveResponse,
  type BilingualSubDisplayMode,
  type BilingualSubPosition,
  type BilingualSubtitleSettings,
} from '@/lib/bilingual';
import { buildNativeBilingualCues } from '@/lib/vttBilingual';
import { useBilingualPlayback } from '@/hooks/useBilingualPlayback';
import { getFirstAvailableBilingualSlot } from '@/hooks/useBilingualSources';
import {
  buildRoomBilingualDataFromSlot,
  buildRoomPlayerKey,
  computeProactiveRefreshDelayMs,
  isBilingualStreamAudio,
  mergeRefreshedBilingualData,
  type RoomBilingualData,
} from '@/lib/bilingualStreaming';
import { useWatchPartySocket, type RoomStatus, type ChatMessage, type EpisodePlaylistItem } from '@/hooks/useWatchPartySocket';
import { resolveWatchPartyLockState } from '@/lib/watchPartyPlaybackLock';
import { RoomChatInput } from '@/components/streaming/RoomChatInput';
import { RoomFloatingEmojis, type RoomFloatingEmojisRef } from '@/components/streaming/RoomFloatingEmojis';
import { useTranslations } from 'next-intl';
import api from '@/lib/axios';

// ─── Helpers: Match Movie Cache by ID & Title ───────────────

function normalizeTitle(raw: string): string {
  return (raw || '')
    .replace(/\s+-\s+S\d+\s+E\d+\s*$/i, '')
    .replace(/\s+-\s+E\d+\s*$/i, '')
    .replace(/\s+-\s+Tập\s*\d+\s*$/i, '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

function isMatchingMovie(params: {
  targetMovieId?: string | null;
  targetTitle?: string | null;
  cachedMovieId?: string | null;
  cachedTitle?: string | null;
}): boolean {
  const targetId = (params.targetMovieId || '').trim();
  const cachedId = (params.cachedMovieId || '').trim();
  const targetTitle = normalizeTitle(params.targetTitle || '');
  const cachedTitle = normalizeTitle(params.cachedTitle || '');

  const hasIdComparison = Boolean(targetId && cachedId);
  const idMatched = hasIdComparison && targetId === cachedId;

  const hasTitleComparison = Boolean(targetTitle && cachedTitle);
  const titleMatched = hasTitleComparison && (
    targetTitle === cachedTitle ||
    (targetTitle.length >= 3 && cachedTitle.length >= 3 && (targetTitle.includes(cachedTitle) || cachedTitle.includes(targetTitle)))
  );

  // 1. Ưu tiên so sánh ID trước: nếu cả hai đều có ID và trùng khớp -> Nhận cache
  if (idMatched) return true;

  // 2. Tiếp theo so sánh tên phim: nếu tên phim trùng khớp -> Nhận cache
  if (titleMatched) return true;

  // 3. Nếu 2 cái không có / không khớp -> Tuyệt đối KHÔNG nhận cache
  return false;
}

// ─── Streaming Room Content ─────────────────────────────────

function StreamingRoomContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const isAuthChecked = useAuthStore((s) => s.isAuthChecked);
  const token = useAuthStore((s) => s.token);

  const roomId = searchParams.get('room');
  const streamUrlFromParams = searchParams.get('streamUrl') || '';
  const titleFromParams = searchParams.get('title') || '';
  const playlistKeyFromParams = searchParams.get('playlistKey') || '';
  const movieIdFromParams = searchParams.get('movieId') || searchParams.get('movie_id') || '';
  const typeFromParams = (searchParams.get('type') || searchParams.get('contentType') || searchParams.get('content_type') || '') as RoomStatus['content_type'];
  const audioFromParams = searchParams.get('audio') || '';
  const t = useTranslations('StreamingRoom');

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const userId = (user as any)?.id || (user as any)?._id || '';

  // ─── State ──────────────────────────────────────────────

  const [roomStatus, setRoomStatus] = useState<RoomStatus | null>(null);
  const [streamUrl, setStreamUrl] = useState(streamUrlFromParams);
  const [roomTitle, setRoomTitle] = useState(titleFromParams);
  const [roomMovieId, setRoomMovieId] = useState<string>(movieIdFromParams);
  const [roomAudio, setRoomAudio] = useState<'vietsub' | 'dubbed' | 'bilingual' | ''>(() =>
    isBilingualStreamAudio(audioFromParams)
      ? 'bilingual'
      : audioFromParams === 'vietsub' || audioFromParams === 'dubbed'
        ? audioFromParams
        : ''
  );
  const [bilingualData, setBilingualData] = useState<RoomBilingualData | null>(null);
  const isBilingualRoom = roomAudio === 'bilingual';
  const preparedStreamSource = useMemo(() => {
    if (isBilingualRoom || /(?:\/api\/bilingual\/(?:hls-proxy|session\/)|\/hls-proxy(?:\?|$))/i.test(streamUrl)) {
      return {
        src: streamUrl,
        watchUrl: streamUrl,
        cleanHlsInBrowser: false,
      };
    }
    return prepareHlsPlayerSource(streamUrl);
  }, [isBilingualRoom, streamUrl]);
  const [isHost, setIsHost] = useState(false);
  const isHostRef = useRef(false);
  isHostRef.current = isHost;
  const [isHostPresent, setIsHostPresent] = useState(false);
  const [memberCount, setMemberCount] = useState(0);
  const [forceSync, setForceSync] = useState(true);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [copied, setCopied] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const [notification, setNotification] = useState('');
  const [roomClosed, setRoomClosed] = useState(false);
  const floatingEmojisRef = useRef<RoomFloatingEmojisRef>(null);
  const [showChat, setShowChat] = useState(true);
  const [showPlaylist, setShowPlaylist] = useState(false);
  const [hostHasPlayed, setHostHasPlayed] = useState(false);
  const [waitingForHost, setWaitingForHost] = useState(false);
  const [waitReason, setWaitReason] = useState<'host_paused' | 'syncing' | 'host_buffering' | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const [hasNewMessage, setHasNewMessage] = useState(false);
  const [roomMembers, setRoomMembers] = useState<{ user_id: string; username: string; avatar?: string; is_host: boolean }[]>([]);
  const isHostPresentRef = useRef(false);
  const roomMembersRef = useRef<{ user_id: string; username: string; avatar?: string; is_host: boolean }[]>([]);
  roomMembersRef.current = roomMembers;
  const roomClosedRef = useRef(false);
  roomClosedRef.current = roomClosed;
  const { hostAbsent, playbackLocked } = resolveWatchPartyLockState({
    isHost,
    hasRoomStatus: roomStatus !== null,
    isHostPresent,
    roomClosed,
    forceSync,
    hostHasPlayed,
  });
  const playbackLockedRef = useRef(playbackLocked);
  playbackLockedRef.current = playbackLocked;
  const [showMembers, setShowMembers] = useState(false);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [kickTargetUser, setKickTargetUser] = useState<{ user_id: string; username: string } | null>(null);
  const [roomContentType, setRoomContentType] = useState<RoomStatus['content_type']>(typeFromParams || '');
  const [roomSeason, setRoomSeason] = useState<number | null>(null);
  const [currentEpisode, setCurrentEpisode] = useState<number | null>(null);
  const [episodePlaylist, setEpisodePlaylist] = useState<EpisodePlaylistItem[]>([]);
  const [changingEpisode, setChangingEpisode] = useState<number | null>(null);
  const [subMode, setSubMode] = useState<BilingualSubDisplayMode>('both');
  const [subPosition, setSubPosition] = useState<BilingualSubPosition>(() => {
    if (typeof window !== 'undefined') {
      const savedPos = localStorage.getItem('bilingual_sub_position');
      if (savedPos === 'bottom' || savedPos === 'raised' || savedPos === 'top') return savedPos;
    }
    return 'bottom';
  });
  const [isIosClient, setIsIosClient] = useState(false);

  // Password & Unlock States
  const pwdFromParams = searchParams.get('pwd') || '';
  const [roomPassword, setRoomPassword] = useState(() => {
    if (pwdFromParams) return pwdFromParams;
    if (typeof window !== 'undefined' && roomId) {
      try {
        return sessionStorage.getItem(`room_pin_${roomId}`) || '';
      } catch {
        return '';
      }
    }
    return '';
  });
  const [passwordRequiredModal, setPasswordRequiredModal] = useState(false);
  const [unlockPasswordInput, setUnlockPasswordInput] = useState('');
  const [unlockPasswordError, setUnlockPasswordError] = useState('');
  const [showUnlockPassword, setShowUnlockPassword] = useState(false);
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [unlockLockTimer, setUnlockLockTimer] = useState<number>(0);

  // Host-only PIN visibility & copy states
  const [showHostPin, setShowHostPin] = useState(false);
  const [copiedPin, setCopiedPin] = useState(false);

  const effectivePin = useMemo(() => {
    if (!isHost) return '';
    if (roomStatus?.pin) return roomStatus.pin;
    if (roomPassword) return roomPassword;
    if (typeof window !== 'undefined' && roomId) {
      try {
        return sessionStorage.getItem(`room_pin_${roomId}`) || '';
      } catch {
        return '';
      }
    }
    return '';
  }, [isHost, roomStatus?.pin, roomPassword, roomId]);

  const handleCopyPin = () => {
    if (!effectivePin) return;
    navigator.clipboard.writeText(effectivePin).then(() => {
      setCopiedPin(true);
      setTimeout(() => setCopiedPin(false), 2500);
    });
  };

  // Sync saved PIN from sessionStorage if roomId becomes available
  useEffect(() => {
    if (!roomPassword && roomId && typeof window !== 'undefined') {
      try {
        const saved = sessionStorage.getItem(`room_pin_${roomId}`);
        if (saved) setRoomPassword(saved);
      } catch {}
    }
  }, [roomId, roomPassword]);

  // Rate-limit countdown timer for unlock modal
  useEffect(() => {
    if (unlockLockTimer <= 0) return;
    const interval = setInterval(() => {
      setUnlockLockTimer((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          setUnlockPasswordError('');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [unlockLockTimer]);

  const formatLockTime = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
  };

  // Helper to accurately identify TV Show vs Movie (movies NEVER show episode controls/banners)
  const isTVShow = useMemo(() => {
    if (roomContentType === 'movie') return false;
    if (roomContentType === 'tvshow') return true;
    if (Boolean(roomSeason && roomSeason > 0) || Boolean(currentEpisode && currentEpisode > 0) || episodePlaylist.length > 0) {
      return true;
    }
    const title = roomTitle || '';
    return /\b(s\d+\s*e\d+|season\s*\d+|tập\s*\d+|episode\s*\d+)\b/i.test(title) ||
      /[-_\s](s\d+|e\d+|ep\d+|tập\s*\d+)/i.test(title);
  }, [roomContentType, roomSeason, currentEpisode, episodePlaylist.length, roomTitle]);

  const videoRef = useRef<HTMLVideoElement>(null);
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null);
  const handleVideoRef = useCallback((node: HTMLVideoElement | null) => {
    videoRef.current = node;
    setVideoEl(node);
  }, []);
  const syncLockRef = useRef(false); // Prevents feedback loops
  const syncPositionIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const playerContainerRef = useRef<HTMLDivElement>(null);
  const [isPlayerFullscreen, setIsPlayerFullscreen] = useState(false);
  const hostPausePositionRef = useRef<number | null>(null);
  const showChatRef = useRef(showChat);
  const playlistBackfillRef = useRef(false);
  const tmdbSeasonBackfillRef = useRef('');
  const lastExpiredReportRef = useRef(0);
  const pendingRefreshResumeRef = useRef<{ pos: number; wasPlaying: boolean } | null>(null);

  useEffect(() => {
    setIsIosClient(isAppleTouchDevice(navigator));
  }, []);

  // Generate deterministic gradient color for user avatar
  const getAvatarGradient = (id: string) => {
    const gradients = [
      'from-rose-500/40 to-pink-500/40',
      'from-violet-500/40 to-purple-500/40',
      'from-blue-500/40 to-cyan-500/40',
      'from-emerald-500/40 to-teal-500/40',
      'from-amber-500/40 to-orange-500/40',
      'from-red-500/40 to-rose-500/40',
      'from-indigo-500/40 to-blue-500/40',
      'from-fuchsia-500/40 to-pink-500/40',
    ];
    let hash = 0;
    for (let i = 0; i < id.length; i++) hash = id.charCodeAt(i) + ((hash << 5) - hash);
    return gradients[Math.abs(hash) % gradients.length];
  };

  // ─── Show notification helper ───────────────────────────

  const showNotification = useCallback((msg: string) => {
    setNotification(msg);
    setTimeout(() => setNotification(''), 4000);
  }, []);

  const forceStopVideo = useCallback(() => {
    const video = videoRef.current as (HTMLVideoElement & {
      webkitPresentationMode?: string;
      webkitSetPresentationMode?: (mode: string) => void;
    }) | null;
    if (!video) return;
    syncLockRef.current = true;
    if (video.playbackRate !== 1.0) video.playbackRate = 1.0;
    if (!video.paused) video.pause();
    if (typeof document !== 'undefined' && document.pictureInPictureElement === video) {
      document.exitPictureInPicture().catch(() => {});
    }
    if (video.webkitPresentationMode === 'picture-in-picture' && video.webkitSetPresentationMode) {
      try {
        video.webkitSetPresentationMode('inline');
      } catch {}
    }
    setTimeout(() => { syncLockRef.current = false; }, 500);
  }, []);

  const getStatusLabel = (status: RoomStatus['status']) => {
    switch (status) {
      case 'PLAYING':
        return t('statusPlaying');
      case 'PAUSED':
        return t('statusPaused');
      case 'ENDED':
        return t('statusEnded');
      default:
        return t('statusWaiting');
    }
  };

  const getEpisodeSource = useCallback((episode: EpisodePlaylistItem) => {
    if (roomAudio === 'dubbed') {
      return episode.dubbed || episode.vietsub || episode.m3u8 || '';
    }

    if (roomAudio === 'vietsub') {
      return episode.vietsub || episode.dubbed || episode.m3u8 || '';
    }

    return episode.vietsub || episode.dubbed || episode.m3u8 || '';
  }, [roomAudio]);

  const getEpisodeRoomTitle = useCallback((episode: EpisodePlaylistItem) => {
    const baseTitle = (roomTitle || t('watchParty'))
      .replace(/\s+-\s+S\d+\s+E\d+\s*$/i, '')
      .trim();
    const seasonNumber = roomSeason || episode.season_number;

    return seasonNumber
      ? `${baseTitle} - S${seasonNumber} E${episode.episode_number}`
      : `${baseTitle} - E${episode.episode_number}`;
  }, [roomSeason, roomTitle, t]);

  const applyRoomMetadata = useCallback((metadata: Partial<RoomStatus>) => {
    if (metadata.title) {
      setRoomTitle(metadata.title);
    }
    if (metadata.stream_url) {
      setStreamUrl(metadata.stream_url);
    }
    if (metadata.audio === 'vietsub' || metadata.audio === 'dubbed' || metadata.audio === 'bilingual') {
      setRoomAudio(metadata.audio);
    } else if (metadata.audio === '') {
      setRoomAudio('');
    }
    if (metadata.bilingual_data !== undefined) {
      setBilingualData(metadata.bilingual_data || null);
    }
    if (metadata.content_type) {
      setRoomContentType(metadata.content_type);
    } else if (typeFromParams) {
      setRoomContentType(typeFromParams);
    }
    if (metadata.season) {
      setRoomSeason(metadata.season);
    }
    if (metadata.current_episode) {
      setCurrentEpisode(metadata.current_episode);
    }
    if (metadata.movie_id) {
      setRoomMovieId(String(metadata.movie_id));
    }
    if (Array.isArray(metadata.episode_playlist)) {
      setEpisodePlaylist(metadata.episode_playlist);
    }
  }, [typeFromParams]);

  // ─── WebSocket ──────────────────────────────────────────

  const {
    isConnected,
    joinWithPassword,
    emitPlay,
    emitPause,
    emitSeek,
    emitSyncToggle,
    emitChat,
    emitEmoji,
    emitSyncPosition,
    emitHostBuffering,
    emitHostBufferEnd,
    emitChange,
    emitRefreshStream,
    emitKick,
    emitLeaveRoom,
  } = useWatchPartySocket({
    roomId,
    token,
    password: roomPassword,

    onPasswordRequired: () => {
      setPasswordRequiredModal(true);
      setUnlockPasswordError('');
    },

    onInvalidPassword: (data) => {
      setPasswordRequiredModal(true);
      if (data?.locked && data?.remaining_seconds) {
        setUnlockLockTimer(data.remaining_seconds);
      }
      if (data?.attempts_left !== undefined && data.attempts_left > 0 && !data.locked) {
        setUnlockPasswordError(`${t('invalidPassword')} (${t('attemptsLeft', { count: data.attempts_left })})`);
      } else {
        setUnlockPasswordError(data?.message || t('invalidPassword'));
      }
    },

    onRoomStatus: (status) => {
      const hostOnline = typeof status.host_online === 'boolean'
        ? status.host_online
        : Boolean(status.is_host || status.members?.some(m => m.is_host));

      isHostPresentRef.current = hostOnline;
      setIsHostPresent(hostOnline);
      setRoomStatus(status);
      setIsHost(status.is_host);
      setMemberCount(status.member_count);
      setForceSync(status.force_sync);
      applyRoomMetadata(status);
      if (!status.title) {
        setRoomTitle(titleFromParams);
      }
      if (!status.content_type && typeFromParams) {
        setRoomContentType(typeFromParams);
      }

      if (status.stream_url) {
        setStreamUrl(status.stream_url);
      }

      // Sync members list — always prefer server-provided members
      if (status.members) {
        roomMembersRef.current = status.members;
        setRoomMembers(status.members);
      }

      if (!status.is_host && !hostOnline) {
        forceStopVideo();
        setHostHasPlayed(false);
        setWaitingForHost(false);
        setWaitReason(null);
      }

      // Apply initial position + auto-play if host is online and playing
      // Use timeout to let EnhancedMoviePlayer mount the video element
      setTimeout(() => {
        if (!videoRef.current) return;
        syncLockRef.current = true;
        if (status.position_sec > 0) {
          videoRef.current.currentTime = status.position_sec;
        }
        if (!status.is_host && !isHostPresentRef.current) {
          if (!videoRef.current.paused) videoRef.current.pause();
        } else if (!status.is_host && status.status === 'PLAYING' && isHostPresentRef.current && !roomClosedRef.current) {
          setHostHasPlayed(true);
          videoRef.current.play().catch(() => {});
        }
        setTimeout(() => { syncLockRef.current = false; }, 500);
      }, 800);

      // If host, start syncing position every 5s
      if (status.is_host) {
        if (syncPositionIntervalRef.current) clearInterval(syncPositionIntervalRef.current);
        syncPositionIntervalRef.current = setInterval(() => {
          if (videoRef.current && !videoRef.current.paused) {
            emitSyncPosition(videoRef.current.currentTime);
          }
        }, 5000);
      }
    },

    onPlay: ({ position_sec }) => {
      if (!videoRef.current) return;
      isHostPresentRef.current = true;
      setIsHostPresent(true);
      setHostHasPlayed(true);
      setWaitingForHost(false);
      setWaitReason(null);
      hostPausePositionRef.current = null; // Clear pause position limit
      syncLockRef.current = true;
      if (videoRef.current.playbackRate !== 1.0) videoRef.current.playbackRate = 1.0;
      videoRef.current.currentTime = position_sec;
      videoRef.current.play().catch(() => {});
      setRoomStatus(prev => prev ? { ...prev, status: 'PLAYING' } : prev);
      setTimeout(() => { syncLockRef.current = false; }, 500);

      // Add system message
      setChatMessages(prev => [...prev, {
        user_id: 'system', username: t('systemUser'),
        message: t('playedVideo', { host: roomStatus?.host_name || t('hostFallback') }),
        sent_at: new Date().toISOString(), type: 'system', systemKind: 'play',
      }]);
    },

    onPause: ({ position_sec }) => {
      if (!videoRef.current) return;
      hostPausePositionRef.current = position_sec; // Store host pause position
      syncLockRef.current = true;
      if (videoRef.current.playbackRate !== 1.0) videoRef.current.playbackRate = 1.0;
      videoRef.current.currentTime = position_sec;
      videoRef.current.pause();
      setWaitingForHost(false);
      setWaitReason(null);
      setRoomStatus(prev => prev ? { ...prev, status: 'PAUSED' } : prev);
      setTimeout(() => { syncLockRef.current = false; }, 500);

      // Add system message
      setChatMessages(prev => [...prev, {
        user_id: 'system', username: t('systemUser'),
        message: t('pausedVideo', { host: roomStatus?.host_name || t('hostFallback') }),
        sent_at: new Date().toISOString(), type: 'system', systemKind: 'pause',
      }]);
    },

    onSeek: ({ position_sec }) => {
      if (!videoRef.current) return;
      syncLockRef.current = true;
      if (videoRef.current.playbackRate !== 1.0) videoRef.current.playbackRate = 1.0;
      videoRef.current.currentTime = position_sec;
      setTimeout(() => { syncLockRef.current = false; }, 500);
    },

    onSyncToggle: ({ force_sync }) => {
      setForceSync(force_sync);
      const toggleMsg = force_sync ? t('forceSyncEnabledNotice') : t('freeSeekEnabledNotice');
      showNotification(`🔒 ${toggleMsg}`);
      setChatMessages(prev => [...prev, {
        user_id: 'system', username: t('systemUser'),
        message: force_sync
          ? t('forceSyncEnabledMessage', { host: roomStatus?.host_name || t('hostFallback') })
          : t('freeSeekEnabledMessage', { host: roomStatus?.host_name || t('hostFallback') }),
        sent_at: new Date().toISOString(), type: 'system', systemKind: 'sync',
      }]);
    },

    onChange: ({ stream_url, title, current_episode, bilingual_data }) => {
      setStreamUrl(stream_url);
      if (bilingual_data !== undefined) {
        setBilingualData(bilingual_data || null);
      }
      if (title) setRoomTitle(title);
      if (current_episode) setCurrentEpisode(current_episode);
      setChangingEpisode(null);
      setHostHasPlayed(false);
      setWaitingForHost(false);
      setWaitReason(null);
      hostPausePositionRef.current = null;
      setRoomStatus(prev => prev ? {
        ...prev,
        title: title || prev.title,
        stream_url,
        ...(bilingual_data !== undefined ? { bilingual_data } : {}),
        current_episode: current_episode || prev.current_episode,
        position_sec: 0,
        status: 'WAITING',
      } : prev);
      showNotification(`🎬 ${current_episode ? t('episodeChanged', { episode: current_episode }) : t('streamChanged')}`);
    },

    onStreamRefreshed: ({ stream_url, bilingual_data, same_cut }) => {
      const sameCut = Boolean(same_cut);
      if (!sameCut && videoRef.current) {
        pendingRefreshResumeRef.current = {
          pos: videoRef.current.currentTime || 0,
          wasPlaying: !videoRef.current.paused && !videoRef.current.ended,
        };
      }
      syncLockRef.current = true;
      setTimeout(() => { syncLockRef.current = false; }, 1500);
      setStreamUrl(stream_url);
      setBilingualData((prev) => mergeRefreshedBilingualData(prev, bilingual_data, sameCut));
      setRoomStatus(prev => prev ? {
        ...prev,
        stream_url,
        ...(bilingual_data !== undefined ? { bilingual_data } : {}),
      } : prev);
    },

    onEpisodePlaylist: (metadata) => {
      applyRoomMetadata(metadata);
    },

    onUserJoined: ({ username, user_id, avatar, member_count, is_host: joinedIsHost, host_online }) => {
      setMemberCount(member_count);
      const hostJustReturned = !isHostPresentRef.current && (Boolean(joinedIsHost) || host_online === true);
      if (joinedIsHost || host_online === true) {
        isHostPresentRef.current = true;
        setIsHostPresent(true);
        setRoomStatus(prev => prev ? { ...prev, host_online: true } : prev);
      }
      const joinNotice = hostJustReturned
        ? t('hostReturnedNotice', { host: username })
        : t('userJoined', { user: username });
      showNotification(`👋 ${joinNotice}`);
      setChatMessages(prev => [...prev, {
        user_id: 'system', username: t('systemUser'),
        message: joinNotice,
        sent_at: new Date().toISOString(), type: 'system', systemKind: 'join',
      }]);
      // Update roomMembers — deduplicate by user_id
      setRoomMembers(prev => {
        const filtered = prev.filter(m => m.user_id !== user_id);
        const next = [...filtered, { user_id, username, avatar, is_host: !!joinedIsHost }];
        roomMembersRef.current = next;
        return next;
      });
    },

    onUserLeft: ({ username, user_id, member_count, is_host: leftIsHostFlag, host_online, position_sec, status: nextStatus }) => {
      setMemberCount(member_count);
      const leftWasHost = Boolean(leftIsHostFlag) || roomMembersRef.current.some(
        m => String(m.user_id) === String(user_id) && m.is_host
      );
      const nextHostOnline = typeof host_online === 'boolean' ? host_online : !leftWasHost;

      setRoomMembers(prev => {
        const next = prev.filter(m => m.user_id !== user_id);
        roomMembersRef.current = next;
        return next;
      });

      if (leftWasHost || !nextHostOnline) {
        isHostPresentRef.current = false;
        setIsHostPresent(false);
        setHostHasPlayed(false);
        setWaitingForHost(false);
        setWaitReason(null);
        pendingRefreshResumeRef.current = null;
        if (typeof position_sec === 'number' && Number.isFinite(position_sec)) {
          hostPausePositionRef.current = position_sec;
        }
        forceStopVideo();
        setRoomStatus(prev => prev ? {
          ...prev,
          status: nextStatus || 'PAUSED',
          host_online: false,
          ...(typeof position_sec === 'number' && Number.isFinite(position_sec) ? { position_sec } : {}),
        } : prev);

        const hostLeftNotice = t('hostLeftPlaybackLocked', { host: username });
        showNotification(`🔒 ${hostLeftNotice}`);
        setChatMessages(prev => [...prev, {
          user_id: 'system', username: t('systemUser'),
          message: hostLeftNotice,
          sent_at: new Date().toISOString(), type: 'system', systemKind: 'leave',
        }]);
        return;
      }

      showNotification(`🚪 ${t('userLeft', { user: username })}`);
      setChatMessages(prev => [...prev, {
        user_id: 'system', username: t('systemUser'),
        message: t('userLeft', { user: username }),
        sent_at: new Date().toISOString(), type: 'system', systemKind: 'leave',
      }]);
    },

    onKick: () => {
      forceStopVideo();
      showNotification(t('removedFromRoom'));
      setTimeout(() => router.push('/streaming-lobby'), 3000);
    },

    onRoomClosed: ({ message }) => {
      roomClosedRef.current = true;
      setRoomClosed(true);
      forceStopVideo();
      showNotification(message);
      setTimeout(() => router.push('/streaming-lobby'), 5000);
    },

    onRoomExpired: ({ message }) => {
      roomClosedRef.current = true;
      setRoomClosed(true);
      forceStopVideo();
      showNotification(message);
      setTimeout(() => router.push('/streaming-lobby'), 5000);
    },

    // Drift correction: host sends position every 5s
    // Smooth Syncing: micro-adjust playbackRate instead of harsh pause + seek
    onSyncPosition: ({ position_sec }) => {
      if (!videoRef.current || isHost || !forceSync) return;
      const video = videoRef.current;
      const viewerTime = video.currentTime;
      const drift = viewerTime - position_sec; // positive = viewer ahead, negative = viewer behind

      // 1. Within acceptable drift (+-0.5s): healthy sync
      if (Math.abs(drift) <= 0.5) {
        if (video.playbackRate !== 1.0) {
          video.playbackRate = 1.0;
        }
        if (waitingForHost && waitReason === 'syncing') {
          setWaitingForHost(false);
          setWaitReason(null);
        }
        return;
      }

      // 2. Severe drift (> 4.0s) -> perform hard seek
      if (Math.abs(drift) > 4.0) {
        syncLockRef.current = true;
        video.playbackRate = 1.0;
        video.currentTime = position_sec;
        if (waitingForHost && waitReason === 'syncing') {
          setWaitingForHost(false);
          setWaitReason(null);
        }
        setTimeout(() => { syncLockRef.current = false; }, 500);
        return;
      }

      // 3. Moderate drift (0.5s to 4.0s) -> smooth playback rate adjustment
      // Viewer ahead: subtly slow down (0.94x) so host catches up
      // Viewer behind: subtly speed up (1.06x) to catch up with host
      if (drift > 0.5) {
        video.playbackRate = 0.94;
      } else if (drift < -0.5) {
        video.playbackRate = 1.06;
      }
    },

    // Host buffering → viewer shows loading overlay
    onHostBuffering: () => {
      if (isHost) return;
      setWaitingForHost(true);
      setWaitReason('host_buffering');
      if (videoRef.current) {
        syncLockRef.current = true;
        videoRef.current.pause();
        setTimeout(() => { syncLockRef.current = false; }, 500);
      }
    },

    // Host done buffering → viewer resumes
    onHostBufferEnd: ({ position_sec }) => {
      if (isHost) return;
      setWaitingForHost(false);
      setWaitReason(null);
      if (videoRef.current) {
        syncLockRef.current = true;
        videoRef.current.currentTime = position_sec;
        if (roomStatus?.status === 'PLAYING' && !playbackLockedRef.current && isHostPresentRef.current) {
          videoRef.current.play().catch(() => {});
        }
        setTimeout(() => { syncLockRef.current = false; }, 500);
      }
    },

    onChat: (msg) => {
      setChatMessages(prev => {
        const trimmed = prev.length >= 150 ? prev.slice(prev.length - 149) : prev;
        return [...trimmed, { ...msg, type: 'user' }];
      });
      // Track unread if chat is closed
      if (!showChatRef.current) {
        setUnreadCount(prev => prev + 1);
      }
    },

    onEmojiReaction: ({ emoji, username: emojiUser, user_id: senderUserId }) => {
      // Only show floating emoji if it's from another user (sender handles it instantly locally)
      if (senderUserId !== userId) {
        floatingEmojisRef.current?.trigger(emoji);
      }
      setChatMessages(prev => {
        const lastMsg = prev[prev.length - 1];
        const now = Date.now();
        // Gom nhóm các emoji liên tiếp của cùng 1 user trong 4 giây thành dạng "x2, x3" thay vì nhảy dòng spam liên tục
        if (
          lastMsg &&
          lastMsg.type === 'system' &&
          lastMsg.systemKind === 'react' &&
          lastMsg.user_id === `react_${senderUserId}` &&
          now - new Date(lastMsg.sent_at).getTime() < 4000
        ) {
          const match = lastMsg.message.match(/^(.*?)\s*\(x(\d+)\)$/);
          const baseText = match ? match[1] : lastMsg.message;
          const currentCount = match ? parseInt(match[2], 10) : 1;
          const updatedMsg = {
            ...lastMsg,
            message: `${baseText} (x${currentCount + 1})`,
            sent_at: new Date().toISOString(),
          };
          return [...prev.slice(0, -1), updatedMsg];
        }

        const trimmed = prev.length >= 150 ? prev.slice(prev.length - 149) : prev;
        return [...trimmed, {
          user_id: `react_${senderUserId}`,
          username: t('systemUser'),
          message: t('reactedWithEmoji', { user: emojiUser, emoji }),
          sent_at: new Date().toISOString(),
          type: 'system',
          systemKind: 'react',
        }];
      });
    },

    onError: ({ message }) => {
      showNotification(`⚠️ ${message}`);
    },
  });

  useEffect(() => {
    if (!roomId || !playlistKeyFromParams || typeof window === 'undefined') return;
    sessionStorage.setItem(`watch-party-room-playlist:${roomId}`, playlistKeyFromParams);
  }, [playlistKeyFromParams, roomId]);

  useEffect(() => {
    if (episodePlaylist.length > 0 || typeof window === 'undefined') return;

    // Only load TV episode playlist for TV shows, never for movies
    if (!isTVShow || roomContentType === 'movie') return;

    try {
      const mappedPlaylistKey = roomId
        ? sessionStorage.getItem(`watch-party-room-playlist:${roomId}`) || ''
        : '';
      let effectivePlaylistKey = playlistKeyFromParams || '';

      // Validate mapped key from sessionStorage: must match current room's ID or Title
      if (!effectivePlaylistKey && mappedPlaylistKey) {
        const stored = sessionStorage.getItem(mappedPlaylistKey);
        if (stored) {
          try {
            const parsed = JSON.parse(stored);
            const cachedId = String(parsed?.movieId || mappedPlaylistKey.match(/^watch-party-tvshow-([^-]+)-/)?.[1] || '');
            const cachedTitle = parsed?.title || '';
            if (isMatchingMovie({
              targetMovieId: roomMovieId,
              targetTitle: roomTitle,
              cachedMovieId: cachedId,
              cachedTitle: cachedTitle,
            })) {
              effectivePlaylistKey = mappedPlaylistKey;
            } else {
              // Mismatched or stale cache from a different movie -> purge corrupt mapping
              sessionStorage.removeItem(`watch-party-room-playlist:${roomId}`);
            }
          } catch {
            sessionStorage.removeItem(`watch-party-room-playlist:${roomId}`);
          }
        } else {
          sessionStorage.removeItem(`watch-party-room-playlist:${roomId}`);
        }
      }

      if (!effectivePlaylistKey) {
        const titleMatch = roomTitle.match(/\bS(\d+)\s*E(\d+)\b/i);
        const targetSeason = roomSeason || (titleMatch ? Number(titleMatch[1]) : null);
        const targetEpisode = currentEpisode || (titleMatch ? Number(titleMatch[2]) : null);
        let newestMatchedKey = '';
        let newestMatchedTime = 0;

        for (let i = 0; i < sessionStorage.length; i += 1) {
          const key = sessionStorage.key(i) || '';
          if (!key.startsWith('watch-party-tvshow-')) continue;

          try {
            const parsed = JSON.parse(sessionStorage.getItem(key) || '{}');
            const storedEpisodes = Array.isArray(parsed?.episodes) ? parsed.episodes : [];
            if (storedEpisodes.length === 0) continue;

            // 1. Check ID and Title match (prioritize ID, then Title)
            const cachedId = String(parsed?.movieId || key.match(/^watch-party-tvshow-([^-]+)-/)?.[1] || '');
            const cachedTitle = parsed?.title || '';

            const matchesMovie = isMatchingMovie({
              targetMovieId: roomMovieId,
              targetTitle: roomTitle,
              cachedMovieId: cachedId,
              cachedTitle: cachedTitle,
            });

            // If neither matches -> strictly DO NOT accept cache
            if (!matchesMovie) continue;

            // 2. Check season & episode match
            const storedSeason = Number(parsed?.season) || null;
            const storedCurrentEpisode = Number(parsed?.currentEpisode) || null;
            const hasTargetEpisode = targetEpisode
              ? storedEpisodes.some((episode: EpisodePlaylistItem) => episode.episode_number === targetEpisode)
              : true;
            const seasonMatches = targetSeason ? storedSeason === targetSeason : true;
            const episodeMatches = targetEpisode ? (storedCurrentEpisode === targetEpisode || hasTargetEpisode) : true;

            if (!seasonMatches || !episodeMatches) continue;

            const timestamp = Number(key.split('-').pop()) || 0;
            if (timestamp >= newestMatchedTime) {
              newestMatchedTime = timestamp;
              newestMatchedKey = key;
            }
          } catch {
            // Ignore stale or malformed sessionStorage entries.
          }
        }

        effectivePlaylistKey = newestMatchedKey;
        if (roomId && effectivePlaylistKey) {
          sessionStorage.setItem(`watch-party-room-playlist:${roomId}`, effectivePlaylistKey);
        }
      }

      if (!effectivePlaylistKey) return;

      const storedPlaylist = sessionStorage.getItem(effectivePlaylistKey);
      if (!storedPlaylist) return;

      const parsed = JSON.parse(storedPlaylist);
      const storedEpisodes = Array.isArray(parsed?.episodes) ? parsed.episodes : [];
      if (storedEpisodes.length === 0) return;

      // Final safety guard: ensure the candidate playlist matches current movie
      const cachedId = String(parsed?.movieId || effectivePlaylistKey.match(/^watch-party-tvshow-([^-]+)-/)?.[1] || '');
      const cachedTitle = parsed?.title || '';
      if (!isMatchingMovie({
        targetMovieId: roomMovieId,
        targetTitle: roomTitle,
        cachedMovieId: cachedId,
        cachedTitle: cachedTitle,
      })) {
        sessionStorage.removeItem(`watch-party-room-playlist:${roomId}`);
        return;
      }

      setRoomContentType('tvshow');
      setRoomSeason(Number(parsed?.season) || null);
      setCurrentEpisode(Number(parsed?.currentEpisode) || null);
      setEpisodePlaylist(storedEpisodes);
      if (!roomTitle && parsed?.title) {
        setRoomTitle(
          Number(parsed?.season) && Number(parsed?.currentEpisode)
            ? `${parsed.title} - S${Number(parsed.season)} E${Number(parsed.currentEpisode)}`
            : parsed.title
        );
      }
    } catch (error) {
      console.warn('Unable to load local TV episode playlist:', error);
    }
  }, [currentEpisode, episodePlaylist.length, isTVShow, playlistKeyFromParams, roomContentType, roomId, roomMovieId, roomSeason, roomTitle]);

  useEffect(() => {
    const isTVRoom = isTVShow;

    if (!roomId || !isHost || !isTVRoom || episodePlaylist.length === 0 || playlistBackfillRef.current) return;

    playlistBackfillRef.current = true;
    api.patch(`/rooms/${encodeURIComponent(roomId)}/episode-playlist`, {
      content_type: 'tvshow',
      season: roomSeason,
      current_episode: currentEpisode,
      episode_playlist: episodePlaylist,
    }).catch((error) => {
      playlistBackfillRef.current = false;
      console.warn('Unable to persist TV episode playlist for room:', error);
    });
  }, [currentEpisode, episodePlaylist, isHost, isTVShow, roomId, roomSeason]);

  useEffect(() => {
    if (!roomId || !isAuthenticated) return;

    let cancelled = false;

    api.get(`/rooms/${encodeURIComponent(roomId)}`)
      .then((response) => {
        if (cancelled) return;
        applyRoomMetadata(response.data || {});
        if (typeof response.data?.is_host === 'boolean') {
          setIsHost(response.data.is_host);
          if (response.data.is_host) {
            isHostPresentRef.current = true;
            setIsHostPresent(true);
          }
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [applyRoomMetadata, isAuthenticated, roomId]);

  // ─── Bilingual Subtitles & Silent Token Renewal ───────────

  const viCandidates = useMemo(
    () => (isBilingualRoom && bilingualData?.viCandidates ? bilingualData.viCandidates : []),
    [isBilingualRoom, bilingualData?.viCandidates]
  );
  const enCandidates = useMemo(
    () => (isBilingualRoom && bilingualData?.enCandidates ? bilingualData.enCandidates : []),
    [isBilingualRoom, bilingualData?.enCandidates]
  );
  const bilingualSourceKey = `${roomMovieId || 'room'}:${roomSeason || 0}:${currentEpisode || 0}:${bilingualData?.cutKey || 'default'}`;

  useEffect(() => {
    if (!isBilingualRoom || (!viCandidates.length && !enCandidates.length)) return;
    setSubMode((prev) => {
      if (prev === 'off') return 'off';
      const hasVi = viCandidates.length > 0;
      const hasEn = enCandidates.length > 0;
      if (prev === 'both' && (!hasVi || !hasEn)) {
        return hasEn ? 'en' : hasVi ? 'vi' : 'off';
      }
      if (prev === 'vi' && !hasVi) return hasEn ? 'en' : 'off';
      if (prev === 'en' && !hasEn) return hasVi ? 'vi' : 'off';
      return prev;
    });
  }, [isBilingualRoom, viCandidates.length, enCandidates.length]);

  const bilingualPlayback = useBilingualPlayback({
    videoEl,
    isActive: isBilingualRoom && Boolean(streamUrl),
    sourceKey: bilingualSourceKey,
    viCandidates,
    enCandidates,
    subMode,
  });

  const handleSubPositionChange = useCallback((nextPos: BilingualSubPosition) => {
    setSubPosition(nextPos);
    try {
      localStorage.setItem('bilingual_sub_position', nextPos);
    } catch {
      // ignore storage errors
    }
  }, []);

  const bilingualSubtitleSettings: BilingualSubtitleSettings | undefined = useMemo(() => {
    if (!isBilingualRoom) return undefined;
    return {
      visible: subMode !== 'off',
      canToggleStackOrder: subMode === 'both',
      subMode,
      onSubModeChange: setSubMode,
      stackOrder: bilingualPlayback.stackOrder,
      onToggleStackOrder: bilingualPlayback.toggleStackOrder,
      syncTarget: bilingualPlayback.syncTarget,
      onSyncTargetChange: bilingualPlayback.setSyncTarget,
      displayedOffsetSec: bilingualPlayback.displayedOffsetSec,
      onNudgeOffset: bilingualPlayback.nudgeOffset,
      onResetOffset: bilingualPlayback.resetOffset,
      viLoadedCount: bilingualPlayback.viLoadedCount,
      enLoadedCount: bilingualPlayback.enLoadedCount,
      viCandidates,
      enCandidates,
      activeViIdx: bilingualPlayback.activeViIdx,
      activeEnIdx: bilingualPlayback.activeEnIdx,
      onSelectViTrack: bilingualPlayback.setSelectedViIdx,
      onSelectEnTrack: bilingualPlayback.setSelectedEnIdx,
      viOffsetSec: bilingualPlayback.viOffsetSec,
      enOffsetSec: bilingualPlayback.enOffsetSec,
      position: subPosition,
      onPositionChange: handleSubPositionChange,
    };
  }, [
    isBilingualRoom,
    subMode,
    bilingualPlayback.stackOrder,
    bilingualPlayback.toggleStackOrder,
    bilingualPlayback.syncTarget,
    bilingualPlayback.setSyncTarget,
    bilingualPlayback.displayedOffsetSec,
    bilingualPlayback.nudgeOffset,
    bilingualPlayback.resetOffset,
    bilingualPlayback.viLoadedCount,
    bilingualPlayback.enLoadedCount,
    viCandidates,
    enCandidates,
    bilingualPlayback.activeViIdx,
    bilingualPlayback.activeEnIdx,
    bilingualPlayback.setSelectedViIdx,
    bilingualPlayback.setSelectedEnIdx,
    bilingualPlayback.viOffsetSec,
    bilingualPlayback.enOffsetSec,
    subPosition,
    handleSubPositionChange,
  ]);

  const nativeBilingualCues = useMemo(() => {
    if (!isBilingualRoom || !isIosClient) return undefined;
    return buildNativeBilingualCues({
      mode: subMode,
      order: bilingualPlayback.stackOrder,
      alignedSegments: bilingualPlayback.alignedSegments,
      viCues: bilingualPlayback.viCues,
      enCues: bilingualPlayback.enCues,
      viOffsetSec: bilingualPlayback.viOffsetSec,
      enOffsetSec: bilingualPlayback.enOffsetSec,
    });
  }, [
    isBilingualRoom,
    isIosClient,
    subMode,
    bilingualPlayback.stackOrder,
    bilingualPlayback.alignedSegments,
    bilingualPlayback.viCues,
    bilingualPlayback.enCues,
    bilingualPlayback.viOffsetSec,
    bilingualPlayback.enOffsetSec,
  ]);

  const subtitleOverlayNode = useMemo(() => {
    if (!isBilingualRoom || subMode === 'off') return undefined;
    return (
      <LiveBilingualSubtitleOverlay
        subscribe={bilingualPlayback.subscribeActiveTexts}
        getSnapshot={bilingualPlayback.getActiveTextsSnapshot}
        stackOrder={bilingualPlayback.stackOrder}
        mode={subMode}
      />
    );
  }, [
    isBilingualRoom,
    subMode,
    bilingualPlayback.subscribeActiveTexts,
    bilingualPlayback.getActiveTextsSnapshot,
    bilingualPlayback.stackOrder,
  ]);

  const playerKey = useMemo(
    () =>
      buildRoomPlayerKey({
        isBilingualRoom,
        movieId: roomMovieId,
        season: roomSeason,
        episode: currentEpisode,
        cutKey: bilingualData?.cutKey,
        fallbackUrl: preparedStreamSource.watchUrl || streamUrl,
      }),
    [
      isBilingualRoom,
      roomMovieId,
      roomSeason,
      currentEpisode,
      bilingualData?.cutKey,
      preparedStreamSource.watchUrl,
      streamUrl,
    ]
  );

  // Restore time & play state if cross-provider fallback remounted the player
  useEffect(() => {
    const pending = pendingRefreshResumeRef.current;
    if (!pending || !videoEl) return;
    pendingRefreshResumeRef.current = null;
    const timer = setTimeout(() => {
      syncLockRef.current = true;
      if (pending.pos > 0) {
        videoEl.currentTime = pending.pos;
      }
      if (pending.wasPlaying && !playbackLockedRef.current && (isHostRef.current || isHostPresentRef.current)) {
        videoEl.play().catch(() => {});
      }
      setTimeout(() => { syncLockRef.current = false; }, 600);
    }, 500);
    return () => clearTimeout(timer);
  }, [playerKey, videoEl]);

  // Layer 1 (Proactive): Host silently renews expiring provider tokens 4 minutes early
  useEffect(() => {
    if (!isHost || !isBilingualRoom || !isConnected) return;
    const delayMs = computeProactiveRefreshDelayMs(
      bilingualData?.expiresAt || bilingualData?.bilingualMeta?.expiresAt
    );
    if (delayMs === null) return;
    const timer = setTimeout(() => {
      emitRefreshStream({ reason: 'proactive_expiry' });
    }, delayMs);
    return () => clearTimeout(timer);
  }, [
    isHost,
    isBilingualRoom,
    isConnected,
    bilingualData?.expiresAt,
    bilingualData?.bilingualMeta?.expiresAt,
    emitRefreshStream,
  ]);

  // Layer 1 (Reactive): Any member notifies room on HTTP 401/403/410 token failure
  const handleStreamExpired = useCallback(() => {
    if (!isBilingualRoom) return;
    const now = Date.now();
    if (now - lastExpiredReportRef.current < 10_000) return;
    lastExpiredReportRef.current = now;
    emitRefreshStream({ reason: 'segment_expired' });
  }, [isBilingualRoom, emitRefreshStream]);

  // Auto-populate TMDB episode metadata when Host enters a bilingual TV Show room from Saved/Quick Pick
  useEffect(() => {
    if (!isHost || !isBilingualRoom || !isTVShow || episodePlaylist.length > 0) return;
    const cleanId = String(roomMovieId || '').trim();
    if (!/^\d+$/.test(cleanId)) return;
    const seasonNum = Math.max(1, Number(roomSeason) || 1);
    const scope = `${cleanId}:${seasonNum}`;
    if (tmdbSeasonBackfillRef.current === scope) return;
    tmdbSeasonBackfillRef.current = scope;

    fetch(`/api/tmdb-proxy?endpoint=${encodeURIComponent(`/tv/${cleanId}/season/${seasonNum}`)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const eps = Array.isArray(data?.episodes) ? data.episodes : [];
        if (eps.length > 0) {
          setEpisodePlaylist(
            eps.map((ep: { id?: number; name?: string; episode_number: number; season_number?: number; still_path?: string; air_date?: string }) => ({
              id: ep.id !== undefined ? String(ep.id) : '',
              name: ep.name || '',
              episode_number: ep.episode_number,
              season_number: ep.season_number || seasonNum,
              still_path: ep.still_path || '',
              air_date: ep.air_date || '',
            }))
          );
        }
      })
      .catch(() => {
        tmdbSeasonBackfillRef.current = '';
      });
  }, [isHost, isBilingualRoom, isTVShow, episodePlaylist.length, roomMovieId, roomSeason]);

  // ─── Video event handlers (host broadcasts) ─────────────

  useEffect(() => {
    const video = videoEl || videoRef.current;
    if (!video || !isHost) return;

    const handlePlay = () => {
      if (syncLockRef.current) return;
      emitPlay(video.currentTime);
    };

    const handlePause = () => {
      if (syncLockRef.current) return;
      emitPause(video.currentTime);
    };

    const handleSeeked = () => {
      if (syncLockRef.current) return;
      emitSeek(video.currentTime);
    };

    video.addEventListener('play', handlePlay);
    video.addEventListener('pause', handlePause);
    video.addEventListener('seeked', handleSeeked);

    // Host: detect buffering and broadcast to viewers
    const handleWaiting = () => {
      emitHostBuffering();
    };
    const handleCanPlay = () => {
      emitHostBufferEnd(video.currentTime);
    };
    video.addEventListener('waiting', handleWaiting);
    video.addEventListener('canplay', handleCanPlay);

    return () => {
      video.removeEventListener('play', handlePlay);
      video.removeEventListener('pause', handlePause);
      video.removeEventListener('seeked', handleSeeked);
      video.removeEventListener('waiting', handleWaiting);
      video.removeEventListener('canplay', handleCanPlay);
    };
  }, [isHost, videoEl, emitPlay, emitPause, emitSeek, emitHostBuffering, emitHostBufferEnd]);

  // Viewer: enforce host pause position limit
  useEffect(() => {
    const video = videoEl || videoRef.current;
    if (!video || isHost) return;

    const handleTimeUpdate = () => {
      const pausePos = hostPausePositionRef.current;
      if (pausePos !== null && roomStatus?.status === 'PAUSED' && video.currentTime >= pausePos) {
        if (!video.paused) {
          syncLockRef.current = true;
          video.currentTime = pausePos;
          video.pause();
          setTimeout(() => { syncLockRef.current = false; }, 500);
        }
        setWaitingForHost(prev => prev ? prev : true);
        setWaitReason(prev => prev === 'host_paused' ? prev : 'host_paused');
      }
    };

    video.addEventListener('timeupdate', handleTimeUpdate);
    return () => video.removeEventListener('timeupdate', handleTimeUpdate);
  }, [isHost, videoEl, roomStatus?.status]);

  // Auto-scroll chat (only scroll chat container, not the page)
  const chatScrollRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = useCallback(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTo({
        top: chatScrollRef.current.scrollHeight,
        behavior: 'smooth'
      });
      setIsAtBottom(true);
      setHasNewMessage(false);
    }
  }, []);

  const handleChatScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const { scrollTop, scrollHeight, clientHeight } = e.currentTarget;
    const atBottom = scrollHeight - scrollTop - clientHeight < 50;
    setIsAtBottom(atBottom);
    if (atBottom) {
      setHasNewMessage(false);
    }
  }, []);

  useEffect(() => {
    if (chatScrollRef.current) {
      if (isAtBottom) {
        chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
      } else {
        setHasNewMessage(true);
      }
    }
  }, [chatMessages, isAtBottom]);

  // Emit LEAVE_ROOM on tab close / page refresh
  useEffect(() => {
    const handleBeforeUnload = () => {
      emitLeaveRoom(isHost && videoRef.current ? videoRef.current.currentTime : undefined);
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [emitLeaveRoom, isHost]);

  // Track showChat in ref (for unread counting)
  useEffect(() => {
    showChatRef.current = showChat;
    if (showChat) setUnreadCount(0);
  }, [showChat]);

  // Cleanup sync interval on unmount
  useEffect(() => {
    return () => {
      if (syncPositionIntervalRef.current) clearInterval(syncPositionIntervalRef.current);
    };
  }, []);

  // ─── Fullscreen tracking ─────────────────────────────────
  useEffect(() => {
    const handler = () => {
      const fs = !!(document.fullscreenElement ||
        (document as Document & { webkitFullscreenElement?: Element }).webkitFullscreenElement);
      setIsPlayerFullscreen(fs);
    };
    document.addEventListener('fullscreenchange', handler);
    document.addEventListener('webkitfullscreenchange', handler);
    return () => {
      document.removeEventListener('fullscreenchange', handler);
      document.removeEventListener('webkitfullscreenchange', handler);
    };
  }, []);

  // Auto-close playlist sidebar when exiting fullscreen
  useEffect(() => {
    if (!isPlayerFullscreen) {
      setShowPlaylist(false);
    }
  }, [isPlayerFullscreen]);

  // ─── Handlers ───────────────────────────────────────────

  const handleSendMessage = useCallback((text: string) => {
    emitChat(text);
  }, [emitChat]);

  const handleSendEmoji = useCallback((emoji: string) => {
    emitEmoji(emoji);
    floatingEmojisRef.current?.trigger(emoji);
  }, [emitEmoji]);

  const handleToggleChat = useCallback(() => {
    setShowChat(prev => !prev);
    setShowPlaylist(false);
  }, []);

  const handleTogglePlaylist = useCallback(() => {
    setShowPlaylist(prev => !prev);
    setShowChat(false);
  }, []);

  const handleUnlockRoom = async () => {
    if (!roomId) return;
    if (unlockLockTimer > 0) return;
    const cleanPin = unlockPasswordInput.trim();
    if (!cleanPin) {
      setUnlockPasswordError(t('enterPassword'));
      return;
    }
    if (cleanPin.length !== 6) {
      setUnlockPasswordError(t('pinMustBe6Digits'));
      return;
    }
    setIsUnlocking(true);
    setUnlockPasswordError('');
    try {
      const res = await api.post(`/rooms/${encodeURIComponent(roomId)}/verify-password`, {
        password: cleanPin,
      });
      if (res.data?.success) {
        setRoomPassword(cleanPin);
        try { sessionStorage.setItem(`room_pin_${roomId}`, cleanPin); } catch {}
        joinWithPassword(cleanPin);
        setPasswordRequiredModal(false);
      } else {
        setUnlockPasswordError(t('invalidPassword'));
      }
    } catch (err: unknown) {
      const axiosErr = err as { response?: { status?: number; data?: { error?: string; locked?: boolean; remaining_seconds?: number; attempts_left?: number } } };
      const data = axiosErr?.response?.data;
      if (data?.locked && data?.remaining_seconds) {
        setUnlockLockTimer(data.remaining_seconds);
      }
      if (data?.attempts_left !== undefined && data.attempts_left > 0 && !data.locked) {
        setUnlockPasswordError(`${t('invalidPassword')} (${t('attemptsLeft', { count: data.attempts_left })})`);
      } else {
        setUnlockPasswordError(data?.error || t('invalidPassword'));
      }
    } finally {
      setIsUnlocking(false);
    }
  };

  const handleCopyInvite = () => {
    if (!roomId) return;
    const inviteUrl = `${window.location.origin}/streaming-room?room=${encodeURIComponent(roomId)}`;
    navigator.clipboard.writeText(inviteUrl).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    });
  };

  const handleCopyRoomId = () => {
    if (!roomId) return;
    navigator.clipboard.writeText(roomId).then(() => {
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 2500);
    });
  };

  const handleToggleSync = () => {
    emitSyncToggle(!forceSync);
  };

  const handleEpisodeSelect = async (episode: EpisodePlaylistItem) => {
    if (!isHost) return;
    if (changingEpisode || currentEpisode === episode.episode_number) return;

    if (isBilingualRoom) {
      const cleanMovieId = String(roomMovieId || '').trim();
      if (!/^\d+$/.test(cleanMovieId)) {
        showNotification(`⚠️ ${t('episodeSourceUnavailable')}`);
        return;
      }

      setChangingEpisode(episode.episode_number);
      try {
        const seasonNum = Math.max(1, Number(episode.season_number || roomSeason) || 1);
        const qs = new URLSearchParams({
          type: 'tv',
          tmdbId: cleanMovieId,
          season: String(seasonNum),
          episode: String(episode.episode_number),
        }).toString();
        const res = await fetch(`${getBilingualApiBaseUrl()}/bilingual/resolve?${qs}`, { cache: 'no-store' });
        if (!res.ok) {
          showNotification(`⚠️ ${t('episodeSourceUnavailable')}`);
          setChangingEpisode(null);
          return;
        }
        const resolved = (await res.json()) as BilingualResolveResponse;
        const slot = getFirstAvailableBilingualSlot(resolved);
        if (!slot || !slot.playableUrl) {
          showNotification(`⚠️ ${t('episodeSourceUnavailable')}`);
          setChangingEpisode(null);
          return;
        }

        const nextBilingualData = buildRoomBilingualDataFromSlot(slot, resolved.originalLanguage);
        setHostHasPlayed(false);
        setWaitingForHost(false);
        setWaitReason(null);
        hostPausePositionRef.current = null;

        if (videoRef.current) {
          syncLockRef.current = true;
          videoRef.current.pause();
          videoRef.current.currentTime = 0;
          setTimeout(() => { syncLockRef.current = false; }, 500);
        }

        emitChange(slot.playableUrl, getEpisodeRoomTitle(episode), episode.episode_number, nextBilingualData);
        setTimeout(() => {
          setChangingEpisode(prev => prev === episode.episode_number ? null : prev);
        }, 3000);
      } catch {
        showNotification(`⚠️ ${t('episodeSourceUnavailable')}`);
        setChangingEpisode(null);
      }
      return;
    }

    const nextStreamUrl = getEpisodeSource(episode);
    if (!nextStreamUrl) {
      showNotification(`⚠️ ${t('episodeSourceUnavailable')}`);
      return;
    }

    setChangingEpisode(episode.episode_number);
    setHostHasPlayed(false);
    setWaitingForHost(false);
    setWaitReason(null);
    hostPausePositionRef.current = null;

    if (videoRef.current) {
      syncLockRef.current = true;
      videoRef.current.pause();
      videoRef.current.currentTime = 0;
      setTimeout(() => { syncLockRef.current = false; }, 500);
    }

    emitChange(nextStreamUrl, getEpisodeRoomTitle(episode), episode.episode_number);
    setTimeout(() => {
      setChangingEpisode(prev => prev === episode.episode_number ? null : prev);
    }, 3000);
  };

  if (!isAuthChecked) {
    return (
      <div className="mobile-static-effects min-h-screen bg-gradient-to-br from-gray-900 via-black to-gray-900 text-white flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-yellow-500 border-t-transparent rounded-full animate-spin" />
          <span className="text-sm text-gray-400">{t('joiningRoom')}</span>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="mobile-static-effects min-h-screen bg-gradient-to-br from-gray-900 via-black to-gray-900 text-white flex items-center justify-center px-4">
        <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} className="text-center max-w-md">
          <div className="mb-6 mx-auto w-20 h-20 rounded-full bg-yellow-500/20 border border-yellow-500/30 flex items-center justify-center">
            <AlertTriangle className="h-9 w-9 text-yellow-400" />
          </div>
          <h1 className="text-2xl font-bold mb-3 bg-gradient-to-r from-yellow-400 to-amber-400 bg-clip-text text-transparent">{t('signInRequired')}</h1>
          <p className="text-gray-400 mb-6 text-sm">{t('signInDesc')}</p>
          <div className="flex gap-3 justify-center">
            <button onClick={() => router.push('/login')} className="px-6 py-2.5 bg-gradient-to-r from-yellow-500 to-amber-500 text-black font-semibold rounded-lg hover:from-yellow-400 hover:to-amber-400 transition-all text-sm">{t('signIn')}</button>
            <button onClick={() => router.push('/streaming-lobby')} className="px-6 py-2.5 bg-gray-800 text-gray-300 font-semibold rounded-lg hover:bg-gray-700 transition-all border border-gray-700 text-sm">{t('backToLobby')}</button>
          </div>
        </motion.div>
      </div>
    );
  }

  if (!roomId) {
    return (
      <div className="mobile-static-effects min-h-screen bg-gradient-to-br from-gray-900 via-black to-gray-900 text-white flex items-center justify-center px-4">
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-center max-w-md">
          <Hash className="h-12 w-12 text-gray-500 mx-auto mb-4" />
          <h1 className="text-xl font-bold mb-2">{t('noRoomId')}</h1>
          <p className="text-gray-400 text-sm mb-6">{t('noRoomDesc')}</p>
          <button onClick={() => router.push('/streaming-lobby')} className="px-6 py-2.5 bg-gradient-to-r from-yellow-500 to-amber-500 text-black font-semibold rounded-lg text-sm">{t('goToLobby')}</button>
        </motion.div>
      </div>
    );
  }

  // ─── Room Closed Overlay ────────────────────────────────

  if (roomClosed) {
    return (
      <div className="mobile-static-effects min-h-screen bg-gradient-to-br from-gray-900 via-black to-gray-900 text-white flex items-center justify-center px-4">
        <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} className="text-center max-w-md">
          <div className="mb-6 mx-auto w-20 h-20 rounded-full bg-red-500/20 border border-red-500/30 flex items-center justify-center">
            <LogOut className="h-9 w-9 text-red-400" />
          </div>
          <h1 className="text-2xl font-bold mb-3 text-red-300">{t('sessionEnded')}</h1>
          <p className="text-gray-400 text-sm mb-2">{notification || t('sessionEndedDefaultDesc')}</p>
          <p className="text-gray-500 text-xs">{t('redirectingLobby')}</p>
        </motion.div>
      </div>
    );
  }


  return (
    <div className="mobile-static-effects min-h-screen bg-gradient-to-br from-gray-900 via-black to-gray-900 text-white flex flex-col">
      {/* ─── Top HUD Bar (Floating in non-fullscreen) ─── */}
      <div className={`z-40 w-full ${isPlayerFullscreen ? 'bg-black/60 border-b border-gray-800' : 'max-w-7xl mx-auto px-2 sm:px-6 pt-3 shrink-0'}`}>
        <div className={isPlayerFullscreen ? 'px-3 sm:px-6 py-2.5' : 'bg-black/40 backdrop-blur-xl border border-white/[0.05] rounded-xl px-3 sm:px-4 py-2 sm:py-2.5 shadow-2xl'}>
          {/* Row 1: Back + Room ID + Actions */}
          <div className="flex items-center justify-between gap-2">
            {/* Left: Back + Room ID + Desktop Host PIN */}
            <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
              <button
                onClick={() => {
                  emitLeaveRoom(isHost && videoRef.current ? videoRef.current.currentTime : undefined);
                  router.push('/streaming-lobby');
                }}
                className="flex items-center gap-1.5 p-1.5 sm:px-2.5 sm:py-1 text-gray-400 hover:text-yellow-400 hover:bg-white/[0.05] rounded-lg transition-all text-sm shrink-0 active:scale-95"
                title={t('lobby')}
              >
                <ArrowLeft className="h-4 w-4" />
                <span className="hidden sm:inline font-medium text-xs sm:text-sm">{t('lobby')}</span>
              </button>

              <button
                onClick={handleCopyRoomId}
                className="flex items-center gap-1 px-2 py-1 rounded-lg bg-yellow-500/10 hover:bg-yellow-500/15 border border-yellow-500/25 text-yellow-400 font-mono text-xs font-bold shrink-0 active:scale-95 transition-all shadow-xs"
                title={t('copyRoomId')}
              >
                <Hash className="h-3 w-3 text-yellow-400/80 shrink-0" />
                <span>{roomId}</span>
                {copiedId ? (
                  <Check className="h-3 w-3 text-emerald-400 shrink-0" />
                ) : (
                  <Copy className="h-3 w-3 text-yellow-400/60 hover:text-yellow-400 shrink-0" />
                )}
              </button>

              {/* Host-only Room PIN viewer (Desktop only - inline) */}
              {isHost && effectivePin && (
                <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 bg-amber-500/10 border border-amber-500/25 rounded-lg text-xs text-amber-300 shadow-sm shrink-0">
                  <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span className="text-[11px] text-gray-400 font-medium">PIN:</span>
                  <span className="font-mono font-bold tracking-wider text-amber-200 min-w-[46px] text-center">
                    {showHostPin ? effectivePin : '••••••'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowHostPin(!showHostPin)}
                    className="p-1 text-gray-400 hover:text-white transition-colors rounded hover:bg-white/10"
                    title={showHostPin ? t('hidePin') : t('showPin')}
                  >
                    {showHostPin ? <EyeSlashIcon className="w-3.5 h-3.5" /> : <EyeIcon className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyPin}
                    className="p-1 text-gray-400 hover:text-amber-300 transition-colors rounded hover:bg-white/10"
                    title={copiedPin ? t('pinCopied') : t('copyPin')}
                  >
                    {copiedPin ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  </button>
                </div>
              )}
            </div>

            {/* Right: Actions row */}
            <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
              {isHost && (
                <span className="hidden sm:flex items-center gap-1 text-yellow-400 text-xs font-semibold bg-yellow-500/10 border border-yellow-500/20 px-2 py-1 rounded-lg">
                  <Crown className="h-3 w-3 animate-pulse" /> {t('hostBadge')}
                </span>
              )}

              {/* Dynamic Member Popover Button */}
              <div className="relative">
                <button
                  onClick={() => setShowMembers(prev => !prev)}
                  className="flex items-center gap-1 text-gray-300 hover:text-white bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] transition-all text-xs px-2.5 py-1.5 rounded-lg shrink-0 active:scale-95 font-medium min-h-[32px] sm:min-h-0"
                  title={t('viewActiveMembers')}
                  aria-label={t('viewActiveMembers')}
                >
                  <Users className="h-3.5 w-3.5 text-gray-400" />
                  <span className="tabular-nums">{memberCount}/{roomStatus?.max_users || 2}</span>
                  <ChevronDown className={`h-3 w-3 text-gray-400 transition-transform duration-200 ${showMembers ? 'rotate-180' : ''}`} />
                </button>

                <AnimatePresence>
                  {showMembers && (
                    <>
                      {/* Invisible backdrop to dismiss popover on outside click */}
                      <div className="fixed inset-0 z-[55]" onClick={() => setShowMembers(false)} />
                      <motion.div
                        initial={{ opacity: 0, y: 8, scale: 0.95 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 8, scale: 0.95 }}
                        transition={{ duration: 0.15 }}
                        className="absolute right-0 mt-2 w-48 bg-gray-950/95 backdrop-blur-xl border border-white/[0.08] rounded-xl shadow-[0_8px_32px_rgba(0,0,0,0.7)] p-2 z-[60]"
                      >
                        <div className="text-[10px] text-gray-500 px-2 py-1 uppercase tracking-wider font-semibold border-b border-white/[0.05] mb-1">
                          {t('activeMembersCount', { count: roomMembers.length })}
                        </div>
                        <div className="space-y-0.5 max-h-[160px] overflow-y-auto chat-scrollbar">
                          {roomMembers.length === 0 ? (
                            <div className="text-center py-2 text-xs text-gray-600">{t('noMembers')}</div>
                          ) : (
                            roomMembers.map(member => (
                              <div key={member.user_id} className="flex items-center justify-between px-2 py-1 rounded hover:bg-white/[0.03] transition-colors">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  {member.avatar ? (
                                    <Image
                                      src={member.avatar}
                                      alt={member.username}
                                      width={22}
                                      height={22}
                                      unoptimized
                                      className="w-5.5 h-5.5 rounded-full object-cover shrink-0 shadow-sm border border-gray-600/50"
                                      onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; (e.target as HTMLImageElement).nextElementSibling?.classList.remove('hidden'); }}
                                    />
                                  ) : null}
                                  <div className={`w-5.5 h-5.5 rounded-full bg-gradient-to-br ${getAvatarGradient(member.user_id)} flex items-center justify-center text-white text-[9px] font-bold shrink-0 shadow-sm ${member.avatar ? 'hidden' : ''}`}>
                                    {member.username?.charAt(0)?.toUpperCase() || '?'}
                                  </div>
                                  <span className="text-xs text-gray-300 truncate max-w-[100px]" title={member.username}>
                                    {member.username}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  {member.is_host && (
                                    <span title={t('roomHost')} className="shrink-0">
                                      <Crown className="w-3.5 h-3.5 text-yellow-500 fill-yellow-500/20" />
                                    </span>
                                  )}
                                  {isHost && !member.is_host && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setShowMembers(false);
                                        setKickTargetUser(member);
                                      }}
                                      className="p-1 text-gray-500 hover:text-red-400 hover:bg-red-500/10 rounded transition-colors shrink-0"
                                      title={t('kickUser', { user: member.username })}
                                      aria-label={t('kickUser', { user: member.username })}
                                    >
                                      <UserMinus className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            ))
                          )}
                        </div>

                        {/* Invite Friends Button with Plus icon */}
                        <div className="pt-1.5 mt-1 border-t border-white/[0.08]">
                          <button
                            type="button"
                            onClick={() => {
                              setShowMembers(false);
                              const maxU = Number(roomStatus?.max_users) || 2;
                              const currentCount = Math.max(
                                roomMembers.length,
                                Number(memberCount) || 0,
                                Number(roomStatus?.member_count) || 0
                              );
                              if (currentCount >= maxU) {
                                showNotification(t('roomFullCannotInvite', { current: currentCount, max: maxU }));
                                return;
                              }
                              setShowInviteModal(true);
                            }}
                            className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg bg-yellow-500/10 hover:bg-yellow-500/20 text-yellow-400 hover:text-yellow-300 border border-yellow-500/25 hover:border-yellow-500/40 text-xs font-medium transition-all group active:scale-95 shadow-xs"
                            title={t('inviteFriends')}
                          >
                            <div className="w-5 h-5 rounded-full bg-yellow-500/20 flex items-center justify-center text-yellow-400 group-hover:scale-110 transition-transform shrink-0">
                              <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                            </div>
                            <span className="truncate">{t('inviteFriends')}</span>
                          </button>
                        </div>
                      </motion.div>
                    </>
                  )}
                </AnimatePresence>
              </div>

              {/* Share Invite */}
              <button
                onClick={handleCopyInvite}
                className="flex items-center gap-1.5 p-1.5 sm:px-2.5 sm:py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-gray-300 hover:text-white transition-all text-xs shrink-0 active:scale-95 font-medium"
                title={t('shareRoom')}
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Share2 className="h-3.5 w-3.5 text-gray-300" />}
                <span className="hidden sm:inline">{copied ? t('copied') : t('share')}</span>
              </button>

              {/* Host Playback Sync Toggle */}
              {isHost && (
                <button
                  onClick={handleToggleSync}
                  title={forceSync ? t('forceSyncOn') : t('freeSeekOn')}
                  className={`flex items-center gap-1.5 p-1.5 sm:px-2.5 sm:py-1 rounded-lg text-xs border transition-all shrink-0 active:scale-95 font-medium ${
                    forceSync
                      ? 'bg-yellow-500/15 text-yellow-400 border-yellow-500/35 shadow-xs shadow-yellow-500/10'
                      : 'bg-white/[0.04] text-gray-400 hover:text-gray-300 border-white/[0.08]'
                  }`}
                >
                  {forceSync ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                  <span className="hidden sm:inline">{forceSync ? t('syncLabel') : t('freeLabel')}</span>
                </button>
              )}

              {/* Connection status indicator */}
              <div className="flex items-center gap-1.5 shrink-0 px-1" title={isConnected ? t('connected') : t('disconnected')}>
                {isConnected ? (
                  <>
                    <span className="relative flex h-2 w-2">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                    </span>
                    <span className="hidden sm:inline text-xs text-emerald-400 font-medium">{t('connected')}</span>
                  </>
                ) : (
                  <>
                    <div className="w-2 h-2 bg-red-500 rounded-full" />
                    <span className="hidden sm:inline text-xs text-red-400 font-medium">{t('disconnected')}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Row 2 (Mobile only): Dedicated Host PIN strip */}
          {isHost && effectivePin && (
            <div className="sm:hidden flex items-center pt-2 mt-2 border-t border-white/[0.08] gap-2">
              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold bg-yellow-500/15 border border-yellow-500/30 text-yellow-400 shrink-0">
                <Crown className="w-3 h-3 text-yellow-400" />
                Host
              </span>

              {/* Khung mã PIN tích hợp nút mở mã PIN và copy vào bên trong */}
              <div className="inline-flex items-center gap-1.5 bg-amber-500/10 border border-amber-500/25 px-2.5 py-1 rounded-lg text-xs shadow-xs">
                <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span className="text-[11px] text-gray-400 font-medium">PIN:</span>
                <span className="font-mono font-bold tracking-widest text-amber-200 text-xs min-w-[48px] text-center select-all">
                  {showHostPin ? effectivePin : '••••••'}
                </span>
                <div className="w-[1px] h-3.5 bg-amber-500/20 mx-0.5" />
                {/* Nút Ẩn/Hiện PIN bên trong khung PIN */}
                <button
                  type="button"
                  onClick={() => setShowHostPin(!showHostPin)}
                  className="p-1.5 text-gray-400 hover:text-white active:scale-95 transition-all rounded hover:bg-white/10 min-w-[28px] min-h-[28px] flex items-center justify-center"
                  title={showHostPin ? t('hidePin') : t('showPin')}
                  aria-label={showHostPin ? t('hidePin') : t('showPin')}
                >
                  {showHostPin ? <EyeSlashIcon className="w-3.5 h-3.5 text-amber-400" /> : <EyeIcon className="w-3.5 h-3.5 text-gray-400" />}
                </button>
                {/* Nút Sao chép PIN bên trong khung PIN */}
                <button
                  type="button"
                  onClick={handleCopyPin}
                  className="p-1.5 text-gray-400 hover:text-amber-300 active:scale-95 transition-all rounded hover:bg-white/10 min-w-[28px] min-h-[28px] flex items-center justify-center"
                  title={copiedPin ? t('pinCopied') : t('copyPin')}
                  aria-label={copiedPin ? t('pinCopied') : t('copyPin')}
                >
                  {copiedPin ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-amber-300/90" />}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ─── Notification Toast ──────────────────────────── */}
      <AnimatePresence>
        {notification && !roomClosed && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="fixed top-16 left-1/2 -translate-x-1/2 z-[9999] px-4 py-2.5 bg-gray-900/95 backdrop-blur-md border border-yellow-500/40 rounded-xl shadow-2xl text-xs sm:text-sm font-semibold text-yellow-300 whitespace-nowrap pointer-events-none"
          >
            {notification}
          </motion.div>
        )}
      </AnimatePresence>

      {/* ─── Main Content ────────────────────────────────── */}
      <div className="flex-grow flex flex-col max-w-7xl mx-auto w-full px-2 sm:px-6 py-2 sm:py-3 gap-2">
        {/* Title bar (hidden in fullscreen) */}
        {!isPlayerFullscreen && (
          <div className="flex items-center gap-2 min-w-0">
            <Radio className="h-4 w-4 text-yellow-400 shrink-0" />
            <h1 className="text-sm sm:text-base font-semibold truncate">{roomTitle || t('watchParty')}</h1>
            {isBilingualRoom && (
              <span className="shrink-0 px-2 py-0.5 text-[10px] font-bold rounded-full bg-gradient-to-r from-cyan-500 to-emerald-500 text-black uppercase">
                {t('bilingualBadge')}
              </span>
            )}
            {roomStatus && (
              <span className={`shrink-0 px-2 py-0.5 text-[10px] font-bold rounded-full ${
                roomStatus.status === 'PLAYING' ? 'bg-green-500/20 text-green-400' :
                roomStatus.status === 'PAUSED' ? 'bg-yellow-500/20 text-yellow-400' :
                roomStatus.status === 'WAITING' ? 'bg-blue-500/20 text-blue-400' :
                'bg-gray-500/20 text-gray-400'
              }`}>
                {getStatusLabel(roomStatus.status)}
              </span>
            )}
          </div>
        )}

        {/* ─── Player + Chat Container (this goes fullscreen) ─── */}
        <div
          ref={playerContainerRef}
          className={`${
            isPlayerFullscreen
              ? 'flex flex-row w-full h-full bg-black'
              : 'flex flex-col flex-grow gap-3 sm:gap-4 sm:flex-row sm:flex-grow-0 sm:h-[50vh] md:h-[55vh] lg:h-[60vh] xl:h-[65vh] 2xl:h-[68vh]'
          }`}
        >
          {/* Video Player */}
          <div className={`relative ${isPlayerFullscreen ? 'flex-grow h-full' : 'shrink-0 min-w-0 sm:shrink sm:flex-grow sm:h-full'}`}>
            <div className={`relative overflow-hidden bg-black ${
              isPlayerFullscreen
                ? 'w-full h-full'
                : 'rounded-xl border border-white/[0.08] shadow-2xl w-full max-h-[30vh] sm:max-h-none sm:h-full'
            }`}>
              {streamUrl ? (
                <EnhancedMoviePlayer
                  ref={handleVideoRef}
                  key={playerKey}
                  src={preparedStreamSource.src}
                  autoPlay={false}
                  title={roomTitle}
                  userId={userId}
                  audio={isBilingualRoom ? 'bilingual' : roomAudio}
                  watchUrl={preparedStreamSource.watchUrl}
                  cleanHlsInBrowser={preparedStreamSource.cleanHlsInBrowser}
                  viewerMode={!isHost && forceSync}
                  playbackLocked={playbackLocked}
                  playbackLockedTitle={hostAbsent ? t('hostAbsentTitle') : undefined}
                  playbackLockedDescription={hostAbsent ? t('hostAbsentDesc') : undefined}
                  hostHasPlayed={hostHasPlayed}
                  waitingForHost={waitingForHost}
                  waitReason={waitReason}
                  chatUnreadCount={unreadCount}
                  isTVShow={isTVShow && episodePlaylist.length > 0}
                  onToggleChat={handleToggleChat}
                  onTogglePlaylist={handleTogglePlaylist}
                  showPlaylist={showPlaylist}
                  isStreamingRoom={true}
                  fullscreenTarget={playerContainerRef as React.RefObject<HTMLDivElement>}
                  subtitleOverlay={subtitleOverlayNode}
                  disableNativeSubtitles={isBilingualRoom}
                  nativeBilingualCues={nativeBilingualCues}
                  bilingualSubtitleSettings={bilingualSubtitleSettings}
                  subMode={isBilingualRoom ? subMode : undefined}
                  originalLanguage={bilingualData?.originalLanguage}
                  onStreamExpired={isBilingualRoom ? handleStreamExpired : undefined}
                  preservePlayStateOnSrcChange={isBilingualRoom}
                />
              ) : (
                <div className="flex items-center justify-center h-full min-h-[200px]">
                  <div className="text-center">
                    <Clock className="h-8 w-8 text-gray-600 mx-auto mb-2" />
                    <p className="text-gray-400 text-sm font-medium">{t('waitingForStream')}</p>
                    <p className="text-gray-500 text-xs mt-1">{t('hostWillStartSoon')}</p>
                  </div>
                </div>
              )}

              {/* Wobble Sinusoidal reactions floating animation (Isolated component) */}
              <RoomFloatingEmojis ref={floatingEmojisRef} />

              {/* Waiting notification pill */}
              <AnimatePresence>
                {waitingForHost && !isHost && !hostAbsent && (
                  <motion.div
                    initial={{ opacity: 0, y: -20 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -20 }}
                    transition={{ duration: 0.3 }}
                    className="absolute top-3 left-1/2 -translate-x-1/2 z-30 pointer-events-none"
                  >
                    <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-black/85 border border-gray-600/40 shadow-lg">
                      {waitReason === 'host_paused' ? (
                        <svg className="w-3.5 h-3.5 text-yellow-400 fill-current shrink-0" viewBox="0 0 24 24">
                          <path d="M6 4h4v16H6V4zm8 0h4v16h-4V4z" />
                        </svg>
                      ) : (
                        <svg
                          className="w-3.5 h-3.5 text-yellow-400 animate-spin shrink-0"
                          viewBox="0 0 24 24"
                          fill="none"
                          style={{ willChange: 'transform', transform: 'translateZ(0)' }}
                        >
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                        </svg>
                      )}
                      <span className="text-[11px] text-gray-200 font-medium whitespace-nowrap">
                        {waitReason === 'host_paused' ? t('hostPausedWaiting') :
                         waitReason === 'host_buffering' ? t('hostBuffering') :
                         t('syncingWithHost')}
                      </span>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>

          {/* ─── Chat Panel (Ultra Glassmorphism Sidebar) ─── */}
          {showChat && (
            <div
              className={`flex flex-col shrink-0 overflow-hidden relative ${
                isPlayerFullscreen
                  ? 'w-[340px] h-full bg-gray-950/95 border-l border-gray-700/50'
                  : 'w-full h-[40vh] sm:h-full sm:flex-grow-0 sm:w-[280px] md:w-[300px] lg:w-[320px] xl:w-[340px] bg-white/[0.02] backdrop-blur-md border border-white/[0.08] rounded-xl shadow-2xl'
              }`}
            >
              {/* Chat Header */}
              <div className="px-3 sm:px-4 py-2 sm:py-2.5 border-b border-white/[0.05] flex items-center justify-between shrink-0">
                <span className="text-xs sm:text-sm font-semibold text-gray-200">{t('roomChat')}</span>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] sm:text-[11px] text-gray-500">{chatMessages.length}</span>
                  <button
                    onClick={() => setShowChat(false)}
                    className="text-gray-400 hover:text-white transition-colors p-1.5 rounded-md hover:bg-gray-700/50 min-w-[32px] min-h-[32px] flex items-center justify-center active:scale-95"
                    title={t('closeChat')}
                    aria-label={t('closeChat')}
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                  </button>
                </div>
              </div>

              {/* Messages */}
              <div
                ref={chatScrollRef}
                onScroll={handleChatScroll}
                className="chat-scrollbar flex-grow overflow-y-auto px-2 sm:px-3 py-1.5 sm:py-2 space-y-1.5 sm:space-y-2"
              >
                {chatMessages.length === 0 && (
                  <div className="text-center text-gray-600 text-xs py-4 sm:py-8">
                    {t('noMessagesYet')}
                  </div>
                )}

                {chatMessages.map((msg, i) => (
                  msg.type === 'system' ? (() => {
                    const isJoin = msg.systemKind === 'join';
                    const isLeave = msg.systemKind === 'leave';
                    const isPause = msg.systemKind === 'pause';
                    const isPlay = msg.systemKind === 'play';
                    const isReact = msg.systemKind === 'react';

                    let bgClass = 'bg-gray-800/40 text-gray-400 border-gray-700/30';
                    let icon = '📢';

                    if (isJoin) {
                      bgClass = 'bg-green-500/10 text-green-400 border-green-500/20';
                      icon = '👋';
                    } else if (isLeave) {
                      bgClass = 'bg-red-500/10 text-red-400 border-red-500/20';
                      icon = '🚪';
                    } else if (isPause) {
                      bgClass = 'bg-amber-500/10 text-amber-400 border-amber-500/20';
                      icon = '👑';
                    } else if (isPlay) {
                      bgClass = 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20';
                      icon = '▶️';
                    } else if (isReact) {
                      bgClass = 'bg-purple-500/10 text-purple-400 border-purple-500/20';
                      icon = '✨';
                    }

                    return (
                      <div key={i} className="flex justify-center py-1 sm:py-1.5">
                        <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] sm:text-[11px] border shadow-sm ${bgClass}`}>
                          <span>{icon}</span>
                          <span className="font-semibold">{msg.message}</span>
                        </span>
                      </div>
                    );
                  })() : (
                    <div key={i} className="flex items-start gap-1.5 sm:gap-2 py-0.5 hover:bg-white/[0.03] rounded px-1 -mx-1 transition-colors">
                      <div className={`w-5 h-5 sm:w-6 sm:h-6 rounded-full bg-gradient-to-br ${getAvatarGradient(msg.user_id)} flex items-center justify-center text-[9px] sm:text-[10px] font-bold text-white shrink-0 mt-0.5`}>
                        {msg.username?.charAt(0)?.toUpperCase() || '?'}
                      </div>
                      <div className="min-w-0 flex-grow">
                        <span className="text-[11px] sm:text-xs font-semibold text-yellow-300 mr-1">{msg.username}</span>
                        <span className="text-xs sm:text-sm text-gray-300 break-words leading-relaxed">{msg.message}</span>
                      </div>
                    </div>
                  )
                ))}
              </div>

              {/* Scroll To Bottom Button */}
              <AnimatePresence>
                {!isAtBottom && hasNewMessage && (
                  <motion.button
                    initial={{ opacity: 0, y: 10, scale: 0.9 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 10, scale: 0.9 }}
                    onClick={scrollToBottom}
                    className="absolute bottom-16 sm:bottom-20 left-1/2 -translate-x-1/2 bg-yellow-500 text-black px-4 py-1.5 rounded-full shadow-[0_4px_12px_rgba(0,0,0,0.5)] font-semibold text-xs sm:text-sm flex items-center gap-1.5 hover:bg-yellow-400 z-50 transition-colors border border-yellow-600/50 active:scale-95"
                  >
                    <ChevronDown className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[3]" />
                    {t('newMessage')}
                  </motion.button>
                )}
              </AnimatePresence>

              {/* Chat Input (Isolated Component) */}
              <RoomChatInput
                onSendMessage={handleSendMessage}
                onSendEmoji={handleSendEmoji}
                placeholder={t('chatPlaceholder')}
              />
            </div>
          )}

          {/* ─── Playlist Panel (Ultra Glassmorphism Sidebar) ─── */}
          {showPlaylist && isTVShow && (
            <div
              className={`flex flex-col shrink-0 overflow-hidden relative ${
                isPlayerFullscreen
                  ? 'w-[260px] max-sm:w-[180px] h-full bg-gray-950/95 backdrop-blur-md border-l border-gray-700/50'
                  : 'w-full h-[40vh] sm:h-full sm:flex-grow-0 sm:w-[280px] md:w-[300px] lg:w-[320px] xl:w-[340px] bg-white/[0.02] backdrop-blur-md border border-white/[0.08] rounded-xl shadow-2xl'
              }`}
            >
              {/* Playlist Header */}
              <div className="px-3 sm:px-4 py-2 sm:py-2.5 border-b border-white/[0.05] flex items-center justify-between shrink-0">
                <span className="text-xs sm:text-sm font-semibold text-gray-200">
                  {t('seasonEpisodes', { season: roomSeason || '-' })}
                </span>
                <button
                  onClick={() => setShowPlaylist(false)}
                  className="text-gray-400 hover:text-white transition-colors p-1 rounded-md hover:bg-gray-700/50"
                  title="Close Playlist"
                >
                  <svg className="w-3.5 h-3.5 sm:w-4 sm:h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>

              {/* Episodes List */}
              <div className="flex-grow overflow-y-auto px-3 py-2 space-y-2 chat-scrollbar">
                {episodePlaylist.length === 0 ? (
                  <div className="text-center py-4 text-xs text-gray-600">
                    {t('episodePlaylistMissing')}
                  </div>
                ) : (
                  episodePlaylist.map((episode) => {
                    const isActiveEpisode = currentEpisode === episode.episode_number;
                    const hasEpisodeSource = isBilingualRoom ? /^\d+$/.test(String(roomMovieId || '')) : !!getEpisodeSource(episode);
                    const isChangingThisEpisode = changingEpisode === episode.episode_number;

                    return (
                      <button
                        key={`${episode.season_number || roomSeason || 'season'}-${episode.episode_number}`}
                        type="button"
                        onClick={() => handleEpisodeSelect(episode)}
                        disabled={!isHost || !hasEpisodeSource || isActiveEpisode || !!changingEpisode}
                        title={!isHost ? t('hostOnlyEpisodeSelect') : !hasEpisodeSource ? t('episodeSourceUnavailable') : episode.name || `Episode ${episode.episode_number}`}
                        className={`w-full rounded-lg border px-3 py-2 text-left transition-all ${
                          isActiveEpisode
                            ? 'border-yellow-500/50 bg-yellow-500/15 text-yellow-200'
                            : hasEpisodeSource && isHost
                              ? 'border-gray-700 bg-gray-900/60 text-gray-200 hover:border-yellow-500/40 hover:bg-yellow-500/10'
                              : 'border-gray-800 bg-gray-900/30 text-gray-500 opacity-70'
                        }`}
                      >
                        <span className="block text-[10px] font-bold uppercase tracking-wide">
                          {isChangingThisEpisode ? t('changingEpisode') : `E${episode.episode_number}`}
                        </span>
                        <span className="mt-0.5 block truncate text-xs">
                          {episode.name || t('episodeLabel', { episode: episode.episode_number })}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        {!isPlayerFullscreen && isTVShow && (
          episodePlaylist.length > 0 ? (
            <div className="rounded-lg border border-white/[0.08] bg-white/[0.02] px-3 py-2 sm:px-4 sm:py-3">
              <div className="mb-2 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wide text-yellow-300">
                    {t('seasonEpisodes', { season: roomSeason || '-' })}
                  </p>
                  {!isHost && (
                    <p className="text-[11px] text-gray-500">{t('hostOnlyEpisodeSelect')}</p>
                  )}
                </div>
                {currentEpisode && (
                  <span className="shrink-0 rounded-full bg-yellow-500/10 px-2 py-1 text-[11px] font-semibold text-yellow-300">
                    S{roomSeason || '-'} E{currentEpisode}
                  </span>
                )}
              </div>

              <div className="flex gap-2 overflow-x-auto pb-1 chat-scrollbar">
                {episodePlaylist.map((episode) => {
                  const isActiveEpisode = currentEpisode === episode.episode_number;
                  const hasEpisodeSource = isBilingualRoom ? /^\d+$/.test(String(roomMovieId || '')) : !!getEpisodeSource(episode);
                  const isChangingThisEpisode = changingEpisode === episode.episode_number;

                  return (
                    <button
                      key={`${episode.season_number || roomSeason || 'season'}-${episode.episode_number}`}
                      type="button"
                      onClick={() => handleEpisodeSelect(episode)}
                      disabled={!isHost || !hasEpisodeSource || isActiveEpisode || !!changingEpisode}
                      title={!isHost ? t('hostOnlyEpisodeSelect') : !hasEpisodeSource ? t('episodeSourceUnavailable') : episode.name || `Episode ${episode.episode_number}`}
                      className={`min-w-[88px] max-w-[160px] rounded-lg border px-3 py-2 text-left transition-all ${
                        isActiveEpisode
                          ? 'border-yellow-500/50 bg-yellow-500/15 text-yellow-200'
                          : hasEpisodeSource && isHost
                            ? 'border-gray-700 bg-gray-900/60 text-gray-200 hover:border-yellow-500/40 hover:bg-yellow-500/10'
                            : 'border-gray-800 bg-gray-900/30 text-gray-500 opacity-70'
                      }`}
                    >
                      <span className="block text-[11px] font-bold uppercase tracking-wide">
                        {isChangingThisEpisode ? t('changingEpisode') : `E${episode.episode_number}`}
                      </span>
                      <span className="mt-0.5 block truncate text-xs">
                        {episode.name || t('episodeLabel', { episode: episode.episode_number })}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-yellow-500/15 bg-yellow-500/5 px-3 py-2 text-xs text-yellow-200 sm:px-4">
              {t('episodePlaylistMissing')}
            </div>
          )
        )}

        {/* Host info bar (hidden in fullscreen) */}
        {!isPlayerFullscreen && roomStatus && (
          <div className="flex items-center justify-between text-xs text-gray-500">
            <span>{t('hostedBy')} <span className="text-gray-300 font-medium">{roomStatus.host_name}</span></span>
            <span className="flex items-center gap-1">
              <Clock className="h-3 w-3" />
              {forceSync ? t('syncedPlayback') : t('freeSeekEnabled')}
            </span>
          </div>
        )}
      </div>
      {/* Password Required Unlock Modal */}
      <AnimatePresence>
        {passwordRequiredModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              className="w-full max-w-sm bg-gradient-to-br from-zinc-900 via-zinc-900 to-black border border-amber-500/30 rounded-2xl p-6 shadow-2xl relative text-center"
            >
              <div className="w-14 h-14 rounded-2xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400 mx-auto mb-3 shadow-lg shadow-amber-500/10">
                <Lock className="w-7 h-7" />
              </div>

              <h3 className="text-lg font-bold text-white mb-1">{t('passwordProtectedTitle')}</h3>
              <p className="text-xs text-gray-400 mb-4">{t('passwordProtectedDesc')}</p>

              <div className="space-y-3">
                {unlockLockTimer > 0 && (
                  <div className="flex items-center gap-2.5 p-3 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs text-left">
                    <Clock className="w-4 h-4 shrink-0 animate-pulse text-amber-400" />
                    <span className="font-medium">{t('rateLimitedMessage', { time: formatLockTime(unlockLockTimer) })}</span>
                  </div>
                )}

                <div className="relative">
                  <input
                    type={showUnlockPassword ? 'text' : 'password'}
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={6}
                    disabled={unlockLockTimer > 0 || isUnlocking}
                    value={unlockPasswordInput}
                    onChange={(e) => {
                      setUnlockPasswordInput(e.target.value.replace(/\D/g, '').slice(0, 6));
                      setUnlockPasswordError('');
                    }}
                    placeholder={t('enterPassword')}
                    className="w-full px-4 py-2.5 pr-10 bg-zinc-950/80 border border-white/15 rounded-xl text-[16px] sm:text-base text-white placeholder-gray-500 focus:outline-none focus:border-amber-500/60 font-mono text-center tracking-widest disabled:opacity-40 disabled:cursor-not-allowed"
                    autoFocus
                    onKeyDown={(e) => e.key === 'Enter' && handleUnlockRoom()}
                  />
                  <button
                    type="button"
                    disabled={unlockLockTimer > 0}
                    onClick={() => setShowUnlockPassword(!showUnlockPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white disabled:opacity-40"
                  >
                    {showUnlockPassword ? <EyeSlashIcon className="w-4 h-4" /> : <EyeIcon className="w-4 h-4" />}
                  </button>
                </div>

                {unlockPasswordError && (
                  <p className="text-xs text-red-400 bg-red-950/40 p-2 rounded-lg border border-red-500/20">{unlockPasswordError}</p>
                )}

                <div className="flex gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => router.push('/streaming-lobby')}
                    className="flex-1 py-2.5 px-3 bg-zinc-800 hover:bg-zinc-700 text-gray-300 font-semibold text-xs rounded-xl transition-all"
                  >
                    {t('backToLobby')}
                  </button>
                  <button
                    type="button"
                    onClick={handleUnlockRoom}
                    disabled={isUnlocking || unlockLockTimer > 0}
                    className="flex-1 py-2.5 px-3 bg-gradient-to-r from-amber-500 to-yellow-500 hover:from-amber-400 hover:to-yellow-400 disabled:opacity-50 disabled:cursor-not-allowed text-black font-bold text-xs rounded-xl transition-all shadow-md shadow-amber-500/20 flex items-center justify-center gap-1.5 active:scale-98"
                  >
                    {isUnlocking ? <div className="w-3.5 h-3.5 border-2 border-black/30 border-t-black rounded-full animate-spin" /> : <Unlock className="w-3.5 h-3.5" />}
                    <span>{t('unlockRoom')}</span>
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Invite Friends Modal */}
      <InviteFriendsModal
        isOpen={showInviteModal}
        onClose={() => setShowInviteModal(false)}
        roomId={roomId}
        roomTitle={roomTitle}
        roomMembers={roomMembers}
        memberCount={Math.max(roomMembers.length, Number(memberCount) || 0, Number(roomStatus?.member_count) || 0)}
        maxUsers={Number(roomStatus?.max_users) || 2}
        onShowToast={showNotification}
      />

      {/* Kick User Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(kickTargetUser)}
        title={t('kickUserTitle')}
        description={kickTargetUser ? t('confirmKickUser', { user: kickTargetUser.username }) : ''}
        confirmText={t('confirmKick')}
        cancelText={t('cancel')}
        onConfirm={() => {
          if (kickTargetUser) {
            emitKick(kickTargetUser.user_id);
            showNotification(t('userKickedNotification', { user: kickTargetUser.username }));
            setKickTargetUser(null);
          }
        }}
        onCancel={() => setKickTargetUser(null)}
      />
    </div>
  );
}

// ─── Page Export with Suspense ───────────────────────────────

export default function StreamingRoomPage() {
  const t = useTranslations('StreamingRoom');

  return (
    <Suspense fallback={
      <div className="mobile-static-effects min-h-screen bg-gradient-to-br from-gray-900 via-black to-gray-900 text-white flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-yellow-500 border-t-transparent rounded-full animate-spin" />
          <span className="text-sm text-gray-400">{t('joiningRoom')}</span>
        </div>
      </div>
    }>
      <StreamingRoomContent />
    </Suspense>
  );
}
