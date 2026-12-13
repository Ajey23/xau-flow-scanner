import test from 'node:test';
import assert from 'node:assert/strict';
import type {Candle} from '../shared/types';
import {resampleCandles} from './candleUtils';
import {
  advanceClosedHtfPointer,
  computeADX,
  computeATR,
  computeBollinger,
  computeEMA,
  computeKeltner,
  computeRMA,
  computeRSI,
  computeSessionVWAP,
  computeSqueezeReleaseTrack,
  formatTelegramSignalHtml,
  getGoldSessionDayKey,
  getLocalMinutesAndDay,
  getPresetConfig,
  prepareSortedAscendingCandles,
  runStrategyEngine,
} from './strategyEngine';

/**
 * Deterministic test-only synthetic Gold fixture (purely for unit testing indicator & engine math).
 */
function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generateTestGoldFixtures(days = 90): {
  chartCandles: Candle[];
  candles1h: Candle[];
  candles4h: Candle[];
} {
  const rng = createSeededRng(20260409);
  const anchorUtcMs = Date.UTC(2026, 3, 10, 18, 0, 0);
  const startUtcMs = anchorUtcMs - days * 86_400_000;
  const barSec = 300;
  const candles: Candle[] = [];

  let price = 3685.0;
  let trendDir = 1;
  let barsInRegime = 0;
  let regimeDuration = 72;
  let squeezeMode = false;
  let squeezeCounter = 0;
  let pullbackCounter = 0;

  for (let tsMs = startUtcMs; tsMs <= anchorUtcMs; tsMs += barSec * 1000) {
    const dt = new Date(tsMs);
    const utcDay = dt.getUTCDay();
    const utcHour = dt.getUTCHours();
    if (utcDay === 6) continue;
    if (utcDay === 5 && utcHour >= 22) continue;
    if (utcDay === 0 && utcHour < 22) continue;
    if (utcHour === 21 && dt.getUTCMinutes() >= 55) continue;

    const isLondon = utcHour >= 6 && utcHour < 11;
    const isNy = utcHour >= 12 && utcHour < 18;
    const isOverlap = utcHour >= 12 && utcHour < 15;

    barsInRegime++;
    if (barsInRegime >= regimeDuration) {
      barsInRegime = 0;
      regimeDuration = 54 + Math.floor(rng() * 88);
      if (price > 3845) trendDir = -1;
      else if (price < 3610) trendDir = 1;
      else trendDir = rng() > 0.44 ? -trendDir : trendDir;
    }

    if ((isLondon || isNy) && !squeezeMode && rng() < 0.025) {
      squeezeMode = true;
      squeezeCounter = 8 + Math.floor(rng() * 5);
    }

    const baseVol = isOverlap ? 3.2 : isLondon || isNy ? 2.6 : 1.15;
    let open = price;
    let delta = 0;
    let wickUp = 0;
    let wickDn = 0;
    let volume = Math.round((isOverlap ? 310 : isLondon || isNy ? 240 : 95) * (0.7 + rng() * 0.7));

    if (squeezeMode) {
      squeezeCounter--;
      delta = (rng() - 0.5) * 1.1 + trendDir * 0.1;
      wickUp = rng() * 0.65;
      wickDn = rng() * 0.65;
      volume = Math.round(volume * 0.55);
      if (squeezeCounter <= 0) {
        squeezeMode = false;
        delta = trendDir * (baseVol * 1.9 + rng() * 1.8);
        wickUp = trendDir > 0 ? rng() * 0.55 : rng() * 1.1;
        wickDn = trendDir > 0 ? rng() * 1.1 : rng() * 0.55;
        volume = Math.round(volume * 1.7);
      }
    } else if (pullbackCounter > 0) {
      pullbackCounter--;
      if (pullbackCounter > 0) {
        delta = -trendDir * (baseVol * 0.65 + rng() * 0.9);
        wickUp = rng() * 1.3;
        wickDn = rng() * 1.3;
      } else {
        delta = trendDir * (baseVol * 1.55 + rng() * 1.45);
        wickUp = trendDir > 0 ? rng() * 0.45 : baseVol * 0.95;
        wickDn = trendDir > 0 ? baseVol * 0.95 : rng() * 0.45;
        volume = Math.round(volume * 1.45);
      }
    } else {
      if ((isLondon || isNy) && rng() < 0.08) {
        pullbackCounter = 3 + Math.floor(rng() * 2);
      }
      const drift = trendDir * (isLondon || isNy ? 0.62 : 0.14);
      delta = drift + (rng() - 0.5) * baseVol * 1.75;
      wickUp = rng() * baseVol * 0.7;
      wickDn = rng() * baseVol * 0.7;
    }

    let close = open + delta;
    if (close < 3585) close = 3585 + rng() * 3;
    if (close > 3875) close = 3875 - rng() * 3;
    const high = Math.max(open, close) + wickUp;
    const low = Math.min(open, close) - wickDn;
    const r = (v: number) => Math.round(v * 100) / 100;

    candles.push({
      time: Math.floor(tsMs / 1000),
      open: r(open),
      high: r(high),
      low: r(low),
      close: r(close),
      volume: Math.max(10, volume),
    });
    price = close;
  }

  return {
    chartCandles: candles,
    candles1h: resampleCandles(candles, 60),
    candles4h: resampleCandles(candles, 240),
  };
}

