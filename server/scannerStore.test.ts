import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FRESH_SIGNAL_MAX_AGE_SEC,
  LOCKED_BALANCED_STEP1_DEFAULTS,
  getScannerStateBackend,
  isSignalWithinFreshAlertWindow,
} from './scannerStore';
import {sliceAnalysisToHistoryWindow} from './historyWindow';
import {createActiveTrackedSignal, evaluateActiveSignalOnClosedBars} from './tradeLifecycle';
import {getPresetConfig} from './strategyEngine';
import type {AnalysisResponse, Candle, SignalCard} from '../shared/types';

test('LOCKED_BALANCED_STEP1_DEFAULTS enforces verified Balanced Step 1 parameters', () => {
  assert.equal(LOCKED_BALANCED_STEP1_DEFAULTS.preset, 'balanced');
  assert.equal(LOCKED_BALANCED_STEP1_DEFAULTS.vwapWeighting, 'range_proxy');
  assert.equal(LOCKED_BALANCED_STEP1_DEFAULTS.slMinDollars, 6.0);
  assert.equal(LOCKED_BALANCED_STEP1_DEFAULTS.minAdx, 18.0);
  assert.equal(LOCKED_BALANCED_STEP1_DEFAULTS.minReclaimBodyRatio, 0.42);
  assert.equal(LOCKED_BALANCED_STEP1_DEFAULTS.minVolActivity, 0.7);
  assert.equal(LOCKED_BALANCED_STEP1_DEFAULTS.maxEma20StretchAtr, 1.5);
  assert.equal(LOCKED_BALANCED_STEP1_DEFAULTS.minCloseConviction, 0.6);
  assert.equal(LOCKED_BALANCED_STEP1_DEFAULTS.rsiBearMin, 30);
  assert.equal(LOCKED_BALANCED_STEP1_DEFAULTS.rsiBullMax, 70);
  assert.equal(LOCKED_BALANCED_STEP1_DEFAULTS.dailyLossBreakerR, -2.0);
  assert.equal(LOCKED_BALANCED_STEP1_DEFAULTS.tp1Pct, 0.6);
  assert.equal(LOCKED_BALANCED_STEP1_DEFAULTS.tp1R, 1.25);
  assert.equal(LOCKED_BALANCED_STEP1_DEFAULTS.tp2Pct, 0.4);
  assert.equal(LOCKED_BALANCED_STEP1_DEFAULTS.tp2R, 2.25);
});

test('isSignalWithinFreshAlertWindow enforces 6-minute anti-duplicate cold-start guard', () => {
  const signalBarOpen = 1765540800; // 5m bar open
  const signalBarClose = signalBarOpen + 300; // bar closes 5m later

  // Closed 10s ago -> allowed
  const freshJustClosed = isSignalWithinFreshAlertWindow(signalBarOpen, signalBarClose + 10);
  assert.equal(freshJustClosed.fresh, true);
  assert.equal(freshJustClosed.ageSec, 10);

  // Closed exactly 6 minutes (360s) ago -> allowed
  const boundaryFresh = isSignalWithinFreshAlertWindow(
    signalBarOpen,
    signalBarClose + FRESH_SIGNAL_MAX_AGE_SEC
  );
  assert.equal(boundaryFresh.fresh, true);

  // Closed 6m 1s (361s) ago -> suppressed so cold start never replays older historical signals
  const stale = isSignalWithinFreshAlertWindow(
    signalBarOpen,
    signalBarClose + FRESH_SIGNAL_MAX_AGE_SEC + 1
  );
  assert.equal(stale.fresh, false);
  assert.match(stale.reason || '', /suppressed/i);

  // Future / unclosed bar -> suppressed
  const unclosed = isSignalWithinFreshAlertWindow(signalBarOpen, signalBarClose - 120);
  assert.equal(unclosed.fresh, false);
});

test('default Starter-Tier state backend starts as EPHEMERAL_TMP', () => {
  assert.equal(getScannerStateBackend(), 'EPHEMERAL_TMP');
});

