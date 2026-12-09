export interface TimeRangeLike {
  start: number;
  end: number;
}

export function extractBufferedRanges(buffered: TimeRanges | null | undefined): TimeRangeLike[] {
  if (!buffered || typeof buffered.length !== 'number') return [];
  const ranges: TimeRangeLike[] = [];
  for (let i = 0; i < buffered.length; i += 1) {
    try {
      const start = buffered.start(i);
      const end = buffered.end(i);
      if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
        ranges.push({ start, end });
      }
    } catch {
      // Ignore concurrent TimeRanges index errors during MSE updates
    }
  }
  return ranges;
}

/**
 * Find the earliest contiguous future buffer range across a short dead-segment hole
 * (`0.4s .. 12s` ahead) so playback can step cleanly over a single corrupt CDN segment
 * without skipping during normal network buffering.
 */
export function findRecoverableBufferGapTarget({
  currentTime,
  bufferedRanges,
  maxGapSec = 12,
  minGapSec = 0.4,
}: {
  currentTime: number;
  bufferedRanges: TimeRangeLike[];
  maxGapSec?: number;
  minGapSec?: number;
}): number | null {
  if (!Number.isFinite(currentTime) || currentTime < 0 || !Array.isArray(bufferedRanges) || bufferedRanges.length === 0) {
    return null;
  }

  for (const range of bufferedRanges) {
    if (range.start <= currentTime + 0.05 && range.end - currentTime >= minGapSec) {
      return null;
    }
  }

  let bestStart: number | null = null;
  for (const range of bufferedRanges) {
    if (range.start <= currentTime) continue;
    const gap = range.start - currentTime;
    const futureBuffered = range.end - range.start;
    if (gap >= minGapSec && gap <= maxGapSec && futureBuffered >= 0.5) {
      if (bestStart === null || range.start < bestStart) {
        bestStart = range.start;
      }
    }
  }

  return bestStart !== null ? bestStart + 0.05 : null;
}

/**
 * Decide whether resume retry should restart HLS loading.
 * Avoids calling hls.stopLoad()/startLoad() while a target fragment is actively downloading
 * unless currentTime actually drifted away from target.
 */
export function shouldTriggerResumeHlsReload({
  isFragmentActivelyLoading,
  hasSeekDrift,
  stagnantRetries,
  hlsReloadAttempts,
  maxAttempts,
  elapsedSinceLastReloadMs,
  minIntervalMs,
}: {
  isFragmentActivelyLoading: boolean;
  hasSeekDrift: boolean;
  stagnantRetries: number;
  hlsReloadAttempts: number;
  maxAttempts: number;
  elapsedSinceLastReloadMs: number;
  minIntervalMs: number;
}): boolean {
  if (hlsReloadAttempts >= maxAttempts) return false;
  if (elapsedSinceLastReloadMs < minIntervalMs) return false;
  if (hasSeekDrift) return true;
  if (isFragmentActivelyLoading) return false;
  return stagnantRetries >= 7;
}