test('resampleCandles aggregates 5m candles cleanly into 15m, 1H, and 4H HTF bars', () => {
  const {chartCandles, candles1h, candles4h} = generateTestGoldFixtures(90);
  assert.ok(chartCandles.length > 14000, `Expected >14k 5m bars, got ${chartCandles.length}`);
  assert.ok(candles1h.length > 1200, `Expected >1200 1h bars, got ${candles1h.length}`);
  assert.ok(candles4h.length > 300, `Expected >300 4h bars, got ${candles4h.length}`);

  const c15 = resampleCandles(chartCandles.slice(0, 30), 15);
  assert.ok(c15.length >= 9 && c15.length <= 11);
});

test('Session-Anchored VWAP resets strictly at 17:00 America/New_York (EST & EDT) and supports Range-Proxy vs Equal-Weight', () => {
  // EST (UTC-5): 16:55 EST = 21:55 UTC, 17:00 EST = 22:00 UTC, 18:00 EST reopen = 23:00 UTC
  const beforeRolloverEst = Date.UTC(2026, 11, 8, 21, 55, 0) / 1000;
  const atRolloverEst = Date.UTC(2026, 11, 8, 22, 0, 0) / 1000;
  const atReopenEst = Date.UTC(2026, 11, 8, 23, 0, 0) / 1000;
  assert.notEqual(getGoldSessionDayKey(beforeRolloverEst), getGoldSessionDayKey(atRolloverEst));
  assert.equal(getGoldSessionDayKey(atRolloverEst), getGoldSessionDayKey(atReopenEst));

  // EDT (UTC-4): 16:55 EDT = 20:55 UTC, 17:00 EDT = 21:00 UTC, 18:00 EDT reopen = 22:00 UTC
  const beforeRolloverEdt = Date.UTC(2026, 6, 8, 20, 55, 0) / 1000;
  const atRolloverEdt = Date.UTC(2026, 6, 8, 21, 0, 0) / 1000;
  const atReopenEdt = Date.UTC(2026, 6, 8, 22, 0, 0) / 1000;
  assert.notEqual(getGoldSessionDayKey(beforeRolloverEdt), getGoldSessionDayKey(atRolloverEdt));
  assert.equal(getGoldSessionDayKey(atRolloverEdt), getGoldSessionDayKey(atReopenEdt));

  // Range-Proxy on 0-volume spot XAU/USD: active wide-range bar pulls VWAP strongly vs quiet Asian bar
  const quietAndActiveBars: Candle[] = [
    // Quiet bar (range = 0.04 -> clamped to 0.10 floor), hlc3 = 3700
    {time: atReopenEst, open: 3700, high: 3700.02, low: 3699.98, close: 3700, volume: 0},
    // Active London/NY bar (range = 10.0), hlc3 = 3720
    {time: atReopenEst + 300, open: 3715, high: 3725, low: 3715, close: 3720, volume: 0},
    // Next day after 17:00 EST rollover -> resets cleanly!
    {time: atRolloverEst + 86400, open: 3760, high: 3763, low: 3757, close: 3760, volume: 0},
  ];
  const rangeProxyVwap = computeSessionVWAP(quietAndActiveBars, 'range_proxy');
  const equalVwap = computeSessionVWAP(quietAndActiveBars, 'equal');

  const expectedBar1RangeProxy = (3700 * 0.1 + 3720 * 10.0) / (0.1 + 10.0);
  assert.equal(rangeProxyVwap[0], 3700);
  assert.ok(Math.abs(rangeProxyVwap[1] - expectedBar1RangeProxy) < 1e-10);
  assert.equal(rangeProxyVwap[2], 3760);

  // Equal-weight averages both bars equally -> (3700 + 3720) / 2 = 3710
  assert.equal(equalVwap[1], 3710);
  assert.ok(rangeProxyVwap[1] > equalVwap[1] + 9, 'Active range bar must pull Range-Proxy VWAP far closer than Equal-Weight');

  // When real API volume > 0 is provided, range_proxy uses real volume while equal still uses weight = 1
  const volBars: Candle[] = [
    {time: atReopenEst, open: 3700, high: 3701, low: 3699, close: 3700, volume: 100},
    {time: atReopenEst + 300, open: 3710, high: 3711, low: 3709, close: 3710, volume: 900},
  ];
  assert.ok(Math.abs(computeSessionVWAP(volBars, 'range_proxy')[1] - 3709) < 1e-10);
  assert.ok(Math.abs(computeSessionVWAP(volBars, 'equal')[1] - 3705) < 1e-10);
});

