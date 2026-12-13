import type {
  AcceptanceGateStatus,
  AnalysisResponse,
  AuditMetrics,
  Candle,
  ClosedTrade,
  DataSource,
  EntryEngine,
  EquityPoint,
  IndicatorPoint,
  MarketRegime,
  PresetId,
  RegimeSnapshot,
  SessionName,
  SessionShadePoint,
  SignalCard,
  StrategyConfig,
  Timeframe,
  TradeDirection,
  VwapWeighting,
} from '../shared/types.ts';
import {resampleCandles} from './candleUtils.ts';

export function getPresetConfig(preset: PresetId, overrides?: Partial<StrategyConfig>): StrategyConfig {
  const base: StrategyConfig = {
    preset: 'balanced',
    presetName: 'Balanced Institutional (Step 1)',
    presetShortLabel: 'BALANCED',
    requireH4: false,
    enableModuleA: true,
    enableModuleB: true,
    minAdx: 18.0,
    maxEma20StretchAtr: 1.5,
    rsiBullMax: 70,
    rsiBearMin: 30,
    minCloseConviction: 0.6,
    minReclaimBodyRatio: 0.42,
    minVolActivity: 0.7,
    maxSpikeAtr: 3.5,
    slSwingBufferAtr: 0.35,
    slMinAtrMult: 1.8,
    slMinDollars: 6.0,
    slMaxDollars: 32.0,
    tp1Pct: 0.6,
    tp1R: 1.25,
    tp2Pct: 0.4,
    tp2R: 2.25,
    bePlusR: 0.1,
    bePlusMinDollars: 0.7,
    bePlusMaxTp1Fraction: 0.6,
    londonStart: '07:00',
    londonEnd: '12:00',
    nyStart: '08:00',
    nyEnd: '13:30',
    autoFlatNy: '16:45',
    maxLondonSignals: 2,
    maxNySignals: 2,
    maxDailySignals: 2,
    dailyLossBreakerR: -2.0,
    cooldownBars5m: 6,
    cooldownBars15m: 3,
    startingCapital: 10000,
    riskPct: 1.0,
    leverageCap: 20,
    buyingPowerClamp: 0.85,
    spreadTier: 1,
    vwapWeighting: 'range_proxy',
  };

  if (preset === 'sniper') {
    Object.assign(base, {
      preset: 'sniper',
      presetName: 'High-Accuracy Sniper',
      presetShortLabel: 'SNIPER',
      requireH4: true,
      enableModuleA: true,
      enableModuleB: false,
      minAdx: 20.0,
      maxEma20StretchAtr: 1.25,
      rsiBullMax: 68,
      rsiBearMin: 32,
      minCloseConviction: 0.65,
      slSwingBufferAtr: 0.45,
      slMinAtrMult: 2.0,
      slMinDollars: 8.0,
      slMaxDollars: 36.0,
      tp1Pct: 0.65,
      tp1R: 0.65,
      tp2Pct: 0.35,
      tp2R: 1.75,
      bePlusR: 0.08,
      bePlusMinDollars: 0.7,
    });
  } else if (preset === 'ultra') {
    Object.assign(base, {
      preset: 'ultra',
      presetName: 'Ultra-High WR Lock',
      presetShortLabel: 'ULTRA-WR',
      requireH4: true,
      enableModuleA: true,
      enableModuleB: false,
      minAdx: 21.0,
      maxEma20StretchAtr: 1.1,
      rsiBullMax: 66,
      rsiBearMin: 34,
      minCloseConviction: 0.68,
      slSwingBufferAtr: 0.55,
      slMinAtrMult: 2.25,
      slMinDollars: 8.0,
      slMaxDollars: 40.0,
      tp1Pct: 0.75,
      tp1R: 0.38,
      tp2Pct: 0.25,
      tp2R: 1.2,
      bePlusR: 0.08,
      bePlusMinDollars: 0.7,
    });
  }

  if (!overrides) return base;

  const merged: StrategyConfig = {
    ...base,
    ...overrides,
    preset: base.preset,
    presetName: base.presetName,
    presetShortLabel: base.presetShortLabel,
  };

  // Clamp numeric overrides safely
  merged.minAdx = clamp(Number(merged.minAdx) || base.minAdx, 5, 60);
  merged.maxEma20StretchAtr = clamp(Number(merged.maxEma20StretchAtr) || base.maxEma20StretchAtr, 0.25, 5.0);
  merged.rsiBullMax = clamp(Number(merged.rsiBullMax) || base.rsiBullMax, 50, 95);
  merged.rsiBearMin = clamp(Number(merged.rsiBearMin) || base.rsiBearMin, 5, 50);
  merged.minCloseConviction = clamp(Number(merged.minCloseConviction) || base.minCloseConviction, 0.2, 0.95);
  merged.minReclaimBodyRatio = clamp(Number(merged.minReclaimBodyRatio) || base.minReclaimBodyRatio, 0.1, 0.9);
  merged.minVolActivity = clamp(Number(merged.minVolActivity) || base.minVolActivity, 0.1, 3.0);
  merged.maxSpikeAtr = clamp(Number(merged.maxSpikeAtr) || base.maxSpikeAtr, 1.5, 10.0);
  merged.slMinDollars = clamp(Number(merged.slMinDollars) || base.slMinDollars, 2, 50);
  merged.slMaxDollars = clamp(Number(merged.slMaxDollars) || base.slMaxDollars, merged.slMinDollars + 2, 100);
  merged.maxLondonSignals = clamp(Math.round(Number(merged.maxLondonSignals) || base.maxLondonSignals), 1, 10);
  merged.maxNySignals = clamp(Math.round(Number(merged.maxNySignals) || base.maxNySignals), 1, 10);
  merged.maxDailySignals = clamp(Math.round(Number(merged.maxDailySignals) || base.maxDailySignals), 1, 12);
  merged.dailyLossBreakerR = clamp(Number(merged.dailyLossBreakerR) || base.dailyLossBreakerR, -10, -0.5);
  merged.cooldownBars5m = clamp(Math.round(Number(merged.cooldownBars5m) || base.cooldownBars5m), 0, 50);
  merged.cooldownBars15m = clamp(Math.round(Number(merged.cooldownBars15m) || base.cooldownBars15m), 0, 50);
  merged.startingCapital = clamp(Number(merged.startingCapital) || base.startingCapital, 500, 10000000);
  merged.riskPct = clamp(Number(merged.riskPct) || base.riskPct, 0.1, 5.0);
  merged.spreadTier = merged.spreadTier === 2 ? 2 : merged.spreadTier === 3 ? 3 : 1;
  merged.vwapWeighting = merged.vwapWeighting === 'equal' ? 'equal' : 'range_proxy';

  return merged;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function parseHmToMinutes(hm: string, fallbackMinutes: number): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hm.trim());
  if (!m) return fallbackMinutes;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return fallbackMinutes;
  return h * 60 + min;
}

/**
 * Fast cached timezone offset helper for America/New_York and Europe/London.
 * Evaluates Intl.DateTimeFormat at most once per 6-hour UTC bucket so 20k bars run in ~5ms.
 */
const tzOffsetCache = new Map<string, number>();
const tzFormatters = new Map<string, Intl.DateTimeFormat>();

function getTzFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = tzFormatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    tzFormatters.set(timeZone, fmt);
  }
  return fmt;
}

function getTzOffsetMinutes(timeZone: string, unixSec: number): number {
  const bucket = Math.floor(unixSec / 3600); // hourly granularity handles DST transitions cleanly
  const key = `${timeZone}:${bucket}`;
  const cached = tzOffsetCache.get(key);
  if (cached !== undefined) return cached;

  const date = new Date(bucket * 3600 * 1000);
  const parts = getTzFormatter(timeZone).formatToParts(date);
  let yr = 0;
  let mo = 0;
  let da = 0;
  let hr = 0;
  let mi = 0;
  for (const p of parts) {
    if (p.type === 'year') yr = Number(p.value);
    else if (p.type === 'month') mo = Number(p.value);
    else if (p.type === 'day') da = Number(p.value);
    else if (p.type === 'hour') hr = Number(p.value) % 24;
    else if (p.type === 'minute') mi = Number(p.value);
  }
  const asUtcMs = Date.UTC(yr, mo - 1, da, hr, mi, 0);
  const offsetMin = Math.round((asUtcMs - date.getTime()) / 60000);
  tzOffsetCache.set(key, offsetMin);
  return offsetMin;
}

export function getLocalMinutesAndDay(
  timeZone: string,
  unixSec: number
): {minutesOfDay: number; dayKey: string; monthKey: string; weekday: number} {
  const offsetMin = getTzOffsetMinutes(timeZone, unixSec);
  const localMs = (unixSec + offsetMin * 60) * 1000;
  const d = new Date(localMs);
  const yr = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const da = String(d.getUTCDate()).padStart(2, '0');
  const minutesOfDay = d.getUTCHours() * 60 + d.getUTCMinutes();
  const weekday = d.getUTCDay(); // 0 = Sun, 1 = Mon, ..., 5 = Fri, 6 = Sat
  return {
    minutesOfDay,
    dayKey: `${yr}-${mo}-${da}`,
    monthKey: `${yr}-${mo}`,
    weekday,
  };
}

/**
 * Gold FX daily trading day key anchored strictly to 17:00 America/New_York rollover
 * (handles EST/EDT automatically via IANA America/New_York so Gold's 18:00 NY reopen
 * starts a clean daily Session VWAP matching TradingView `ta.vwap`).
 */
export function getGoldSessionDayKey(unixSec: number): string {
  const offsetMin = getTzOffsetMinutes('America/New_York', unixSec);
  // Shift forward by 7 hours so 17:00 America/New_York becomes 00:00 of the next trading day key
  const shiftedMs = (unixSec + offsetMin * 60 + 7 * 3600) * 1000;
  const d = new Date(shiftedMs);
  const yr = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const da = String(d.getUTCDate()).padStart(2, '0');
  return `${yr}-${mo}-${da}`;
}

// ---------- PURE CLOSED-BAR INDICATORS ----------

export function computeEMA(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  if (values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  out[period - 1] = sum / period;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    out[i] = values[i] * k + out[i - 1] * (1 - k);
  }
  return out;
}

export function computeSMA(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  let sum = 0;
  let validCount = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!Number.isNaN(v)) {
      sum += v;
      validCount++;
    }
    if (i >= period) {
      const old = values[i - period];
      if (!Number.isNaN(old)) {
        sum -= old;
        validCount--;
      }
    }
    if (i >= period - 1 && validCount === period) {
      out[i] = sum / period;
    }
  }
  return out;
}

/**
 * Exact TradingView Pine Script v6 Wilder's RMA (`ta.rma(source, length)`):
 * Seeded with the first `period`-bar SMA of consecutive finite values, then updated via
 * `rma[i] = (rma[i - 1] * (period - 1) + values[i]) / period`.
 */
export function computeRMA(values: number[], period: number): number[] {
  const n = values.length;
  const out = new Array<number>(n).fill(NaN);
  if (period <= 0 || n < period) return out;

  let runCount = 0;
  let runSum = 0;
  let seeded = false;

  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) {
      if (!seeded) {
        runCount = 0;
        runSum = 0;
      } else {
        out[i] = out[i - 1];
      }
      continue;
    }

    if (!seeded) {
      runSum += v;
      runCount++;
      if (runCount === period) {
        out[i] = runSum / period;
        seeded = true;
      }
    } else {
      out[i] = (out[i - 1] * (period - 1) + v) / period;
    }
  }
  return out;
}

/**
 * Exact Pine Script v6 `ta.atr(period)` = `ta.rma(ta.tr(true), period)`.
 */
export function computeATR(candles: Candle[], period = 14): number[] {
  const n = candles.length;
  const tr = new Array<number>(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    const c = candles[i];
    if (i === 0) {
      tr[i] = c.high - c.low;
    } else {
      const prevClose = candles[i - 1].close;
      tr[i] = Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
    }
  }
  return computeRMA(tr, period);
}

/**
 * Exact Pine Script v6 `ta.dmi(period, period)` ADX using Wilder's RMA for TR, +DM, -DM, and DX.
 */
export function computeADX(candles: Candle[], period = 14): number[] {
  const n = candles.length;
  if (n < period * 2) return new Array<number>(n).fill(NaN);

  const tr = new Array<number>(n).fill(NaN);
  const plusDm = new Array<number>(n).fill(NaN);
  const minusDm = new Array<number>(n).fill(NaN);

  // Match Pine Script v6 `ta.dmi(period, period)` where `ta.tr`, `plusDM`, and `minusDM`
  // are all `na` on bar 0 and seed their Wilder RMAs synchronously across bars [1..period].
  for (let i = 1; i < n; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    tr[i] = Math.max(cur.high - cur.low, Math.abs(cur.high - prev.close), Math.abs(cur.low - prev.close));
    const upMove = cur.high - prev.high;
    const downMove = prev.low - cur.low;
    plusDm[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDm[i] = downMove > upMove && downMove > 0 ? downMove : 0;
  }

  const trRma = computeRMA(tr, period);
  const plusDmRma = computeRMA(plusDm, period);
  const minusDmRma = computeRMA(minusDm, period);

  const dx = new Array<number>(n).fill(NaN);
  for (let i = period; i < n; i++) {
    const trur = trRma[i];
    const pdm = plusDmRma[i];
    const mdm = minusDmRma[i];
    if (!Number.isFinite(trur) || !Number.isFinite(pdm) || !Number.isFinite(mdm)) continue;
    const pdi = trur > 0 ? (100 * pdm) / trur : 0;
    const mdi = trur > 0 ? (100 * mdm) / trur : 0;
    const denom = pdi + mdi;
    dx[i] = denom === 0 ? 0 : (100 * Math.abs(pdi - mdi)) / denom;
  }

  return computeRMA(dx, period);
}

/**
 * Exact Pine Script v6 `ta.rsi(close, period)` using Wilder's RMA on gains and losses.
 */
export function computeRSI(closes: number[], period = 14): number[] {
  const n = closes.length;
  const rsi = new Array<number>(n).fill(NaN);
  if (n <= period) return rsi;

  const gains = new Array<number>(n).fill(NaN);
  const losses = new Array<number>(n).fill(NaN);
  for (let i = 1; i < n; i++) {
    const diff = closes[i] - closes[i - 1];
    gains[i] = diff > 0 ? diff : 0;
    losses[i] = diff < 0 ? -diff : 0;
  }

  const avgGain = computeRMA(gains, period);
  const avgLoss = computeRMA(losses, period);

  for (let i = period; i < n; i++) {
    const g = avgGain[i];
    const l = avgLoss[i];
    if (!Number.isFinite(g) || !Number.isFinite(l)) continue;
    if (l === 0) rsi[i] = 100;
    else if (g === 0) rsi[i] = 0;
    else rsi[i] = 100 - 100 / (1 + g / l);
  }
  return rsi;
}

/**
 * Session-Anchored VWAP resetting strictly at the 17:00 America/New_York FX daily rollover.
 * - `range_proxy` (default): uses real API volume when `volume > 0`, otherwise weights each bar
 *   by activity range `Math.max(high - low, 0.10)` to approximate OANDA tick-volume pull.
 * - `equal`: weights every bar equally (`weight = 1`).
 */
export function computeSessionVWAP(
  candles: Candle[],
  weighting: VwapWeighting = 'range_proxy'
): number[] {
  const vwap = new Array<number>(candles.length).fill(NaN);
  let lastSessionKey = '';
  let cumPV = 0;
  let cumWeight = 0;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const key = getGoldSessionDayKey(c.time);
    if (key !== lastSessionKey) {
      lastSessionKey = key;
      cumPV = 0;
      cumWeight = 0;
    }
    const hlc3 = (c.high + c.low + c.close) / 3;
    const rawVol = Number(c.volume);
    let weight: number;
    if (weighting === 'equal') {
      weight = 1;
    } else if (Number.isFinite(rawVol) && rawVol > 0) {
      weight = rawVol;
    } else {
      weight = Math.max(c.high - c.low, 0.10);
    }
    cumPV += hlc3 * weight;
    cumWeight += weight;
    vwap[i] = cumPV / cumWeight;
  }
  return vwap;
}

