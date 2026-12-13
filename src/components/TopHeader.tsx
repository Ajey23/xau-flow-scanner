import React, {useEffect, useState} from 'react';
import {PanelLeftClose, PanelLeftOpen} from 'lucide-react';
import type {SessionName} from '../../shared/types';
import {formatDualClocks, formatPrice} from '../utils/formatters';
import {XauFlowBrandMark} from './ObsidianVisuals';
import {PWAInstallButton} from './PWAInstallButton';

interface TopHeaderProps {
  lastPrice: number;
  rateLimited?: boolean;
  onRetryLiveFeed?: () => void;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  chartSession?: SessionName;
}

export const TopHeader: React.FC<TopHeaderProps> = ({
  lastPrice,
  rateLimited = false,
  onRetryLiveFeed,
  sidebarCollapsed,
  onToggleSidebar,
}) => {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const {ist, ny, liveSession} = formatDualClocks(now);
  const displaySession: SessionName = liveSession;

  const sessionTone =
    displaySession === 'NY AM'
      ? 'text-indigo-300 border-indigo-400/35 bg-indigo-500/12'
      : displaySession === 'LONDON'
        ? 'text-amber-300 border-amber-400/35 bg-amber-500/12'
        : 'text-slate-400 border-slate-700/80 bg-white/[0.03]';

  return (
    <header className="sticky top-0 z-30 h-14 bg-[#060711]/88 backdrop-blur-xl border-b border-indigo-300/12 px-3 sm:px-5 flex items-center justify-between gap-2 sm:gap-4">
      {/* Left: Sidebar Toggle + Geometric XAU-FLOW Brand + Live XAU Spot */}
      <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label={sidebarCollapsed ? 'Expand navigation sidebar' : 'Collapse navigation sidebar'}
          className="hidden md:inline-flex items-center justify-center w-9 h-9 rounded-xl text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
        >
          {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
        </button>

        <div className="flex items-center gap-2 shrink-0">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-500/20 via-sky-500/10 to-transparent border border-indigo-300/20 flex items-center justify-center shrink-0">
            <XauFlowBrandMark className="w-5 h-5" />
          </div>
          <span className="font-display font-bold tracking-tight text-sm sm:text-base text-white whitespace-nowrap">
            XAU-FLOW
          </span>
        </div>

        <div className="h-5 w-px bg-indigo-300/15 hidden sm:block shrink-0" />

        {/* Live XAU/USD Spot Ticker */}
        <div className="flex items-baseline gap-1.5 whitespace-nowrap shrink-0">
          <span className="text-[11px] font-medium text-slate-400 hidden sm:inline">XAU/USD</span>
          <span
            data-testid="live-xau-price"
            className="font-mono tabular-nums text-xs sm:text-[15px] font-semibold text-amber-300"
          >
            ${formatPrice(lastPrice)}
          </span>
        </div>
      </div>

      {/* Center: Live Dual Clocks (IST / NY ET) on desktop */}
      <div className="hidden lg:flex items-center gap-3 text-xs font-mono tabular-nums text-slate-300 shrink-0 px-3.5 py-1.5 rounded-full bg-white/[0.03] border border-indigo-300/12">
        <div className="flex items-center gap-1.5 whitespace-nowrap">
          <span className="text-slate-500">IST</span>
          <span className="text-slate-100">{ist}</span>
        </div>
        <span className="text-slate-600" aria-hidden="true">·</span>
        <div className="flex items-center gap-1.5 whitespace-nowrap">
          <span className="text-slate-500">NY ET</span>
          <span className="text-slate-100">{ny}</span>
        </div>
      </div>

      {/* Right: Session Status + Live Feed State + Install */}
      <div className="flex items-center gap-2 shrink-0">
        <span
          className={`px-2 sm:px-2.5 py-1 rounded-lg border text-[10px] sm:text-[11px] font-mono font-semibold tracking-wide whitespace-nowrap ${sessionTone}`}
        >
          {displaySession === 'OFF-SESSION' ? (
            <>
              <span className="sm:hidden">OFF</span>
              <span className="hidden sm:inline">OFF-SESSION</span>
            </>
          ) : (
            displaySession
          )}
        </span>

        {rateLimited && onRetryLiveFeed ? (
          <button
            type="button"
            data-testid="live-feed-badge"
            onClick={onRetryLiveFeed}
            title="Live Twelve Data feed is temporarily busy — click to retry"
            className="min-h-[36px] sm:min-h-0 px-2.5 py-1 rounded-lg border border-amber-400/45 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25 text-[10px] sm:text-[11px] font-mono font-semibold tracking-wide whitespace-nowrap transition-colors cursor-pointer"
          >
            LIVE BUSY · RETRY
          </button>
        ) : (
          <span
            data-testid="live-feed-badge"
            className="px-2.5 py-1 rounded-lg border border-emerald-400/35 bg-emerald-500/12 text-emerald-300 text-[10px] sm:text-[11px] font-mono font-semibold tracking-wide whitespace-nowrap"
          >
            LIVE<span className="hidden sm:inline"> FEED</span>
          </span>
        )}

        <div className="hidden xl:block">
          <PWAInstallButton compact />
        </div>
      </div>
    </header>
  );
};
