export interface WatchPartyLockStateInput {
  isHost: boolean;
  hasRoomStatus: boolean;
  isHostPresent: boolean;
  roomClosed: boolean;
  forceSync: boolean;
  hostHasPlayed: boolean;
}

export interface WatchPartyLockState {
  hostAbsent: boolean;
  playbackLocked: boolean;
  effectiveViewerMode: boolean;
  isPlayActionBlocked: boolean;
}

export type PlayerKeyboardAction =
  | 'ignore'
  | 'block'
  | 'toggle_play'
  | 'seek_back'
  | 'seek_forward'
  | 'fullscreen'
  | 'mute'
  | 'escape';

export interface PlayerKeyboardActionInput {
  key: string;
  code?: string;
  targetTagName?: string;
  isContentEditable?: boolean;
  playbackLocked: boolean;
  effectiveViewerMode: boolean;
  isPlayActionBlocked: boolean;
  controlsReady: boolean;
  resumeSeekPending: boolean;
  showUpdatePopup: boolean;
  hasEndOverlay: boolean;
}

export function resolveWatchPartyLockState({
  isHost,
  hasRoomStatus,
  isHostPresent,
  roomClosed,
  forceSync,
  hostHasPlayed,
}: WatchPartyLockStateInput): WatchPartyLockState {
  const hostAbsent = Boolean(!isHost && hasRoomStatus && !isHostPresent && !roomClosed);
  const playbackLocked = Boolean(roomClosed || (!isHost && !isHostPresent));
  const effectiveViewerMode = Boolean(playbackLocked || (!isHost && forceSync));
  const isPlayActionBlocked = Boolean(playbackLocked || (!isHost && forceSync && !hostHasPlayed));

  return {
    hostAbsent,
    playbackLocked,
    effectiveViewerMode,
    isPlayActionBlocked,
  };
}

export function isPlaybackToggleKey(key: string, code?: string): boolean {
  const normalizedKey = String(key || '').toLowerCase();
  return (
    key === ' ' ||
    code === 'Space' ||
    normalizedKey === 'k' ||
    normalizedKey === 'mediaplaypause' ||
    normalizedKey === 'mediaplay' ||
    normalizedKey === 'mediapause'
  );
}

export function resolvePlayerKeyboardAction({
  key,
  code,
  targetTagName,
  isContentEditable,
  playbackLocked,
  effectiveViewerMode,
  isPlayActionBlocked,
  controlsReady,
  resumeSeekPending,
  showUpdatePopup,
  hasEndOverlay,
}: PlayerKeyboardActionInput): PlayerKeyboardAction {
  const tag = String(targetTagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || Boolean(isContentEditable)) {
    return 'ignore';
  }

  if (isPlaybackToggleKey(key, code)) {
    if (playbackLocked || isPlayActionBlocked) {
      return 'block';
    }
    if (!controlsReady || resumeSeekPending || showUpdatePopup || hasEndOverlay) {
      return 'ignore';
    }
    return 'toggle_play';
  }

  if (!controlsReady || resumeSeekPending || showUpdatePopup) {
    return 'ignore';
  }

  const normalizedKey = String(key || '').toLowerCase();

  if (hasEndOverlay) {
    if (normalizedKey === 'f') return 'fullscreen';
    if (normalizedKey === 'escape') return 'escape';
    return 'ignore';
  }

  switch (normalizedKey) {
    case 'arrowright':
      return playbackLocked || effectiveViewerMode ? 'block' : 'seek_forward';
    case 'arrowleft':
      return playbackLocked || effectiveViewerMode ? 'block' : 'seek_back';
    case 'f':
      return 'fullscreen';
    case 'm':
      return 'mute';
    case 'escape':
      return 'escape';
    default:
      return 'ignore';
  }
}

