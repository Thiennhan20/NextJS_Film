import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isPlaybackToggleKey,
  resolvePlayerKeyboardAction,
  resolveWatchPartyLockState,
} from '../src/lib/watchPartyPlaybackLock.ts';

test('resolveWatchPartyLockState locks playback for viewers whenever host is absent (even with free seek or prior play)', () => {
  // Viewer waiting before ROOM_STATUS arrives: locked, but overlay waits for ROOM_STATUS
  assert.deepEqual(
    resolveWatchPartyLockState({
      isHost: false,
      hasRoomStatus: false,
      isHostPresent: false,
      roomClosed: false,
      forceSync: true,
      hostHasPlayed: false,
    }),
    {
      hostAbsent: false,
      playbackLocked: true,
      effectiveViewerMode: true,
      isPlayActionBlocked: true,
    }
  );

  // Host left after playing while forceSync=true
  assert.deepEqual(
    resolveWatchPartyLockState({
      isHost: false,
      hasRoomStatus: true,
      isHostPresent: false,
      roomClosed: false,
      forceSync: true,
      hostHasPlayed: true,
    }),
    {
      hostAbsent: true,
      playbackLocked: true,
      effectiveViewerMode: true,
      isPlayActionBlocked: true,
    }
  );

  // Host left while room had Free Seek (forceSync=false): STILL hard-locked
  assert.deepEqual(
    resolveWatchPartyLockState({
      isHost: false,
      hasRoomStatus: true,
      isHostPresent: false,
      roomClosed: false,
      forceSync: false,
      hostHasPlayed: true,
    }),
    {
      hostAbsent: true,
      playbackLocked: true,
      effectiveViewerMode: true,
      isPlayActionBlocked: true,
    }
  );

  // Host returns -> unlocked; waits for host play if forceSync=true and hostHasPlayed=false
  assert.deepEqual(
    resolveWatchPartyLockState({
      isHost: false,
      hasRoomStatus: true,
      isHostPresent: true,
      roomClosed: false,
      forceSync: true,
      hostHasPlayed: false,
    }),
    {
      hostAbsent: false,
      playbackLocked: false,
      effectiveViewerMode: true,
      isPlayActionBlocked: true,
    }
  );

  // Host returns with Free Seek -> viewer can seek/play again
  assert.deepEqual(
    resolveWatchPartyLockState({
      isHost: false,
      hasRoomStatus: true,
      isHostPresent: true,
      roomClosed: false,
      forceSync: false,
      hostHasPlayed: true,
    }),
    {
      hostAbsent: false,
      playbackLocked: false,
      effectiveViewerMode: false,
      isPlayActionBlocked: false,
    }
  );

  // Host themselves are never locked unless roomClosed is true
  assert.deepEqual(
    resolveWatchPartyLockState({
      isHost: true,
      hasRoomStatus: true,
      isHostPresent: false,
      roomClosed: false,
      forceSync: true,
      hostHasPlayed: false,
    }),
    {
      hostAbsent: false,
      playbackLocked: false,
      effectiveViewerMode: false,
      isPlayActionBlocked: false,
    }
  );
});

test('resolvePlayerKeyboardAction blocks playback/seek keys when locked while allowing chat typing, fullscreen, mute, and escape', () => {
  assert.equal(isPlaybackToggleKey(' ', 'Space'), true);
  assert.equal(isPlaybackToggleKey('k'), true);
  assert.equal(isPlaybackToggleKey('K'), true);
  assert.equal(isPlaybackToggleKey('MediaPlayPause'), true);
  assert.equal(isPlaybackToggleKey('f'), false);

  const lockedBase = {
    code: undefined,
    targetTagName: 'BODY',
    isContentEditable: false,
    playbackLocked: true,
    effectiveViewerMode: true,
    isPlayActionBlocked: true,
    controlsReady: true,
    resumeSeekPending: false,
    showUpdatePopup: false,
    hasEndOverlay: false,
  };

  assert.equal(resolvePlayerKeyboardAction({ ...lockedBase, key: ' ', code: 'Space' }), 'block');
  assert.equal(resolvePlayerKeyboardAction({ ...lockedBase, key: 'k' }), 'block');
  assert.equal(resolvePlayerKeyboardAction({ ...lockedBase, key: 'MediaPlayPause' }), 'block');
  assert.equal(resolvePlayerKeyboardAction({ ...lockedBase, key: 'MediaPlay' }), 'block');
  assert.equal(resolvePlayerKeyboardAction({ ...lockedBase, key: 'ArrowLeft' }), 'block');
  assert.equal(resolvePlayerKeyboardAction({ ...lockedBase, key: 'ArrowRight' }), 'block');

  // Even before controlsReady or on end overlay, playback keys stay blocked
  assert.equal(
    resolvePlayerKeyboardAction({ ...lockedBase, key: ' ', code: 'Space', controlsReady: false }),
    'block'
  );
  assert.equal(
    resolvePlayerKeyboardAction({ ...lockedBase, key: ' ', code: 'Space', hasEndOverlay: true }),
    'block'
  );

  // Chat typing must NEVER be intercepted
  assert.equal(
    resolvePlayerKeyboardAction({ ...lockedBase, key: ' ', code: 'Space', targetTagName: 'INPUT' }),
    'ignore'
  );
  assert.equal(
    resolvePlayerKeyboardAction({ ...lockedBase, key: 'k', targetTagName: 'TEXTAREA' }),
    'ignore'
  );
  assert.equal(
    resolvePlayerKeyboardAction({ ...lockedBase, key: ' ', isContentEditable: true }),
    'ignore'
  );

  // Fullscreen, mute, escape continue working when locked
  assert.equal(resolvePlayerKeyboardAction({ ...lockedBase, key: 'f' }), 'fullscreen');
  assert.equal(resolvePlayerKeyboardAction({ ...lockedBase, key: 'm' }), 'mute');
  assert.equal(resolvePlayerKeyboardAction({ ...lockedBase, key: 'Escape' }), 'escape');

  // Viewer waiting for host first play (host online, not played yet) cannot use Space/K
  assert.equal(
    resolvePlayerKeyboardAction({
      ...lockedBase,
      playbackLocked: false,
      effectiveViewerMode: true,
      isPlayActionBlocked: true,
      key: ' ',
      code: 'Space',
    }),
    'block'
  );
});

