'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowPathIcon, CheckIcon, ChevronDownIcon, LanguageIcon, ServerIcon } from '@heroicons/react/24/outline';
import { useTranslations } from 'next-intl';
import type {
  BilingualServerKey,
  BilingualServerSlot,
  BilingualSubDisplayMode,
} from '@/lib/bilingual';
import type { BilingualResolveStatus } from '@/hooks/useBilingualSources';

interface BilingualDetailRowProps {
  isActive: boolean;
  isMounted: boolean;
  status: BilingualResolveStatus;
  slots: BilingualServerSlot[];
  hasViSub: boolean;
  hasEnSub: boolean;
  selectedServer: BilingualServerKey;
  selectedSubMode: BilingualSubDisplayMode;
  onCheck: () => void;
  onSelectServer: (server: BilingualServerKey) => void;
  onSelectSubMode: (mode: BilingualSubDisplayMode) => void;
}

export default function BilingualDetailRow({
  isActive,
  isMounted,
  status,
  slots,
  hasViSub,
  hasEnSub,
  selectedServer,
  selectedSubMode,
  onCheck,
  onSelectServer,
  onSelectSubMode,
}: BilingualDetailRowProps) {
  const tWatch = useTranslations('Watch');
  const [isModeOpen, setIsModeOpen] = useState(false);
  const modeBtnRef = useRef<HTMLDivElement>(null);
  const [modeCoords, setModeCoords] = useState({ top: 0, left: 0, minWidth: 170 });

  const hasAnyStream = status === 'available' || slots.some((s) => s.available);
  const hasDualSubs = status === 'available' || (hasViSub && hasEnSub);
  const isChecking = status === 'loading';
  const isIdle = status === 'idle';
  const isError = status === 'error';
  const isUnavailable = status === 'empty' || (status === 'ready' && (!hasAnyStream || !hasDualSubs));
  const canInteract = !isChecking && !isIdle && !isError && !isUnavailable && hasAnyStream && hasDualSubs;

  const updateCoords = (el: HTMLElement | null, setter: (v: { top: number; left: number; minWidth: number }) => void) => {
    if (!el) return;
    const r = el.getBoundingClientRect();
    setter({ top: r.bottom + 6, left: r.left, minWidth: Math.max(r.width, 165) });
  };

  useEffect(() => {
    if (!isModeOpen) return;
    const onMove = () => {
      updateCoords(modeBtnRef.current, setModeCoords);
    };
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    return () => {
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    };
  }, [isModeOpen]);

  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      if (modeBtnRef.current && !modeBtnRef.current.contains(e.target as Node)) {
        setIsModeOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, []);

  void selectedServer;

  const modeOptions: Array<{ key: BilingualSubDisplayMode; label: string; enabled: boolean }> = [
    { key: 'both', label: tWatch('bilingualSubBoth'), enabled: hasViSub && hasEnSub },
    { key: 'vi', label: tWatch('bilingualSubVi'), enabled: hasViSub },
    { key: 'en', label: tWatch('bilingualSubEn'), enabled: hasEnSub },
  ];

  const effectiveModeLabel = (() => {
    if (isChecking) return tWatch('bilingualStatusChecking');
    if (isError) return tWatch('bilingualStatusLookupError');
    if (isUnavailable) return tWatch('bilingualStatusUnavailable');
    const found = modeOptions.find((m) => m.key === selectedSubMode && m.enabled) || modeOptions.find((m) => m.enabled);
    return found ? found.label : tWatch('bilingualSubBoth');
  })();

  const statusBadge = (() => {
    if (isChecking) {
      return (
        <span
          data-testid="detail-bilingual-checking"
          className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/25 bg-cyan-400/10 px-2.5 py-0.5 text-[10px] font-bold text-cyan-200"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-cyan-400 animate-pulse" />
          {tWatch('bilingualStatusChecking')}
        </span>
      );
    }
    if (isError) {
      return (
        <span
          data-testid="detail-bilingual-error"
          className="inline-flex items-center rounded-full border border-amber-400/30 bg-amber-500/10 px-2.5 py-0.5 text-[10px] font-bold text-amber-300"
        >
          {tWatch('bilingualStatusLookupError')}
        </span>
      );
    }
    if (isUnavailable) {
      return (
        <span
          data-testid="detail-bilingual-unavailable"
          className="inline-flex items-center rounded-full border border-rose-400/25 bg-rose-500/10 px-2.5 py-0.5 text-[10px] font-bold text-rose-300"
        >
          {tWatch('bilingualStatusUnavailable')}
        </span>
      );
    }
    if (canInteract) {
      return (
        <span
          data-testid="detail-bilingual-ready"
          className="inline-flex items-center rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300"
        >
          {tWatch('bilingualStatusReady')}
        </span>
      );
    }
    return null;
  })();

  const activateBilingual = () => {
    if (!canInteract) return;
    onSelectServer('bilingual-1');
  };

  return (
    <div
      data-testid="detail-bilingual-section"
      role={canInteract ? 'button' : undefined}
      tabIndex={canInteract ? 0 : undefined}
      onClick={activateBilingual}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          activateBilingual();
        }
      }}
      className={`rounded-xl border p-2.5 sm:p-3 transition-all ${
        canInteract ? 'cursor-pointer ' : ''
      }${
        isActive && canInteract
          ? 'border-cyan-400/45 bg-cyan-500/[0.06] shadow-[0_0_25px_rgba(34,211,238,0.08)]'
          : isChecking
            ? 'border-cyan-400/20 bg-cyan-500/[0.02]'
            : isUnavailable
              ? 'border-white/[0.06] bg-white/[0.015]'
              : 'border-white/[0.07] bg-white/[0.02] hover:border-white/15'
      }`}
    >
      {/* Row Title + Proactive Availability Status */}
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={`text-xs sm:text-sm font-black ${isActive && canInteract ? 'text-cyan-200' : isUnavailable ? 'text-white/55' : 'text-white/90'}`}>
            {tWatch('bilingualGroupTitle')}
          </span>
          {isActive && canInteract && (
            <span className="rounded-full bg-cyan-400/20 px-2 py-0.5 text-[10px] font-black text-cyan-200">
              {tWatch('bilingualSelected')}
            </span>
          )}
        </div>
        {statusBadge}
      </div>

      {/* Controls Row */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
        {isError || isIdle ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onCheck();
            }}
            className="inline-flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-cyan-400/35 bg-cyan-400/10 px-3.5 py-2.5 text-xs font-black text-cyan-200 shadow-lg shadow-black/15 transition hover:border-cyan-400/60 hover:bg-cyan-400/15 sm:w-auto sm:px-4 sm:text-sm"
          >
            <ArrowPathIcon className="h-4 w-4 shrink-0 text-cyan-300" />
            <span>{tWatch(isError ? 'bilingualCheckAgain' : 'bilingualCheck')}</span>
          </button>
        ) : (
          <>
            {/* Single Bilingual Server Trigger */}
            <div className="relative w-full sm:w-auto">
              <button
                type="button"
                disabled={!canInteract}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!canInteract) return;
                  onSelectServer('bilingual-1');
                  setIsModeOpen(false);
                }}
                className={`inline-flex w-full items-center justify-between gap-2.5 whitespace-nowrap rounded-xl border px-3.5 py-2.5 text-xs font-black shadow-lg shadow-black/15 outline-none transition sm:w-auto sm:px-4 sm:text-sm ${
                  !canInteract
                    ? `border-white/10 bg-[#17191f]/55 text-white/40 cursor-not-allowed ${isChecking ? 'animate-pulse' : ''}`
                    : isActive
                      ? 'border-cyan-400/75 bg-cyan-400/[0.12] text-cyan-100 ring-1 ring-cyan-400/20'
                      : 'border-white/10 bg-[#17191f] text-white/85 hover:border-white/20 hover:bg-[#1f222a]'
                }`}
              >
                <span className="inline-flex items-center gap-2 whitespace-nowrap">
                  {isChecking ? (
                    <ArrowPathIcon className="h-4 w-4 shrink-0 animate-spin text-cyan-300 sm:h-5 sm:w-5" />
                  ) : (
                    <ServerIcon className={`h-4 w-4 shrink-0 sm:h-5 sm:w-5 ${!canInteract ? 'text-white/30' : 'text-cyan-300'}`} />
                  )}
                  <span>{tWatch('bilingualSingleServer')}</span>
                </span>
                {isActive && canInteract && (
                  <CheckIcon className="h-3.5 w-3.5 shrink-0 text-cyan-300 sm:h-4 sm:w-4" />
                )}
              </button>
            </div>

            {/* Subtitle Language Mode Trigger */}
            <div ref={modeBtnRef} className="relative w-full sm:w-auto">
              <button
                type="button"
                disabled={!canInteract}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!canInteract) return;
                  onSelectServer('bilingual-1');
                  if (!isModeOpen) updateCoords(modeBtnRef.current, setModeCoords);
                  setIsModeOpen(!isModeOpen);
                }}
                className={`inline-flex w-full items-center justify-between gap-2.5 whitespace-nowrap rounded-xl border px-3.5 py-2.5 text-xs font-black shadow-lg shadow-black/15 outline-none transition sm:w-auto sm:px-4 sm:text-sm ${
                  !canInteract
                    ? `border-white/10 bg-[#17191f]/55 text-white/40 cursor-not-allowed ${isChecking ? 'animate-pulse' : ''}`
                    : isActive
                      ? isModeOpen
                        ? 'border-emerald-400 bg-emerald-500/[0.14] text-white ring-2 ring-emerald-400/15'
                        : 'border-emerald-400/45 bg-[#17191f] text-white hover:border-emerald-400'
                      : 'border-white/10 bg-[#17191f] text-white/85 hover:border-white/20 hover:bg-[#1f222a]'
                }`}
              >
                <span className="inline-flex items-center gap-2 whitespace-nowrap">
                  <LanguageIcon className={`h-4 w-4 shrink-0 sm:h-5 sm:w-5 ${!canInteract ? 'text-white/30' : 'text-emerald-300'}`} />
                  <span>{effectiveModeLabel}</span>
                </span>
                {canInteract && (
                  <ChevronDownIcon className={`h-3.5 w-3.5 shrink-0 text-white/45 transition-transform sm:h-4 sm:w-4 ${isModeOpen ? 'rotate-180' : ''}`} />
                )}
              </button>
            </div>
          </>
        )}
      </div>

      {/* Portal: Subtitle Mode Menu */}
      {isMounted && isModeOpen && canInteract && createPortal(
        <div
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          style={{
            position: 'fixed',
            top: `${modeCoords.top}px`,
            left: `${modeCoords.left}px`,
            minWidth: `${modeCoords.minWidth}px`,
          }}
          className="z-[9999] overflow-hidden rounded-xl border border-white/10 bg-[#17191f]/98 p-1.5 shadow-[0_22px_55px_rgba(0,0,0,0.8)] backdrop-blur-xl animate-in fade-in zoom-in-95 duration-100"
        >
          {modeOptions.map((opt) => {
            const isSelected = isActive && selectedSubMode === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                disabled={!opt.enabled}
                onClick={() => {
                  if (!opt.enabled) return;
                  onSelectSubMode(opt.key);
                  setIsModeOpen(false);
                }}
                className={`flex w-full items-center justify-between gap-3 whitespace-nowrap rounded-lg px-3.5 py-2 text-left text-xs font-bold transition sm:text-sm ${
                  !opt.enabled
                    ? 'text-white/30 cursor-not-allowed'
                    : isSelected
                      ? 'bg-emerald-500/15 text-emerald-300 font-black'
                      : 'text-white/75 hover:bg-white/[0.08] hover:text-white'
                }`}
              >
                <span>{opt.label}</span>
                {!opt.enabled ? (
                  <span className="text-[10px] text-white/30">({tWatch('bilingualStatusUnavailable')})</span>
                ) : isSelected ? (
                  <CheckIcon className="h-4 w-4 shrink-0 text-emerald-300" />
                ) : null}
              </button>
            );
          })}
        </div>,
        document.body
      )}
    </div>
  );
}