export function computeBollinger(
  closes: number[],
  period = 20,
  mult = 2.0
): {upper: number[]; lower: number[]; mid: number[]} {
  const n = closes.length;
  const mid = computeSMA(closes, period);
  const upper = new Array<number>(n).fill(NaN);
  const lower = new Array<number>(n).fill(NaN);

  for (let i = period - 1; i < n; i++) {
    const m = mid[i];
    let varSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = closes[j] - m;
      varSum += d * d;
    }
    const sd = Math.sqrt(varSum / period);
    upper[i] = m + mult * sd;
    lower[i] = m - mult * sd;
  }
  return {upper, lower, mid};
}

export function computeKeltner(
  candles: Candle[],
  ema20: number[],
  atr: number[],
  mult = 1.5
): {upper: number[]; lower: number[]} {
  const n = candles.length;
  const upper = new Array<number>(n).fill(NaN);
  const lower = new Array<number>(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (!Number.isNaN(ema20[i]) && !Number.isNaN(atr[i])) {
      upper[i] = ema20[i] + mult * atr[i];
      lower[i] = ema20[i] - mult * atr[i];
    }
  }
  return {upper, lower};
}

/**
 * Tracks TradingView Pine v6 Volatility Squeeze state:
 * - Sets `sqzRecentCnt = lookback` (default 6) whenever `bbUp < kcUp && bbDn > kcDn`.
 * - Decrements `sqzRecentCnt` on subsequent non-squeeze bars.
 * - Flags `squeezeReleased` when `sqzRecentCnt > 0 && !isSqueezeNow`.
 */
export function computeSqueezeReleaseTrack(
  bb: {upper: number[]; lower: number[]},
  kc: {upper: number[]; lower: number[]},
  lookback = 6
): {isSqueezeNow: boolean[]; squeezeReleased: boolean[]; sqzRecentCnt: number[]} {
  const n = bb.upper.length;
  const isSqueezeNow = new Array<boolean>(n).fill(false);
  const squeezeReleased = new Array<boolean>(n).fill(false);
  const sqzRecentCnt = new Array<number>(n).fill(0);

  let cnt = 0;
  for (let i = 0; i < n; i++) {
    const valid =
      !Number.isNaN(bb.upper[i]) &&
      !Number.isNaN(bb.lower[i]) &&
      !Number.isNaN(kc.upper[i]) &&
      !Number.isNaN(kc.lower[i]);
    const sqzNow = valid && bb.upper[i] < kc.upper[i] && bb.lower[i] > kc.lower[i];
    isSqueezeNow[i] = sqzNow;
    squeezeReleased[i] = valid && cnt > 0 && !sqzNow;

    if (sqzNow) {
      cnt = lookback;
    } else if (cnt > 0) {
      cnt--;
    }
    sqzRecentCnt[i] = cnt;
  }

  return {isSqueezeNow, squeezeReleased, sqzRecentCnt};
}

export function computeRollingHighLow(
  candles: Candle[],
  period: number
): {highs: number[]; lows: number[]} {
  const n = candles.length;
  const highs = new Array<number>(n).fill(NaN);
  const lows = new Array<number>(n).fill(NaN);
  for (let i = period - 1; i < n; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (candles[j].high > hi) hi = candles[j].high;
      if (candles[j].low < lo) lo = candles[j].low;
    }
    highs[i] = hi;
    lows[i] = lo;
  }
  return {highs, lows};
}

/**
 * Ensures a candle series is strictly sorted ascending by `time` with duplicate timestamps deduplicated.
 * Fast-paths already-sorted arrays without unnecessary copying.
 */
