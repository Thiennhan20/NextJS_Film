import assert from 'node:assert/strict';
import test from 'node:test';
import { buildNativeBilingualCues } from '../src/lib/vttBilingual.ts';
import {
  isVideoElementNativeFullscreen,
  syncManagedNativeTextTrack,
} from '../src/components/common/video-player/fullscreenUtils.ts';

test('buildNativeBilingualCues builds ordered EN/VI plain-text cues and filters off mode', () => {
  const alignedSegments = [
    { id: '1', start: 1, end: 3.5, enText: 'Hello world', viText: 'Xin chào thế giới', kind: '1:1' },
    { id: '2', start: 4, end: 5.5, enText: 'How are you?', viText: '', kind: 'en-only' },
  ];

  const enTop = buildNativeBilingualCues({
    mode: 'both',
    order: 'en-top',
    alignedSegments,
  });
  assert.deepEqual(enTop, [
    { start: 1, end: 3.5, text: 'Hello world\nXin chào thế giới' },
    { start: 4, end: 5.5, text: 'How are you?' },
  ]);

  const viTop = buildNativeBilingualCues({
    mode: 'both',
    order: 'vi-top',
    alignedSegments,
  });
  assert.deepEqual(viTop, [
    { start: 1, end: 3.5, text: 'Xin chào thế giới\nHello world' },
    { start: 4, end: 5.5, text: 'How are you?' },
  ]);

  assert.deepEqual(
    buildNativeBilingualCues({ mode: 'off', alignedSegments }),
    []
  );
});

test('buildNativeBilingualCues builds single-language shifted cues for vi/en modes', () => {
  const viOnly = buildNativeBilingualCues({
    mode: 'vi',
    viCues: [{ id: 'v1', start: 5, end: 7, text: 'Chào bạn' }],
    enCues: [{ id: 'e1', start: 5, end: 7, text: 'Hi there' }],
    viOffsetSec: 1.5,
  });
  assert.deepEqual(viOnly, [{ start: 6.5, end: 8.5, text: 'Chào bạn' }]);
});

test('syncManagedNativeTextTrack temporarily unhides disabled tracks, replaces cues, and toggles mode', () => {
  const cueStore = [{ start: 0, end: 1, text: 'old' }];
  const track = {
    _mode: 'disabled',
    get mode() {
      return this._mode;
    },
    set mode(next) {
      this._mode = next;
    },
    get cues() {
      return this._mode === 'disabled' ? null : cueStore;
    },
    addCue(cue) {
      cueStore.push(cue);
    },
    removeCue(cue) {
      const idx = cueStore.indexOf(cue);
      if (idx >= 0) cueStore.splice(idx, 1);
    },
  };

  syncManagedNativeTextTrack({
    track,
    cues: [
      { start: 2, end: 4, text: 'Line EN\nLine VI' },
      { start: 5, end: 5, text: 'invalid zero length' },
    ],
    desiredMode: 'showing',
    createCue: (start, end, text) => ({ start, end, text }),
    syncCues: true,
  });

  assert.equal(track.mode, 'showing');
  assert.deepEqual(cueStore, [{ start: 2, end: 4, text: 'Line EN\nLine VI' }]);

  syncManagedNativeTextTrack({
    track,
    cues: cueStore,
    desiredMode: 'hidden',
    createCue: (start, end, text) => ({ start, end, text }),
    syncCues: false,
  });
  assert.equal(track.mode, 'hidden');
  assert.equal(cueStore.length, 1);

  syncManagedNativeTextTrack({
    track,
    cues: [],
    desiredMode: 'showing',
    createCue: (start, end, text) => ({ start, end, text }),
    syncCues: true,
  });
  assert.equal(track.mode, 'disabled');
  assert.equal(cueStore.length, 0);
});

test('isVideoElementNativeFullscreen accurately checks WebKit video fullscreen states', () => {
  assert.equal(isVideoElementNativeFullscreen(null), false);
  assert.equal(isVideoElementNativeFullscreen({ webkitDisplayingFullscreen: true }), true);
  assert.equal(isVideoElementNativeFullscreen({ webkitPresentationMode: 'fullscreen' }), true);
  assert.equal(isVideoElementNativeFullscreen({ webkitPresentationMode: 'picture-in-picture' }), false);
});

