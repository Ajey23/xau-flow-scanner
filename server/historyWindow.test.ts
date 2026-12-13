import test from 'node:test';
import assert from 'node:assert/strict';
import type {AnalysisResponse, Candle, ClosedTrade, SignalCard} from '../shared/types';
import {
  resolveHistoryWindowBounds,
  sliceAnalysisToHistoryWindow,
  STANDARD_WINDOW_MAX_BARS,
} from './historyWindow';
import {getPresetConfig} from './strategyEngine';

function buildMultiDayCandles(days: number, barsPerDay = 24, startUtcIso = '2026-12-01T00:00:00Z'): Candle[] {
  const out: Candle[] = [];
  const startSec = Math.floor(Date.parse(startUtcIso) / 1000);
  const step = Math.floor(86400 / barsPerDay);
  for (let d = 0; d < days; d++) {
    for (let b = 0; b < barsPerDay; b++) {
      const idx = d * barsPerDay + b;
      const t = startSec + idx * step;
      const p = 3700 + d * 2 + Math.sin(b / 3);
      out.push({
        time: t,
        open: Number(p.toFixed(2)),
        high: Number((p + 2).toFixed(2)),
        low: Number((p - 2).toFixed(2)),
        close: Number((p + 0.5).toFixed(2)),
        volume: 100,
      });
    }
  }
  return out;
}

function makeFakeTrade(id: string, timeSec: number, netPnlUsd: number, realizedR: number): ClosedTrade {
  return {
    id,
    signalBarTime: timeSec,
    entryTime: timeSec + 300,
    exitTime: timeSec + 1800,
    direction: 'CALL',
    engine: 'EMA/VWAP Pullback',
    session: 'NY AM',
    entryPrice: 3720,
    stopLoss: 3710,
    tp1Price: 3732.5,
    tp2Price: 3742.5,
    bePlusPrice: 3721,
    exitPrice: netPnlUsd >= 0 ? 3732.5 : 3710,
    riskDollars: 10,
    qtyOz: 10,
    riskUsd: 100,
    tp1Hit: netPnlUsd >= 0,
    exitReason: netPnlUsd >= 0 ? 'TP2 FULL' : 'STOP LOSS',
    grossPnlUsd: netPnlUsd + 5,
    frictionUsd: 5,
    netPnlUsd,
    realizedR,
    equityAfter: 10000 + netPnlUsd,
    monthKey: '2026-12',
  };
}

function makeFakeSignal(id: string, timeSec: number, netPnlUsd: number, realizedR: number): SignalCard {
  return {
    id,
    signalBarTime: timeSec,
    entryBarTime: timeSec + 300,
    direction: 'CALL',
    engine: 'EMA/VWAP Pullback',
    session: 'NY AM',
    presetShortLabel: 'BALANCED',
    entryPrice: 3720,
    stopLoss: 3710,
    riskDollars: 10,
    tp1Price: 3732.5,
    tp1Pct: 0.6,
    tp1R: 1.25,
    bePlusPrice: 3721,
    tp2Price: 3742.5,
    tp2Pct: 0.4,
    tp2R: 2.25,
    blendedRR: 1.65,
    qtyOz: 10,
    riskUsd: 100,
    status: 'CLOSED',
    exitReason: netPnlUsd >= 0 ? 'TP2 FULL' : 'STOP LOSS',
    netPnlUsd,
    realizedR,
  };
}

test('resolveHistoryWindowBounds uses Today IST when bars exist and falls back to Latest Session on weekend', () => {
  // Bars spanning Dec 08, Dec 09, Dec 10, Dec 11, Dec 12 UTC (covers IST Dec 08..12)
  const candles = buildMultiDayCandles(5, 24, '2026-12-08T00:00:00Z');

  // 1. Current IST day IS Dec 12 -> should match Today
  const nowOnDec12 = new Date('2026-12-12T10:00:00Z'); // 15:30 IST on Dec 12
  const todayBounds = resolveHistoryWindowBounds(candles, 'today', nowOnDec12);
  assert.equal(todayBounds.isLatestFallback, false);
  assert.match(todayBounds.label, /^Today · 12 Dec/i);
  assert.equal(todayBounds.distinctTradingDays, 1);

  // 2. Current IST day IS Dec 14 (no bars for Dec 14 IST) -> falls back to Latest Session
  const nowOnWeekend = new Date('2026-12-14T10:00:00Z'); // 15:30 IST on Dec 14
  const fallbackBounds = resolveHistoryWindowBounds(candles, 'today', nowOnWeekend);
  assert.equal(fallbackBounds.isLatestFallback, true);
  assert.match(fallbackBounds.label, /^Latest Session · /i);
  assert.equal(fallbackBounds.distinctTradingDays, 1);

  // 3. 3D window selects last 3 distinct IST trading days
  const bounds3d = resolveHistoryWindowBounds(candles, '3d', nowOnWeekend);
  assert.equal(bounds3d.distinctTradingDays, 3);
  assert.equal(bounds3d.label, 'Last 3 Trading Days');
  assert.ok(bounds3d.startSec < fallbackBounds.startSec);
});