export function prepareSortedAscendingCandles(candles: Candle[]): Candle[] {
  if (candles.length <= 1) return candles;
  let alreadyStrict = true;
  for (let i = 1; i < candles.length; i++) {
    if (candles[i].time <= candles[i - 1].time) {
      alreadyStrict = false;
      break;
    }
  }
  if (alreadyStrict) return candles;

  const byTime = new Map<number, Candle>();
  for (const c of candles) {
    if (Number.isFinite(c.time)) {
      byTime.set(c.time, c);
    }
  }
  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

/**
 * Advances a monotonic pointer to the LAST FULLY CLOSED higher-timeframe candle whose close time
 * is `<= barTime` (`htfCandle.time + htfPeriodSec <= barTime`), matching TradingView's non-repainting
 * `request.security(..., "60", expr[1], lookahead=barmerge.lookahead_off)` with zero intrabar leakage.
 */
export function advanceClosedHtfPointer(
  htfCandles: Candle[],
  currentPtr: number,
  barTime: number,
  htfPeriodSec: number
): number {
  let ptr = currentPtr;
  while (ptr + 1 < htfCandles.length && htfCandles[ptr + 1].time + htfPeriodSec <= barTime) {
    ptr++;
  }
  return ptr;
}

interface HtfMetrics {
  candles: Candle[];
  ema20: number[];
  ema50: number[];
  adx14: number[];
}

function buildHtfMetrics(rawCandles: Candle[]): HtfMetrics {
  const candles = prepareSortedAscendingCandles(rawCandles);
  const closes = candles.map((c) => c.close);
  return {
    candles,
    ema20: computeEMA(closes, 20),
    ema50: computeEMA(closes, 50),
    adx14: computeADX(candles, 14),
  };
}

interface OpenPosition {
  signal: SignalCard;
  direction: TradeDirection;
  entryTime: number;
  entryPrice: number;
  stopLoss: number;
  activeStop: number;
  tp1Price: number;
  tp2Price: number;
  bePlusPrice: number;
  riskDollars: number;
  qtyOz: number;
  qtyTp1: number;
  qtyTp2: number;
  riskUsd: number;
  tp1Hit: boolean;
  tp1RealizedGrossUsd: number;
  monthKey: string;
}

export interface EngineInput {
  chartCandles: Candle[];
  candles1h?: Candle[];
  candles4h?: Candle[];
  timeframe: Timeframe;
  source: DataSource;
  liveFeedAvailable: boolean;
  config: StrategyConfig;
}

/**
 * Exact non-repainting closed-bar XAU-INST-FLOW v8.0 engine.
 */
export function runStrategyEngine(input: EngineInput): AnalysisResponse {
  const {timeframe, source, liveFeedAvailable, config} = input;
  const chartCandles = prepareSortedAscendingCandles(input.chartCandles);
  const tfSec = timeframe === '15m' ? 900 : 300;
  // Prefer native sorted ascending 1h array; fall back cleanly to resampled 1h only if absent
  const candles1h =
    input.candles1h && input.candles1h.length > 0
      ? prepareSortedAscendingCandles(input.candles1h)
      : resampleCandles(chartCandles, 60);
  // Derive 4h directly from the native 1h array at zero extra API cost when not explicitly supplied
  const candles4h =
    input.candles4h && input.candles4h.length > 0
      ? prepareSortedAscendingCandles(input.candles4h)
      : resampleCandles(candles1h, 240);

  const n = chartCandles.length;
  const closes = chartCandles.map((c) => c.close);
  const ema20 = computeEMA(closes, 20);
  const ema50 = computeEMA(closes, 50);
  const atr14 = computeATR(chartCandles, 14);
  const atr20Sma = computeSMA(atr14, 20);
  const adx14 = computeADX(chartCandles, 14);
  const rsi14 = computeRSI(closes, 14);
  const vwap = computeSessionVWAP(chartCandles, config.vwapWeighting);
  const bb = computeBollinger(closes, 20, 2.0);
  const kc = computeKeltner(chartCandles, ema20, atr14, 1.5);
  const donchian10 = computeRollingHighLow(chartCandles, 10);
  const swing5 = computeRollingHighLow(chartCandles, 5);

  const h1 = buildHtfMetrics(candles1h);
  const h4 = buildHtfMetrics(candles4h);

  const londonStartMin = parseHmToMinutes(config.londonStart, 7 * 60);
  const londonEndMin = parseHmToMinutes(config.londonEnd, 12 * 60);
  const nyStartMin = parseHmToMinutes(config.nyStart, 8 * 60);
  const nyEndMin = parseHmToMinutes(config.nyEnd, 13 * 60 + 30);
  const autoFlatNyMin = parseHmToMinutes(config.autoFlatNy, 16 * 60 + 45);
  const cooldownBars = timeframe === '15m' ? config.cooldownBars15m : config.cooldownBars5m;
  const frictionPerOz = 0.5 * config.spreadTier;

  // Squeeze tracking via exact Pine sqzRecentCnt counter (BB(20, 2.0) strictly inside KC(20, 1.5))
  const squeezeTrack = computeSqueezeReleaseTrack(bb, kc, 6);

  let h1Ptr = -1;
  let h4Ptr = -1;

  let currentEquity = config.startingCapital;
  let peakEquity = config.startingCapital;
  let maxDrawdownUsd = 0;
  let maxDrawdownPct = 0;

  let openPos: OpenPosition | null = null;
  let lastExitBarIdx = -9999;

  // Daily counters (keyed by NY date)
  let currentNyDay = '';
  let londonCount = 0;
  let nyCount = 0;
  let dailyCount = 0;
  let dailyRealizedR = 0;

  const signals: SignalCard[] = [];
  const trades: ClosedTrade[] = [];
  const equityCurve: EquityPoint[] = [];
  const sessionTrack: SessionShadePoint[] = [];

  // Pending signal generated on close of bar i-1, executed at open of bar i
  let pendingEntry: {
    signalBarIdx: number;
    direction: TradeDirection;
    engine: EntryEngine;
    session: Exclude<SessionName, 'OFF-SESSION'>;
    swingLow5: number;
    swingHigh5: number;
    atr: number;
  } | null = null;

  let lastH1Trend: 'BULL' | 'BEAR' | 'NEUTRAL' = 'NEUTRAL';
  let lastH4Trend: 'BULL' | 'BEAR' | 'NEUTRAL' = 'NEUTRAL';
  let lastSession: SessionName = 'OFF-SESSION';

  const closePosition = (
    pos: OpenPosition,
    exitBarIdx: number,
    exitPrice: number,
    exitReason: ClosedTrade['exitReason']
  ) => {
    const dir = pos.direction === 'CALL' ? 1 : -1;
    const remainingQty = pos.tp1Hit ? pos.qtyTp2 : pos.qtyOz;
    const leg2Gross = dir * (exitPrice - pos.entryPrice) * remainingQty;
    const grossPnlUsd = pos.tp1RealizedGrossUsd + leg2Gross;
    const frictionUsd = pos.qtyOz * frictionPerOz;
    const netPnlUsd = grossPnlUsd - frictionUsd;
    const realizedR = pos.riskUsd > 0 ? netPnlUsd / pos.riskUsd : 0;

    currentEquity += netPnlUsd;
    if (currentEquity > peakEquity) peakEquity = currentEquity;
    const ddUsd = peakEquity - currentEquity;
    const ddPct = peakEquity > 0 ? (ddUsd / peakEquity) * 100 : 0;
    if (ddUsd > maxDrawdownUsd) maxDrawdownUsd = ddUsd;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;

    dailyRealizedR += realizedR;
    lastExitBarIdx = exitBarIdx;

    pos.signal.status = 'CLOSED';
    pos.signal.exitReason = exitReason;
    pos.signal.netPnlUsd = round2(netPnlUsd);
    pos.signal.realizedR = round2(realizedR);

    trades.push({
      id: pos.signal.id,
      signalBarTime: pos.signal.signalBarTime,
      entryTime: pos.entryTime,
      exitTime: chartCandles[exitBarIdx].time,
      direction: pos.direction,
      engine: pos.signal.engine,
      session: pos.signal.session,
      entryPrice: pos.entryPrice,
      stopLoss: pos.stopLoss,
      tp1Price: pos.tp1Price,
      tp2Price: pos.tp2Price,
      bePlusPrice: pos.bePlusPrice,
      exitPrice: round2(exitPrice),
      riskDollars: pos.riskDollars,
      qtyOz: round3(pos.qtyOz),
      riskUsd: round2(pos.riskUsd),
      tp1Hit: pos.tp1Hit,
      exitReason,
      grossPnlUsd: round2(grossPnlUsd),
      frictionUsd: round2(frictionUsd),
      netPnlUsd: round2(netPnlUsd),
      realizedR: round2(realizedR),
      equityAfter: round2(currentEquity),
      monthKey: pos.monthKey,
    });

    equityCurve.push({
      time: chartCandles[exitBarIdx].time,
      equity: round2(currentEquity),
      peakEquity: round2(peakEquity),
      drawdownUsd: round2(ddUsd),
      drawdownPct: round2(ddPct),
    });

    openPos = null;
  };

  const buildBracketFromPrice = (
    signalBarTime: number,
    entryBarTime: number,
    entryPrice: number,
    direction: TradeDirection,
    engine: EntryEngine,
    session: Exclude<SessionName, 'OFF-SESSION'>,
    swingLow5: number,
    swingHigh5: number,
    atr: number
  ): {signal: SignalCard; qtyTp1: number; qtyTp2: number} => {
    const dir = direction === 'CALL' ? 1 : -1;
    const swingDist =
      direction === 'CALL'
        ? entryPrice - (swingLow5 - config.slSwingBufferAtr * atr)
        : swingHigh5 + config.slSwingBufferAtr * atr - entryPrice;

    const rawRisk = Math.max(swingDist, config.slMinAtrMult * atr);
    const riskDollars = round2(clamp(rawRisk, config.slMinDollars, config.slMaxDollars));

    const stopLoss = round2(entryPrice - dir * riskDollars);
    const tp1Dist = config.tp1R * riskDollars;
    const tp2Dist = config.tp2R * riskDollars;
    const tp1Price = round2(entryPrice + dir * tp1Dist);
    const tp2Price = round2(entryPrice + dir * tp2Dist);

    const beOffset = Math.min(
      Math.max(config.bePlusR * riskDollars, config.bePlusMinDollars),
      config.bePlusMaxTp1Fraction * tp1Dist
    );
    const bePlusPrice = round2(entryPrice + dir * beOffset);

    const riskUsd = currentEquity * (config.riskPct / 100);
    const rawQtyOz = riskUsd / riskDollars;
    const maxQtyOz = (currentEquity * config.leverageCap * config.buyingPowerClamp) / entryPrice;
    const qtyOz = Math.max(0.01, Math.min(rawQtyOz, maxQtyOz));
    const actualRiskUsd = qtyOz * riskDollars;
    const qtyTp1 = qtyOz * config.tp1Pct;
    const qtyTp2 = qtyOz - qtyTp1;

    const blendedRR = round2(config.tp1Pct * config.tp1R + config.tp2Pct * config.tp2R);

    const signal: SignalCard = {
      id: `SIG-${signalBarTime}-${direction}`,
      signalBarTime,
      entryBarTime,
      direction,
      engine,
      session,
      presetShortLabel: config.presetShortLabel,
      entryPrice: round2(entryPrice),
      stopLoss,
      riskDollars,
      tp1Price,
      tp1Pct: config.tp1Pct,
      tp1R: config.tp1R,
      bePlusPrice,
      tp2Price,
      tp2Pct: config.tp2Pct,
      tp2R: config.tp2R,
      blendedRR,
      qtyOz: round3(qtyOz),
      riskUsd: round2(actualRiskUsd),
      status: 'OPEN',
    };

    return {signal, qtyTp1, qtyTp2};
  };

  if (n > 0) {
    equityCurve.push({
      time: chartCandles[0].time,
      equity: round2(config.startingCapital),
      peakEquity: round2(config.startingCapital),
      drawdownUsd: 0,
      drawdownPct: 0,
    });
  }

  for (let i = 0; i < n; i++) {
    const bar = chartCandles[i];

    // Advance strictly confirmed HTF pointers (exact Pine request.security lookahead_off [1]/[2] semantics:
    // HTF bar must have fully closed AT OR BEFORE bar.time -> zero intrabar leakage)
    h1Ptr = advanceClosedHtfPointer(h1.candles, h1Ptr, bar.time, 3600);
    h4Ptr = advanceClosedHtfPointer(h4.candles, h4Ptr, bar.time, 14400);

    const ny = getLocalMinutesAndDay('America/New_York', bar.time);
    const ldn = getLocalMinutesAndDay('Europe/London', bar.time);

    if (ny.dayKey !== currentNyDay) {
      currentNyDay = ny.dayKey;
      londonCount = 0;
      nyCount = 0;
      dailyCount = 0;
      dailyRealizedR = 0;
    }

    const isNyWeekday = ny.weekday >= 1 && ny.weekday <= 5;
    const isLdnWeekday = ldn.weekday >= 1 && ldn.weekday <= 5;
    const inNy = isNyWeekday && ny.minutesOfDay >= nyStartMin && ny.minutesOfDay < nyEndMin;
    const inLondon = isLdnWeekday && ldn.minutesOfDay >= londonStartMin && ldn.minutesOfDay < londonEndMin;
    // Prefer NY AM during overlap so NY session counters reflect NY morning institutional flow
    const activeSession: SessionName = inNy ? 'NY AM' : inLondon ? 'LONDON' : 'OFF-SESSION';
    lastSession = activeSession;

    sessionTrack.push({time: bar.time, session: activeSession});

    // 1. Execute pending signal at THIS bar's Market Open (true non-repainting next-open execution)
    if (pendingEntry && !openPos) {
      const pe = pendingEntry;
      pendingEntry = null;
      const built = buildBracketFromPrice(
        chartCandles[pe.signalBarIdx].time,
        bar.time,
        bar.open,
        pe.direction,
        pe.engine,
        pe.session,
        pe.swingLow5,
        pe.swingHigh5,
        pe.atr
      );
      signals.push(built.signal);
      openPos = {
        signal: built.signal,
        direction: pe.direction,
        entryTime: bar.time,
        entryPrice: built.signal.entryPrice,
        stopLoss: built.signal.stopLoss,
        activeStop: built.signal.stopLoss,
        tp1Price: built.signal.tp1Price,
        tp2Price: built.signal.tp2Price,
        bePlusPrice: built.signal.bePlusPrice,
        riskDollars: built.signal.riskDollars,
        qtyOz: built.signal.qtyOz,
        qtyTp1: built.qtyTp1,
        qtyTp2: built.qtyTp2,
        riskUsd: built.signal.riskUsd,
        tp1Hit: false,
        tp1RealizedGrossUsd: 0,
        monthKey: ny.monthKey,
      };
      dailyCount++;
      if (pe.session === 'LONDON') londonCount++;
      else nyCount++;
    }

    // 2. Manage open position on this bar (worst-case conservative intrabar fill order)
    if (openPos) {
      const pos = openPos;
      const isCall = pos.direction === 'CALL';

      if (!pos.tp1Hit) {
        const stopTriggered = isCall ? bar.low <= pos.activeStop : bar.high >= pos.activeStop;
        const tp1Triggered = isCall ? bar.high >= pos.tp1Price : bar.low <= pos.tp1Price;
        const tp2Triggered = isCall ? bar.high >= pos.tp2Price : bar.low <= pos.tp2Price;

        if (stopTriggered) {
          closePosition(pos, i, pos.activeStop, 'STOP LOSS');
        } else if (tp1Triggered) {
          pos.tp1Hit = true;
          const dir = isCall ? 1 : -1;
          pos.tp1RealizedGrossUsd = dir * (pos.tp1Price - pos.entryPrice) * pos.qtyTp1;
          pos.activeStop = pos.bePlusPrice;

          if (tp2Triggered) {
            closePosition(pos, i, pos.tp2Price, 'TP2 FULL');
          }
        }
      } else {
        // Runner leg after TP1 hit: activeStop is BE+
        const beTriggered = isCall ? bar.low <= pos.activeStop : bar.high >= pos.activeStop;
        const tp2Triggered = isCall ? bar.high >= pos.tp2Price : bar.low <= pos.tp2Price;

        if (beTriggered) {
          closePosition(pos, i, pos.activeStop, 'TP1 + BE+');
        } else if (tp2Triggered) {
          closePosition(pos, i, pos.tp2Price, 'TP2 FULL');
        }
      }

      // EOD Auto-Flat at 16:45 America/New_York (weekdays only — never on Sunday 18:00 NY reopen)
      if (openPos && isNyWeekday && ny.minutesOfDay >= autoFlatNyMin) {
        closePosition(openPos, i, bar.close, openPos.tp1Hit ? 'TP1 + EOD' : 'EOD FLAT');
      }
    }

    // 3. Evaluate closed-bar indicators and entry rules on bar `i`
    if (
      i < 55 ||
      h1Ptr < 51 ||
      Number.isNaN(ema20[i]) ||
      Number.isNaN(ema50[i]) ||
      Number.isNaN(atr14[i]) ||
      Number.isNaN(atr20Sma[i]) ||
      Number.isNaN(adx14[i]) ||
      Number.isNaN(rsi14[i]) ||
      Number.isNaN(vwap[i]) ||
      Number.isNaN(donchian10.highs[i - 1]) ||
      Number.isNaN(swing5.lows[i])
    ) {
      continue;
    }

    const h1Close = h1.candles[h1Ptr].close;
    const h1Ema20Now = h1.ema20[h1Ptr];
    const h1Ema20Prev = h1.ema20[h1Ptr - 1];
    const h1Ema50Now = h1.ema50[h1Ptr];
    const h1AdxNow = h1.adx14[h1Ptr];

    const h1Bull =
      !Number.isNaN(h1Ema20Now) &&
      !Number.isNaN(h1Ema50Now) &&
      !Number.isNaN(h1Ema20Prev) &&
      h1Close > h1Ema20Now &&
      h1Ema20Now > h1Ema50Now &&
      h1Ema20Now > h1Ema20Prev;
    const h1Bear =
      !Number.isNaN(h1Ema20Now) &&
      !Number.isNaN(h1Ema50Now) &&
      !Number.isNaN(h1Ema20Prev) &&
      h1Close < h1Ema20Now &&
      h1Ema20Now < h1Ema50Now &&
      h1Ema20Now < h1Ema20Prev;

    lastH1Trend = h1Bull ? 'BULL' : h1Bear ? 'BEAR' : 'NEUTRAL';

    let h4Bull = true;
    let h4Bear = true;
    if (h4Ptr >= 50 && !Number.isNaN(h4.ema20[h4Ptr]) && !Number.isNaN(h4.ema50[h4Ptr])) {
      const h4Close = h4.candles[h4Ptr].close;
      h4Bull = h4Close > h4.ema20[h4Ptr] && h4.ema20[h4Ptr] > h4.ema50[h4Ptr];
      h4Bear = h4Close < h4.ema20[h4Ptr] && h4.ema20[h4Ptr] < h4.ema50[h4Ptr];
      lastH4Trend = h4Bull ? 'BULL' : h4Bear ? 'BEAR' : 'NEUTRAL';
    } else {
      lastH4Trend = 'NEUTRAL';
      if (config.requireH4) {
        h4Bull = false;
        h4Bear = false;
      }
    }

    // Gate checks: no pyramiding, session active, cooldown, daily loss breaker, slot limits
    if (openPos || pendingEntry) continue;
    if (activeSession === 'OFF-SESSION') continue;
    if (isNyWeekday && ny.minutesOfDay >= autoFlatNyMin) continue;
    if (i - lastExitBarIdx < cooldownBars) continue;
    if (dailyRealizedR <= config.dailyLossBreakerR) continue;
    if (dailyCount >= config.maxDailySignals) continue;
    if (activeSession === 'LONDON' && londonCount >= config.maxLondonSignals) continue;
    if (activeSession === 'NY AM' && nyCount >= config.maxNySignals) continue;

    // Volatility activity & News spike guard
    const atr = atr14[i];
    const atrAvg = atr20Sma[i];
    if (atr <= 0 || atrAvg <= 0) continue;
    if (atr / atrAvg < config.minVolActivity) continue;

    const barRange = bar.high - bar.low;
    if (barRange <= 0) continue;
    if (barRange > config.maxSpikeAtr * atr) continue;

    // Dual ADX gate
    if (Number.isNaN(h1AdxNow) || h1AdxNow < config.minAdx || adx14[i] < config.minAdx) continue;

    const bodyRatio = Math.abs(bar.close - bar.open) / barRange;
    const bullConviction = (bar.close - bar.low) / barRange;
    const bearConviction = (bar.high - bar.close) / barRange;

    const bullTrendOk = h1Bull && (!config.requireH4 || h4Bull);
    const bearTrendOk = h1Bear && (!config.requireH4 || h4Bear);
    if (!bullTrendOk && !bearTrendOk) continue;

    // Strict Session VWAP alignment (never BUY below Session VWAP, never SELL above Session VWAP)
    const sessVwap = vwap[i];
    const bullVwapOk = bar.close > sessVwap;
    const bearVwapOk = bar.close < sessVwap;

    // Stretch & RSI filter
    const bullStretchOk = bar.close - ema20[i] <= config.maxEma20StretchAtr * atr;
    const bearStretchOk = ema20[i] - bar.close <= config.maxEma20StretchAtr * atr;
    const bullRsiOk = rsi14[i] <= config.rsiBullMax;
    const bearRsiOk = rsi14[i] >= config.rsiBearMin;

    let triggeredDir: TradeDirection | null = null;
    let triggeredEngine: EntryEngine | null = null;

    // --- MODULE A: Institutional EMA/VWAP Pullback ---
    if (config.enableModuleA) {
      if (bullTrendOk && bullVwapOk && bullStretchOk && bullRsiOk) {
        let dippedIntoZone = false;
        let brokeEma50 = false;
        for (let k = i - 2; k <= i - 1; k++) {
          const valZoneHi = Math.max(ema20[k], vwap[k]) + 0.25 * atr14[k];
          if (chartCandles[k].low <= valZoneHi) dippedIntoZone = true;
          if (chartCandles[k].low < ema50[k] - 0.5 * atr14[k]) brokeEma50 = true;
        }
        if (
          dippedIntoZone &&
          !brokeEma50 &&
          bar.close > bar.open &&
          bar.close > ema20[i] &&
          bar.close > sessVwap &&
          bar.close > chartCandles[i - 1].high &&
          bodyRatio >= config.minReclaimBodyRatio &&
          bullConviction >= config.minCloseConviction
        ) {
          triggeredDir = 'CALL';
          triggeredEngine = 'EMA/VWAP Pullback';
        }
      } else if (bearTrendOk && bearVwapOk && bearStretchOk && bearRsiOk) {
        let ralliedIntoZone = false;
        let brokeEma50 = false;
        for (let k = i - 2; k <= i - 1; k++) {
          const valZoneLo = Math.min(ema20[k], vwap[k]) - 0.25 * atr14[k];
          if (chartCandles[k].high >= valZoneLo) ralliedIntoZone = true;
          if (chartCandles[k].high > ema50[k] + 0.5 * atr14[k]) brokeEma50 = true;
        }
        if (
          ralliedIntoZone &&
          !brokeEma50 &&
          bar.close < bar.open &&
          bar.close < ema20[i] &&
          bar.close < sessVwap &&
          bar.close < chartCandles[i - 1].low &&
          bodyRatio >= config.minReclaimBodyRatio &&
          bearConviction >= config.minCloseConviction
        ) {
          triggeredDir = 'PUT';
          triggeredEngine = 'EMA/VWAP Pullback';
        }
      }
    }

    // --- MODULE B: Volatility Squeeze Breakout ---
    // Uses sqzRecentCnt (set to 6 while BB inside KC, decremented thereafter) + 10-bar Donchian shifted by 1 bar.
    // Breakout expansion candles naturally clear EMA20 beyond pullback stretch (1.5*ATR), while News Spike Guard (3.5*ATR)
    // and RSI(14) guard against blow-off exhaustion.
    if (!triggeredDir && config.enableModuleB) {
      const squeezeReleased = squeezeTrack.squeezeReleased[i];
      const donHiPrev = donchian10.highs[i - 1];
      const donLoPrev = donchian10.lows[i - 1];
      const sqzStretchCap = Math.max(config.maxEma20StretchAtr + 1.0, 2.5);
      const bullSqzStretchOk = bar.close - ema20[i] <= sqzStretchCap * atr;
      const bearSqzStretchOk = ema20[i] - bar.close <= sqzStretchCap * atr;

      if (squeezeReleased && barRange >= 1.1 * atr && bodyRatio >= 0.55) {
        if (
          bullTrendOk &&
          bullVwapOk &&
          bullSqzStretchOk &&
          bullRsiOk &&
          bar.close > bar.open &&
          bar.close > sessVwap &&
          bar.close > donHiPrev &&
          bullConviction >= config.minCloseConviction
        ) {
          triggeredDir = 'CALL';
          triggeredEngine = 'Volatility Squeeze';
        } else if (
          bearTrendOk &&
          bearVwapOk &&
          bearSqzStretchOk &&
          bearRsiOk &&
          bar.close < bar.open &&
          bar.close < sessVwap &&
          bar.close < donLoPrev &&
          bearConviction >= config.minCloseConviction
        ) {
          triggeredDir = 'PUT';
          triggeredEngine = 'Volatility Squeeze';
        }
      }
    }

    if (triggeredDir && triggeredEngine) {
      if (i < n - 1) {
        // Queue for next bar open (strict zero-repainting execution)
        pendingEntry = {
          signalBarIdx: i,
          direction: triggeredDir,
          engine: triggeredEngine,
          session: activeSession,
          swingLow5: swing5.lows[i],
          swingHigh5: swing5.highs[i],
          atr,
        };
      } else {
        // Very latest closed bar triggered a fresh live signal -> expose active OPEN ticket for market open
        const built = buildBracketFromPrice(
          bar.time,
          bar.time + tfSec,
          bar.close,
          triggeredDir,
          triggeredEngine,
          activeSession,
          swing5.lows[i],
          swing5.highs[i],
          atr
        );
        signals.push(built.signal);
      }
    }
  }

  // Build indicator series (trimmed to valid points)
  const ema20Series: IndicatorPoint[] = [];
  const ema50Series: IndicatorPoint[] = [];
  const vwapSeries: IndicatorPoint[] = [];
  for (let i = 0; i < n; i++) {
    const t = chartCandles[i].time;
    if (!Number.isNaN(ema20[i])) ema20Series.push({time: t, value: round2(ema20[i])});
    if (!Number.isNaN(ema50[i])) ema50Series.push({time: t, value: round2(ema50[i])});
    if (!Number.isNaN(vwap[i])) vwapSeries.push({time: t, value: round2(vwap[i])});
  }

  const metrics = computeAuditMetrics({
    chartCandles,
    trades,
    config,
    currentEquity,
    maxDrawdownUsd,
    maxDrawdownPct,
    frictionPerOz,
  });

  const lastIdx = n - 1;
  let regimeLabel: MarketRegime = 'CHOP WAIT';
  if (dailyRealizedR <= config.dailyLossBreakerR) {
    regimeLabel = 'DAILY STOP -2R';
  } else if (lastH1Trend === 'BULL' && (!config.requireH4 || lastH4Trend === 'BULL')) {
    regimeLabel = 'H1 BULL';
  } else if (lastH1Trend === 'BEAR' && (!config.requireH4 || lastH4Trend === 'BEAR')) {
    regimeLabel = 'H1 BEAR';
  }

  const regime: RegimeSnapshot = {
    regime: regimeLabel,
    h1Trend: lastH1Trend,
    h4Trend: lastH4Trend,
    h1Close: h1Ptr >= 0 ? round2(h1.candles[h1Ptr].close) : 0,
    h1Ema20: h1Ptr >= 0 && !Number.isNaN(h1.ema20[h1Ptr]) ? round2(h1.ema20[h1Ptr]) : 0,
    h1Ema50: h1Ptr >= 0 && !Number.isNaN(h1.ema50[h1Ptr]) ? round2(h1.ema50[h1Ptr]) : 0,
    h1Adx: h1Ptr >= 0 && !Number.isNaN(h1.adx14[h1Ptr]) ? round2(h1.adx14[h1Ptr]) : 0,
    chartAdx: lastIdx >= 0 && !Number.isNaN(adx14[lastIdx]) ? round2(adx14[lastIdx]) : 0,
    rsi14: lastIdx >= 0 && !Number.isNaN(rsi14[lastIdx]) ? round2(rsi14[lastIdx]) : 50,
    atr14: lastIdx >= 0 && !Number.isNaN(atr14[lastIdx]) ? round2(atr14[lastIdx]) : 0,
    vwap: lastIdx >= 0 && !Number.isNaN(vwap[lastIdx]) ? round2(vwap[lastIdx]) : 0,
    lastPrice: lastIdx >= 0 ? round2(chartCandles[lastIdx].close) : 0,
    lastBarTime: lastIdx >= 0 ? chartCandles[lastIdx].time : 0,
    activeSession: lastSession,
    londonUsed: londonCount,
    londonMax: config.maxLondonSignals,
    nyUsed: nyCount,
    nyMax: config.maxNySignals,
    dailyUsed: dailyCount,
    dailyMax: config.maxDailySignals,
    dailyPnlR: round2(dailyRealizedR),
  };

  return {
    source,
    liveFeedAvailable,
    timeframe,
    config,
    candles: chartCandles,
    indicators: {
      ema20: ema20Series,
      ema50: ema50Series,
      vwap: vwapSeries,
    },
    sessionTrack,
    signals,
    trades,
    equityCurve,
    metrics,
    regime,
  };
}

export function computeAuditMetrics(params: {
  chartCandles: Candle[];
  trades: ClosedTrade[];
  config: StrategyConfig;
  currentEquity: number;
  maxDrawdownUsd: number;
  maxDrawdownPct: number;
  frictionPerOz: number;
}): AuditMetrics {
  const {chartCandles, trades, config, currentEquity, maxDrawdownUsd, maxDrawdownPct, frictionPerOz} = params;
  const loadedDays =
    chartCandles.length >= 2
      ? Math.max(1, Math.round((chartCandles[chartCandles.length - 1].time - chartCandles[0].time) / 86400))
      : 0;

  const totalSetups = trades.length;
  const callSetups = trades.filter((t) => t.direction === 'CALL').length;
  const putSetups = trades.filter((t) => t.direction === 'PUT').length;

  const winTrades = trades.filter((t) => t.netPnlUsd > 0);
  const lossTrades = trades.filter((t) => t.netPnlUsd < 0);
  const beTrades = trades.filter((t) => t.netPnlUsd === 0);

  const wins = winTrades.length;
  const losses = lossTrades.length;
  const breakevens = beTrades.length;
  const winRatePct = totalSetups > 0 ? round2((wins / totalSetups) * 100) : 0;

  const grossWins = winTrades.reduce((acc, t) => acc + t.netPnlUsd, 0);
  const grossLossesAbs = Math.abs(lossTrades.reduce((acc, t) => acc + t.netPnlUsd, 0));
  const profitFactor =
    grossLossesAbs > 0 ? round2(grossWins / grossLossesAbs) : grossWins > 0 ? 9.99 : 0;

  const netClosedPnlUsd = round2(currentEquity - config.startingCapital);
  const expectancyUsd = totalSetups > 0 ? round2(netClosedPnlUsd / totalSetups) : 0;
  const totalR = trades.reduce((acc, t) => acc + t.realizedR, 0);
  const expectancyR = totalSetups > 0 ? round2(totalR / totalSetups) : 0;

  const avgWinUsd = wins > 0 ? round2(grossWins / wins) : 0;
  const avgLossUsd = losses > 0 ? round2(grossLossesAbs / losses) : 0;
  const avgRealizedRR = avgLossUsd > 0 ? round2(avgWinUsd / avgLossUsd) : avgWinUsd > 0 ? 3.0 : 0;

  // Tail Risk: 1 Full Stop Loss wipes X Average Wins
  const fullStopTrades = trades.filter((t) => t.exitReason === 'STOP LOSS');
  const avgFullStopAbs =
    fullStopTrades.length > 0
      ? Math.abs(fullStopTrades.reduce((a, t) => a + t.netPnlUsd, 0) / fullStopTrades.length)
      : avgLossUsd;
  const tailRiskRatio = avgWinUsd > 0 ? round2(avgFullStopAbs / avgWinUsd) : 0;

  // Monthly P&L breakdown
  const byMonth = new Map<string, number>();
  for (const t of trades) {
    byMonth.set(t.monthKey, (byMonth.get(t.monthKey) || 0) + t.netPnlUsd);
  }
  let bestMonthLabel = '—';
  let bestMonthPnlUsd = 0;
  let worstMonthLabel = '—';
  let worstMonthPnlUsd = 0;

  if (byMonth.size > 0) {
    let first = true;
    for (const [m, pnl] of byMonth.entries()) {
      if (first || pnl > bestMonthPnlUsd) {
        bestMonthLabel = m;
        bestMonthPnlUsd = round2(pnl);
      }
      if (first || pnl < worstMonthPnlUsd) {
        worstMonthLabel = m;
        worstMonthPnlUsd = round2(pnl);
      }
      first = false;
    }
  }

  // Acceptance Gate: >=30 setups, WR > 55%, PF > 1.40
  let acceptanceGate: AcceptanceGateStatus = 'REJECT (FAIL GATE)';
  let acceptanceReason = 'Win Rate or Profit Factor below institutional acceptance threshold';
  if (totalSetups < 30) {
    acceptanceGate = 'LOW SAMPLE (<30)';
    acceptanceReason = `${totalSetups} closed setups — requires >= 30 setups for statistical sign-off`;
  } else if (winRatePct > 55 && profitFactor > 1.4) {
    acceptanceGate = 'KEEP STRATEGY (PASS)';
    acceptanceReason = `Passed all institutional gates (${totalSetups} setups · WR ${winRatePct.toFixed(1)}% > 55% · PF ${profitFactor.toFixed(2)} > 1.40)`;
  } else {
    acceptanceGate = 'REJECT (FAIL GATE)';
    const failures: string[] = [];
    if (winRatePct <= 55) failures.push(`WR ${winRatePct.toFixed(1)}% <= 55%`);
    if (profitFactor <= 1.4) failures.push(`PF ${profitFactor.toFixed(2)} <= 1.40`);
    acceptanceReason = `Failed gate: ${failures.join(' & ')}`;
  }

  return {
    presetName: config.presetName,
    loadedDays,
    totalSetups,
    callSetups,
    putSetups,
    wins,
    losses,
    breakevens,
    winRatePct,
    profitFactor,
    expectancyUsd,
    expectancyR,
    avgWinUsd,
    avgLossUsd,
    avgRealizedRR,
    tailRiskRatio,
    maxDrawdownPct: round2(maxDrawdownPct),
    maxDrawdownUsd: round2(maxDrawdownUsd),
    netClosedPnlUsd,
    endingEquityUsd: round2(currentEquity),
    returnPct: round2((netClosedPnlUsd / config.startingCapital) * 100),
    bestMonthLabel,
    bestMonthPnlUsd,
    worstMonthLabel,
    worstMonthPnlUsd,
    acceptanceGate,
    acceptanceReason,
    spreadCostPerOz: frictionPerOz,
  };
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Formats a confirmed CALL or PUT signal ticket into Telegram HTML matching the exact user specification.
 */
export function formatTelegramSignalHtml(signal: SignalCard, timeframe: Timeframe): string {
  const isCall = signal.direction === 'CALL';
  const badge = isCall ? '🟢 <b>BUY (CALL)' : '🔴 <b>SELL (PUT)';
  const tp1PctInt = Math.round(signal.tp1Pct * 100);
  const tp2PctInt = Math.round(signal.tp2Pct * 100);
  const istTime = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(signal.signalBarTime * 1000));

  return [
    `${badge} | XAU/USD (${escapeHtml(timeframe)}) — ${escapeHtml(signal.presetShortLabel)}</b>`,
    `• <b>Entry (Market Open):</b> ${signal.entryPrice.toFixed(2)}`,
    `• <b>Stop Loss:</b> ${signal.stopLoss.toFixed(2)} (-$${signal.riskDollars.toFixed(2)})`,
    `• <b>Target 1 (${tp1PctInt}%):</b> ${signal.tp1Price.toFixed(2)} (1:${signal.tp1R.toFixed(2)} → Move SL to BE+ ${signal.bePlusPrice.toFixed(2)})`,
    `• <b>Target 2 (${tp2PctInt}%):</b> ${signal.tp2Price.toFixed(2)} (1:${signal.tp2R.toFixed(2)})`,
    `• <b>Engine:</b> ${escapeHtml(signal.engine)} | <b>Session:</b> ${escapeHtml(signal.session)}`,
    `• <b>Time (IST):</b> ${escapeHtml(istTime)} IST`,
  ].join('\n');
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}
