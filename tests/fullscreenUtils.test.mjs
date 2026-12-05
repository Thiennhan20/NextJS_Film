import assert from 'node:assert/strict';
import test from 'node:test';
import {
  enterNativeVideoFullscreen,
  exitNativeFullscreen,
  getNativeFullscreenElement,
  isAnyNativeFullscreen,
  isAppleTouchDevice,
  isSafariOrAppleMobile,
  requestContainerFullscreenWithFallback,
  shouldPreferNativeHls,
} from '../src/components/common/video-player/fullscreenUtils.ts';

test('isAppleTouchDevice and isSafariOrAppleMobile detect iPhone, iPadOS desktop mode, and Safari', () => {
  assert.equal(
    isAppleTouchDevice({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1' }),
    true
  );
  assert.equal(
    isAppleTouchDevice({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 }),
    true
  );
  assert.equal(
    isAppleTouchDevice({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 0 }),
    false
  );
  assert.equal(
    isSafariOrAppleMobile({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15' }),
    true
  );
  assert.equal(
    isSafariOrAppleMobile({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36' }),
    false
  );
});

test('getNativeFullscreenElement and isAnyNativeFullscreen detect DOM and WebKit video fullscreen', () => {
  const el = { id: 'player' };
  assert.equal(getNativeFullscreenElement({ webkitFullscreenElement: el }), el);
  assert.equal(getNativeFullscreenElement({}), null);
  assert.equal(isAnyNativeFullscreen({}, { webkitDisplayingFullscreen: true }), true);
  assert.equal(isAnyNativeFullscreen({}, { webkitPresentationMode: 'fullscreen' }), true);
  assert.equal(isAnyNativeFullscreen({}, { webkitPresentationMode: 'inline', webkitDisplayingFullscreen: false }), false);
});

test('requestContainerFullscreenWithFallback enters fallback when container API is unavailable (iOS Safari)', () => {
  let fallbackCount = 0;
  const attempt = requestContainerFullscreenWithFallback({}, {}, () => {
    fallbackCount += 1;
  });
  assert.equal(attempt, 'unsupported');
  assert.equal(fallbackCount, 1);
});

test('requestContainerFullscreenWithFallback respects fullscreenEnabled=false and invokes fallback', () => {
  let requested = 0;
  let fallbackCount = 0;
  const attempt = requestContainerFullscreenWithFallback(
    {
      requestFullscreen: () => {
        requested += 1;
      },
    },
    { fullscreenEnabled: false },
    () => {
      fallbackCount += 1;
    }
  );
  assert.equal(attempt, 'unsupported');
  assert.equal(requested, 0);
  assert.equal(fallbackCount, 1);
});

test('requestContainerFullscreenWithFallback falls back asynchronously when requestFullscreen rejects', async () => {
  let fallbackCount = 0;
  const attempt = requestContainerFullscreenWithFallback(
    {
      requestFullscreen: () => Promise.reject(new Error('not allowed')),
    },
    { fullscreenEnabled: true },
    () => {
      fallbackCount += 1;
    }
  );
  assert.equal(attempt, 'async');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(fallbackCount, 1);
});

test('requestContainerFullscreenWithFallback returns sync for non-Promise webkitRequestFullscreen and skips fallback unless rejected', () => {
  let requested = 0;
  let fallbackCount = 0;
  const attempt = requestContainerFullscreenWithFallback(
    {
      webkitRequestFullscreen: () => {
        requested += 1;
      },
    },
    { webkitFullscreenEnabled: true },
    () => {
      fallbackCount += 1;
    }
  );
  assert.equal(attempt, 'sync');
  assert.equal(requested, 1);
  assert.equal(fallbackCount, 0);
});

test('requestContainerFullscreenWithFallback succeeds without fallback when container request resolves', async () => {
  let requested = 0;
  let fallbackCount = 0;
  const attempt = requestContainerFullscreenWithFallback(
    {
      webkitRequestFullscreen: () => {
        requested += 1;
        return Promise.resolve();
      },
    },
    { webkitFullscreenEnabled: true },
    () => {
      fallbackCount += 1;
    }
  );
  assert.equal(attempt, 'async');
  assert.equal(requested, 1);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(fallbackCount, 0);
});

test('exitNativeFullscreen exits container fullscreen or WebKit video fullscreen', () => {
  let exitedContainer = 0;
  assert.equal(
    exitNativeFullscreen(
      {
        fullscreenElement: {},
        exitFullscreen: () => {
          exitedContainer += 1;
        },
      },
      null
    ),
    true
  );
  assert.equal(exitedContainer, 1);

  let exitedVideo = 0;
  assert.equal(
    exitNativeFullscreen({}, { webkitDisplayingFullscreen: true, webkitExitFullscreen: () => { exitedVideo += 1; } }),
    true
  );
  assert.equal(exitedVideo, 1);

  let setInlineMode = '';
  assert.equal(
    exitNativeFullscreen(
      {},
      {
        webkitPresentationMode: 'fullscreen',
        webkitSetPresentationMode: (mode) => {
          setInlineMode = mode;
        },
      }
    ),
    true
  );
  assert.equal(setInlineMode, 'inline');
});

test('enterNativeVideoFullscreen uses webkitEnterFullscreen then webkitSetPresentationMode fallback', () => {
  let entered = 0;
  assert.equal(enterNativeVideoFullscreen({ webkitEnterFullscreen: () => { entered += 1; } }), true);
  assert.equal(entered, 1);

  let presentationMode = '';
  assert.equal(
    enterNativeVideoFullscreen({
      webkitSetPresentationMode: (m) => {
        presentationMode = m;
      },
    }),
    true
  );
  assert.equal(presentationMode, 'fullscreen');
  assert.equal(enterNativeVideoFullscreen(null), false);
});

test('shouldPreferNativeHls enables native HLS on iOS HTTP(S) streams while keeping hls.js for blobs and non-iOS', () => {
  const iphoneNav = {
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
  };
  const ipadDesktopNav = {
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
    platform: 'MacIntel',
    maxTouchPoints: 5,
  };
  const desktopChromeNav = {
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0 Safari/537.36',
  };

  assert.equal(
    shouldPreferNativeHls({
      navigator: iphoneNav,
      canPlayAppleHls: 'maybe',
      playbackSrc: 'https://server.example.com/api/bilingual/hls-proxy?url=test.m3u8',
      cleanHlsInBrowser: false,
    }),
    true
  );
  assert.equal(
    shouldPreferNativeHls({
      navigator: ipadDesktopNav,
      canPlayAppleHls: 'probably',
      playbackSrc: 'https://server.example.com/stream.m3u8',
      cleanHlsInBrowser: false,
    }),
    true
  );
  assert.equal(
    shouldPreferNativeHls({
      navigator: iphoneNav,
      canPlayAppleHls: 'maybe',
      playbackSrc: 'blob:https://entn.win/123',
      cleanHlsInBrowser: true,
    }),
    false
  );
  assert.equal(
    shouldPreferNativeHls({
      navigator: desktopChromeNav,
      canPlayAppleHls: '',
      playbackSrc: 'https://server.example.com/stream.m3u8',
      cleanHlsInBrowser: false,
    }),
    false
  );
});
