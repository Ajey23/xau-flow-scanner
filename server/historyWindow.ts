import type {
  AnalysisResponse,
  Candle,
  ClosedTrade,
  EquityPoint,
  HistoryWindow,
} from '../shared/types.ts';
import {computeAuditMetrics} from './strategyEngine.ts';

const IST_DAY_KEY_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const IST_SHORT_DATE_FMT = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
});

export const STANDARD_WINDOW_MAX_BARS = 5000;

export function parseHistoryWindow(raw: unknown): HistoryWindow {
  if (raw === 'today' || raw === '3d' || raw === '17d' || raw === '60d') return raw;
  return '17d';
}

function getIstDayKeyFromUnix(unixSec: number): string {
  return IST_DAY_KEY_FMT.format(new Date(unixSec * 1000));
}

function formatShortIstDay(unixSec: number): string {
  return IST_SHORT_DATE_FMT.format(new Date(unixSec * 1000));
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export interface WindowBounds {
  window: HistoryWindow;
  startSec: number;
  label: string;
  isLatestFallback: boolean;
  distinctTradingDays: number;
}

/**
 * Resolves the exact Unix timestamp boundary for a HistoryWindow over chronologically sorted
 * closed candles using IST trading calendar days.
 * - `today`: current IST trading day; if market is closed / weekend (no bars for today IST),
 *   gracefully falls back to the latest completed IST trading day labeled e.g. "Latest Session · 12 Dec".
 * - `3d`: last 3 distinct IST trading days present in the live feed.
 * - `17d`: standard single-call 5,000-bar live window (even when 60D Deep is cached).
 * - `60d`: full stitched deep history buffer.
 */
export function resolveHistoryWindowBounds(
  candles: Candle[],
  window: HistoryWindow,
  now: Date = new Date()
): WindowBounds {
  if (candles.length === 0) {
    return {
      window,
      startSec: 0,
      label: window === 'today' ? 'Today' : window === '3d' ? 'Last 3 Days' : window === '60d' ? '60D Deep' : '17D Live',
      isLatestFallback: false,
      distinctTradingDays: 0,
    };
  }

  // Group chronologically ordered distinct IST trading dates with their first candle timestamp
  const dayFirstTime: Array<{dayKey: string; firstSec: number; lastSec: number}> = [];
  for (const c of candles) {
    const dk = getIstDayKeyFromUnix(c.time);
    const prev = dayFirstTime[dayFirstTime.length - 1];
    if (!prev || prev.dayKey !== dk) {
      dayFirstTime.push({dayKey: dk, firstSec: c.time, lastSec: c.time});
    } else {
      prev.lastSec = c.time;
    }
  }

  if (window === 'today') {
    const todayIstKey = IST_DAY_KEY_FMT.format(now);
    const todayEntry = dayFirstTime.find((d) => d.dayKey === todayIstKey);
    if (todayEntry) {
      return {
        window: 'today',
        startSec: todayEntry.firstSec,
        label: `Today · ${formatShortIstDay(todayEntry.lastSec)}`,
        isLatestFallback: false,
        distinctTradingDays: 1,
      };
    }

    const latestEntry = dayFirstTime[dayFirstTime.length - 1];
    return {
      window: 'today',
      startSec: latestEntry.firstSec,
      label: `Latest Session · ${formatShortIstDay(latestEntry.lastSec)}`,
      isLatestFallback: true,
      distinctTradingDays: 1,
    };
  }

  if (window === '3d') {
    const startIdx = Math.max(0, dayFirstTime.length - 3);
    const slice = dayFirstTime.slice(startIdx);
    const startSec = slice[0].firstSec;
    return {
      window: '3d',
      startSec,
      label: `Last ${slice.length} Trading Days`,
      isLatestFallback: false,
      distinctTradingDays: slice.length,
    };
  }

  if (window === '17d') {
    const startIdx = Math.max(0, candles.length - STANDARD_WINDOW_MAX_BARS);
    const startSec = candles[startIdx].time;
    const calDays = Math.max(
      1,
      Math.round((candles[candles.length - 1].time - startSec) / 86400)
    );
    return {
      window: '17d',
      startSec,
      label: `${calDays}D Live Window`,
      isLatestFallback: false,
      distinctTradingDays: dayFirstTime.filter((d) => d.lastSec >= startSec).length,
    };
  }

  // '60d' — full loaded buffer
  const startSec = candles[0].time;
  const calDays = Math.max(
    1,
    Math.round((candles[candles.length - 1].time - startSec) / 86400)
  );
  return {
    window: '60d',
    startSec,
    label: `${calDays}D Deep History`,
    isLatestFallback: false,
    distinctTradingDays: dayFirstTime.length,
  };
}

/**
 * Slices a FULL-WARMUP `AnalysisResponse` (where indicators, H1/H4 HTF pointers, ADX, ATR, and
 * Session VWAP have already been computed across the entire loaded candle buffer) strictly to the
 * requested HistoryWindow (`today` | `3d` | `17d` | `60d`), rebasing the equity curve and
 * recomputing institutional audit stats strictly for the selected window.
 *
 * Keeps chart candles capped at `maxChartBars` (default 2,400) so Lightweight-Charts stays 60fps
 * and retains smooth indicator lines on the left edge while passing `historyWindowStartSec` for
 * crisp auto-zoom on `today` and `3d`.
 */
export function sliceAnalysisToHistoryWindow(
  fullResult: AnalysisResponse,
  window: HistoryWindow,
  options?: {now?: Date; maxChartBars?: number}
): AnalysisResponse {
  const now = options?.now ?? new Date();
  const maxChartBars = options?.maxChartBars ?? 2400;
  const allCandles = fullResult.candles;
  const bounds = resolveHistoryWindowBounds(allCandles, window, now);

  const windowCandles = allCandles.filter((c) => c.time >= bounds.startSec);
  const windowSignals = fullResult.signals.filter((s) => s.signalBarTime >= bounds.startSec);
  const rawWindowTrades = fullResult.trades.filter((t) => t.signalBarTime >= bounds.startSec);

  // Rebase equity curve & drawdown strictly over the selected window starting from startingCapital
  const startCap = fullResult.config.startingCapital;
  let runningEquity = startCap;
  let peakEquity = startCap;
  let maxDrawdownUsd = 0;
  let maxDrawdownPct = 0;

  const rebasedCurve: EquityPoint[] = [];
  if (windowCandles.length > 0) {
    rebasedCurve.push({
      time: windowCandles[0].time,
      equity: round2(startCap),
      peakEquity: round2(startCap),
      drawdownUsd: 0,
      drawdownPct: 0,
    });
  }

  const rebasedTrades: ClosedTrade[] = rawWindowTrades.map((t) => {
    runningEquity += t.netPnlUsd;
    if (runningEquity > peakEquity) peakEquity = runningEquity;
    const ddUsd = peakEquity - runningEquity;
    const ddPct = peakEquity > 0 ? (ddUsd / peakEquity) * 100 : 0;
    if (ddUsd > maxDrawdownUsd) maxDrawdownUsd = ddUsd;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;

    rebasedCurve.push({
      time: t.exitTime,
      equity: round2(runningEquity),
      peakEquity: round2(peakEquity),
      drawdownUsd: round2(ddUsd),
      drawdownPct: round2(ddPct),
    });

    return {
      ...t,
      equityAfter: round2(runningEquity),
    };
  });

  const frictionPerOz = 0.5 * fullResult.config.spreadTier;
  const windowMetrics = computeAuditMetrics({
    chartCandles: windowCandles,
    trades: rebasedTrades,
    config: fullResult.config,
    currentEquity: runningEquity,
    maxDrawdownUsd,
    maxDrawdownPct,
    frictionPerOz,
  });

  // For Today and 3D windows, align loadedDays cleanly to distinct trading days so Today always reads 1 Day
  if (window === 'today') {
    windowMetrics.loadedDays = 1;
  } else if (window === '3d') {
    windowMetrics.loadedDays = Math.max(1, bounds.distinctTradingDays);
  }

  // Keep chart series trimmed to maxChartBars (always covering the full Today/3D window + smooth left warmup)
  const chartCandles =
    allCandles.length > maxChartBars ? allCandles.slice(-maxChartBars) : allCandles;
  const minChartTime = chartCandles.length > 0 ? chartCandles[0].time : 0;
  // Keep chart markers unfiltered by the Audit window so picking Today/3D in Audit never hides earlier Chart markers
  const chartSignals = fullResult.signals.filter((s) => s.signalBarTime >= minChartTime);

  return {
    ...fullResult,
    historyWindow: window,
    historyWindowLabel: bounds.label,
    historyWindowStartSec: bounds.startSec,
    historyWindowIsLatestFallback: bounds.isLatestFallback,
    totalBarsAnalyzed: windowCandles.length,
    candles: chartCandles,
    indicators: {
      ema20: fullResult.indicators.ema20.filter((p) => p.time >= minChartTime),
      ema50: fullResult.indicators.ema50.filter((p) => p.time >= minChartTime),
      vwap: fullResult.indicators.vwap.filter((p) => p.time >= minChartTime),
    },
    sessionTrack: fullResult.sessionTrack.filter((s) => s.time >= minChartTime),
    signals: windowSignals,
    chartSignals,
    trades: rebasedTrades,
    equityCurve: rebasedCurve,
    metrics: windowMetrics,
  };
}
