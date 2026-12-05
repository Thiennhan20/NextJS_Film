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
 * Returns whether either a DOM fullscreen element or a WebKit native video player is fullscreen.
 */
export function isAnyNativeFullscreen(
  doc: FullscreenDocumentLike | undefined,
  video: WebKitVideoLike | null | undefined
): boolean {
  if (getNativeFullscreenElement(doc)) return true;
  if (!video) return false;
  return Boolean(video.webkitDisplayingFullscreen || video.webkitPresentationMode === 'fullscreen');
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
  if (typeof video.webkitEnterFullscreen === 'function') {
    video.webkitEnterFullscreen();
    return true;
  }
  if (typeof video.webkitSetPresentationMode === 'function') {
    video.webkitSetPresentationMode('fullscreen');
    return true;
  }
  return false;
}