test('sliceAnalysisToHistoryWindow filters setups, trades, and rebases equityCurve strictly to Today/3D/17D/60D', () => {
  // Create 6,200 5m candles (> 5,000 standard window) so 17D slices to last 5,000 while 60D keeps all 6,200
  const startSec = Math.floor(Date.parse('2026-11-20T00:00:00Z') / 1000);
  const candles: Candle[] = [];
  for (let i = 0; i < 6200; i++) {
    const p = 3650 + i * 0.01;
    candles.push({
      time: startSec + i * 300,
      open: p,
      high: p + 1.5,
      low: p - 1.5,
      close: p + 0.2,
      volume: 100,
    });
  }

  const oldTradeTime = candles[200].time; // Outside 5,000-bar 17D window (only in 60D)
  const midTradeTime = candles[2000].time; // Inside 17D window, outside 3D/Today
  const recentTradeTime = candles[candles.length - 10].time; // Inside Today, 3D, 17D, and 60D

  const trades: ClosedTrade[] = [
    makeFakeTrade('t1', oldTradeTime, -100, -1.0),
    makeFakeTrade('t2', midTradeTime, 250, 2.5),
    makeFakeTrade('t3', recentTradeTime, 150, 1.5),
  ];
  const signals: SignalCard[] = [
    makeFakeSignal('t1', oldTradeTime, -100, -1.0),
    makeFakeSignal('t2', midTradeTime, 250, 2.5),
    makeFakeSignal('t3', recentTradeTime, 150, 1.5),
  ];

  const config = getPresetConfig('balanced');
  const fullAnalysis: AnalysisResponse = {
    source: 'live',
    liveFeedAvailable: true,
    timeframe: '5m',
    config,
    candles,
    indicators: {
      ema20: candles.map((c) => ({time: c.time, value: c.close})),
      ema50: candles.map((c) => ({time: c.time, value: c.close - 1})),
      vwap: candles.map((c) => ({time: c.time, value: c.close - 0.5})),
    },
    sessionTrack: candles.map((c) => ({time: c.time, session: 'NY AM' as const})),
    signals,
    trades,
    equityCurve: [
      {time: candles[0].time, equity: 10000, peakEquity: 10000, drawdownUsd: 0, drawdownPct: 0},
      {time: oldTradeTime + 1800, equity: 9900, peakEquity: 10000, drawdownUsd: 100, drawdownPct: 1},
      {time: midTradeTime + 1800, equity: 10150, peakEquity: 10150, drawdownUsd: 0, drawdownPct: 0},
      {time: recentTradeTime + 1800, equity: 10300, peakEquity: 10300, drawdownUsd: 0, drawdownPct: 0},
    ],
    metrics: {
      presetName: config.presetName,
      loadedDays: 22,
      totalSetups: 3,
      callSetups: 3,
      putSetups: 0,
      wins: 2,
      losses: 1,
      breakevens: 0,
      winRatePct: 66.67,
      profitFactor: 4,
      expectancyUsd: 100,
      expectancyR: 1,
      avgWinUsd: 200,
      avgLossUsd: 100,
      avgRealizedRR: 2,
      tailRiskRatio: 0.5,
      maxDrawdownPct: 1,
      maxDrawdownUsd: 100,
      netClosedPnlUsd: 300,
      endingEquityUsd: 10300,
      returnPct: 3,
      bestMonthLabel: '2026-12',
      bestMonthPnlUsd: 300,
      worstMonthLabel: '2026-12',
      worstMonthPnlUsd: 300,
      acceptanceGate: 'LOW SAMPLE (<30)',
      acceptanceReason: 'Low sample',
      spreadCostPerOz: 0.5,
    },
    regime: {
      regime: 'H1 BULL',
      h1Trend: 'BULL',
      h4Trend: 'BULL',
      h1Close: 3712,
      h1Ema20: 3708,
      h1Ema50: 3700,
      h1Adx: 24,
      chartAdx: 22,
      rsi14: 58,
      atr14: 3.2,
      vwap: 3710,
      lastPrice: candles[candles.length - 1].close,
      lastBarTime: candles[candles.length - 1].time,
      activeSession: 'NY AM',
      londonUsed: 0,
      londonMax: 2,
      nyUsed: 1,
      nyMax: 2,
      dailyUsed: 1,
      dailyMax: 2,
      dailyPnlR: 1.5,
    },
  };

  const nowAfterEnd = new Date((candles[candles.length - 1].time + 60) * 1000);

  // 1. 60D keeps all 3 trades and all 6,200 analyzed bars
  const res60 = sliceAnalysisToHistoryWindow(fullAnalysis, '60d', {now: nowAfterEnd});
  assert.equal(res60.totalBarsAnalyzed, 6200);
  assert.equal(res60.trades.length, 3);
  assert.equal(res60.metrics.netClosedPnlUsd, 300);
  assert.equal(res60.metrics.endingEquityUsd, 10300);

  // 2. 17D slices strictly to the last 5,000 bars -> drops oldTradeTime, rebases equity from $10,000!
  const res17 = sliceAnalysisToHistoryWindow(fullAnalysis, '17d', {now: nowAfterEnd});
  assert.equal(res17.totalBarsAnalyzed, STANDARD_WINDOW_MAX_BARS);
  assert.equal(res17.trades.length, 2);
  assert.equal(res17.signals.length, 2);
  assert.equal(res17.metrics.netClosedPnlUsd, 400); // +250 + 150 rebased cleanly without the old -100
  assert.equal(res17.metrics.endingEquityUsd, 10400);
  assert.equal(res17.equityCurve[0].equity, 10000);

  // 3. Today slices strictly to the latest IST day -> only recentTradeTime (+150), loadedDays = 1
  const resToday = sliceAnalysisToHistoryWindow(fullAnalysis, 'today', {now: nowAfterEnd});
  assert.equal(resToday.metrics.loadedDays, 1);
  assert.equal(resToday.trades.length, 1);
  assert.equal(resToday.trades[0].id, 't3');
  assert.equal(resToday.metrics.netClosedPnlUsd, 150);
  assert.equal(resToday.metrics.endingEquityUsd, 10150);
  assert.equal(resToday.metrics.winRatePct, 100);
});
