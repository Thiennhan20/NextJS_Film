'use client';

import React, { useSyncExternalStore } from 'react';

export interface BilingualSubtitleOverlayProps {
  viTexts: string[];
  enTexts: string[];
  stackOrder: 'en-top' | 'vi-top';
  mode: 'both' | 'vi' | 'en' | 'off';
}

export interface LiveBilingualSubtitleOverlayProps {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => { vi: string[]; en: string[] };
  stackOrder: 'en-top' | 'vi-top';
  mode: 'both' | 'vi' | 'en' | 'off';
}

/**
 * Clean dual-language subtitle pill rendered inside EnhancedMoviePlayer's overlay slot.
 */
function BilingualSubtitleOverlayBase({
  viTexts,
  enTexts,
  stackOrder,
  mode,
}: BilingualSubtitleOverlayProps) {
  if (mode === 'off') return null;
  const showEn = (mode === 'both' || mode === 'en') && enTexts.length > 0;
  const showVi = (mode === 'both' || mode === 'vi') && viTexts.length > 0;

  if (!showEn && !showVi) return null;

  const enBlock = showEn ? (
    <div
      className="leading-snug whitespace-pre-line font-medium"
      style={{
        color: '#fde68a',
        fontSize: 'clamp(0.88rem, 1.75vw, 1.12rem)',
        textShadow: '0 1px 4px rgba(0,0,0,0.95), 0 0 8px rgba(0,0,0,0.85)',
      }}
    >
      {enTexts.join('\n')}
    </div>
  ) : null;

  const viBlock = showVi ? (
    <div
      className="leading-snug whitespace-pre-line font-semibold"
      style={{
        color: '#ffffff',
        fontSize: 'clamp(0.98rem, 2vw, 1.32rem)',
        textShadow: '0 1px 4px rgba(0,0,0,0.98), 0 0 10px rgba(0,0,0,0.9)',
      }}
    >
      {viTexts.join('\n')}
    </div>
  ) : null;

  return (
    <div
      data-testid="bilingual-subtitle-overlay"
      className="rounded-xl px-4 py-2 text-center space-y-1"
      style={{
        maxWidth: '92%',
        backgroundColor: 'rgba(0, 0, 0, 0.75)',
        contain: 'layout style',
      }}
    >
      {stackOrder === 'vi-top' ? (
        <>
          {viBlock}
          {enBlock}
        </>
      ) : (
        <>
          {enBlock}
          {viBlock}
        </>
      )}
    </div>
  );
}

const BilingualSubtitleOverlay = React.memo(BilingualSubtitleOverlayBase);
export default BilingualSubtitleOverlay;

function LiveBilingualSubtitleOverlayBase({
  subscribe,
  getSnapshot,
  stackOrder,
  mode,
}: LiveBilingualSubtitleOverlayProps) {
  const active = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return (
    <BilingualSubtitleOverlay
      viTexts={active.vi}
      enTexts={active.en}
      stackOrder={stackOrder}
      mode={mode}
    />
  );
}

export const LiveBilingualSubtitleOverlay = React.memo(LiveBilingualSubtitleOverlayBase);

