'use client';

import { ArrowPathIcon, InformationCircleIcon } from '@heroicons/react/24/outline';
import { useTranslations } from 'next-intl';
import type {
  BilingualServerKey,
  BilingualServerSlot,
  BilingualSubDisplayMode,
} from '@/lib/bilingual';
import type { BilingualResolveStatus } from '@/hooks/useBilingualSources';

interface BilingualSidebarSectionProps {
  isActive: boolean;
  selectedServer: string;
  status: BilingualResolveStatus;
  slots: BilingualServerSlot[];
  hasViSub: boolean;
  hasEnSub: boolean;
  subMode: BilingualSubDisplayMode;
  onCheck: () => void;
  onSelectServer: (server: BilingualServerKey) => void;
  onSelectSubMode: (mode: BilingualSubDisplayMode) => void;
  viLoadedCount?: number;
  enLoadedCount?: number;
}

export default function BilingualSidebarSection({
  isActive,
  selectedServer,
  status,
  slots,
  hasViSub,
  hasEnSub,
  subMode,
  onCheck,
  onSelectServer,
  onSelectSubMode,
  viLoadedCount,
  enLoadedCount,
}: BilingualSidebarSectionProps) {
  const t = useTranslations('Watch');

  void selectedServer;
  void viLoadedCount;
  void enLoadedCount;
  const isChecking = status === 'loading';
  const isIdle = status === 'idle';
  const isError = status === 'error';
  const hasAnyStream = status === 'available' || slots.some((s) => s.available);
  const hasDualSubs = status === 'available' || (hasViSub && hasEnSub);
  const isUnavailable = status === 'empty' || (status === 'ready' && (!hasAnyStream || !hasDualSubs));
  const canSelectServer = !isChecking && !isIdle && !isError && !isUnavailable && hasAnyStream && hasDualSubs;

  const statusPill = (() => {
    if (isChecking) {
      return (
        <span
          data-testid="watch-bilingual-checking"
          className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/25 bg-cyan-400/10 px-2 py-0.5 text-[10px] font-bold text-cyan-200"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-cyan-400 animate-pulse" />
          {t('bilingualStatusChecking')}
        </span>
      );
    }
    if (isError) {
      return (
        <span
          data-testid="watch-bilingual-error"
          className="inline-flex items-center rounded-full border border-amber-400/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-300"
        >
          {t('bilingualStatusLookupError')}
        </span>
      );
    }
    if (isUnavailable) {
      return (
        <span
          data-testid="watch-bilingual-unavailable"
          className="inline-flex items-center rounded-full border border-rose-400/25 bg-rose-500/10 px-2 py-0.5 text-[10px] font-bold text-rose-300"
        >
          {t('bilingualStatusUnavailable')}
        </span>
      );
    }
    if (canSelectServer) {
      return isActive ? (
        <span className="rounded-full bg-cyan-400/15 border border-cyan-400/35 px-2 py-0.5 text-[10px] font-bold text-cyan-200">
          {t('bilingualSelected')}
        </span>
      ) : (
        <span className="rounded-full bg-emerald-500/10 border border-emerald-400/30 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
          {t('bilingualStatusReady')}
        </span>
      );
    }
    return null;
  })();

  return (
    <div
      data-testid="watch-bilingual-section"
      className="border-t border-white/[0.08] pt-4 space-y-3"
    >
      {/* Medium Section Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h4 className={`text-xs sm:text-sm font-black ${isActive ? 'text-cyan-200' : 'text-white/90'}`}>
            {t('bilingualGroupTitle')}
          </h4>
        </div>
        {statusPill}
      </div>

      {/* Single Bilingual Server / Check Row */}
      <div>
        <div className="mb-2 text-xs font-bold text-white/60">
          {t('servers')}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isIdle || isError ? (
            <button
              type="button"
              onClick={onCheck}
              className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-400/35 bg-cyan-400/10 px-3.5 py-2 text-xs font-black text-cyan-200 hover:border-cyan-400/60 hover:bg-cyan-400/15 transition-all"
            >
              <ArrowPathIcon className="h-3.5 w-3.5" />
              <span>{t(isError ? 'bilingualCheckAgain' : 'bilingualCheck')}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!canSelectServer}
              onClick={() => {
                if (canSelectServer) onSelectServer('bilingual-1');
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-black transition-all ${
                !canSelectServer
                  ? `bg-[#15171c] text-white/40 border border-white/5 cursor-not-allowed ${isChecking ? 'animate-pulse' : ''}`
                  : isActive
                    ? 'border border-cyan-400/75 bg-cyan-400/15 text-cyan-200 shadow-lg shadow-cyan-400/10'
                    : 'bg-[#1b1e24] text-white/75 hover:bg-[#22252c] hover:text-white border border-white/10'
              }`}
            >
              {isChecking && <ArrowPathIcon className="h-3.5 w-3.5 animate-spin text-cyan-300" />}
              <span>{t('bilingualSingleServer')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Proactive Unavailability Notice (always visible when no bilingual stream exists) */}
      {isUnavailable && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/20 bg-rose-500/[0.06] p-2.5 text-xs text-rose-200/85">
          <InformationCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span className="leading-relaxed">{t('bilingualUnavailableDesc')}</span>
        </div>
      )}

      {/* Active Bilingual Controls */}
      {isActive && canSelectServer && (
        <div className="space-y-3 pt-1">
          {/* Subtitle Display Mode */}
          <div>
            <div className="mb-2 text-xs font-bold text-white/60">
              {t('bilingualSubtitleLabel')}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { key: 'both', label: t('bilingualSubBothShort'), enabled: hasViSub && hasEnSub },
                  { key: 'vi', label: t('bilingualSubVi'), enabled: hasViSub },
                  { key: 'en', label: t('bilingualSubEn'), enabled: hasEnSub },
                  { key: 'off', label: t('bilingualSubOff'), enabled: true },
                ] as const
              ).map((item) => {
                const activePill = subMode === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    disabled={!item.enabled}
                    onClick={() => {
                      if (item.enabled) onSelectSubMode(item.key);
                    }}
                    className={`rounded-xl px-3 py-1.5 text-xs font-black transition-all ${
                      !item.enabled
                        ? 'bg-[#15171c] text-white/25 border border-white/5 cursor-not-allowed'
                        : activePill
                          ? 'border border-emerald-400/60 bg-emerald-500/15 text-emerald-200 shadow-lg shadow-emerald-500/10'
                          : 'bg-[#1b1e24] text-white/70 hover:bg-[#22252c] hover:text-white border border-white/10'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          {(!hasViSub || !hasEnSub) && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-500/20 bg-amber-500/[0.07] p-2.5 text-[11px] text-amber-200/90">
              <InformationCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <span>
                {t('bilingualPartialMissingDesc', {
                  lang: hasEnSub ? t('bilingualSubEn') : hasViSub ? t('bilingualSubVi') : '—',
                })}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

