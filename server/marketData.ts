import fs from 'fs';
import os from 'os';
import path from 'path';
import type {Candle, DataSource, H1DataSource, LiveQuoteResponse, Timeframe} from '../shared/types.ts';
import {resampleCandles} from './candleUtils.ts';
import {sanitizeErrorMessage} from './securityUtils.ts';

export interface SharedLiveCachePayload {
  timeframe: Timeframe;
  fetchedAt: number;
  deepHistoryActive: boolean;
  chartCandles: Candle[];
  candles1h: Candle[];
  candles4h: Candle[];
  h1Source?: H1DataSource;
  h1BarCount?: number;
  h1CachedAt?: string | null;
  volumePreserved?: boolean;
  weekendFiltered?: boolean;
}

export interface NativeH1CachePayload {
  fetchedAt: number;
  utcHourBucket: number;
  candles: Candle[];
  weekendFiltered?: boolean;
}

export interface NativeH1FetchResult {
  candles: Candle[];
  h1Source: H1DataSource;
  barCount: number;
  cachedAt: string | null;
  stale: boolean;
}

export const SHARED_LIVE_CACHE_TTL_MS = 60 * 60 * 1000; // Unified 60-minute cache shared by Chart, Audit, and Deep History
export const H1_CACHE_TTL_MS = 60 * 60 * 1000; // Dedicated 60-minute / UTC-hour cache for native 1h candles (1 API credit/hr)
export const H1_FETCH_SPACING_MS = 1_000; // 1s spacing after 5m fetch to stay safely under Twelve Data 8 calls/min limit
export const H1_OUTPUTSIZE = 5000;
export const STANDARD_CACHE_TTL_MS = SHARED_LIVE_CACHE_TTL_MS;
export const DEEP_HISTORY_TTL_MS = SHARED_LIVE_CACHE_TTL_MS;
export const DEEP_BATCH_DELAY_MS = 1_500; // 1.5s spacing between paginated batches (< 8 calls/min Twelve Data free limit)
export const LIVE_QUOTE_CACHE_TTL_MS = 15_000; // 15-second shared server cache for /api/quote (<= 4 calls/min max)

const sharedLiveMemoryCache = new Map<Timeframe, SharedLiveCachePayload>();
const inFlightFetches = new Map<string, Promise<SharedLiveCachePayload>>();

let h1Cache: NativeH1CachePayload | null = null;
let inFlightH1Fetch: Promise<NativeH1FetchResult> | null = null;

let cachedQuote: {price: number; fetchedAt: number; timestamp: string} | null = null;
let inFlightQuote: Promise<LiveQuoteResponse> | null = null;

export type TwelveDataInterval = '5min' | '15min' | '1h' | '4h';

export class LiveFeedRateLimitError extends Error {
  public readonly rateLimited: boolean;
  public readonly missingApiKey: boolean;

  constructor(message: string, rateLimited = true, missingApiKey = false) {
    super(message);
    this.name = 'LiveFeedRateLimitError';
    this.rateLimited = rateLimited;
    this.missingApiKey = missingApiKey;
  }
}

export function isTwelveDataConfigured(): boolean {
  return Boolean((process.env.TWELVE_DATA_API_KEY || '').trim());
}

export function intervalToSeconds(interval: TwelveDataInterval): number {
  if (interval === '5min') return 300;
  if (interval === '15min') return 900;
  if (interval === '1h') return 3600;
  return 14400;
}

/**
 * Formats a Unix timestamp (seconds) into Twelve Data's UTC `YYYY-MM-DD HH:mm:ss` string.
 */
export function formatTwelveDataUtcDate(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(
    d.getUTCHours()
  )}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

/**
 * Builds a Twelve Data `/time_series` URL with explicit `timezone=UTC` and optional exclusive `end_date`.
 */
export function buildTwelveDataUrl(params: {
  interval: TwelveDataInterval;
  outputsize: number;
  apiKey: string;
  endDate?: string;
}): string {
  const url = new URL('https://api.twelvedata.com/time_series');
  url.searchParams.set('symbol', 'XAU/USD');
  url.searchParams.set('interval', params.interval);
  url.searchParams.set('outputsize', String(params.outputsize));
  url.searchParams.set('timezone', 'UTC');
  if (params.endDate) {
    url.searchParams.set('end_date', params.endDate);
  }
  url.searchParams.set('apikey', params.apiKey);
  return url.toString();
}

const nyMarketTzOffsetCache = new Map<number, number>();
const nyMarketTzFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function getNyOffsetMinutes(unixSec: number): number {
  const bucket = Math.floor(unixSec / 3600);
  const cached = nyMarketTzOffsetCache.get(bucket);
  if (cached !== undefined) return cached;

  const date = new Date(bucket * 3600 * 1000);
  const parts = nyMarketTzFormatter.formatToParts(date);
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
  nyMarketTzOffsetCache.set(bucket, offsetMin);
  return offsetMin;
}

/**
 * Filters out closed-market weekend bars and stale Mon–Thu daily rollover flat bars in America/New_York
 * (automatic EST/EDT handling):
 * - Drops Friday at or after 17:00 America/New_York
 * - Drops all of Saturday (America/New_York)
 * - Drops Sunday before 18:00 America/New_York
 * - Drops Mon–Thu daily maintenance hour (17:00–17:59 America/New_York) when `high - low < 0.05`
 */
export function filterActiveMarketBars(bars: Candle[]): Candle[] {
  const filtered: Candle[] = [];
  for (const bar of bars) {
    if (!Number.isFinite(bar.time)) continue;
    const offsetMin = getNyOffsetMinutes(bar.time);
    const localDate = new Date((bar.time + offsetMin * 60) * 1000);
    const dayOfWeek = localDate.getUTCDay(); // 0 = Sun, 1 = Mon, ..., 5 = Fri, 6 = Sat
    const hour = localDate.getUTCHours();

    // Global spot Gold weekend closure: Fri 17:00 NY -> Sun 18:00 NY
    if (dayOfWeek === 6) continue;
    if (dayOfWeek === 5 && hour >= 17) continue;
    if (dayOfWeek === 0 && hour < 18) continue;

    // Daily rollover maintenance pause: Mon–Thu 17:00–17:59 NY flat/stale bar guard
    if (dayOfWeek >= 1 && dayOfWeek <= 4 && hour === 17) {
      const range = Math.round((bar.high - bar.low) * 10000) / 10000;
      if (range < 0.05) continue;
    }

    filtered.push(bar);
  }
  return filtered;
}