test('strict Session VWAP alignment: BUY (CALL) only above VWAP, SELL (PUT) only below VWAP, and chart VWAP matches engine 1:1', () => {
  const {chartCandles, candles1h, candles4h} = generateTestGoldFixtures(90);
  const result = runStrategyEngine({
    chartCandles,
    candles1h,
    candles4h,
    timeframe: '5m',
    source: 'live',
    liveFeedAvailable: true,
    config: getPresetConfig('balanced'),
  });

  const rawVwap = computeSessionVWAP(chartCandles);
  const barIdxByTime = new Map<number, number>();
  chartCandles.forEach((c, idx) => barIdxByTime.set(c.time, idx));

  assert.equal(result.indicators.vwap.length, chartCandles.length);
  for (let i = 0; i < chartCandles.length; i += 250) {
    assert.equal(result.indicators.vwap[i].time, chartCandles[i].time);
    assert.equal(result.indicators.vwap[i].value, Math.round(rawVwap[i] * 100) / 100);
  }

  assert.ok(result.signals.length > 0, 'Expected confirmed signals');
  for (const sig of result.signals) {
    const idx = barIdxByTime.get(sig.signalBarTime);
    assert.ok(idx !== undefined, `Signal bar time ${sig.signalBarTime} not found`);
    const barClose = chartCandles[idx].close;
    const sessVwap = rawVwap[idx];
    if (sig.direction === 'CALL') {
      assert.ok(barClose > sessVwap, `CALL signal fired at close ${barClose} <= sessVwap ${sessVwap}`);
    } else {
      assert.ok(barClose < sessVwap, `PUT signal fired at close ${barClose} >= sessVwap ${sessVwap}`);
    }
  }
});

