export interface FullscreenDocumentLike {
  fullscreenElement?: Element | null;
  webkitFullscreenElement?: Element | null;
  mozFullScreenElement?: Element | null;
  msFullscreenElement?: Element | null;
  fullscreenEnabled?: boolean;
  webkitFullscreenEnabled?: boolean;
  mozFullScreenEnabled?: boolean;
  msFullscreenEnabled?: boolean;
  exitFullscreen?: () => Promise<void> | void;
  webkitExitFullscreen?: () => Promise<void> | void;
  mozCancelFullScreen?: () => Promise<void> | void;
  msExitFullscreen?: () => Promise<void> | void;
}

export interface FullscreenContainerLike {
  requestFullscreen?: () => Promise<void> | void;
  webkitRequestFullscreen?: () => Promise<void> | void;
  mozRequestFullScreen?: () => Promise<void> | void;
  msRequestFullscreen?: () => Promise<void> | void;
}

export interface WebKitVideoLike {
  webkitDisplayingFullscreen?: boolean;
  webkitEnterFullscreen?: () => void;
  webkitExitFullscreen?: () => void;
  webkitSetPresentationMode?: (mode: string) => void;
  webkitPresentationMode?: string;
}

export interface NavigatorLike {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
}

/**
 * Detects Apple touch devices (iPhone, iPad, iPod, and iPadOS in desktop mode).
 */
export function isAppleTouchDevice(nav: NavigatorLike | undefined): boolean {
  if (!nav) return false;
  const ua = nav.userAgent || '';
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  return nav.platform === 'MacIntel' && (nav.maxTouchPoints ?? 0) > 1;
}

/**
 * Detects Safari (desktop or iOS) as well as iOS/iPadOS WebKit browsers/WebViews.
 */
export function isSafariOrAppleMobile(nav: NavigatorLike | undefined): boolean {
  if (!nav) return false;
  const ua = nav.userAgent || '';
  return /^((?!chrome|android).)*safari/i.test(ua) || isAppleTouchDevice(nav);
}

/**
 * Returns whether playback should prefer Apple's native HLS engine (`<video src>`)
 * instead of `hls.js` `ManagedMediaSource` (iOS 17.1+ Safari), which avoids MSE buffering
 * pauses and enables native AVPlayer TextTrack fullscreen for HTTP(S) HLS streams.
 */
export function shouldPreferNativeHls(options: {
  navigator?: NavigatorLike;
  canPlayAppleHls?: string;
  playbackSrc?: string;
  cleanHlsInBrowser?: boolean;
}): boolean {
  const { navigator, canPlayAppleHls, playbackSrc = '', cleanHlsInBrowser = false } = options;
  if (!isAppleTouchDevice(navigator)) return false;
  if (!canPlayAppleHls) return false;
  if (cleanHlsInBrowser || /^blob:/i.test(playbackSrc.trim())) return false;
  return true;
}

/**
 * Returns the currently active fullscreen DOM element across standard and prefixed APIs.
 */
export function getNativeFullscreenElement(doc: FullscreenDocumentLike | undefined): Element | null {
  if (!doc) return null;
  return (
    doc.fullscreenElement ||
    doc.webkitFullscreenElement ||
    doc.mozFullScreenElement ||
    doc.msFullscreenElement ||
    null
  );
}

/**
 * Returns whether WebKit native video playback (iOS AVPlayer fullscreen) is active.
 */
export function isVideoElementNativeFullscreen(video: WebKitVideoLike | null | undefined): boolean {
  if (!video) return false;
  return Boolean(video.webkitDisplayingFullscreen || video.webkitPresentationMode === 'fullscreen');
}

/**
 * Returns whether either a DOM fullscreen element or a WebKit native video player is fullscreen.
 */
export function isAnyNativeFullscreen(
  doc: FullscreenDocumentLike | undefined,
  video: WebKitVideoLike | null | undefined
): boolean {
  return Boolean(getNativeFullscreenElement(doc) || isVideoElementNativeFullscreen(video));
}

export interface ManagedCuePayload {
  start: number;
  end: number;
  text: string;
}

export interface ManagedTextTrackLike<TCue = unknown> {
  mode: 'disabled' | 'hidden' | 'showing';
  cues: ArrayLike<TCue> | null;
  addCue: (cue: TCue) => void;
  removeCue: (cue: TCue) => void;
}

/**
 * Replaces cues on an HTML5 TextTrack and updates its visibility mode cleanly.
 * Switches temporarily to `'hidden'` before mutating cues so `track.cues` is active in WebKit.
 */