/**
 * Merges multiple candle arrays, deduplicates by Unix timestamp, filters out closed-market
 * weekend/rollover glitch bars, sorts strictly chronologically oldest-to-newest, and drops
 * any currently forming unclosed bar.
 */
export function mergeAndDedupeCandles(
  batches: Candle[][],
  interval: TwelveDataInterval,
  nowSec = Math.floor(Date.now() / 1000)
): Candle[] {
  const byTime = new Map<number, Candle>();
  for (const batch of batches) {
    for (const c of batch) {
      if (
        Number.isFinite(c.time) &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close)
      ) {
        byTime.set(c.time, c);
      }
    }
  }

  const candles = filterActiveMarketBars(Array.from(byTime.values())).sort(
    (a, b) => a.time - b.time
  );

  // Drop any currently forming unclosed bar so the strategy engine ONLY evaluates confirmed closed candles
  const tfSec = intervalToSeconds(interval);
  while (candles.length > 1 && candles[candles.length - 1].time + tfSec > nowSec) {
    candles.pop();
  }

  return candles;
}

function parseTwelveDataValues(
  values: Array<{
    datetime: string;
    open: string;
    high: string;
    low: string;
    close: string;
    volume?: string;
  }>
): Candle[] {
  const out: Candle[] = [];
  for (const row of values) {
    const iso = row.datetime.includes('T')
      ? row.datetime.endsWith('Z')
        ? row.datetime
        : `${row.datetime}Z`
      : `${row.datetime.replace(' ', 'T')}Z`;
    const time = Math.floor(Date.parse(iso) / 1000);
    const open = Number(row.open);
    const high = Number(row.high);
    const low = Number(row.low);
    const close = Number(row.close);
    const rawVol = row.volume !== undefined ? Number(row.volume) : NaN;
    // Preserve true API volume (0 when spot FX feed omits volume) so Range-Proxy Session VWAP can activate
    const volume = Number.isFinite(rawVol) && rawVol > 0 ? rawVol : 0;

    if (
      Number.isFinite(time) &&
      Number.isFinite(open) &&
      Number.isFinite(high) &&
      Number.isFinite(low) &&
      Number.isFinite(close)
    ) {
      out.push({time, open, high, low, close, volume});
    }
  }
  return out;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRateLimitMessage(msg: string, status?: number): boolean {
  if (status === 429) return true;
  return /rate\s*limit|too\s*many|credits|quota|429/i.test(msg);
}

function getCacheFilePath(timeframe: Timeframe): string {
  return path.join(os.tmpdir(), `xau-inst-flow-live-cache-twelvedata-${timeframe}.json`);
}

function getNativeH1CacheFilePath(): string {
  return path.join(os.tmpdir(), 'xau-inst-flow-native-h1-cache-twelvedata.json');
}

/**
 * Returns true if the native `1h` cache is within its 60-minute TTL AND still inside the same
 * UTC hour (meaning no new `1h` candle has closed yet).
 */
export function isNativeH1CacheFresh(
  entry: NativeH1CachePayload | null,
  nowMs = Date.now()
): boolean {
  if (!entry || !Array.isArray(entry.candles) || entry.candles.length < 50) return false;
  if (nowMs - entry.fetchedAt >= H1_CACHE_TTL_MS) return false;
  const currentUtcHourBucket = Math.floor(nowMs / 3_600_000);
  const entryBucket =
    typeof entry.utcHourBucket === 'number'
      ? entry.utcHourBucket
      : Math.floor(entry.fetchedAt / 3_600_000);
  return entryBucket === currentUtcHourBucket;
}

function readNativeH1DiskCache(
  allowExpired: boolean,
  nowMs = Date.now()
): NativeH1CachePayload | null {
  try {
    const file = getNativeH1CacheFilePath();
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8')) as NativeH1CachePayload;
    if (
      parsed &&
      typeof parsed.fetchedAt === 'number' &&
      Array.isArray(parsed.candles) &&
      parsed.candles.length >= 50 &&
      (allowExpired || isNativeH1CacheFresh(parsed, nowMs))
    ) {
      const cleanCandles = parsed.weekendFiltered
        ? parsed.candles
        : filterActiveMarketBars(parsed.candles);
      if (cleanCandles.length < 50) return null;
      return {
        fetchedAt: parsed.fetchedAt,
        utcHourBucket:
          typeof parsed.utcHourBucket === 'number'
            ? parsed.utcHourBucket
            : Math.floor(parsed.fetchedAt / 3_600_000),
        candles: cleanCandles,
        weekendFiltered: true,
      };
    }
  } catch {
    // Ignore corrupt cache files
  }
  return null;
}

function writeNativeH1DiskCache(payload: NativeH1CachePayload): void {
  try {
    fs.writeFileSync(getNativeH1CacheFilePath(), JSON.stringify(payload), 'utf-8');
  } catch {
    // Best-effort /tmp disk persistence
  }
}

export function getNativeH1Cache(options?: {
  allowExpired?: boolean;
  nowMs?: number;
}): NativeH1CachePayload | null {
  const allowExpired = Boolean(options?.allowExpired);
  const nowMs = options?.nowMs ?? Date.now();

  if (h1Cache && (allowExpired || isNativeH1CacheFresh(h1Cache, nowMs))) {
    return h1Cache;
  }

  const disk = readNativeH1DiskCache(allowExpired, nowMs);
  if (disk) {
    h1Cache = disk;
    return disk;
  }

  return null;
}

export function setNativeH1Cache(candles: Candle[], fetchedAt = Date.now()): NativeH1CachePayload {
  const sorted = filterActiveMarketBars(candles).sort((a, b) => a.time - b.time);
  const payload: NativeH1CachePayload = {
    fetchedAt,
    utcHourBucket: Math.floor(fetchedAt / 3_600_000),
    candles: sorted,
    weekendFiltered: true,
  };
  h1Cache = payload;
  writeNativeH1DiskCache(payload);
  return payload;
}

export function getNativeH1Diagnostics(): {
  h1Source: H1DataSource | null;
  h1BarCount: number;
  h1CachedAt: string | null;
} {
  const cached = getNativeH1Cache({allowExpired: true});
  if (cached && cached.candles.length >= 50) {
    return {
      h1Source: 'NATIVE_1H',
      h1BarCount: cached.candles.length,
      h1CachedAt: new Date(cached.fetchedAt).toISOString(),
    };
  }
  const c5 = getSharedLiveCache('5m', {allowExpired: true});
  const c15 = c5 ? null : getSharedLiveCache('15m', {allowExpired: true});
  const shared = c5 || c15;
  if (shared && shared.candles1h.length > 0) {
    return {
      h1Source: shared.h1Source ?? 'RESAMPLED_FALLBACK',
      h1BarCount: shared.h1BarCount ?? shared.candles1h.length,
      h1CachedAt: shared.h1CachedAt ?? null,
    };
  }
  return {
    h1Source: null,
    h1BarCount: 0,
    h1CachedAt: null,
  };
}

function readSharedDiskCache(
  timeframe: Timeframe,
  maxAgeMs: number,
  allowExpired: boolean
): SharedLiveCachePayload | null {
  try {
    const file = getCacheFilePath(timeframe);
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8')) as SharedLiveCachePayload;
    if (
      parsed &&
      parsed.timeframe === timeframe &&
      typeof parsed.fetchedAt === 'number' &&
      Array.isArray(parsed.chartCandles) &&
      parsed.chartCandles.length >= 60 &&
      (allowExpired || Date.now() - parsed.fetchedAt < maxAgeMs)
    ) {
      // Normalize legacy cached spot-FX bars where missing volume was previously coerced to synthetic `1`
      if (
        !parsed.volumePreserved &&
        parsed.chartCandles.length > 0 &&
        parsed.chartCandles.every((c) => c.volume === 1)
      ) {
        parsed.chartCandles = parsed.chartCandles.map((c) => ({...c, volume: 0}));
        parsed.volumePreserved = true;
      }
      // Scrub any legacy cached weekend/maintenance bars so stale glitches never survive
      if (!parsed.weekendFiltered) {
        parsed.chartCandles = filterActiveMarketBars(parsed.chartCandles);
        parsed.candles1h = filterActiveMarketBars(parsed.candles1h || []);
        parsed.candles4h = resampleCandles(parsed.candles1h, 240);
        parsed.weekendFiltered = true;
        if (parsed.chartCandles.length < 60) return null;
      }
      return parsed;
    }
  } catch {
    // Ignore corrupt cache files
  }
  return null;
}

function writeSharedDiskCache(payload: SharedLiveCachePayload): void {
  try {
    const file = getCacheFilePath(payload.timeframe);
    fs.writeFileSync(file, JSON.stringify(payload), 'utf-8');
  } catch {
    // Best-effort /tmp disk persistence
  }
}

export function getSharedLiveCache(
  timeframe: Timeframe,
  options?: {maxAgeMs?: number; allowExpired?: boolean}
): SharedLiveCachePayload | null {
  const maxAgeMs = options?.maxAgeMs ?? SHARED_LIVE_CACHE_TTL_MS;
  const allowExpired = Boolean(options?.allowExpired);

  const mem = sharedLiveMemoryCache.get(timeframe);
  if (mem && (allowExpired || Date.now() - mem.fetchedAt < maxAgeMs)) {
    return mem;
  }

  const disk = readSharedDiskCache(timeframe, maxAgeMs, allowExpired);
  if (disk) {
    sharedLiveMemoryCache.set(timeframe, disk);
    return disk;
  }

  return null;
}

export function setSharedLiveCache(payload: SharedLiveCachePayload): void {
  const cleanPayload: SharedLiveCachePayload = payload.weekendFiltered
    ? payload
    : {
        ...payload,
        chartCandles: filterActiveMarketBars(payload.chartCandles),
        candles1h: filterActiveMarketBars(payload.candles1h),
        candles4h: filterActiveMarketBars(payload.candles4h),
        weekendFiltered: true,
      };
  sharedLiveMemoryCache.set(cleanPayload.timeframe, cleanPayload);
  writeSharedDiskCache(cleanPayload);
}

/**
 * Clears in-memory and /tmp shared live caches and native H1 cache (used by automated tests).
 */
export function clearMarketDataCaches(): void {
  sharedLiveMemoryCache.clear();
  inFlightFetches.clear();
  h1Cache = null;
  inFlightH1Fetch = null;
  cachedQuote = null;
  inFlightQuote = null;
  for (const tf of ['5m', '15m'] as const) {
    try {
      const file = getCacheFilePath(tf);
      if (fs.existsSync(file)) fs.unlinkSync(file);
    } catch {
      // Ignore cleanup errors
    }
  }
  try {
    const h1File = getNativeH1CacheFilePath();
    if (fs.existsSync(h1File)) fs.unlinkSync(h1File);
  } catch {
    // Ignore cleanup errors
  }
}

/**
 * Fetches a lightweight live XAU/USD spot price from Twelve Data `/price` with a 15-second
 * shared server cache to protect the 8 calls/min free quota. On temporary rate-limit/error,
 * gracefully returns the last cached live quote or latest cached closed 5m bar price (never fake data).
 */
export async function fetchLiveGoldQuote(): Promise<LiveQuoteResponse> {
  const now = Date.now();
  if (cachedQuote && now - cachedQuote.fetchedAt < LIVE_QUOTE_CACHE_TTL_MS) {
    return {
      price: cachedQuote.price,
      timestamp: cachedQuote.timestamp,
      source: 'quote',
      stale: false,
    };
  }

  if (inFlightQuote) return inFlightQuote;

  const task = (async (): Promise<LiveQuoteResponse> => {
    const apiKey = (process.env.TWELVE_DATA_API_KEY || '').trim();
    const fallbackCachedCandle = (): LiveQuoteResponse | null => {
      if (cachedQuote) {
        return {
          price: cachedQuote.price,
          timestamp: cachedQuote.timestamp,
          source: 'quote',
          stale: true,
        };
      }
      const c5 = getSharedLiveCache('5m', {allowExpired: true});
      const c15 = c5 ? null : getSharedLiveCache('15m', {allowExpired: true});
      const bars = c5?.chartCandles || c15?.chartCandles || [];
      if (bars.length > 0) {
        const last = bars[bars.length - 1];
        return {
          price: last.close,
          timestamp: new Date(last.time * 1000).toISOString(),
          source: 'cached_candle',
          stale: true,
        };
      }
      return null;
    };

    if (!apiKey) {
      const fb = fallbackCachedCandle();
      if (fb) return fb;
      throw new LiveFeedRateLimitError(
        'TWELVE_DATA_API_KEY is not configured in server Secrets.',
        false,
        true
      );
    }

    try {
      const url = new URL('https://api.twelvedata.com/price');
      url.searchParams.set('symbol', 'XAU/USD');
      url.searchParams.set('apikey', apiKey);

      const res = await fetch(url.toString(), {
        headers: {Accept: 'application/json'},
        signal: AbortSignal.timeout(10_000),
      });

      if (!res.ok) {
        throw new Error(`Twelve Data quote HTTP ${res.status}`);
      }

      const data = (await res.json()) as {
        price?: string;
        status?: string;
        code?: number;
        message?: string;
      };

      const parsedPrice = Number(data.price);
      if (data.status === 'error' || !Number.isFinite(parsedPrice) || parsedPrice <= 0) {
        throw new Error(data.message || 'Twelve Data quote rate-limited');
      }

      const rounded = Math.round(parsedPrice * 100) / 100;
      const timestamp = new Date().toISOString();
      cachedQuote = {price: rounded, fetchedAt: Date.now(), timestamp};
      return {
        price: rounded,
        timestamp,
        source: 'quote',
        stale: false,
      };
    } catch (err) {
      const fb = fallbackCachedCandle();
      if (fb) return fb;
      throw new LiveFeedRateLimitError(
        `Live Quote Busy (${sanitizeErrorMessage(err, 'rate-limited')}). Tap Retry.`,
        true
      );
    }
  })();

  inFlightQuote = task;
  try {
    return await task;
  } finally {
    if (inFlightQuote === task) inFlightQuote = null;
  }
}

/**
 * Fetches a single Twelve Data series in explicit UTC, deduplicating and dropping any forming bar.
 */
async function fetchTwelveDataSeries(
  interval: TwelveDataInterval,
  outputsize: number,
  endDate?: string
): Promise<Candle[]> {
  const apiKey = (process.env.TWELVE_DATA_API_KEY || '').trim();
  if (!apiKey) {
    throw new LiveFeedRateLimitError(
      'TWELVE_DATA_API_KEY is not set in server Secrets.',
      false,
      true
    );
  }

  const requestUrl = buildTwelveDataUrl({interval, outputsize, apiKey, endDate});

  const res = await fetch(requestUrl, {
    headers: {Accept: 'application/json'},
    signal: AbortSignal.timeout(20_000),
  });

  if (!res.ok) {
    const msg = `Twelve Data HTTP ${res.status}`;
    if (isRateLimitMessage(msg, res.status)) {
      throw new LiveFeedRateLimitError(msg, true);
    }
    throw new Error(msg);
  }

  const data = (await res.json()) as {
    status?: string;
    code?: number;
    message?: string;
    values?: Array<{
      datetime: string;
      open: string;
      high: string;
      low: string;
      close: string;
      volume?: string;
    }>;
  };

  if (data.status === 'error' || !Array.isArray(data.values)) {
    const msg = data.message || 'Twelve Data returned an invalid payload or rate limit error';
    if (data.code === 429 || isRateLimitMessage(msg)) {
      throw new LiveFeedRateLimitError(msg, true);
    }
    throw new Error(msg);
  }

  const parsed = filterActiveMarketBars(parseTwelveDataValues(data.values));
  return mergeAndDedupeCandles([parsed], interval);
}

/**
 * Resolves cached native `1h` candles without making any network calls.
 * Falls back cleanly to resampled `1h` from cached `5m`/`15m` bars only if no native `1h`
 * cache exists yet (NEVER simulated/demo data).
 */
function resolveCachedH1WithoutNetwork(
  fallbackCandles: Candle[],
  existingPayload?: SharedLiveCachePayload | null
): NativeH1FetchResult {
  const cachedNative = getNativeH1Cache({allowExpired: true});
  if (cachedNative && cachedNative.candles.length >= 50) {
    return {
      candles: cachedNative.candles,
      h1Source: 'NATIVE_1H',
      barCount: cachedNative.candles.length,
      cachedAt: new Date(cachedNative.fetchedAt).toISOString(),
      stale: !isNativeH1CacheFresh(cachedNative),
    };
  }
  if (existingPayload && existingPayload.candles1h.length >= 50) {
    return {
      candles: existingPayload.candles1h,
      h1Source: existingPayload.h1Source ?? 'RESAMPLED_FALLBACK',
      barCount: existingPayload.candles1h.length,
      cachedAt: existingPayload.h1CachedAt ?? null,
      stale: true,
    };
  }
  const resampled = resampleCandles(fallbackCandles, 60);
  return {
    candles: resampled,
    h1Source: 'RESAMPLED_FALLBACK',
    barCount: resampled.length,
    cachedAt: null,
    stale: true,
  };
}

/**
 * Fetches & caches NATIVE `1h` candles from Twelve Data independently (`1 API credit/hour`):
 * `symbol=XAU/USD&interval=1h&outputsize=5000&timezone=UTC`
 *
 * - Stored in dedicated `h1Cache` (memory + `/tmp`) with 60-minute TTL / UTC-hour rollover.
 * - Zero API calls when called again inside the same UTC hour (e.g. across Chart/Audit/Demo
 *   tab switches, preset toggles, history window changes, or 5-minute cron scans).
 * - Optional `delayBeforeFetchMs` spaces the fetch after a `5m` batch fetch (default 0ms if
 *   called standalone; 1,000ms when chained after `5m` fetches).
 * - On rate limit / error: keeps serving last cached native `1h` candles, or falls back cleanly
 *   to resampled `1h` from cached `5m` bars (NEVER simulated/demo data).
 */
export async function fetchNativeH1Candles(options?: {
  delayBeforeFetchMs?: number;
  fallbackCandles?: Candle[];
  forceRefresh?: boolean;
  nowMs?: number;
}): Promise<NativeH1FetchResult> {
  const nowMs = options?.nowMs ?? Date.now();
  const forceRefresh = Boolean(options?.forceRefresh);
  const fallbackCandles = options?.fallbackCandles ?? [];

  if (!forceRefresh) {
    const fresh = getNativeH1Cache({allowExpired: false, nowMs});
    if (fresh) {
      return {
        candles: fresh.candles,
        h1Source: 'NATIVE_1H',
        barCount: fresh.candles.length,
        cachedAt: new Date(fresh.fetchedAt).toISOString(),
        stale: false,
      };
    }
  }

  if (inFlightH1Fetch) {
    return inFlightH1Fetch;
  }

  const task = (async (): Promise<NativeH1FetchResult> => {
    const lastKnownH1 = getNativeH1Cache({allowExpired: true});
    const buildFallback = (): NativeH1FetchResult => {
      if (lastKnownH1 && lastKnownH1.candles.length >= 50) {
        return {
          candles: lastKnownH1.candles,
          h1Source: 'NATIVE_1H',
          barCount: lastKnownH1.candles.length,
          cachedAt: new Date(lastKnownH1.fetchedAt).toISOString(),
          stale: true,
        };
      }
      const resampled = resampleCandles(fallbackCandles, 60);
      return {
        candles: resampled,
        h1Source: 'RESAMPLED_FALLBACK',
        barCount: resampled.length,
        cachedAt: null,
        stale: true,
      };
    };

    if (!isTwelveDataConfigured()) {
      return buildFallback();
    }

    const delayMs = options?.delayBeforeFetchMs ?? 0;
    if (delayMs > 0) {
      await sleep(delayMs);
    }

    try {
      const fetched1h = await fetchTwelveDataSeries('1h', H1_OUTPUTSIZE);
      if (fetched1h.length < 50) {
        return buildFallback();
      }

      const combined = lastKnownH1
        ? mergeAndDedupeCandles([lastKnownH1.candles, fetched1h], '1h', Math.floor(nowMs / 1000))
        : fetched1h;
      const capped = combined.length > H1_OUTPUTSIZE ? combined.slice(-H1_OUTPUTSIZE) : combined;
      const saved = setNativeH1Cache(capped, nowMs);

      return {
        candles: saved.candles,
        h1Source: 'NATIVE_1H',
        barCount: saved.candles.length,
        cachedAt: new Date(saved.fetchedAt).toISOString(),
        stale: false,
      };
    } catch {
      return buildFallback();
    }
  })();

  inFlightH1Fetch = task;
  try {
    return await task;
  } finally {
    if (inFlightH1Fetch === task) {
      inFlightH1Fetch = null;
    }
  }
}

async function fetchStandardLiveDataset(
  timeframe: Timeframe,
  existingCached?: SharedLiveCachePayload | null
): Promise<SharedLiveCachePayload> {
  const tdInterval: TwelveDataInterval = timeframe === '15m' ? '15min' : '5min';
  // Fetch ONLY chart timeframe first (1 API credit); 1h is managed independently by h1Cache
  const chartCandles = await fetchTwelveDataSeries(tdInterval, 5000);

  if (chartCandles.length < 60) {
    throw new Error('Twelve Data returned insufficient closed bars');
  }

  // If Deep History was already cached for this timeframe, preserve its older bars
  // while stitching in the newest closed candles so refreshes never downgrade Deep History.
  const preserveDeep = Boolean(
    existingCached &&
      existingCached.deepHistoryActive &&
      existingCached.timeframe === timeframe &&
      existingCached.chartCandles.length > chartCandles.length
  );

  const mergedChart = preserveDeep
    ? mergeAndDedupeCandles([existingCached!.chartCandles, chartCandles], tdInterval)
    : chartCandles;

  // Fetch or reuse independent Native 1h cache (spaced 1s after 5m fetch ONLY when 1h fetch actually runs)
  const h1Res = await fetchNativeH1Candles({
    delayBeforeFetchMs: H1_FETCH_SPACING_MS,
    fallbackCandles: mergedChart,
  });

  // Derive 4h directly from the native 1h array at ZERO extra API cost
  const candles4h = resampleCandles(h1Res.candles, 240);

  const payload: SharedLiveCachePayload = {
    timeframe,
    fetchedAt: Date.now(),
    deepHistoryActive: preserveDeep,
    chartCandles: mergedChart,
    candles1h: h1Res.candles,
    candles4h,
    h1Source: h1Res.h1Source,
    h1BarCount: h1Res.barCount,
    h1CachedAt: h1Res.cachedAt,
    volumePreserved: true,
    weekendFiltered: true,
  };

  setSharedLiveCache(payload);
  return payload;
}

/**
 * Fetches 3 paginated batches of 5,000 5m candles (~52-60d live XAU/USD history)
 * using Twelve Data's exclusive `end_date` parameter spaced 1.5s apart, stored in the unified 60m shared cache.
 * Reuses independent `h1Cache` (0 extra API calls if already fresh this hour) and resamples 4h from native 1h.
 */
async function fetchDeepHistory5mDataset(): Promise<SharedLiveCachePayload> {
  const batches: Candle[][] = [];

  const batch1 = await fetchTwelveDataSeries('5min', 5000);
  batches.push(batch1);

  if (batch1.length >= 100) {
    await sleep(DEEP_BATCH_DELAY_MS);
    const endDate2 = formatTwelveDataUtcDate(batch1[0].time - 1);
    const batch2 = await fetchTwelveDataSeries('5min', 5000, endDate2);
    if (batch2.length > 0) {
      batches.push(batch2);

      if (batch2.length >= 100) {
        await sleep(DEEP_BATCH_DELAY_MS);
        const endDate3 = formatTwelveDataUtcDate(batch2[0].time - 1);
        const batch3 = await fetchTwelveDataSeries('5min', 5000, endDate3);
        if (batch3.length > 0) {
          batches.push(batch3);
        }
      }
    }
  }

  const chartCandles = mergeAndDedupeCandles(batches, '5min');
  if (chartCandles.length < 60) {
    throw new Error('Twelve Data returned insufficient deep history bars');
  }

  const h1Res = await fetchNativeH1Candles({
    delayBeforeFetchMs: H1_FETCH_SPACING_MS,
    fallbackCandles: chartCandles,
  });

  // Derive 4h directly from the native 1h array at ZERO extra API cost
  const candles4h = resampleCandles(h1Res.candles, 240);

  const payload: SharedLiveCachePayload = {
    timeframe: '5m',
    fetchedAt: Date.now(),
    deepHistoryActive: true,
    chartCandles,
    candles1h: h1Res.candles,
    candles4h,
    h1Source: h1Res.h1Source,
    h1BarCount: h1Res.barCount,
    h1CachedAt: h1Res.cachedAt,
    volumePreserved: true,
    weekendFiltered: true,
  };

  setSharedLiveCache(payload);
  return payload;
}

export interface MarketDataset {
  sourceUsed: DataSource;
  liveFeedAvailable: boolean;
  h1Source: H1DataSource;
  h1BarCount: number;
  h1CachedAt: string | null;
  fallbackNotice?: string;
  rateLimited?: boolean;
  servedFromStaleCache?: boolean;
  cacheExpiresAt: string | null;
  deepHistoryActive: boolean;
  deepHistoryCachedUntil: string | null;
  chartCandles: Candle[];
  candles1h: Candle[];
  candles4h: Candle[];
}

export interface LoadMarketOptions {
  deepHistory?: boolean;
  forceRefresh?: boolean;
  maxCacheAgeMs?: number;
}

/**
 * Loads strictly LIVE Twelve Data XAU/USD candles via the unified 60-minute shared cache
 * paired with the independent native `1h` cache (`h1Cache`).
 * NEVER returns simulated/fake candles. On temporary rate-limit/error, returns the last cached
 * LIVE candles if available, otherwise throws LiveFeedRateLimitError ("Live Feed Busy — Tap Retry").
 */
export async function loadMarketCandles(
  timeframe: Timeframe,
  options?: LoadMarketOptions
): Promise<MarketDataset> {
  const liveFeedAvailable = isTwelveDataConfigured();
  const wantDeepHistory = Boolean(options?.deepHistory) && timeframe === '5m';
  const forceRefresh = Boolean(options?.forceRefresh);
  const maxCacheAgeMs = options?.maxCacheAgeMs ?? SHARED_LIVE_CACHE_TTL_MS;

  const lastKnownLive = getSharedLiveCache(timeframe, {allowExpired: true});

  if (!liveFeedAvailable) {
    if (lastKnownLive && lastKnownLive.chartCandles.length >= 60) {
      const h1Res = resolveCachedH1WithoutNetwork(lastKnownLive.chartCandles, lastKnownLive);
      const candles4h = resampleCandles(h1Res.candles, 240);
      const expiresAt = new Date(lastKnownLive.fetchedAt + SHARED_LIVE_CACHE_TTL_MS).toISOString();
      return {
        sourceUsed: 'live',
        liveFeedAvailable: false,
        h1Source: h1Res.h1Source,
        h1BarCount: h1Res.barCount,
        h1CachedAt: h1Res.cachedAt,
        rateLimited: true,
        servedFromStaleCache: true,
        cacheExpiresAt: expiresAt,
        deepHistoryActive: lastKnownLive.deepHistoryActive,
        deepHistoryCachedUntil: lastKnownLive.deepHistoryActive ? expiresAt : null,
        fallbackNotice:
          'TWELVE_DATA_API_KEY is not set in server Secrets — showing last cached LIVE candles.',
        chartCandles: lastKnownLive.chartCandles,
        candles1h: h1Res.candles,
        candles4h,
      };
    }

    throw new LiveFeedRateLimitError(
      'TWELVE_DATA_API_KEY is required in server Secrets to load LIVE XAU/USD market data.',
      false,
      true
    );
  }

  // 1. Check unified 60-minute shared live cache (Chart + Audit + Deep History read the EXACT same dataset)
  const freshCached = !forceRefresh
    ? getSharedLiveCache(timeframe, {maxAgeMs: maxCacheAgeMs})
    : null;

  if (freshCached && (!wantDeepHistory || freshCached.deepHistoryActive)) {
    // Reuse fresh native 1h cache (0 API calls inside the same UTC hour); only fetches native 1h
    // if h1Cache is cold or a new UTC hour has closed.
    const h1Res = await fetchNativeH1Candles({
      delayBeforeFetchMs: 0,
      fallbackCandles: freshCached.chartCandles,
    });
    const candles4h = resampleCandles(h1Res.candles, 240);
    const expiresAt = new Date(freshCached.fetchedAt + SHARED_LIVE_CACHE_TTL_MS).toISOString();
    return {
      sourceUsed: 'live',
      liveFeedAvailable: true,
      h1Source: h1Res.h1Source,
      h1BarCount: h1Res.barCount,
      h1CachedAt: h1Res.cachedAt,
      rateLimited: false,
      servedFromStaleCache: false,
      cacheExpiresAt: expiresAt,
      deepHistoryActive: freshCached.deepHistoryActive,
      deepHistoryCachedUntil: freshCached.deepHistoryActive ? expiresAt : null,
      chartCandles: freshCached.chartCandles,
      candles1h: h1Res.candles,
      candles4h,
    };
  }

  // 2. Deduplicate concurrent upstream fetches for the same timeframe/mode
  const flightKey = `${timeframe}:${wantDeepHistory ? 'deep' : 'std'}`;

  try {
    let task = inFlightFetches.get(flightKey);
    if (!task) {
      task = wantDeepHistory
        ? fetchDeepHistory5mDataset()
        : fetchStandardLiveDataset(timeframe, lastKnownLive);
      inFlightFetches.set(flightKey, task);
    }

    let fetched: SharedLiveCachePayload;
    try {
      fetched = await task;
    } finally {
      if (inFlightFetches.get(flightKey) === task) {
        inFlightFetches.delete(flightKey);
      }
    }

    const expiresAt = new Date(fetched.fetchedAt + SHARED_LIVE_CACHE_TTL_MS).toISOString();
    return {
      sourceUsed: 'live',
      liveFeedAvailable: true,
      h1Source: fetched.h1Source ?? 'RESAMPLED_FALLBACK',
      h1BarCount: fetched.h1BarCount ?? fetched.candles1h.length,
      h1CachedAt: fetched.h1CachedAt ?? null,
      rateLimited: false,
      servedFromStaleCache: false,
      cacheExpiresAt: expiresAt,
      deepHistoryActive: fetched.deepHistoryActive,
      deepHistoryCachedUntil: fetched.deepHistoryActive ? expiresAt : null,
      chartCandles: fetched.chartCandles,
      candles1h: fetched.candles1h,
      candles4h: fetched.candles4h,
    };
  } catch (err) {
    const safeErr = sanitizeErrorMessage(err, 'rate limit or network timeout');
    const isLimit = err instanceof LiveFeedRateLimitError || isRateLimitMessage(safeErr);

    // Strictly serve last cached LIVE candles on busy/rate-limit — NEVER fake candles
    if (lastKnownLive && lastKnownLive.chartCandles.length >= 60) {
      const h1Res = resolveCachedH1WithoutNetwork(lastKnownLive.chartCandles, lastKnownLive);
      const candles4h = resampleCandles(h1Res.candles, 240);
      const expiresAt = new Date(lastKnownLive.fetchedAt + SHARED_LIVE_CACHE_TTL_MS).toISOString();
      return {
        sourceUsed: 'live',
        liveFeedAvailable: true,
        h1Source: h1Res.h1Source,
        h1BarCount: h1Res.barCount,
        h1CachedAt: h1Res.cachedAt,
        rateLimited: true,
        servedFromStaleCache: true,
        cacheExpiresAt: expiresAt,
        deepHistoryActive: lastKnownLive.deepHistoryActive,
        deepHistoryCachedUntil: lastKnownLive.deepHistoryActive ? expiresAt : null,
        fallbackNotice: isLimit
          ? 'Live Feed Busy — Showing last cached LIVE XAU/USD candles. Tap Retry to refresh.'
          : `Live Feed Busy (${safeErr}) — Showing last cached LIVE candles. Tap Retry.`,
        chartCandles: lastKnownLive.chartCandles,
        candles1h: h1Res.candles,
        candles4h,
      };
    }

    throw new LiveFeedRateLimitError(
      isLimit
        ? `Live Feed Busy (${safeErr}) — Tap Retry in a few seconds.`
        : `Live Feed Busy (${safeErr}) — Tap Retry to reconnect.`,
      true
    );
  }
}

export interface RefreshLiveResult {
  dataset: MarketDataset;
  addedBars: number;
  refreshed: boolean;
}

/**
 * Lightweight "Refresh Live" (strictly 1 Twelve Data API call, `outputsize=100`, `timezone=UTC`):
 * Fetches ONLY the latest recent closed candles, merges & deduplicates them onto the existing
 * shared server cache WITHOUT clearing 60D Deep History or burning an extra `1h` API call.
 * Preserves the independent native `1h` cache (`h1Cache`) and resamples `4h` from it.
 */
export async function refreshRecentLiveCandles(
  timeframe: Timeframe
): Promise<RefreshLiveResult> {
  const existing = getSharedLiveCache(timeframe, {allowExpired: true});
  if (!existing || existing.chartCandles.length < 60) {
    const dataset = await loadMarketCandles(timeframe, {forceRefresh: true});
    return {
      dataset,
      addedBars: dataset.chartCandles.length,
      refreshed: !dataset.rateLimited,
    };
  }

  const liveFeedAvailable = isTwelveDataConfigured();
  if (!liveFeedAvailable) {
    const h1Res = resolveCachedH1WithoutNetwork(existing.chartCandles, existing);
    const candles4h = resampleCandles(h1Res.candles, 240);
    const expiresAt = new Date(existing.fetchedAt + SHARED_LIVE_CACHE_TTL_MS).toISOString();
    return {
      dataset: {
        sourceUsed: 'live',
        liveFeedAvailable: false,
        h1Source: h1Res.h1Source,
        h1BarCount: h1Res.barCount,
        h1CachedAt: h1Res.cachedAt,
        rateLimited: true,
        servedFromStaleCache: true,
        cacheExpiresAt: expiresAt,
        deepHistoryActive: existing.deepHistoryActive,
        deepHistoryCachedUntil: existing.deepHistoryActive ? expiresAt : null,
        fallbackNotice:
          'TWELVE_DATA_API_KEY is not set in server Secrets — showing last cached LIVE candles.',
        chartCandles: existing.chartCandles,
        candles1h: h1Res.candles,
        candles4h,
      },
      addedBars: 0,
      refreshed: false,
    };
  }

  const cleanExistingChart = filterActiveMarketBars(existing.chartCandles);
  const tdInterval: TwelveDataInterval = timeframe === '15m' ? '15min' : '5min';
  const prevLen = cleanExistingChart.length;
  const prevLastTime = cleanExistingChart[prevLen - 1]?.time ?? 0;

  try {
    // Strictly 1 Twelve Data API call (outputsize=100, timezone=UTC); closed-market bars filtered immediately
    const recentBars = await fetchTwelveDataSeries(tdInterval, 100);
    const mergedChart = mergeAndDedupeCandles([cleanExistingChart, recentBars], tdInterval);

    // Preserve independent native 1h cache with 0 extra 1h API calls (scrub any stale weekend bars if present)
    const cachedNativeH1 = getNativeH1Cache({allowExpired: true});
    let h1Candles: Candle[];
    let h1Source: H1DataSource;
    let h1CachedAt: string | null;

    if (cachedNativeH1 && cachedNativeH1.candles.length >= 50) {
      h1Candles = filterActiveMarketBars(cachedNativeH1.candles);
      if (h1Candles.length !== cachedNativeH1.candles.length) {
        setNativeH1Cache(h1Candles, cachedNativeH1.fetchedAt);
      }
      h1Source = 'NATIVE_1H';
      h1CachedAt = new Date(cachedNativeH1.fetchedAt).toISOString();
    } else {
      const recent1h = resampleCandles(mergedChart.slice(-600), 60);
      const cleanExisting1h = filterActiveMarketBars(existing.candles1h);
      h1Candles =
        cleanExisting1h.length >= 50
          ? mergeAndDedupeCandles([cleanExisting1h, recent1h], '1h')
          : resampleCandles(mergedChart, 60);
      h1Source = 'RESAMPLED_FALLBACK';
      h1CachedAt = null;
    }

    const candles4h = resampleCandles(h1Candles, 240);

    const fetchedAt = Date.now();
    const updatedPayload: SharedLiveCachePayload = {
      timeframe,
      fetchedAt,
      deepHistoryActive: existing.deepHistoryActive,
      chartCandles: mergedChart,
      candles1h: h1Candles,
      candles4h,
      h1Source,
      h1BarCount: h1Candles.length,
      h1CachedAt,
      volumePreserved: true,
      weekendFiltered: true,
    };
    setSharedLiveCache(updatedPayload);

    // Also update live quote cache from newest bar if no fresher quote exists
    const newestBar = mergedChart[mergedChart.length - 1];
    if (newestBar && (!cachedQuote || fetchedAt - cachedQuote.fetchedAt >= LIVE_QUOTE_CACHE_TTL_MS)) {
      cachedQuote = {
        price: Math.round(newestBar.close * 100) / 100,
        fetchedAt,
        timestamp: new Date(newestBar.time * 1000).toISOString(),
      };
    }

    const addedBars = mergedChart.filter((c) => c.time > prevLastTime).length;
    const expiresAt = new Date(fetchedAt + SHARED_LIVE_CACHE_TTL_MS).toISOString();
    return {
      dataset: {
        sourceUsed: 'live',
        liveFeedAvailable: true,
        h1Source,
        h1BarCount: h1Candles.length,
        h1CachedAt,
        rateLimited: false,
        servedFromStaleCache: false,
        cacheExpiresAt: expiresAt,
        deepHistoryActive: updatedPayload.deepHistoryActive,
        deepHistoryCachedUntil: updatedPayload.deepHistoryActive ? expiresAt : null,
        chartCandles: updatedPayload.chartCandles,
        candles1h: updatedPayload.candles1h,
        candles4h: updatedPayload.candles4h,
      },
      addedBars,
      refreshed: true,
    };
  } catch (err) {
    const safeErr = sanitizeErrorMessage(err, 'rate limit or network timeout');
    const h1Res = resolveCachedH1WithoutNetwork(existing.chartCandles, existing);
    const candles4h = resampleCandles(h1Res.candles, 240);
    const expiresAt = new Date(existing.fetchedAt + SHARED_LIVE_CACHE_TTL_MS).toISOString();
    return {
      dataset: {
        sourceUsed: 'live',
        liveFeedAvailable: true,
        h1Source: h1Res.h1Source,
        h1BarCount: h1Res.barCount,
        h1CachedAt: h1Res.cachedAt,
        rateLimited: true,
        servedFromStaleCache: true,
        cacheExpiresAt: expiresAt,
        deepHistoryActive: existing.deepHistoryActive,
        deepHistoryCachedUntil: existing.deepHistoryActive ? expiresAt : null,
        fallbackNotice: `Live Feed Busy (${safeErr}) — Keeping existing cached LIVE candles intact.`,
        chartCandles: existing.chartCandles,
        candles1h: h1Res.candles,
        candles4h,
      },
      addedBars: 0,
      refreshed: false,
    };
  }
}

/**
 * Unloads the 60D Deep History cache for a timeframe back down to the lightweight standard
 * 5,000-bar live window using ZERO Twelve Data API calls. Preserves the independent native `1h` cache.
 */
export function unloadDeepHistoryCache(timeframe: Timeframe): SharedLiveCachePayload | null {
  const existing = getSharedLiveCache(timeframe, {allowExpired: true});
  if (!existing) return null;

  const cleanChart = filterActiveMarketBars(existing.chartCandles);
  const trimmedChart = cleanChart.length > 5000 ? cleanChart.slice(-5000) : cleanChart;
  const h1Res = resolveCachedH1WithoutNetwork(trimmedChart, existing);
  const cleanH1 = filterActiveMarketBars(h1Res.candles);
  const candles4h = resampleCandles(cleanH1, 240);

  const trimmedPayload: SharedLiveCachePayload = {
    timeframe,
    fetchedAt: existing.fetchedAt,
    deepHistoryActive: false,
    chartCandles: trimmedChart,
    candles1h: cleanH1,
    candles4h,
    h1Source: h1Res.h1Source,
    h1BarCount: cleanH1.length,
    h1CachedAt: h1Res.cachedAt,
    volumePreserved: true,
    weekendFiltered: true,
  };

  setSharedLiveCache(trimmedPayload);
  return trimmedPayload;
}