test('exact Wilder RMA matches Pine Script v6 ta.rma seed + recurrence across ATR, ADX, and RSI', () => {
  const vals = [10, 20, 30, 40, 50];
  const rma3 = computeRMA(vals, 3);
  assert.ok(Number.isNaN(rma3[0]) && Number.isNaN(rma3[1]));
  assert.equal(rma3[2], 20);
  assert.ok(Math.abs(rma3[3] - (20 * 2 + 40) / 3) < 1e-12);
  assert.ok(Math.abs(rma3[4] - (rma3[3] * 2 + 50) / 3) < 1e-12);

  const withLeadNaN = [NaN, 10, 20, 30, 40];
  const rmaLead = computeRMA(withLeadNaN, 3);
  assert.ok(Number.isNaN(rmaLead[2]));
  assert.equal(rmaLead[3], 20);
  assert.ok(Math.abs(rmaLead[4] - (20 * 2 + 40) / 3) < 1e-12);

  const rising = Array.from({length: 25}, (_, i) => 100 + i);
  const falling = Array.from({length: 25}, (_, i) => 200 - i);
  assert.equal(computeRSI(rising, 14)[24], 100);
  assert.equal(computeRSI(falling, 14)[24], 0);

  const {chartCandles} = generateTestGoldFixtures(90);
  const sample = chartCandles.slice(0, 400);
  const closes = sample.map((c) => c.close);
  const ema20 = computeEMA(closes, 20);
  const atr = computeATR(sample, 14);
  const adx = computeADX(sample, 14);
  const rsi = computeRSI(closes, 14);

  assert.ok(Number.isFinite(ema20[399]));
  assert.ok(atr[399] > 0 && atr[399] < 40);
  assert.ok(adx[399] >= 0 && adx[399] <= 100);
  assert.ok(rsi[399] >= 0 && rsi[399] <= 100);
});

test('exact Pine Script v6 numerical parity for EMA, DMI/ADX(14,14), IANA session clocks, and next-bar open execution', () => {
  // 1. EMA(3) seeded with SMA(3) at index 2, then k = 2/(3+1) = 0.5
  const ema3 = computeEMA([10, 20, 30, 50, 70], 3);
  assert.ok(Number.isNaN(ema3[0]) && Number.isNaN(ema3[1]));
  assert.equal(ema3[2], 20);
  assert.equal(ema3[3], 35); // 50 * 0.5 + 20 * 0.5
  assert.equal(ema3[4], 52.5); // 70 * 0.5 + 35 * 0.5

  // 2. DMI / ADX(14, 14): strictly monotonic uptrend -> +DM > 0, -DM = 0, DX = 100 from bar 14, ADX = 100 from bar 27
  const monoUp: Candle[] = Array.from({length: 35}, (_, i) => ({
    time: 1_700_000_000 + i * 300,
    open: 3600 + i * 2,
    high: 3602 + i * 2,
    low: 3599 + i * 2,
    close: 3601 + i * 2,
    volume: 0,
  }));
  const adxMono = computeADX(monoUp, 14);
  assert.ok(Number.isNaN(adxMono[26]), 'ADX(14,14) must seed at index 2*14 - 1 = 27');
  assert.ok(Math.abs(adxMono[27] - 100) < 1e-10, `Expected ADX=100 on monotonic trend, got ${adxMono[27]}`);
  assert.ok(Math.abs(adxMono[34] - 100) < 1e-10);

  // 3. Exact IANA session clocks across GMT/BST (Europe/London) and EST/EDT (America/New_York)
  // Winter (Dec 8, 2026): London GMT = UTC+0 -> 07:00 UTC is 07:00 London; NY EST = UTC-5 -> 13:00 UTC is 08:00 NY
  assert.equal(getLocalMinutesAndDay('Europe/London', Date.UTC(2026, 11, 8, 7, 0, 0) / 1000).minutesOfDay, 7 * 60);
  assert.equal(getLocalMinutesAndDay('America/New_York', Date.UTC(2026, 11, 8, 13, 0, 0) / 1000).minutesOfDay, 8 * 60);
  assert.equal(getLocalMinutesAndDay('America/New_York', Date.UTC(2026, 11, 8, 21, 45, 0) / 1000).minutesOfDay, 16 * 60 + 45);
  // Summer (Jul 8, 2026): London BST = UTC+1 -> 06:00 UTC is 07:00 London; NY EDT = UTC-4 -> 12:00 UTC is 08:00 NY
  assert.equal(getLocalMinutesAndDay('Europe/London', Date.UTC(2026, 6, 8, 6, 0, 0) / 1000).minutesOfDay, 7 * 60);
  assert.equal(getLocalMinutesAndDay('America/New_York', Date.UTC(2026, 6, 8, 12, 0, 0) / 1000).minutesOfDay, 8 * 60);
  assert.equal(getLocalMinutesAndDay('America/New_York', Date.UTC(2026, 6, 8, 20, 45, 0) / 1000).minutesOfDay, 16 * 60 + 45);

  // 4. Default vwapWeighting is 'range_proxy' and entry executes strictly at next bar open (`bars[i + 1].open`)
  const cfg = getPresetConfig('balanced');
  assert.equal(cfg.vwapWeighting, 'range_proxy');
  const {chartCandles, candles1h, candles4h} = generateTestGoldFixtures(90);
  const res = runStrategyEngine({
    chartCandles,
    candles1h,
    candles4h,
    timeframe: '5m',
    source: 'live',
    liveFeedAvailable: true,
    config: cfg,
  });
  const byTime = new Map<number, number>();
  chartCandles.forEach((c, idx) => byTime.set(c.time, idx));
  for (const t of res.trades) {
    const sigIdx = byTime.get(t.signalBarTime)!;
    const entryBar = chartCandles[sigIdx + 1];
    assert.ok(entryBar, 'Next bar must exist for every closed historical trade');
    assert.equal(t.entryTime, entryBar.time);
    assert.equal(t.entryPrice, Math.round(entryBar.open * 100) / 100);
  }
});

