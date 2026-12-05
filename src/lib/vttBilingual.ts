export interface SubtitleCue {
  id: string;
  start: number;
  end: number;
  text: string;
}

export type BilingualOrder = 'en-top' | 'vi-top';

export type AlignmentKind = '1:1' | 'grouped' | 'split-dialogue' | 'en-only' | 'vi-only';

export interface AlignedBilingualCue {
  id: string;
  start: number;
  end: number;
  enText: string;
  viText: string;
  kind: AlignmentKind;
}

/**
 * Parse WebVTT (`HH:MM:SS.mmm` / `MM:SS.mmm`) or SRT (`HH:MM:SS,mmm`) timestamp into seconds.
 */
export function parseTimestampToSeconds(raw: string): number | null {
  const clean = raw.trim().replace(',', '.');
  const parts = clean.split(':');
  if (parts.length < 2 || parts.length > 3) return null;

  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;

  if (nums.length === 3) {
    return nums[0] * 3600 + nums[1] * 60 + nums[2];
  }
  return nums[0] * 60 + nums[1];
}

/**
 * Format seconds to canonical WebVTT timestamp `HH:MM:SS.mmm`.
 */
export function formatSecondsToVtt(seconds: number): string {
  const clamped = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMs = Math.round(clamped * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const min = totalMin % 60;
  const hrs = Math.floor(totalMin / 60);

  return (
    `${String(hrs).padStart(2, '0')}:` +
    `${String(min).padStart(2, '0')}:` +
    `${String(sec).padStart(2, '0')}.` +
    `${String(ms).padStart(3, '0')}`
  );
}

/**
 * Remove VTT/ASS inline tags and decode common HTML entities into clean readable cue text.
 */
export function cleanCueText(raw: string): string {
  const withoutTags = raw
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");

  return withoutTags
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

/**
 * Strip SDH sound effects (`[LAUGHING]`, `(SIGHS)`) and uppercase speaker prefixes (`COBB:\n...`).
 */
export function stripSdhAndSpeakerLabels(text: string): string {
  const lines = text
    .split(/\r?\n/)
    .map((line) => {
      let s = line.trim();
      // Remove bracketed SDH noise like [CHILDREN LAUGHING] or [SPEAKING IN JAPANESE]
      s = s.replace(/\[[^\]]{2,60}\]/g, '').replace(/\([A-Z0-9\s,'-]{3,50}\)/g, '').trim();
      // Remove leading ALL-CAPS speaker label with colon: "COBB: What is..." -> "What is..."
      s = s.replace(/^(?:-\s*)?[A-Z][A-Z0-9 .'-]{1,20}:\s+/, '').trim();
      return s;
    })
    .filter(Boolean);

  // Drop standalone ALL-CAPS speaker lines like "COBB:" or "ARTHUR" when followed by dialogue
  const filtered = lines.filter((line, idx) => {
    if (lines.length > 1 && idx === 0 && /^[A-Z][A-Z0-9 .'-]{1,18}:?$/.test(line)) {
      return false;
    }
    return true;
  });

  return filtered.join('\n').trim();
}

/**
 * Extract distinct dialogue turns if a cue contains multiple dash-prefixed lines (`- Câu 1\n- Câu 2`).
 */
export function extractDashDialogueTurns(text: string): string[] | null {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return null;

  const dashLines = lines.filter((l) => /^[-–—]\s*\S/.test(l));
  if (dashLines.length === lines.length) {
    return lines.map((l) => l.replace(/^[-–—]\s*/, '').trim()).filter(Boolean);
  }
  return null;
}

/**
 * Flatten multi-line single-sentence cues into one clean line (preserving or normalizing dialogue dashes).
 */
export function flattenCueLines(text: string): string {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length <= 1) {
    return (lines[0] || '').replace(/^[-–—]\s*/, '').trim();
  }

  const turns = extractDashDialogueTurns(text);
  if (turns && turns.length >= 2) {
    return turns.map((t) => `- ${t}`).join(' · ');
  }

  return lines
    .map((l) => l.replace(/^[-–—]\s*/, '').trim())
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Join consecutive continuation cues (e.g. `"Một khi ý tưởng..."` + `"...thì việc xóa bỏ"`).
 */
export function joinContinuationTexts(texts: string[], flatten = true): string {
  const cleaned: string[] = [];
  for (const raw of texts) {
    const t = (flatten ? flattenCueLines(raw) : raw).trim();
    if (!t) continue;
    if (cleaned.length > 0) {
      const prev = cleaned[cleaned.length - 1];
      if (prev === t) continue;
      // Smooth "...word" continuation between split parts
      if ((prev.endsWith('...') || prev.endsWith('…')) && (/^(?:\.\.\.|…)/.test(t) || /^[a-zà-ỹ]/u.test(t))) {
        cleaned[cleaned.length - 1] = `${prev.replace(/(?:\.\.\.|…)+$/, '').trim()} ${t.replace(/^(?:\.\.\.|…)+\s*/, '').trim()}`;
        continue;
      }
      if (/^(?:\.\.\.|…)/.test(t)) {
        cleaned[cleaned.length - 1] = `${prev} ${t.replace(/^(?:\.\.\.|…)+\s*/, '').trim()}`;
        continue;
      }
    }
    cleaned.push(t);
  }
  return cleaned.join(flatten ? ' ' : '\n').replace(/\s+/g, flatten ? ' ' : '\n').trim();
}

const AD_BANNER_CUE_RX =
  /(?:li[eê]n\s*h[eệ]\s*(?:d[iị]ch\s*thu[aậ]t|qu[aả]ng\s*c[aá]o|h[oợ]p\s*t[aá]c)|qu[aả]ng\s*c[aá]o\s*trong\s*ph[uụ]\s*[dđ][eề]|(?:\(\+84\)|\+84)\s*\d{2,4}[\s.-]?\d{3}[\s.-]?\d{3,4}|@gmail\.com|https?:\/\/|www\.[a-z0-9-]+\.[a-z]{2,}|t\.me\/|\b(?:vsbet|8xbet|fb88|kubet|okvip|fun88|jun88|hi88|789bet|new88|phimmoi|rophim|motchill|subnhanh|kkphim)\b)/i;

/**
 * Parse raw WebVTT or SRT subtitle text into sorted timeline cues.
 */
export function parseSubtitleText(rawText: string, idPrefix = 'cue'): SubtitleCue[] {
  if (!rawText || typeof rawText !== 'string') return [];

  const normalized = rawText.replace(/^\uFEFF/, '').replace(/\u0000+/g, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (let b = 0; b < blocks.length; b += 1) {
    const lines = blocks[b]
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l) => l.trim().length > 0);
    if (!lines.length) continue;

    const first = lines[0].trim();
    if (/^(?:WEBVTT|NOTE|STYLE|REGION)\b/i.test(first)) continue;

    const timingLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timingLineIdx < 0) continue;

    const timingLine = lines[timingLineIdx];
    const match = timingLine.match(/(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)/);
    if (!match) continue;

    const start = parseTimestampToSeconds(match[1]);
    const end = parseTimestampToSeconds(match[2]);
    if (start === null || end === null || end <= start) continue;

    const payload = cleanCueText(lines.slice(timingLineIdx + 1).join('\n'));
    if (!payload || AD_BANNER_CUE_RX.test(payload)) continue;

    cues.push({
      id: `${idPrefix}-${cues.length}`,
      start,
      end,
      text: payload,
    });
  }

  cues.sort((a, b) => a.start - b.start || a.end - b.end);

  // Merge adjacent identical cues (e.g. overlapping karaoke updates) and drop ultra-short single-char spam when heavily bloated
  const isBloatedTrack = cues.length > 1500;
  const cleanedCues: SubtitleCue[] = [];
  for (const cue of cues) {
    const compact = cue.text.replace(/\s+/g, '');
    if (isBloatedTrack && cue.end - cue.start <= 0.06 && compact.length <= 2) {
      continue;
    }
    const prev = cleanedCues[cleanedCues.length - 1];
    if (prev && prev.text === cue.text && cue.start <= prev.end + 0.12) {
      prev.end = Math.max(prev.end, cue.end);
      continue;
    }
    cleanedCues.push({ ...cue, id: `${idPrefix}-${cleanedCues.length}` });
  }
  return cleanedCues;
}

/**
 * Find all cues active at `timeSec` after applying `offsetSec` (negative = earlier, positive = later).
 */
export function getActiveCuesAtTime(cues: SubtitleCue[], timeSec: number, offsetSec = 0): SubtitleCue[] {
  if (!cues.length || !Number.isFinite(timeSec)) return [];

  const lookupTime = timeSec - offsetSec;

  let lo = 0;
  let hi = cues.length - 1;
  let upper = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (cues[mid].start <= lookupTime) {
      upper = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (upper < 0) return [];

  const active: SubtitleCue[] = [];
  for (let i = upper; i >= 0 && upper - i < 24; i -= 1) {
    const c = cues[i];
    if (lookupTime >= c.start && lookupTime <= c.end) {
      active.unshift(c);
    } else if (lookupTime - c.start > 35) {
      break;
    }
  }
  return active;
}

function prepareShiftedCues(
  cues: SubtitleCue[],
  offsetSec: number,
  stripSdh: boolean
): SubtitleCue[] {
  const out: SubtitleCue[] = [];
  for (const c of cues) {
    const start = Math.max(0, c.start + offsetSec);
    const end = Math.max(0, c.end + offsetSec);
    if (end - start < 0.04) continue;
    const text = stripSdh ? stripSdhAndSpeakerLabels(c.text) : c.text.trim();
    if (!text) continue;
    out.push({ ...c, start, end, text });
  }
  return out;
}

function overlapSeconds(a: { start: number; end: number }, b: { start: number; end: number }): number {
  return Math.min(a.end, b.end) - Math.max(a.start, b.start);
}

function gapSeconds(a: { start: number; end: number }, b: { start: number; end: number }): number {
  return Math.max(a.start, b.start) - Math.min(a.end, b.end);
}

function overlapRatio(a: { start: number; end: number }, b: { start: number; end: number }): number {
  const ov = overlapSeconds(a, b);
  if (ov <= 0) return 0;
  const minDur = Math.max(0.2, Math.min(a.end - a.start, b.end - b.start));
  return ov / minDur;
}

function isStrongOverlap(a: { start: number; end: number }, b: { start: number; end: number }): boolean {
  return overlapSeconds(a, b) > 0.12 && overlapRatio(a, b) >= 0.35;
}

function cueAffinityScore(a: { start: number; end: number }, b: { start: number; end: number }): number {
  const midDiff = Math.abs((a.start + a.end) / 2 - (b.start + b.end) / 2);
  const ov = overlapSeconds(a, b);
  if (ov > 0) {
    return Math.min(1, overlapRatio(a, b)) * 10 - midDiff * 0.5;
  }
  return -gapSeconds(a, b) * 4 - midDiff * 0.5;
}

/**
 * Decide whether `(enCues[i], viCues[j])` should pair directly:
 * handles tiny boundary jitter (<= 0.45s gap when neither cue belongs to the next cue)
 * and guards against domino cross-shifts when adjacent dialogue pairs shift in lockstep.
 */
function canPairCuesLocally(enCues: SubtitleCue[], i: number, viCues: SubtitleCue[], j: number): boolean {
  const e0 = enCues[i];
  const v0 = viCues[j];
  if (isStrongOverlap(e0, v0)) return true;

  const gap = gapSeconds(e0, v0);
  if (gap > 0.75) return false;

  const midDiff = Math.abs((e0.start + e0.end) / 2 - (v0.start + v0.end) / 2);
  if (midDiff > 2.0) return false;

  const eNext = enCues[i + 1];
  const vNext = viCues[j + 1];
  const enWouldStealV0 = Boolean(eNext && (isStrongOverlap(eNext, v0) || cueAffinityScore(eNext, v0) > cueAffinityScore(e0, v0) + 1.2));
  const viWouldStealE0 = Boolean(vNext && (isStrongOverlap(e0, vNext) || cueAffinityScore(e0, vNext) > cueAffinityScore(e0, v0) + 1.2));

  if (!enWouldStealV0 && !viWouldStealE0) {
    return gap <= 0.45 && midDiff <= 1.6;
  }

  if (eNext && vNext) {
    const d0 = (e0.start + e0.end) / 2 - (v0.start + v0.end) / 2;
    const d1 = (eNext.start + eNext.end) / 2 - (vNext.start + vNext.end) / 2;
    if (Math.abs(d0) <= 1.65 && Math.abs(d0 - d1) <= 0.45 && gapSeconds(eNext, vNext) <= 0.75) {
      const e2 = enCues[i + 2];
      const v2 = viCues[j + 2];
      if (e2 && v2) {
        const d2 = (e2.start + e2.end) / 2 - (v2.start + v2.end) / 2;
        if (Math.abs(d0 - d2) <= 0.65 && gapSeconds(e2, v2) <= 0.75) {
          return true;
        }
      }
      const soloPenalty = 3.5;
      const skipQuality = v0.start <= e0.start
        ? cueAffinityScore(e0, vNext) - soloPenalty + (v2 ? cueAffinityScore(eNext, v2) : -soloPenalty)
        : cueAffinityScore(eNext, v0) - soloPenalty + (e2 ? cueAffinityScore(e2, vNext) : -soloPenalty);
      const lockstepBonus = Math.abs(d0 - d1) <= 0.35 ? 2.5 : 0;
      const keepQuality = cueAffinityScore(e0, v0) + cueAffinityScore(eNext, vNext) + lockstepBonus;
      if (keepQuality >= skipQuality - 0.5) return true;
    }
  }

  return false;
}

function canAbsorbContinuationCue(
  nextCue: SubtitleCue | undefined,
  sameGroup: SubtitleCue[],
  partnerGroup: SubtitleCue[],
  nextPartnerCue: SubtitleCue | undefined,
  clusterStart: number,
  pairedByLocalShift = false
): boolean {
  if (!nextCue || sameGroup.length >= 3 || nextCue.end - clusterStart > 9.5) return false;
  if (pairedByLocalShift && nextPartnerCue) {
    const initSignedDelta =
      (sameGroup[0].start + sameGroup[0].end) / 2 - (partnerGroup[0].start + partnerGroup[0].end) / 2;
    const nextSignedDelta =
      (nextCue.start + nextCue.end) / 2 - (nextPartnerCue.start + nextPartnerCue.end) / 2;
    if (gapSeconds(nextCue, nextPartnerCue) <= 0.75 && Math.abs(nextSignedDelta - initSignedDelta) <= 0.55) {
      return false;
    }
  }
  const lastSame = sameGroup[sameGroup.length - 1];
  const lastPartner = partnerGroup[partnerGroup.length - 1];
  const sameGap = nextCue.start - lastSame.end;
  const overlapsPartnerStrongly = partnerGroup.some((p) => overlapRatio(nextCue, p) >= 0.45);
  const maxAllowedGap = overlapsPartnerStrongly && nextCue.start <= lastPartner.end + 0.15 ? 1.4 : 0.65;
  if (sameGap > maxAllowedGap) return false;
  if (!partnerGroup.some((p) => isStrongOverlap(nextCue, p))) return false;
  if (nextPartnerCue && overlapSeconds(nextCue, nextPartnerCue) > overlapSeconds(nextCue, lastPartner)) {
    return false;
  }
  return true;
}

/**
 * Pre-split 2-turn dash dialogue cues (`- Câu 1\n- Câu 2`) in one track when the other track
 * has matching split cues covering the same interval.
 */
function splitMultiTurnCuesAgainstPartner(primary: SubtitleCue[], partner: SubtitleCue[]): SubtitleCue[] {
  const result: SubtitleCue[] = [];
  for (const cue of primary) {
    const turns = extractDashDialogueTurns(cue.text);
    if (!turns || turns.length < 2) {
      result.push(cue);
      continue;
    }

    const matchingPartner = partner.filter((p) => {
      const ov = overlapSeconds(cue, p);
      const pDur = Math.max(0.2, p.end - p.start);
      return ov > 0.15 && ov / pDur >= 0.45;
    });

    if (matchingPartner.length === turns.length) {
      for (let i = 0; i < turns.length; i += 1) {
        const p = matchingPartner[i];
        result.push({
          id: `${cue.id}-turn-${i}`,
          start: i === 0 ? Math.min(cue.start, p.start) : p.start,
          end: i === turns.length - 1 ? Math.max(cue.end, p.end) : p.end,
          text: turns[i],
        });
      }
    } else {
      result.push(cue);
    }
  }
  return result;
}

/**
 * Align and synchronize English + Vietnamese cue lists into unified bilingual segments:
 * 1. Splits multi-speaker dash cues (`- A\n- B`) when the partner track already splits them.
 * 2. Groups 1-to-Many / Many-to-1 split sentence fragments into one complete bilingual card.
 * 3. Locks `start` and `end` boundaries of paired cues so both languages appear and vanish together.
 * 4. Flattens internal line breaks so each language stays on 1 clean balanced row.
 */
export function buildAlignedBilingualCues(options: {
  viCues: SubtitleCue[];
  enCues: SubtitleCue[];
  viOffsetSec?: number;
  enOffsetSec?: number;
  flattenLines?: boolean;
  stripSdh?: boolean;
}): AlignedBilingualCue[] {
  const {
    viCues,
    enCues,
    viOffsetSec = 0,
    enOffsetSec = 0,
    flattenLines = true,
    stripSdh = true,
  } = options;

  const rawVi = prepareShiftedCues(viCues, viOffsetSec, stripSdh);
  const rawEn = prepareShiftedCues(enCues, enOffsetSec, stripSdh);

  const splitVi = splitMultiTurnCuesAgainstPartner(rawVi, rawEn);
  const splitEn = splitMultiTurnCuesAgainstPartner(rawEn, splitVi);

  const segments: AlignedBilingualCue[] = [];
  let i = 0;
  let j = 0;

  while (i < splitEn.length || j < splitVi.length) {
    if (i >= splitEn.length) {
      const v = splitVi[j++];
      segments.push({
        id: `seg-${segments.length}`,
        start: v.start,
        end: v.end,
        enText: '',
        viText: flattenLines ? flattenCueLines(v.text) : v.text,
        kind: 'vi-only',
      });
      continue;
    }

    if (j >= splitVi.length) {
      const e = splitEn[i++];
      segments.push({
        id: `seg-${segments.length}`,
        start: e.start,
        end: e.end,
        enText: flattenLines ? flattenCueLines(e.text) : e.text,
        viText: '',
        kind: 'en-only',
      });
      continue;
    }

    const e0 = splitEn[i];
    const v0 = splitVi[j];

    if (!canPairCuesLocally(splitEn, i, splitVi, j)) {
      if (e0.start <= v0.start) {
        i += 1;
        segments.push({
          id: `seg-${segments.length}`,
          start: e0.start,
          end: e0.end,
          enText: flattenLines ? flattenCueLines(e0.text) : e0.text,
          viText: '',
          kind: 'en-only',
        });
      } else {
        j += 1;
        segments.push({
          id: `seg-${segments.length}`,
          start: v0.start,
          end: v0.end,
          enText: '',
          viText: flattenLines ? flattenCueLines(v0.text) : v0.text,
          kind: 'vi-only',
        });
      }
      continue;
    }

    // Build connected overlap cluster (capped at <= 3 cues per side & <= 9.5s total span)
    const pairedByLocalShift = !isStrongOverlap(e0, v0);
    const enGroup: SubtitleCue[] = [e0];
    const viGroup: SubtitleCue[] = [v0];
    i += 1;
    j += 1;

    let expanded = true;
    while (expanded) {
      expanded = false;
      const clusterStart = Math.min(enGroup[0].start, viGroup[0].start);
      const clusterEnd = Math.max(enGroup[enGroup.length - 1].end, viGroup[viGroup.length - 1].end);

      if (canAbsorbContinuationCue(splitEn[i], enGroup, viGroup, splitVi[j], clusterStart, pairedByLocalShift)) {
        enGroup.push(splitEn[i]);
        i += 1;
        expanded = true;
      }

      if (canAbsorbContinuationCue(splitVi[j], viGroup, enGroup, splitEn[i], clusterStart, pairedByLocalShift)) {
        viGroup.push(splitVi[j]);
        j += 1;
        expanded = true;
      }

      if (clusterEnd - clusterStart > 9.5) break;
    }

    const unifiedStart = Math.min(enGroup[0].start, viGroup[0].start);
    const unifiedEnd = Math.max(enGroup[enGroup.length - 1].end, viGroup[viGroup.length - 1].end);
    const wasSplitTurn = enGroup.some((c) => c.id.includes('-turn-')) || viGroup.some((c) => c.id.includes('-turn-'));
    const kind: AlignmentKind =
      enGroup.length > 1 || viGroup.length > 1
        ? 'grouped'
        : wasSplitTurn
          ? 'split-dialogue'
          : '1:1';

    segments.push({
      id: `seg-${segments.length}`,
      start: unifiedStart,
      end: unifiedEnd,
      enText: joinContinuationTexts(
        enGroup.map((c) => c.text),
        flattenLines
      ),
      viText: joinContinuationTexts(
        viGroup.map((c) => c.text),
        flattenLines
      ),
      kind,
    });
  }

  // Clamp touching segment ends so adjacent unified segments never overlap each other
  for (let k = 0; k < segments.length - 1; k += 1) {
    if (segments[k].end > segments[k + 1].start) {
      segments[k].end = Math.max(segments[k].start + 0.05, segments[k + 1].start - 0.01);
    }
  }

  return segments;
}

/**
 * Binary search active aligned bilingual segment(s) at `timeSec`.
 */
export function getActiveAlignedCuesAtTime(
  segments: AlignedBilingualCue[],
  timeSec: number
): AlignedBilingualCue[] {
  if (!segments.length || !Number.isFinite(timeSec)) return [];

  let lo = 0;
  let hi = segments.length - 1;
  let upper = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (segments[mid].start <= timeSec) {
      upper = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (upper < 0) return [];

  const active: AlignedBilingualCue[] = [];
  for (let i = upper; i >= 0 && upper - i < 8; i -= 1) {
    const seg = segments[i];
    if (timeSec >= seg.start && timeSec <= seg.end) {
      active.unshift(seg);
    } else if (timeSec - seg.start > 20) {
      break;
    }
  }
  return active;
}

function escapeVttText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function shiftCues(cues: SubtitleCue[], offsetSec: number): SubtitleCue[] {
  const out: SubtitleCue[] = [];
  for (const c of cues) {
    const start = Math.max(0, c.start + offsetSec);
    const end = Math.max(0, c.end + offsetSec);
    if (end - start >= 0.02) {
      out.push({ ...c, start, end });
    }
  }
  return out;
}

function activeJoinedText(cues: SubtitleCue[], midpoint: number): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const c of cues) {
    if (midpoint >= c.start && midpoint <= c.end && !seen.has(c.text)) {
      seen.add(c.text);
      lines.push(c.text);
    }
  }
  return lines.join('\n');
}

/**
 * Merge Vietnamese and English cue arrays into one synchronized WebVTT string.
 * When `smartAlign` is true (default), uses `buildAlignedBilingualCues` so both languages
 * appear together, merge 1-to-many sentences, and flatten lines cleanly.
 */
export function mergeBilingualToVtt(options: {
  viCues: SubtitleCue[];
  enCues: SubtitleCue[];
  viOffsetSec?: number;
  enOffsetSec?: number;
  order?: BilingualOrder;
  showVi?: boolean;
  showEn?: boolean;
  smartAlign?: boolean;
  flattenLines?: boolean;
  stripSdh?: boolean;
}): string {
  const {
    viCues,
    enCues,
    viOffsetSec = 0,
    enOffsetSec = 0,
    order = 'en-top',
    showVi = true,
    showEn = true,
    smartAlign = true,
    flattenLines = true,
    stripSdh = true,
  } = options;

  if (smartAlign) {
    const aligned = buildAlignedBilingualCues({
      viCues: showVi ? viCues : [],
      enCues: showEn ? enCues : [],
      viOffsetSec,
      enOffsetSec,
      flattenLines,
      stripSdh,
    });

    if (!aligned.length) return 'WEBVTT\n';

    const out: string[] = ['WEBVTT', ''];
    let idx = 1;
    for (const seg of aligned) {
      const enMarkup = showEn && seg.enText ? `<c.en>${escapeVttText(seg.enText)}</c>` : '';
      const viMarkup = showVi && seg.viText ? `<c.vi>${escapeVttText(seg.viText)}</c>` : '';
      const parts = order === 'vi-top'
        ? [viMarkup, enMarkup].filter(Boolean)
        : [enMarkup, viMarkup].filter(Boolean);
      if (!parts.length) continue;

      out.push(`${idx++}`);
      out.push(`${formatSecondsToVtt(seg.start)} --> ${formatSecondsToVtt(seg.end)}`);
      out.push(parts.join('\n'));
      out.push('');
    }
    return out.join('\n');
  }

  const shiftedVi = showVi ? shiftCues(viCues, viOffsetSec) : [];
  const shiftedEn = showEn ? shiftCues(enCues, enOffsetSec) : [];

  if (!shiftedVi.length && !shiftedEn.length) {
    return 'WEBVTT\n';
  }

  const boundarySet = new Set<number>();
  for (const c of shiftedVi) {
    boundarySet.add(Number(c.start.toFixed(3)));
    boundarySet.add(Number(c.end.toFixed(3)));
  }
  for (const c of shiftedEn) {
    boundarySet.add(Number(c.start.toFixed(3)));
    boundarySet.add(Number(c.end.toFixed(3)));
  }

  const boundaries = Array.from(boundarySet).sort((a, b) => a - b);
  const rawSlices: Array<{ start: number; end: number; key: string; body: string }> = [];

  for (let i = 0; i < boundaries.length - 1; i += 1) {
    const start = boundaries[i];
    const end = boundaries[i + 1];
    if (end - start < 0.02) continue;

    const mid = (start + end) / 2;
    const viText = activeJoinedText(shiftedVi, mid);
    const enText = activeJoinedText(shiftedEn, mid);
    if (!viText && !enText) continue;

    const enMarkup = enText ? `<c.en>${escapeVttText(enText)}</c>` : '';
    const viMarkup = viText ? `<c.vi>${escapeVttText(viText)}</c>` : '';

    const parts = order === 'vi-top'
      ? [viMarkup, enMarkup].filter(Boolean)
      : [enMarkup, viMarkup].filter(Boolean);

    const body = parts.join('\n');
    rawSlices.push({ start, end, key: body, body });
  }

  const merged: typeof rawSlices = [];
  for (const sl of rawSlices) {
    const prev = merged[merged.length - 1];
    if (prev && prev.key === sl.key && Math.abs(prev.end - sl.start) <= 0.03) {
      prev.end = sl.end;
    } else {
      merged.push({ ...sl });
    }
  }

  const out: string[] = ['WEBVTT', ''];
  for (let i = 0; i < merged.length; i += 1) {
    const m = merged[i];
    out.push(`${i + 1}`);
    out.push(`${formatSecondsToVtt(m.start)} --> ${formatSecondsToVtt(m.end)}`);
    out.push(m.body);
    out.push('');
  }

  return out.join('\n');
}

export interface NativeTextTrackCueItem {
  start: number;
  end: number;
  text: string;
}

/**
 * Builds plain-text bilingual cue payloads (`start`, `end`, `text`) for native HTML5 TextTrack / iOS AVPlayer.
 * Reuses precomputed `alignedSegments` in `'both'` mode to avoid duplicating alignment work.
 */
export function buildNativeBilingualCues(options: {
  mode: 'off' | 'vi' | 'en' | 'both';
  order?: BilingualOrder;
  alignedSegments?: AlignedBilingualCue[];
  viCues?: SubtitleCue[];
  enCues?: SubtitleCue[];
  viOffsetSec?: number;
  enOffsetSec?: number;
}): NativeTextTrackCueItem[] {
  const {
    mode,
    order = 'en-top',
    alignedSegments,
    viCues = [],
    enCues = [],
    viOffsetSec = 0,
    enOffsetSec = 0,
  } = options;

  if (mode === 'off') return [];

  const segments =
    mode === 'both'
      ? (alignedSegments ??
        buildAlignedBilingualCues({
          viCues,
          enCues,
          viOffsetSec,
          enOffsetSec,
          flattenLines: true,
          stripSdh: true,
        }))
      : buildAlignedBilingualCues({
          viCues: mode === 'vi' ? viCues : [],
          enCues: mode === 'en' ? enCues : [],
          viOffsetSec,
          enOffsetSec,
          flattenLines: true,
          stripSdh: true,
        });

  const result: NativeTextTrackCueItem[] = [];
  for (const seg of segments) {
    if (!Number.isFinite(seg.start) || !Number.isFinite(seg.end)) continue;
    const start = Math.max(0, seg.start);
    const end = Math.max(0, seg.end);
    if (end - start < 0.05) continue;

    const showEn = mode === 'both' || mode === 'en';
    const showVi = mode === 'both' || mode === 'vi';
    const enText = showEn ? seg.enText.trim() : '';
    const viText = showVi ? seg.viText.trim() : '';
    const lines =
      order === 'vi-top'
        ? [viText, enText].filter(Boolean)
        : [enText, viText].filter(Boolean);
    if (!lines.length) continue;

    result.push({
      start,
      end,
      text: lines.join('\n'),
    });
  }

  return result;
}
