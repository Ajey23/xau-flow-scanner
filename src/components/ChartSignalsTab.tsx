import React, {useMemo, useState} from 'react';
import {
  ArrowDown,
  ArrowDownRight,
  ArrowUp,
  ArrowUpRight,
  Briefcase,
  ChevronRight,
  HelpCircle,
  RotateCcw,
  SlidersHorizontal,
  TrendingUp,
  Wallet,
  Zap,
} from 'lucide-react';
import type {
  AnalysisResponse,
  DemoHistoryTrade,
  DemoPosition,
  DemoWallet,
  MacroEventCategory,
  MacroNewsEvent,
  MarketRegime,
  PresetId,
  SignalCard,
  Timeframe,
} from '../../shared/types';
import {computeWalletSummary} from '../utils/demoTrading';
import {formatBarDateTimeIST, formatInr, formatPrice, formatR, formatUsd} from '../utils/formatters';
import {ChartDecoderModal} from './ChartDecoderModal';
import {GoldChart} from './GoldChart';
import {NewsBlackoutShield} from './NewsBlackoutShield';
import {GoldBullionSvg, MiniSparklineSvg, SignalTargetSvg} from './ObsidianVisuals';

interface ChartSignalsTabProps {
  analysis: AnalysisResponse;
  timeframe: Timeframe;
  preset: PresetId;
  loading?: boolean;
  selectedSignal: SignalCard | null;
  onSelectSignal: (s: SignalCard) => void;
  onChangeTimeframe: (tf: Timeframe) => void;
  onChangePreset: (p: PresetId) => void;
  onUseSignalInCalculator: (s: SignalCard) => void;
  onTradeSignalInDemo: (s: SignalCard) => void;
  onOpenDemoTab: () => void;
  demoWallet: DemoWallet;
  demoPositions: DemoPosition[];
  demoHistory: DemoHistoryTrade[];
  liveSpotPrice: number;
  macroEvents: MacroNewsEvent[];
  pauseAlertsDuringBlackout: boolean;
  onAddMacroEvent: (input: {
    title: string;
    category: MacroEventCategory;
    scheduledAtIso: string;
  }) => Promise<void>;
  onDeleteMacroEvent: (id: string) => Promise<void>;
  onTogglePauseAlerts: (pause: boolean) => Promise<void>;
}

function getRegimeMeta(
  regime: MarketRegime,
  minAdx: number,
  h1Adx: number,
  chartAdx: number
): {
  label: string;
  summary: string;
  toneClass: string;
} {
  if (regime === 'DAILY STOP -2R') {
    return {
      label: 'DAILY STOP (-2R)',
      summary: 'Daily loss breaker hit — staying flat until the next NY session.',
      toneClass: 'text-rose-300 bg-rose-500/15 border-rose-400/35',
    };
  }
  const adxLow = h1Adx < minAdx || chartAdx < minAdx;
  if (regime === 'CHOP WAIT' || adxLow) {
    return {
      label: `CHOP WAIT (ADX < ${minAdx.toFixed(0)})`,
      summary: 'Sideways chop detected — staying flat protects your win rate.',
      toneClass: 'text-amber-300 bg-amber-500/15 border-amber-400/35',
    };
  }
  if (regime === 'H1 BULL') {
    return {
      label: 'H1 BULL TREND',
      summary: 'Hourly trend & slope rising — watching for clean CALL entries.',
      toneClass: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/35',
    };
  }
  return {
    label: 'H1 BEAR TREND',
    summary: 'Hourly trend & slope falling — watching for clean PUT entries.',
    toneClass: 'text-rose-300 bg-rose-500/15 border-rose-400/35',
  };
}