test('Bollinger population stdev, Keltner 1.5x ATR, sqzRecentCnt=6 counter, and Module B Squeeze Breakout activation', () => {
  const seq = [2, 4, 4, 4, 5, 5, 7, 9];
  const bb = computeBollinger(seq, 8, 2.0);
  assert.equal(bb.mid[7], 5);
  assert.equal(bb.upper[7], 9);
  assert.equal(bb.lower[7], 1);

  const kc = computeKeltner(
    [{time: 0, open: 100, high: 102, low: 98, close: 100, volume: 1}],
    [100],
    [4],
    1.5
  );
  assert.equal(kc.upper[0], 106);
  assert.equal(kc.lower[0], 94);

  const bbMock = {
    upper: [104, 108, 108, 108, 108, 108, 108, 108],
    lower: [96, 92, 92, 92, 92, 92, 92, 92],
  };
  const kcMock = {
    upper: [106, 106, 106, 106, 106, 106, 106, 106],
    lower: [94, 94, 94, 94, 94, 94, 94, 94],
  };
  const track = computeSqueezeReleaseTrack(bbMock, kcMock, 6);
  assert.deepEqual(track.isSqueezeNow, [true, false, false, false, false, false, false, false]);
  assert.deepEqual(track.sqzRecentCnt, [6, 5, 4, 3, 2, 1, 0, 0]);
  assert.deepEqual(track.squeezeReleased, [false, true, true, true, true, true, true, false]);

  const {chartCandles, candles1h, candles4h} = generateTestGoldFixtures(90);
  const res = runStrategyEngine({
    chartCandles,
    candles1h,
    candles4h,
    timeframe: '5m',
    source: 'live',
    liveFeedAvailable: true,
    config: getPresetConfig('balanced'),
  });
  const squeezeTrades = res.trades.filter((t) => t.engine === 'Volatility Squeeze');
  assert.ok(squeezeTrades.length > 0, `Expected >0 Module B Volatility Squeeze setups, got ${squeezeTrades.length}`);
});

