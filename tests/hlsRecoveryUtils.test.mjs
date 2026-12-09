import assert from 'node:assert/strict';
import test from 'node:test';
import {
  findRecoverableBufferGapTarget,
  shouldTriggerResumeHlsReload,
} from '../src/lib/hlsRecoveryUtils.ts';

test('findRecoverableBufferGapTarget skips short dead-segment holes when future buffer exists', () => {
  const target = findRecoverableBufferGapTarget({
    currentTime: 415.9,
    bufferedRanges: [
      { start: 392, end: 416 }, // ending right before dead seg#52 (416..424)
      { start: 424, end: 440 }, // seg#53..54 already buffered ahead
    ],
  });
  assert.equal(target, 424.05);
});

test('findRecoverableBufferGapTarget returns null when current buffer is healthy, gap is too large, or no future buffer exists', () => {
  // Healthy continuous forward buffer (>= 0.4s)
  assert.equal(
    findRecoverableBufferGapTarget({
      currentTime: 410,
      bufferedRanges: [
        { start: 392, end: 416 },
        { start: 424, end: 440 },
      ],
    }),
    null
  );

  // Gap exceeds maxGapSec (12s) -> let normal stall recovery/failover handle it
  assert.equal(
    findRecoverableBufferGapTarget({
      currentTime: 400,
      bufferedRanges: [
        { start: 392, end: 400.1 },
        { start: 424, end: 440 },
      ],
    }),
    null
  );

  // Empty future buffer (ordinary slow network buffering)
  assert.equal(
    findRecoverableBufferGapTarget({
      currentTime: 415.9,
      bufferedRanges: [{ start: 392, end: 416 }],
    }),
    null
  );
});

test('shouldTriggerResumeHlsReload prevents aborting active fragment downloads unless seek drifted', () => {
  assert.equal(
    shouldTriggerResumeHlsReload({
      isFragmentActivelyLoading: true,
      hasSeekDrift: false,
      stagnantRetries: 6,
      hlsReloadAttempts: 0,
      maxAttempts: 3,
      elapsedSinceLastReloadMs: 8000,
      minIntervalMs: 6000,
    }),
    false
  );

  assert.equal(
    shouldTriggerResumeHlsReload({
      isFragmentActivelyLoading: true,
      hasSeekDrift: true,
      stagnantRetries: 1,
      hlsReloadAttempts: 0,
      maxAttempts: 3,
      elapsedSinceLastReloadMs: 8000,
      minIntervalMs: 6000,
    }),
    true
  );

  assert.equal(
    shouldTriggerResumeHlsReload({
      isFragmentActivelyLoading: false,
      hasSeekDrift: false,
      stagnantRetries: 7,
      hlsReloadAttempts: 1,
      maxAttempts: 3,
      elapsedSinceLastReloadMs: 8000,
      minIntervalMs: 6000,
    }),
    true
  );

  assert.equal(
    shouldTriggerResumeHlsReload({
      isFragmentActivelyLoading: false,
      hasSeekDrift: false,
      stagnantRetries: 10,
      hlsReloadAttempts: 3,
      maxAttempts: 3,
      elapsedSinceLastReloadMs: 8000,
      minIntervalMs: 6000,
    }),
    false
  );
});