export function syncManagedNativeTextTrack<TCue>(options: {
  track: ManagedTextTrackLike<TCue>;
  cues: readonly ManagedCuePayload[];
  desiredMode: 'showing' | 'hidden' | 'disabled';
  createCue: (start: number, end: number, text: string) => TCue;
  syncCues?: boolean;
}): void {
  const { track, cues, desiredMode, createCue, syncCues = true } = options;

  if (syncCues) {
    if (track.mode === 'disabled' && cues.length > 0) {
      track.mode = 'hidden';
    }

    const existing = track.cues;
    if (existing && existing.length > 0) {
      for (let i = existing.length - 1; i >= 0; i -= 1) {
        try {
          track.removeCue(existing[i]);
        } catch {
          // Ignore cue removal errors if track already reset by browser.
        }
      }
    }

    for (const item of cues) {
      if (!Number.isFinite(item.start) || !Number.isFinite(item.end)) continue;
      const start = Math.max(0, item.start);
      const end = Math.max(0, item.end);
      if (end <= start || !item.text) continue;
      try {
        track.addCue(createCue(start, end, item.text));
      } catch {
        // Ignore malformed cue ranges or unattached track errors.
      }
    }
  }

  const nextMode = cues.length === 0 ? 'disabled' : desiredMode;
  if (track.mode !== nextMode) {
    track.mode = nextMode;
  }
}

type FullscreenMethod = () => Promise<void> | void;

function resolveContainerRequestMethod(
  el: FullscreenContainerLike | null | undefined,
  doc: FullscreenDocumentLike | undefined
): FullscreenMethod | null {
  if (!el) return null;
  if (typeof el.requestFullscreen === 'function' && doc?.fullscreenEnabled !== false) {
    return () => el.requestFullscreen!();
  }
  if (typeof el.webkitRequestFullscreen === 'function' && doc?.webkitFullscreenEnabled !== false) {
    return () => el.webkitRequestFullscreen!();
  }
  if (typeof el.mozRequestFullScreen === 'function' && doc?.mozFullScreenEnabled !== false) {
    return () => el.mozRequestFullScreen!();
  }
  if (typeof el.msRequestFullscreen === 'function' && doc?.msFullscreenEnabled !== false) {
    return () => el.msRequestFullscreen!();
  }
  return null;
}

export type ContainerFullscreenAttempt = 'async' | 'sync' | 'unsupported';

/**
 * Attempts to enter native container fullscreen on the wrapper element.
 * Returns `'async'` when a Promise-based request starts, `'sync'` when a legacy
 * non-Promise request runs, or `'unsupported'` if unavailable or synchronously failing.
 * Invokes `onFailure` if unsupported, synchronous throw occurs, or the Promise rejects.
 */
export function requestContainerFullscreenWithFallback(
  el: FullscreenContainerLike | null | undefined,
  doc: FullscreenDocumentLike | undefined,
  onFailure: () => void
): ContainerFullscreenAttempt {
  const requestMethod = resolveContainerRequestMethod(el, doc);
  if (!requestMethod) {
    onFailure();
    return 'unsupported';
  }

  try {
    const result = requestMethod();
    if (result && typeof (result as Promise<void>).then === 'function') {
      (result as Promise<void>).catch(() => {
        onFailure();
      });
      return 'async';
    }
    return 'sync';
  } catch {
    onFailure();
    return 'unsupported';
  }
}

/**
 * Exits native fullscreen for either a DOM container or WebKit native video playback.
 */
export function exitNativeFullscreen(
  doc: FullscreenDocumentLike | undefined,
  video: WebKitVideoLike | null | undefined
): boolean {
  if (doc && getNativeFullscreenElement(doc)) {
    const exitMethod =
      doc.exitFullscreen?.bind(doc) ||
      doc.webkitExitFullscreen?.bind(doc) ||
      doc.mozCancelFullScreen?.bind(doc) ||
      doc.msExitFullscreen?.bind(doc);
    if (exitMethod) {
      try {
        const res = exitMethod();
        if (res && typeof (res as Promise<void>).catch === 'function') {
          (res as Promise<void>).catch(() => {});
        }
      } catch {
        // Ignore browser fullscreen exit errors during teardown.
      }
      return true;
    }
  }

  if (video?.webkitDisplayingFullscreen || video?.webkitPresentationMode === 'fullscreen') {
    if (typeof video.webkitExitFullscreen === 'function') {
      video.webkitExitFullscreen();
      return true;
    }
    if (typeof video.webkitSetPresentationMode === 'function') {
      video.webkitSetPresentationMode('inline');
      return true;
    }
  }

  return false;
}

/**
 * Enters iOS native video fullscreen when DOM container fullscreen is unavailable and
 * no custom DOM overlay needs to remain visible.
 */
export function enterNativeVideoFullscreen(video: WebKitVideoLike | null | undefined): boolean {
  if (!video) return false;
  try {
    if (typeof video.webkitEnterFullscreen === 'function') {
      video.webkitEnterFullscreen();
      return true;
    }
    if (typeof video.webkitSetPresentationMode === 'function') {
      video.webkitSetPresentationMode('fullscreen');
      return true;
    }
  } catch {
    return false;
  }
  return false;
}