test('H1 HTF pointer strictly uses last fully closed H1 bar ([1] and [2]) with zero intrabar leakage', () => {
  const baseTime = Date.UTC(2026, 10, 10, 0, 0, 0) / 1000;
  const h1Bars = Array.from({length: 61}, (_, idx) => {
    const t = baseTime + idx * 3600;
    const isFormingCrashBar = idx === 60;
    const price = isFormingCrashBar ? 3200 : 3600 + idx * 2;
    return {time: t, open: price - 1, high: price + 2, low: price - 2, close: price, volume: 100};
  });
  const lastHourStart = h1Bars[60].time;
  const chart5m = Array.from({length: 72}, (_, idx) => {
    const t = lastHourStart - (71 - idx) * 300 + 3300;
    const price = 3720;
    return {time: t, open: price, high: price + 1, low: price - 1, close: price, volume: 10};
  });

  const result = runStrategyEngine({
    chartCandles: chart5m,
    candles1h: h1Bars,
    candles4h: [],
    timeframe: '5m',
    source: 'live',
    liveFeedAvailable: true,
    config: getPresetConfig('balanced'),
  });

  assert.equal(result.regime.h1Close, h1Bars[59].close);
  assert.equal(result.regime.h1Trend, 'BULL');
});

test('advanceClosedHtfPointer enforces h1.time + 3600 <= barTime across 5m & 15m bars and runStrategyEngine handles unsorted native 1h + resamples 4h from native 1h', () => {
  const baseTime = Date.UTC(2026, 10, 10, 0, 0, 0) / 1000;
  // Build 260 native 1h bars (enough for >60 4h bars when resampled from native 1h!)
  const h1Bars = Array.from({length: 260}, (_, idx) => {
    const t = baseTime + idx * 3600;
    const price = 3500 + idx * 1.2;
    return {time: t, open: price - 0.5, high: price + 2.0, low: price - 2.0, close: price, volume: 100};
  });

  // Bar at 10:55 UTC (open time) must NOT see the 10:00 H1 bar (closes at 11:00 UTC)
  const h1At10 = h1Bars[10]; // 10:00 UTC
  assert.equal(advanceClosedHtfPointer(h1Bars, -1, h1At10.time + 3300, 3600), 9); // 5m 10:55 -> prev1 = 09:00
  assert.equal(advanceClosedHtfPointer(h1Bars, -1, h1At10.time + 2700, 3600), 9); // 15m 10:45 -> prev1 = 09:00
  // Bar at 11:00 UTC (open time) DOES see the 10:00 H1 bar (10:00 + 3600 <= 11:00)
  assert.equal(advanceClosedHtfPointer(h1Bars, -1, h1At10.time + 3600, 3600), 10);

  // Reverse (descending) + duplicate native 1h input should normalize cleanly to ascending
  const unsortedH1 = [...h1Bars].reverse();
  unsortedH1.push(h1Bars[259]);
  const normalized = prepareSortedAscendingCandles(unsortedH1);
  assert.equal(normalized.length, 260);
  assert.equal(normalized[0].time, h1Bars[0].time);
  assert.equal(normalized[259].time, h1Bars[259].time);

  // Short 15m chart (only 70 bars = 17.5 hours) paired with 260 native 1h bars and NO candles4h supplied:
  // 4h must be derived from native 1h (giving >= 60 4h bars) so h4Trend is BULL, not NEUTRAL!
  const lastH1Time = h1Bars[259].time;
  const chart15m = Array.from({length: 70}, (_, idx) => {
    const t = lastH1Time - (69 - idx) * 900 + 3600; // final bar opens right at lastH1Time + 3600
    const price = 3810;
    return {time: t, open: price, high: price + 1, low: price - 1, close: price, volume: 10};
  });

  const res = runStrategyEngine({
    chartCandles: chart15m,
    candles1h: unsortedH1,
    timeframe: '15m',
    source: 'live',
    liveFeedAvailable: true,
    config: getPresetConfig('sniper'), // requires H4
  });

  assert.equal(res.regime.h1Close, h1Bars[259].close);
  assert.equal(res.regime.h1Trend, 'BULL');
  assert.equal(res.regime.h4Trend, 'BULL');
});