export const ChartSignalsTab: React.FC<ChartSignalsTabProps> = ({
  analysis,
  timeframe,
  preset,
  loading = false,
  selectedSignal,
  onSelectSignal,
  onChangeTimeframe,
  onChangePreset,
  onUseSignalInCalculator,
  onTradeSignalInDemo,
  onOpenDemoTab,
  demoWallet,
  demoPositions,
  demoHistory,
  liveSpotPrice,
  macroEvents,
  pauseAlertsDuringBlackout,
  onAddMacroEvent,
  onDeleteMacroEvent,
  onTogglePauseAlerts,
}) => {
  const [showEma20, setShowEma20] = useState(true);
  const [showEma50, setShowEma50] = useState(true);
  const [showVwap, setShowVwap] = useState(true);
  const [showTradeRails, setShowTradeRails] = useState(true);
  const [showSessions, setShowSessions] = useState(true);
  const [showIndicatorDrawer, setShowIndicatorDrawer] = useState(false);
  const [fitTrigger, setFitTrigger] = useState(0);
  const [showGuide, setShowGuide] = useState(false);

  const {regime, config, candles} = analysis;
  const chartSignals = analysis.chartSignals ?? analysis.signals;
  const spotPrice = liveSpotPrice > 0 ? liveSpotPrice : regime.lastPrice;

  // Real 24h / recent session change computed from actual loaded live candles
  const spotStats = useMemo(() => {
    const closes = candles.slice(-48).map((c) => c.close);
    const lookbackBars = timeframe === '5m' ? 288 : 96; // ~24h of closed bars
    const refIdx = Math.max(0, candles.length - 1 - lookbackBars);
    const refPrice = candles[refIdx]?.close ?? spotPrice;
    const deltaUsd = spotPrice - refPrice;
    const deltaPct = refPrice > 0 ? (deltaUsd / refPrice) * 100 : 0;
    return {
      sparkline: closes.length >= 2 ? closes : [spotPrice, spotPrice],
      deltaUsd,
      deltaPct,
      positive: deltaUsd >= 0,
    };
  }, [candles, timeframe, spotPrice]);

  // Real Demo ₹ Portfolio Summary KPIs + real equity sparkline
  const portfolioSummary = useMemo(() => {
    const s = computeWalletSummary(demoWallet, demoPositions, demoHistory, spotPrice);
    const totalPnlInr = (demoWallet.balanceInr - demoWallet.startingCapitalInr) + s.floatingPnlInr;
    const totalReturnPct =
      demoWallet.startingCapitalInr > 0 ? (totalPnlInr / demoWallet.startingCapitalInr) * 100 : 0;
    const avgProfitInr =
      demoHistory.length > 0
        ? demoHistory.reduce((acc, tr) => acc + tr.realizedPnlInr, 0) / demoHistory.length
        : 0;

    // Build chronological equity progression from starting capital through closed demo trades
    const chronological = [...demoHistory].reverse();
    const curve: number[] = [demoWallet.startingCapitalInr];
    let running = demoWallet.startingCapitalInr;
    for (const tr of chronological) {
      running += tr.realizedPnlInr;
      curve.push(running);
    }
    if (s.floatingPnlInr !== 0 || curve.length < 2) {
      curve.push(running + s.floatingPnlInr);
    }
    return {
      summary: s,
      totalPnlInr,
      totalReturnPct,
      avgProfitInr,
      curve,
    };
  }, [demoWallet, demoPositions, demoHistory, spotPrice]);

  const regimeMeta = getRegimeMeta(regime.regime, config.minAdx, regime.h1Adx, regime.chartAdx);
  const recentSignals = useMemo(() => [...chartSignals].reverse().slice(0, 12), [chartSignals]);
  const isCall = selectedSignal?.direction === 'CALL';

  return (
    <div className="p-3 sm:p-4 max-w-[1600px] mx-auto">
      {/* Unified Responsive Obsidian Bento Grid:
          - Desktop (lg+): Row 1 = Gold Spot (5) + Portfolio Summary (4) + Regime/News Flash (3); Row 2 = Chart (8) + Signal Ticket (4); Row 3 = Signals (12)
          - Mobile (<lg): Gold Spot -> News Flash -> Chart -> Signal Ticket -> Portfolio Summary -> Regime -> Signals */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-stretch">
        {/* Gold Spot Hero Card (5 cols on desktop, 1st on mobile) */}
        <section
          aria-label="Live Gold Spot Overview"
          className="order-1 lg:order-none lg:col-span-5 glass-hero-gold rounded-2xl p-4 flex flex-col justify-between gap-2.5 relative overflow-hidden"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-medium text-slate-300/90">Gold Spot · XAU/USD</div>
              <div className="font-display font-bold font-mono tabular-nums text-2xl sm:text-3xl text-white tracking-tight mt-0.5">
                ${formatPrice(spotPrice)}
              </div>
              <div
                className={`mt-1 inline-flex items-center gap-1 text-xs font-mono tabular-nums font-semibold ${
                  spotStats.positive ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                <span>{spotStats.positive ? '▲' : '▼'}</span>
                <span>
                  {spotStats.deltaUsd >= 0 ? '+' : '-'}${Math.abs(spotStats.deltaUsd).toFixed(2)} (
                  {spotStats.deltaPct >= 0 ? '+' : ''}
                  {spotStats.deltaPct.toFixed(2)}%)
                </span>
                <span className="text-[10px] font-sans font-normal text-slate-400 ml-1">24h</span>
              </div>
            </div>

            <GoldBullionSvg className="w-24 h-16 sm:w-26 sm:h-18 shrink-0 -mr-1 -mt-1" />
          </div>

          <div className="h-10 w-full">
            <MiniSparklineSvg
              values={spotStats.sparkline}
              positive={spotStats.positive}
              className="w-full h-full"
            />
          </div>
        </section>

        {/* Portfolio Summary (Demo ₹ Live Card, 4 cols on desktop, 5th on mobile) */}
        <section
          aria-label="Demo INR Portfolio Summary"
          className="order-5 lg:order-none lg:col-span-4 glass-card-violet rounded-2xl p-4 flex flex-col justify-between gap-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-amber-500/15 border border-amber-400/30 flex items-center justify-center">
                <Briefcase className="w-3.5 h-3.5 text-amber-300" />
              </div>
              <h2 className="text-sm font-semibold text-white">Portfolio Summary</h2>
            </div>
            <button
              type="button"
              onClick={onOpenDemoTab}
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-300 hover:text-white transition-colors cursor-pointer"
            >
              <span>Demo ₹</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-end justify-between gap-3">
            <div>
              <div className="text-[11px] text-slate-400">Total P&amp;L (INR)</div>
              <div
                className={`font-display font-bold font-mono tabular-nums text-2xl mt-0.5 ${
                  portfolioSummary.totalPnlInr >= 0 ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                {formatInr(portfolioSummary.totalPnlInr, true)}
              </div>
              <div
                className={`text-xs font-mono tabular-nums mt-0.5 ${
                  portfolioSummary.totalReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {portfolioSummary.totalReturnPct >= 0 ? '▲' : '▼'}{' '}
                {portfolioSummary.totalReturnPct >= 0 ? '+' : ''}
                {portfolioSummary.totalReturnPct.toFixed(2)}%
              </div>
            </div>

            <div className="w-28 sm:w-32 h-12 shrink-0">
              <MiniSparklineSvg
                values={portfolioSummary.curve}
                positive={portfolioSummary.totalPnlInr >= 0}
                className="w-full h-full"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-2.5 border-t border-indigo-300/12 text-xs">
            <div>
              <div className="text-[10px] text-slate-400">Win Rate</div>
              <div className="font-mono tabular-nums font-bold text-white mt-0.5">
                {portfolioSummary.summary.totalClosed > 0
                  ? `${portfolioSummary.summary.winRatePct.toFixed(0)}%`
                  : '—'}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-400">Trades</div>
              <div className="font-mono tabular-nums font-bold text-white mt-0.5">
                {portfolioSummary.summary.totalClosed}
                {demoPositions.length > 0 && (
                  <span className="text-amber-300 text-[10px] ml-1">+{demoPositions.length}</span>
                )}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] text-slate-400">
                {portfolioSummary.summary.totalClosed > 0 ? 'Avg Profit' : 'Available'}
              </div>
              <div className="font-mono tabular-nums font-bold text-emerald-300 mt-0.5 truncate">
                {portfolioSummary.summary.totalClosed > 0
                  ? formatInr(portfolioSummary.avgProfitInr, true)
                  : formatInr(portfolioSummary.summary.availableBalanceInr)}
              </div>
            </div>
          </div>
        </section>

        {/* Right Stack: Market Regime + News Flash (3 cols on desktop; News Flash rises to 2nd on mobile) */}
        <div className="contents lg:flex lg:flex-col lg:justify-between lg:gap-3 lg:col-span-3">
          <section
            aria-label="Live market regime traffic light"
            className="order-6 lg:order-none glass-card rounded-2xl p-3.5 flex-1 flex flex-col justify-between gap-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span
                data-testid="regime-traffic-badge"
                className={`px-2 py-0.5 rounded-lg border text-[11px] font-mono font-bold tracking-wide whitespace-nowrap ${regimeMeta.toneClass}`}
              >
                {regimeMeta.label}
              </span>
              <span className="text-[11px] font-mono tabular-nums text-amber-300 whitespace-nowrap">
                ATR ${regime.atr14.toFixed(2)}
              </span>
            </div>

            <p className="text-[11px] text-slate-300 leading-relaxed">{regimeMeta.summary}</p>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-indigo-300/10 text-[11px] font-mono tabular-nums text-slate-400">
              <span>
                ADX{' '}
                <strong className="text-slate-100">
                  {regime.chartAdx.toFixed(1)}/{regime.h1Adx.toFixed(1)}
                </strong>
              </span>
              <span>
                LDN <strong className="text-slate-100">{regime.londonUsed}/{regime.londonMax}</strong> · NY{' '}
                <strong className="text-slate-100">{regime.nyUsed}/{regime.nyMax}</strong>
              </span>
            </div>
          </section>

          <NewsBlackoutShield
            className="order-2 lg:order-none"
            events={macroEvents}
            pauseAlertsDuringBlackout={pauseAlertsDuringBlackout}
            onAddEvent={onAddMacroEvent}
            onDeleteEvent={onDeleteMacroEvent}
            onTogglePauseAlerts={onTogglePauseAlerts}
          />
        </div>

        {/* Candlestick Chart Card (8 cols on desktop, 3rd on mobile directly below News Flash) */}
        <div className="order-3 lg:order-none lg:col-span-8 glass-card rounded-2xl p-3.5 sm:p-4 flex flex-col gap-2.5">
          {/* Top Controls Row: Gold Timeframe Pills + Violet Preset Switcher + Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {/* Timeframe Switcher (5m default | 15m) */}
              <div className="inline-flex items-center gap-1.5" role="group" aria-label="Chart timeframe">
                {(['5m', '15m'] as Timeframe[]).map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    onClick={() => onChangeTimeframe(tf)}
                    className={`min-h-[40px] sm:min-h-[34px] px-3.5 py-1.5 text-xs font-mono font-bold rounded-xl transition-all duration-150 cursor-pointer whitespace-nowrap ${
                      timeframe === tf
                        ? 'btn-gold-glow'
                        : 'bg-white/[0.04] border border-indigo-300/15 text-slate-300 hover:text-white hover:bg-white/[0.08]'
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>

              {/* Preset Quick-Switcher */}
              <div
                className="inline-flex rounded-xl bg-[#060711] p-1 border border-indigo-300/15"
                role="group"
                aria-label="Strategy preset switcher"
              >
                {(
                  [
                    {id: 'balanced', label: 'Balanced Step 1', shortLabel: 'Balanced'},
                    {id: 'sniper', label: 'Sniper', shortLabel: 'Sniper'},
                    {id: 'ultra', label: 'Ultra-WR', shortLabel: 'Ultra-WR'},
                  ] as Array<{id: PresetId; label: string; shortLabel: string}>
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onChangePreset(p.id)}
                    className={`min-h-[36px] sm:min-h-[30px] px-2.5 sm:px-3 py-1 text-xs font-medium rounded-lg transition-all duration-150 whitespace-nowrap cursor-pointer ${
                      preset === p.id
                        ? 'btn-violet-glow font-semibold'
                        : 'text-slate-400 hover:text-slate-100 border border-transparent'
                    }`}
                  >
                    <span className="hidden sm:inline">{p.label}</span>
                    <span className="sm:hidden">{p.shortLabel}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowIndicatorDrawer((v) => !v)}
                aria-pressed={showIndicatorDrawer}
                className={`min-h-[38px] sm:min-h-[34px] px-3 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                  showIndicatorDrawer
                    ? 'btn-violet-glow'
                    : 'bg-white/[0.04] border border-indigo-300/15 text-slate-300 hover:text-white'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Indicators</span>
              </button>

              <button
                type="button"
                onClick={() => setFitTrigger((v) => v + 1)}
                title="Reset chart zoom"
                className="min-h-[38px] sm:min-h-[34px] px-2.5 py-1.5 rounded-xl bg-white/[0.04] border border-indigo-300/15 text-xs text-slate-300 hover:text-white hover:border-indigo-300/35 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Reset</span>
              </button>

              <button
                type="button"
                onClick={() => setShowGuide(true)}
                className="min-h-[38px] sm:min-h-[34px] px-2.5 py-1.5 rounded-xl bg-amber-500/12 border border-amber-400/35 text-xs font-medium text-amber-300 hover:bg-amber-500/20 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <HelpCircle className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Guide</span>
              </button>
            </div>
          </div>

          {/* Indicator Overlay Toggles (always visible on desktop or toggled via Indicators button) */}
          <div
            className={`${
              showIndicatorDrawer ? 'flex' : 'hidden sm:flex'
            } flex-wrap items-center gap-1.5`}
          >
            <button
              type="button"
              onClick={() => setShowEma20((v) => !v)}
              aria-pressed={showEma20}
              className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-medium border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                showEma20
                  ? 'bg-[#1A73E8]/18 border-[#1A73E8]/55 text-sky-200'
                  : 'bg-[#060711] border-indigo-300/12 text-slate-500 hover:text-slate-300'
              }`}
            >
              <span className="w-2.5 h-0.5 rounded-full bg-[#1A73E8]" />
              EMA 20
            </button>

            <button
              type="button"
              onClick={() => setShowEma50((v) => !v)}
              aria-pressed={showEma50}
              className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-medium border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                showEma50
                  ? 'bg-[#FA903E]/18 border-[#FA903E]/55 text-orange-200'
                  : 'bg-[#060711] border-indigo-300/12 text-slate-500 hover:text-slate-300'
              }`}
            >
              <span className="w-2.5 h-0.5 rounded-full bg-[#FA903E]" />
              EMA 50
            </button>

            <button
              type="button"
              onClick={() => setShowVwap((v) => !v)}
              aria-pressed={showVwap}
              className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-medium border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                showVwap
                  ? 'bg-[#C58AF9]/18 border-[#C58AF9]/55 text-purple-200'
                  : 'bg-[#060711] border-indigo-300/12 text-slate-500 hover:text-slate-300'
              }`}
            >
              <span className="w-2.5 h-0.5 rounded-full bg-[#C58AF9]" />
              Session VWAP
            </button>

            <button
              type="button"
              onClick={() => setShowTradeRails((v) => !v)}
              aria-pressed={showTradeRails}
              className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-medium border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                showTradeRails
                  ? 'bg-[#00BCD4]/15 border-[#00BCD4]/50 text-cyan-200'
                  : 'bg-[#060711] border-indigo-300/12 text-slate-500 hover:text-slate-300'
              }`}
            >
              <span className="w-2.5 border-t border-dashed border-[#00BCD4]" />
              Trade Rails
            </button>

            <button
              type="button"
              onClick={() => setShowSessions((v) => !v)}
              aria-pressed={showSessions}
              className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-medium border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                showSessions
                  ? 'bg-amber-500/15 border-amber-400/40 text-amber-200'
                  : 'bg-[#060711] border-indigo-300/12 text-slate-500 hover:text-slate-300'
              }`}
            >
              LDN / NY Shade
            </button>
          </div>

          {/* TradingView Lightweight-Charts v5 Viewport */}
          <div className="relative flex-1 min-h-[340px] sm:min-h-[400px] lg:min-h-[445px] rounded-xl overflow-hidden border border-indigo-300/12 bg-[#060711]">
            <GoldChart
              candles={analysis.candles}
              ema20={analysis.indicators.ema20}
              ema50={analysis.indicators.ema50}
              vwap={analysis.indicators.vwap}
              sessionTrack={analysis.sessionTrack}
              signals={chartSignals}
              selectedSignal={selectedSignal}
              onSelectSignal={onSelectSignal}
              showEma20={showEma20}
              showEma50={showEma50}
              showVwap={showVwap}
              showTradeRails={showTradeRails}
              showSessions={showSessions}
              fitTrigger={fitTrigger}
            />
            {loading && (
              <div className="absolute inset-0 bg-[#060711]/65 backdrop-blur-[2px] flex items-center justify-center">
                <div className="px-4 py-2 rounded-xl glass-card text-xs font-mono text-amber-300">
                  Recalculating XAU/USD indicators...
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Active Signal Ticket Card (4 cols on desktop, 4th on mobile right under chart) */}
        <div className="order-4 lg:order-none lg:col-span-4 flex flex-col">
          {selectedSignal ? (
            <section
              aria-label="Latest signal ticket"
              className={`rounded-2xl p-4 flex-1 flex flex-col justify-between gap-3 ${
                isCall ? 'glass-signal-call' : 'glass-signal-put'
              }`}
            >
              {/* Top Signal Header */}
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2.5 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                      isCall
                        ? 'bg-emerald-500/18 border-emerald-400/35 text-emerald-300'
                        : 'bg-rose-500/18 border-rose-400/35 text-rose-300'
                    }`}
                  >
                    {isCall ? <TrendingUp className="w-4 h-4" /> : <ArrowDownRight className="w-4 h-4" />}
                  </div>
                  <div className="min-w-0">
                    <h2
                      className={`font-display font-bold text-sm sm:text-base tracking-tight ${
                        isCall ? 'text-emerald-300' : 'text-rose-300'
                      }`}
                    >
                      {isCall ? 'BUY SIGNAL' : 'SELL SIGNAL'} · {selectedSignal.presetShortLabel}
                    </h2>
                    <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                      {formatBarDateTimeIST(selectedSignal.signalBarTime)} · {selectedSignal.session}
                    </p>
                  </div>
                </div>

                <div className="px-2.5 py-1 rounded-xl bg-[#060711]/75 border border-indigo-300/18 text-right shrink-0">
                  <span className="text-[10px] text-slate-400 mr-1">R:R</span>
                  <span className="font-mono tabular-nums text-xs font-bold text-amber-300">
                    1 : {selectedSignal.blendedRR.toFixed(2)}
                  </span>
                </div>
              </div>

              {/* Target Bullseye + Price Levels */}
              <div className="flex items-center gap-3 py-0.5">
                <div className="hidden sm:flex shrink-0 items-center justify-center">
                  <SignalTargetSvg direction={selectedSignal.direction} className="w-[62px] h-[62px]" />
                </div>

                <div className="flex-1 space-y-2 text-[11px]">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-slate-400 whitespace-nowrap">Entry (Next Open)</span>
                    <span className="font-mono tabular-nums font-bold text-sky-300 text-xs">
                      ${formatPrice(selectedSignal.entryPrice)}
                    </span>
                  </div>

                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-slate-400 whitespace-nowrap">Stop Loss</span>
                    <span className="font-mono tabular-nums font-semibold text-rose-400 whitespace-nowrap">
                      ${formatPrice(selectedSignal.stopLoss)} (-${selectedSignal.riskDollars.toFixed(2)})
                    </span>
                  </div>

                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-slate-400 whitespace-nowrap">
                      TP1 ({Math.round(selectedSignal.tp1Pct * 100)}% · {selectedSignal.tp1R.toFixed(2)}R)
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-cyan-300 whitespace-nowrap">
                      ${formatPrice(selectedSignal.tp1Price)}
                    </span>
                  </div>

                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-slate-400 whitespace-nowrap">
                      TP2 ({Math.round(selectedSignal.tp2Pct * 100)}% · {selectedSignal.tp2R.toFixed(2)}R)
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-emerald-300 whitespace-nowrap">
                      ${formatPrice(selectedSignal.tp2Price)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Execution Details Strip */}
              <div className="rounded-xl bg-[#060711]/70 border border-indigo-300/12 p-2.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">BE+ Stop Lock</span>
                  <span className="font-mono tabular-nums text-amber-300 font-semibold">
                    ${formatPrice(selectedSignal.bePlusPrice)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">Engine · Suggested Size</span>
                  <span className="font-mono tabular-nums text-slate-200">
                    {selectedSignal.engine === 'Volatility Squeeze' ? 'Squeeze' : 'Pullback'} ·{' '}
                    {selectedSignal.qtyOz.toFixed(2)} oz
                  </span>
                </div>
                {selectedSignal.status === 'CLOSED' && selectedSignal.realizedR !== undefined && (
                  <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-indigo-300/10">
                    <span className="text-slate-400 font-medium">
                      {selectedSignal.exitReason || 'Closed'}
                    </span>
                    <span
                      className={`font-mono tabular-nums font-bold ${
                        (selectedSignal.netPnlUsd ?? 0) >= 0 ? 'text-emerald-300' : 'text-rose-400'
                      }`}
                    >
                      {formatUsd(selectedSignal.netPnlUsd ?? 0, true)} ({formatR(selectedSignal.realizedR)})
                    </span>
                  </div>
                )}
              </div>

              {/* Primary + Secondary CTAs */}
              <div className="space-y-2">
                <button
                  type="button"
                  data-testid="trade-in-demo-btn"
                  onClick={() => onTradeSignalInDemo(selectedSignal)}
                  className={`w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all duration-150 cursor-pointer ${
                    isCall
                      ? 'bg-gradient-to-r from-emerald-400 to-teal-400 text-[#050811] hover:brightness-110 shadow-[0_0_24px_rgba(16,185,129,0.28)]'
                      : 'bg-gradient-to-r from-rose-500 to-pink-500 text-white hover:brightness-110 shadow-[0_0_24px_rgba(244,63,94,0.28)]'
                  }`}
                >
                  <Wallet className="w-4 h-4" />
                  <span>Trade in Demo (₹)</span>
                </button>

                <button
                  type="button"
                  onClick={() => onUseSignalInCalculator(selectedSignal)}
                  className="w-full min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-1.5 rounded-xl bg-white/[0.04] border border-indigo-300/18 text-xs font-medium text-slate-200 hover:text-white hover:border-indigo-300/40 transition-colors cursor-pointer"
                >
                  <span>Size in Risk Calculator</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </section>
          ) : (
            <section className="glass-card rounded-2xl p-6 flex-1 flex flex-col items-center justify-center text-center gap-2">
              <div className="w-11 h-11 rounded-2xl bg-indigo-500/15 border border-indigo-400/30 flex items-center justify-center text-indigo-300">
                <Zap className="w-5 h-5" />
              </div>
              <h2 className="text-sm font-semibold text-white">No Active Setup Right Now</h2>
              <p className="text-xs text-slate-400 max-w-xs">
                Switch to Balanced Step 1 or wait for the next London / NY AM closed-bar confirmation.
              </p>
            </section>
          )}
        </div>

        {/* 3. Trading Signals Feed (12 cols on desktop, 7th on mobile) */}
        <section
          aria-label="Recent confirmed signals strip"
          className="order-7 lg:order-none lg:col-span-12 glass-card rounded-2xl p-4 sm:p-5 space-y-3.5"
        >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-amber-500/15 border border-amber-400/30 flex items-center justify-center">
              <Zap className="w-3.5 h-3.5 text-amber-300" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">Trading Signals</h3>
              <p className="text-[11px] text-slate-400">
                {chartSignals.length} confirmed {chartSignals.length === 1 ? 'setup' : 'setups'} on chart ·{' '}
                Tap any signal to plot rails
              </p>
            </div>
          </div>

          <span className="text-xs font-mono text-indigo-300">
            Showing latest {recentSignals.length}
          </span>
        </div>

        {recentSignals.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-400">
            No confirmed setups triggered under the current preset filters.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
            {recentSignals.map((sig) => {
              const active = selectedSignal?.id === sig.id;
              const call = sig.direction === 'CALL';
              const r = sig.realizedR ?? 0;
              return (
                <button
                  key={sig.id}
                  type="button"
                  onClick={() => onSelectSignal(sig)}
                  className={`text-left rounded-xl px-3.5 py-3 border transition-all duration-150 flex items-center justify-between gap-3 cursor-pointer ${
                    active
                      ? 'bg-gradient-to-r from-indigo-500/20 via-violet-500/12 to-transparent border-indigo-400/50 shadow-[0_0_20px_rgba(99,102,241,0.16)]'
                      : 'bg-[#070815]/75 border-indigo-300/10 hover:border-indigo-300/30 hover:bg-white/[0.04]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 border ${
                        call
                          ? 'bg-emerald-500/18 border-emerald-400/35 text-emerald-300'
                          : 'bg-rose-500/18 border-rose-400/35 text-rose-300'
                      }`}
                    >
                      {call ? <ArrowUp className="w-4 h-4" /> : <ArrowDown className="w-4 h-4" />}
                    </div>

                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs">
                        <span className={`font-bold ${call ? 'text-emerald-300' : 'text-rose-300'}`}>
                          {call ? 'BUY' : 'PUT'}
                        </span>
                        <span className="text-slate-500">·</span>
                        <span className="text-slate-200 font-medium truncate">
                          {sig.engine === 'Volatility Squeeze' ? 'Squeeze' : 'Pullback'}
                        </span>
                        {active && (
                          <span className="text-[10px] font-mono text-amber-300 ml-1">On Chart</span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5 truncate">
                        Entry ${formatPrice(sig.entryPrice)} | SL ${formatPrice(sig.stopLoss)}
                      </div>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div
                      className={`font-mono tabular-nums text-xs font-bold ${
                        sig.status === 'OPEN'
                          ? 'text-amber-300'
                          : r >= 0
                            ? 'text-emerald-300'
                            : 'text-rose-400'
                      }`}
                    >
                      {sig.status === 'OPEN' ? 'OPEN' : formatR(r)}
                    </div>
                    <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                      {formatBarDateTimeIST(sig.signalBarTime).replace(' IST', '')}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
      </div>

      <ChartDecoderModal open={showGuide} onClose={() => setShowGuide(false)} />
    </div>
  );
};
