import React from 'react';
import {Loader2, RefreshCw, X} from 'lucide-react';
import type {HistoryWindow} from '../../shared/types';

interface HistoryWindowControlProps {
  value: HistoryWindow;
  deepHistoryActive: boolean;
  loading?: boolean;
  deepHistoryLoading?: boolean;
  refreshingLive?: boolean;
  unloadingDeep?: boolean;
  compact?: boolean;
  onChange: (next: HistoryWindow) => void;
  onRefreshLive: () => void;
  onUnloadDeep: () => void;
}

const WINDOW_OPTIONS: Array<{id: HistoryWindow; label: string; shortLabel: string; title: string}> = [
  {
    id: 'today',
    label: 'Today',
    shortLabel: 'Today',
    title: 'Current IST trading day (or latest completed trading session if market is closed)',
  },
  {
    id: '3d',
    label: '3D',
    shortLabel: '3D',
    title: 'Last 3 IST trading days',
  },
  {
    id: '17d',
    label: '17D',
    shortLabel: '17D',
    title: 'Standard single-call 5,000-bar live window',
  },
  {
    id: '60d',
    label: '60D Deep',
    shortLabel: '60D',
    title: '3-batch stitched deep history (~52–60 days, shared 60m cache)',
  },
];

export const HistoryWindowControl: React.FC<HistoryWindowControlProps> = ({
  value,
  deepHistoryActive,
  loading = false,
  deepHistoryLoading = false,
  refreshingLive = false,
  unloadingDeep = false,
  compact = false,
  onChange,
  onRefreshLive,
  onUnloadDeep,
}) => {
  const busy = loading || deepHistoryLoading || refreshingLive || unloadingDeep;

  return (
    <div className="inline-flex flex-wrap items-center gap-1.5">
      {/* 4-Option Segmented Live History Window Switcher */}
      <div
        className="inline-flex items-center rounded-xl bg-[#060711] p-0.5 border border-indigo-300/15"
        role="group"
        aria-label="Live history window"
        data-testid={compact ? 'chart-history-window-switcher' : 'audit-history-window-switcher'}
      >
        {WINDOW_OPTIONS.map((opt) => {
          const active = value === opt.id;
          const isDeepOpt = opt.id === '60d';
          return (
            <button
              key={opt.id}
              type="button"
              disabled={busy}
              title={opt.title}
              aria-pressed={active}
              data-testid={`history-window-btn-${opt.id}`}
              onClick={() => onChange(opt.id)}
              className={`${
                compact
                  ? 'min-h-[34px] sm:min-h-[30px] px-2 sm:px-2.5 py-1 text-[11px]'
                  : 'min-h-[40px] sm:min-h-[32px] px-2.5 sm:px-3 py-1.5 text-xs'
              } font-mono font-semibold rounded-lg transition-all duration-150 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-60 ${
                active
                  ? isDeepOpt
                    ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/45 shadow-[0_0_12px_rgba(16,185,129,0.18)]'
                    : 'btn-violet-glow text-white'
                  : 'text-slate-400 hover:text-slate-100 border border-transparent'
              }`}
            >
              {isDeepOpt && deepHistoryLoading ? (
                <Loader2 className="w-3 h-3 animate-spin shrink-0 text-amber-300" />
              ) : isDeepOpt && deepHistoryActive ? (
                <span
                  className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"
                  aria-hidden="true"
                />
              ) : null}
              <span className={compact ? 'hidden sm:inline' : ''}>{opt.label}</span>
              {compact && <span className="sm:hidden">{opt.shortLabel}</span>}
            </button>
          );
        })}
      </div>

      {/* Lightweight Refresh Live (1 API call, outputsize=100, merges onto existing cache) */}
      <button
        type="button"
        disabled={busy}
        onClick={onRefreshLive}
        data-testid={compact ? 'chart-refresh-live-btn' : 'audit-refresh-live-btn'}
        aria-label="Refresh Live candles"
        title="Refresh Live: fetch latest 100 closed candles (1 API call) and merge onto existing cache without clearing 60D Deep"
        className={`${
          compact ? 'min-h-[34px] sm:min-h-[30px] px-2.5' : 'min-h-[40px] sm:min-h-[34px] px-2.5'
        } py-1 rounded-xl bg-white/[0.04] border border-indigo-300/18 text-xs font-medium text-sky-300 hover:text-white hover:border-sky-400/45 hover:bg-sky-500/10 inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap`}
      >
        <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${refreshingLive ? 'animate-spin' : ''}`} />
        {!compact && <span className="hidden sm:inline">Refresh Live</span>}
      </button>

      {/* Unload Deep button (visible whenever 60D Deep cache is loaded) */}
      {deepHistoryActive && (
        <button
          type="button"
          disabled={busy}
          onClick={onUnloadDeep}
          data-testid={compact ? 'chart-unload-deep-btn' : 'audit-unload-deep-btn'}
          aria-label="Unload Deep History"
          title="Clear 60D deep cache and switch back to the lightweight 17D live window (0 API calls)"
          className={`${
            compact ? 'min-h-[34px] sm:min-h-[30px] px-2 text-[11px]' : 'min-h-[40px] sm:min-h-[34px] px-2.5 text-xs'
          } py-1 rounded-xl bg-rose-500/12 border border-rose-400/35 text-rose-200 hover:bg-rose-500/22 hover:text-white font-medium inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap`}
        >
          {unloadingDeep ? (
            <Loader2 className="w-3 h-3 animate-spin shrink-0" />
          ) : (
            <X className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>Unload Deep</span>
        </button>
      )}
    </div>
  );
};