test('Balanced Step 1 preset runs full non-repainting backtest with consolidated setups and monotonic spread stress', () => {
  const {chartCandles, candles1h, candles4h} = generateTestGoldFixtures(90);

  const run1x = runStrategyEngine({
    chartCandles,
    candles1h,
    candles4h,
    timeframe: '5m',
    source: 'live',
    liveFeedAvailable: true,
    config: getPresetConfig('balanced', {spreadTier: 1}),
  });
  const run2x = runStrategyEngine({
    chartCandles,
    candles1h,
    candles4h,
    timeframe: '5m',
    source: 'live',
    liveFeedAvailable: true,
    config: getPresetConfig('balanced', {spreadTier: 2}),
  });
  const run3x = runStrategyEngine({
    chartCandles,
    candles1h,
    candles4h,
    timeframe: '5m',
    source: 'live',
    liveFeedAvailable: true,
    config: getPresetConfig('balanced', {spreadTier: 3}),
  });

  assert.ok(run1x.trades.length >= 25, `Expected >= 25 setups on Balanced Step 1, got ${run1x.trades.length}`);
  assert.equal(run1x.metrics.totalSetups, run1x.trades.length);
  assert.equal(run1x.metrics.callSetups + run1x.metrics.putSetups, run1x.metrics.totalSetups);

  for (const t of run1x.trades) {
    assert.ok(t.entryTime > t.signalBarTime, 'Entry time must be strictly after signal bar close');
    assert.ok(t.riskDollars >= 6.0 && t.riskDollars <= 32.0, `SL distance out of clamp: ${t.riskDollars}`);
  }

  assert.ok(run1x.metrics.netClosedPnlUsd > run2x.metrics.netClosedPnlUsd);
  assert.ok(run2x.metrics.netClosedPnlUsd > run3x.metrics.netClosedPnlUsd);
});

test('Sniper and Ultra-WR presets apply H4 macro confluence and tighter brackets', () => {
  const {chartCandles, candles1h, candles4h} = generateTestGoldFixtures(90);
  const balanced = runStrategyEngine({
    chartCandles,
    candles1h,
    candles4h,
    timeframe: '5m',
    source: 'live',
    liveFeedAvailable: true,
    config: getPresetConfig('balanced'),
  });
  const sniper = runStrategyEngine({
    chartCandles,
    candles1h,
    candles4h,
    timeframe: '5m',
    source: 'live',
    liveFeedAvailable: true,
    config: getPresetConfig('sniper'),
  });
  const ultra = runStrategyEngine({
    chartCandles,
    candles1h,
    candles4h,
    timeframe: '5m',
    source: 'live',
    liveFeedAvailable: true,
    config: getPresetConfig('ultra'),
  });

  assert.ok(sniper.trades.length <= balanced.trades.length);
  assert.ok(ultra.trades.length <= sniper.trades.length);
  for (const t of sniper.trades) assert.equal(t.engine, 'EMA/VWAP Pullback');
  for (const t of ultra.trades) assert.equal(t.engine, 'EMA/VWAP Pullback');
});

test('Telegram HTML alert formatting matches exact institutional ticket specification', () => {
  const html = formatTelegramSignalHtml(
    {
      id: 'SIG-1',
      signalBarTime: 1700000000,
      entryBarTime: 1700000300,
      direction: 'CALL',
      engine: 'EMA/VWAP Pullback',
      session: 'NY AM',
      presetShortLabel: 'BALANCED',
      entryPrice: 3732.4,
      stopLoss: 3718.2,
      riskDollars: 14.2,
      tp1Price: 3750.15,
      tp1Pct: 0.6,
      tp1R: 1.25,
      bePlusPrice: 3733.82,
      tp2Price: 3764.35,
      tp2Pct: 0.4,
      tp2R: 2.25,
      blendedRR: 1.65,
      qtyOz: 7.04,
      riskUsd: 100,
      status: 'OPEN',
    },
    '5m'
  );

  assert.ok(html.includes('🟢 <b>BUY (CALL) | XAU/USD (5m) — BALANCED</b>'));
  assert.ok(html.includes('• <b>Entry (Market Open):</b> 3732.40'));
  assert.ok(html.includes('• <b>Stop Loss:</b> 3718.20 (-$14.20)'));
  assert.ok(html.includes('• <b>Target 1 (60%):</b> 3750.15 (1:1.25 → Move SL to BE+ 3733.82)'));
  assert.ok(html.includes('• <b>Target 2 (40%):</b> 3764.35 (1:2.25)'));
  assert.ok(html.includes('• <b>Engine:</b> EMA/VWAP Pullback | <b>Session:</b> NY AM'));
  assert.ok(html.includes('• <b>Time (IST):</b> ') && html.endsWith('IST'));
});