test('sliceAnalysisToHistoryWindow keeps chartSignals unfiltered while slicing Audit signals to Today', () => {
  // Day 1 (Dec 10) has a confirmed signal; Day 2 (Dec 11, "Today") has candles but 0 signals
  const day1Bar = Math.floor(Date.UTC(2026, 11, 10, 10, 0) / 1000);
  const day2Bar = Math.floor(Date.UTC(2026, 11, 11, 10, 0) / 1000);
  const candles: Candle[] = [
    {time: day1Bar, open: 3700, high: 3710, low: 3695, close: 3708, volume: 0},
    {time: day2Bar, open: 3710, high: 3715, low: 3705, close: 3712, volume: 0},
  ];
  const day1Signal: SignalCard = {
    id: `SIG-${day1Bar}-CALL`,
    signalBarTime: day1Bar,
    entryBarTime: day1Bar + 300,
    direction: 'CALL',
    engine: 'EMA/VWAP Pullback',
    session: 'LONDON',
    presetShortLabel: 'BALANCED',
    entryPrice: 3708,
    stopLoss: 3700,
    riskDollars: 8,
    tp1Price: 3718,
    tp1Pct: 0.6,
    tp1R: 1.25,
    bePlusPrice: 3708.8,
    tp2Price: 3726,
    tp2Pct: 0.4,
    tp2R: 2.25,
    blendedRR: 1.65,
    qtyOz: 12.5,
    riskUsd: 100,
    status: 'CLOSED',
    exitReason: 'TP2 FULL',
    netPnlUsd: 165,
    realizedR: 1.65,
  };

  const full: AnalysisResponse = {
    source: 'live',
    liveFeedAvailable: true,
    timeframe: '5m',
    config: getPresetConfig('balanced'),
    candles,
    indicators: {
      ema20: candles.map((c) => ({time: c.time, value: c.close})),
      ema50: candles.map((c) => ({time: c.time, value: c.close - 2})),
      vwap: candles.map((c) => ({time: c.time, value: c.close - 1})),
    },
    sessionTrack: candles.map((c) => ({time: c.time, session: 'LONDON'})),
    signals: [day1Signal],
    trades: [],
    equityCurve: [],
    metrics: {
      presetName: 'Balanced Institutional (Step 1)',
      loadedDays: 2,
      totalSetups: 1,
      callSetups: 1,
      putSetups: 0,
      wins: 1,
      losses: 0,
      breakevens: 0,
      winRatePct: 100,
      profitFactor: 99,
      expectancyUsd: 165,
      expectancyR: 1.65,
      avgWinUsd: 165,
      avgLossUsd: 0,
      avgRealizedRR: 1.65,
      tailRiskRatio: 0,
      maxDrawdownPct: 0,
      maxDrawdownUsd: 0,
      netClosedPnlUsd: 165,
      endingEquityUsd: 10165,
      returnPct: 1.65,
      bestMonthLabel: '2026-12',
      bestMonthPnlUsd: 165,
      worstMonthLabel: '2026-12',
      worstMonthPnlUsd: 165,
      acceptanceGate: 'LOW SAMPLE (<30)',
      acceptanceReason: 'Low sample',
      spreadCostPerOz: 0.5,
    },
    regime: {
      regime: 'H1 BULL',
      h1Trend: 'BULL',
      h4Trend: 'BULL',
      h1Close: 3712,
      h1Ema20: 3705,
      h1Ema50: 3695,
      h1Adx: 25,
      chartAdx: 22,
      rsi14: 58,
      atr14: 4,
      vwap: 3710,
      lastPrice: 3712,
      lastBarTime: day2Bar,
      activeSession: 'LONDON',
      londonUsed: 0,
      londonMax: 2,
      nyUsed: 0,
      nyMax: 2,
      dailyUsed: 0,
      dailyMax: 2,
      dailyPnlR: 0,
    },
  };

  const slicedToday = sliceAnalysisToHistoryWindow(full, 'today', {
    now: new Date(Date.UTC(2026, 11, 11, 12, 0)),
  });

  // Audit signals are strictly sliced to Today (0 setups today)
  assert.equal(slicedToday.signals.length, 0);
  // Chart signals remain unfiltered across all visible chart candles (Day 1 marker preserved!)
  assert.equal(slicedToday.chartSignals?.length, 1);
  assert.equal(slicedToday.chartSignals?.[0].id, day1Signal.id);
});

test('tradeLifecycle EOD Auto-Flat does NOT fire on Sunday 18:00 NY reopen, but DOES fire on weekday 16:45 NY', () => {
  // Sunday Dec 13, 2026 18:05 EST (23:05 UTC) -> Sunday evening reopen must NOT trigger EOD Auto-Flat
  const sunOpenSec = Math.floor(Date.UTC(2026, 11, 13, 23, 0) / 1000);
  const sunBarSec = Math.floor(Date.UTC(2026, 11, 13, 23, 5) / 1000);
  // Monday Dec 14, 2026 16:45 EST (21:45 UTC) -> weekday EOD cutoff MUST trigger EOD Auto-Flat
  const monEodSec = Math.floor(Date.UTC(2026, 11, 14, 21, 45) / 1000);

  const active = createActiveTrackedSignal({
    id: 'SIG-TEST',
    signalBarTime: sunOpenSec,
    entryBarTime: sunOpenSec + 300,
    direction: 'CALL',
    engine: 'EMA/VWAP Pullback',
    session: 'NY AM',
    presetShortLabel: 'BALANCED',
    entryPrice: 3750,
    stopLoss: 3730,
    riskDollars: 20,
    tp1Price: 3775,
    tp1Pct: 0.6,
    tp1R: 1.25,
    bePlusPrice: 3752,
    tp2Price: 3795,
    tp2Pct: 0.4,
    tp2R: 2.25,
    blendedRR: 1.65,
    qtyOz: 5,
    riskUsd: 100,
    status: 'OPEN',
  });

  const sundayResult = evaluateActiveSignalOnClosedBars(
    active,
    [{time: sunBarSec, open: 3751, high: 3755, low: 3748, close: 3753, volume: 0}],
    '16:45'
  );
  assert.equal(sundayResult.triggeredEvents.length, 0);
  assert.ok(sundayResult.nextActive, 'Position should stay open on Sunday 18:05 NY reopen');

  const mondayResult = evaluateActiveSignalOnClosedBars(
    sundayResult.nextActive,
    [{time: monEodSec, open: 3754, high: 3756, low: 3751, close: 3755, volume: 0}],
    '16:45'
  );
  assert.equal(mondayResult.triggeredEvents.length, 1);
  assert.equal(mondayResult.triggeredEvents[0].stage, 'EOD_FLAT');
  assert.equal(mondayResult.nextActive, null);
});