test('runStrategyEngine never shades London/NY sessions or fires signals on Saturday or Sunday weekends', () => {
  // Build continuous 5m bars spanning Friday Dec 4 -> Monday Dec 7, 2026 INCLUDING Saturday & Sunday London/NY hours
  const startMs = Date.UTC(2026, 11, 4, 12, 0, 0); // Fri 07:00 EST
  const endMs = Date.UTC(2026, 11, 7, 15, 0, 0); // Mon 10:00 EST
  const bars: Candle[] = [];
  let px = 3700;
  for (let ms = startMs; ms <= endMs; ms += 300_000) {
    px += 0.25;
    bars.push({
      time: Math.floor(ms / 1000),
      open: Number(px.toFixed(2)),
      high: Number((px + 1.2).toFixed(2)),
      low: Number((px - 0.6).toFixed(2)),
      close: Number((px + 0.8).toFixed(2)),
      volume: 0,
    });
  }

  // Verify weekend bars during 07:00-12:00 London and 08:00-13:30 NY are strictly OFF-SESSION
  const res = runStrategyEngine({
    chartCandles: bars,
    candles1h: resampleCandles(bars, 60),
    candles4h: resampleCandles(bars, 240),
    timeframe: '5m',
    source: 'live',
    liveFeedAvailable: true,
    config: getPresetConfig('balanced'),
  });

  let checkedWeekendBars = 0;
  let checkedWeekdayActiveBars = 0;
  for (const pt of res.sessionTrack) {
    const ny = getLocalMinutesAndDay('America/New_York', pt.time);
    const ldn = getLocalMinutesAndDay('Europe/London', pt.time);
    const isSatOrSunNy = ny.weekday === 0 || ny.weekday === 6;
    const isSatOrSunLdn = ldn.weekday === 0 || ldn.weekday === 6;

    if (isSatOrSunNy && isSatOrSunLdn) {
      checkedWeekendBars++;
      assert.equal(
        pt.session,
        'OFF-SESSION',
        `Weekend bar ${new Date(pt.time * 1000).toISOString()} must NEVER be shaded as ${pt.session}`
      );
    } else if (pt.session !== 'OFF-SESSION') {
      checkedWeekdayActiveBars++;
    }
  }

  assert.ok(checkedWeekendBars > 400, `Expected >400 weekend bars checked, got ${checkedWeekendBars}`);
  assert.ok(checkedWeekdayActiveBars > 50, `Expected weekday London/NY sessions to still shade properly`);

  // Ensure ZERO signals ever fired on Saturday/Sunday
  for (const sig of res.signals) {
    const ny = getLocalMinutesAndDay('America/New_York', sig.signalBarTime);
    const ldn = getLocalMinutesAndDay('Europe/London', sig.signalBarTime);
    if (sig.session === 'NY AM') {
      assert.ok(ny.weekday >= 1 && ny.weekday <= 5, 'NY AM signal must only fire Mon-Fri');
    } else if (sig.session === 'LONDON') {
      assert.ok(ldn.weekday >= 1 && ldn.weekday <= 5, 'LONDON signal must only fire Mon-Fri');
    }
  }
});

