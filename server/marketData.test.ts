import test from 'node:test';
import assert from 'node:assert/strict';
import type {Candle} from '../shared/types';
import {
  buildTwelveDataUrl,
  clearMarketDataCaches,
  fetchLiveGoldQuote,
  fetchNativeH1Candles,
  filterActiveMarketBars,
  formatTwelveDataUtcDate,
  isNativeH1CacheFresh,
  LiveFeedRateLimitError,
  loadMarketCandles,
  mergeAndDedupeCandles,
  setNativeH1Cache,
  setSharedLiveCache,
} from './marketData';

function makeSyntheticCandles(count: number, startSec = 1_700_000_000, stepSec = 300): Candle[] {
  const out: Candle[] = [];
  let t = startSec;
  while (out.length < count) {
    const base = 3700 + Math.sin(out.length / 5) * 4;
    const candidate: Candle = {
      time: t,
      open: Number(base.toFixed(2)),
      high: Number((base + 1.5).toFixed(2)),
      low: Number((base - 1.5).toFixed(2)),
      close: Number((base + 0.4).toFixed(2)),
      volume: 120 + (out.length % 40),
    };
    if (filterActiveMarketBars([candidate]).length === 1) {
      out.push(candidate);
    }
    t += stepSec;
  }
  return out;
}

/**
 * Returns a deterministic active weekday NY-session UTC timestamp strictly in the past
 * (Wednesday 15:00 UTC = 10:00 EST / 11:00 EDT) so tests pass identically on weekends and weekdays.
 */
function getRecentActiveWeekdaySec(): number {
  const d = new Date(Date.now() - 24 * 3600 * 1000);
  d.setUTCHours(15, 0, 0, 0);
  while (d.getUTCDay() !== 3) {
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return Math.floor(d.getTime() / 1000);
}

test('buildTwelveDataUrl always sets timezone=UTC, symbol=XAU/USD, outputsize, and optional end_date', () => {
  const urlStr = buildTwelveDataUrl({
    interval: '5min',
    outputsize: 5000,
    apiKey: 'test-key-123',
    endDate: '2026-11-15 14:30:00',
  });
  const parsed = new URL(urlStr);
  assert.equal(parsed.searchParams.get('symbol'), 'XAU/USD');
  assert.equal(parsed.searchParams.get('interval'), '5min');
  assert.equal(parsed.searchParams.get('outputsize'), '5000');
  assert.equal(parsed.searchParams.get('timezone'), 'UTC');
  assert.equal(parsed.searchParams.get('end_date'), '2026-11-15 14:30:00');
});

test('formatTwelveDataUtcDate produces strict UTC YYYY-MM-DD HH:mm:ss string', () => {
  const ts = Date.UTC(2026, 10, 5, 8, 4, 59) / 1000;
  assert.equal(formatTwelveDataUtcDate(ts), '2026-11-05 08:04:59');
});

test('mergeAndDedupeCandles stitches paginated batches chronologically, deduplicates, and drops forming bar', () => {
  const nowSec = 1_700_001_000;
  const bar1 = {time: nowSec - 900, open: 3700, high: 3705, low: 3699, close: 3702, volume: 1};
  const bar2 = {time: nowSec - 600, open: 3702, high: 3706, low: 3701, close: 3704, volume: 1};
  const bar3 = {time: nowSec - 300, open: 3704, high: 3708, low: 3703, close: 3707, volume: 1};
  const forming = {time: nowSec - 120, open: 3707, high: 3709, low: 3706, close: 3708, volume: 1};

  const merged = mergeAndDedupeCandles(
    [
      [bar3, forming, bar2],
      [bar2, bar1],
    ],
    '5min',
    nowSec
  );

  assert.equal(merged.length, 3);
  assert.deepEqual(
    merged.map((c) => c.time),
    [bar1.time, bar2.time, bar3.time]
  );
});

test('shared 60-minute cache reuses Deep History with zero extra API calls and never serves fake candles on rate limit', async () => {
  const prevTd = process.env.TWELVE_DATA_API_KEY;
  const origFetch = globalThis.fetch;
  clearMarketDataCaches();

  let fetchCalls = 0;
  try {
    process.env.TWELVE_DATA_API_KEY = 'td_test_cache_key';

    const chartCandles = makeSyntheticCandles(200);
    const candles1h = makeSyntheticCandles(80, 1_700_000_000, 3600);
    const candles4h = makeSyntheticCandles(40, 1_700_000_000, 14400);
    setNativeH1Cache(candles1h, Date.now());
    setSharedLiveCache({
      timeframe: '5m',
      fetchedAt: Date.now(),
      deepHistoryActive: true,
      chartCandles,
      candles1h,
      candles4h,
      h1Source: 'NATIVE_1H',
      h1BarCount: candles1h.length,
      h1CachedAt: new Date().toISOString(),
    });

    globalThis.fetch = (async () => {
      fetchCalls++;
      return new Response(
        JSON.stringify({status: 'error', code: 429, message: 'API credits rate limit exceeded'}),
        {status: 429, headers: {'Content-Type': 'application/json'}}
      );
    }) as typeof fetch;

    const chartLoad = await loadMarketCandles('5m');
    const auditLoad = await loadMarketCandles('5m');
    assert.equal(fetchCalls, 0);
    assert.equal(chartLoad.sourceUsed, 'live');
    assert.equal(chartLoad.h1Source, 'NATIVE_1H');
    assert.equal(chartLoad.h1BarCount, 80);
    assert.equal(chartLoad.deepHistoryActive, true);
    assert.equal(auditLoad.chartCandles.length, chartLoad.chartCandles.length);

    // Force refresh hitting HTTP 429 serves last cached LIVE candles
    const staleRes = await loadMarketCandles('5m', {forceRefresh: true});
    assert.equal(fetchCalls > 0, true);
    assert.equal(staleRes.sourceUsed, 'live');
    assert.equal(staleRes.rateLimited, true);
    assert.equal(staleRes.servedFromStaleCache, true);
    assert.equal(staleRes.chartCandles.length, 200);

    // Cold cache hitting HTTP 429 throws LiveFeedRateLimitError (never fake candles)
    clearMarketDataCaches();
    await assert.rejects(
      () => loadMarketCandles('5m'),
      (err: unknown) => err instanceof LiveFeedRateLimitError && err.rateLimited === true
    );
  } finally {
    globalThis.fetch = origFetch;
    clearMarketDataCaches();
    if (prevTd === undefined) delete process.env.TWELVE_DATA_API_KEY;
    else process.env.TWELVE_DATA_API_KEY = prevTd;
  }
});

test('fetchLiveGoldQuote caches Twelve Data /price for 15s and falls back to last cached candle if rate-limited', async () => {
  const prevTd = process.env.TWELVE_DATA_API_KEY;
  const origFetch = globalThis.fetch;
  clearMarketDataCaches();

  let calls = 0;
  try {
    process.env.TWELVE_DATA_API_KEY = 'td_test_quote_key';
    globalThis.fetch = (async () => {
      calls++;
      return new Response(JSON.stringify({price: '3742.85'}), {
        status: 200,
        headers: {'Content-Type': 'application/json'},
      });
    }) as typeof fetch;

    const q1 = await fetchLiveGoldQuote();
    const q2 = await fetchLiveGoldQuote();
    assert.equal(calls, 1);
    assert.equal(q1.price, 3742.85);
    assert.equal(q2.price, 3742.85);
    assert.equal(q1.source, 'quote');
    assert.equal(q1.stale, false);

    // Clear quote cache, seed candle cache, and mock rate limit -> falls back to last cached closed 5m close
    clearMarketDataCaches();
    const chartCandles = makeSyntheticCandles(10);
    setSharedLiveCache({
      timeframe: '5m',
      fetchedAt: Date.now(),
      deepHistoryActive: false,
      chartCandles,
      candles1h: [],
      candles4h: [],
    });
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({status: 'error', code: 429, message: 'Rate limit'}), {
        status: 429,
        headers: {'Content-Type': 'application/json'},
      })) as typeof fetch;

    const fallbackQ = await fetchLiveGoldQuote();
    assert.equal(fallbackQ.price, chartCandles[chartCandles.length - 1].close);
    assert.equal(fallbackQ.source, 'cached_candle');
    assert.equal(fallbackQ.stale, true);
  } finally {
    globalThis.fetch = origFetch;
    clearMarketDataCaches();
    if (prevTd === undefined) delete process.env.TWELVE_DATA_API_KEY;
    else process.env.TWELVE_DATA_API_KEY = prevTd;
  }
});

test('refreshRecentLiveCandles makes 1 outputsize=100 call and merges onto existing 60D Deep cache without clearing it', async () => {
  const prevTd = process.env.TWELVE_DATA_API_KEY;
  const origFetch = globalThis.fetch;
  clearMarketDataCaches();

  const requestedUrls: string[] = [];
  try {
    process.env.TWELVE_DATA_API_KEY = 'td_test_refresh_key';

    // Seed a 60D Deep History cache with 6,000 active-market bars ending on an active weekday
    const alignedEnd = getRecentActiveWeekdaySec();
    const startSec = alignedEnd - 9_000 * 300;
    const existingChart = makeSyntheticCandles(6000, startSec, 300).filter((c) => c.time <= alignedEnd);
    const actualLastTime = existingChart[existingChart.length - 1].time;
    const existing1h = makeSyntheticCandles(400, startSec, 3600);
    const existing4h = makeSyntheticCandles(100, startSec, 14400);

    setNativeH1Cache(existing1h, Date.now());
    setSharedLiveCache({
      timeframe: '5m',
      fetchedAt: Date.now() - 10 * 60 * 1000,
      deepHistoryActive: true,
      chartCandles: existingChart,
      candles1h: existing1h,
      candles4h: existing4h,
      h1Source: 'NATIVE_1H',
      h1BarCount: existing1h.length,
      h1CachedAt: new Date().toISOString(),
    });

    // Mock Twelve Data returning 2 brand-new closed weekday 5m bars + 1 overlapping bar + 1 Sunday weekend glitch bar
    const newBar1Sec = actualLastTime + 300;
    const newBar2Sec = actualLastTime + 600;
    const sundayGlitchSec = Date.UTC(2026, 11, 6, 14, 0, 0) / 1000; // Sunday 09:00 EST (must be filtered out!)
    const toTdUtc = (sec: number) => formatTwelveDataUtcDate(sec);

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      return new Response(
        JSON.stringify({
          status: 'ok',
          values: [
            {datetime: toTdUtc(sundayGlitchSec), open: '3729.00', high: '3729.23', low: '3729.00', close: '3729.23'},
            {datetime: toTdUtc(newBar2Sec), open: '3735.0', high: '3737.0', low: '3734.0', close: '3736.5'},
            {datetime: toTdUtc(newBar1Sec), open: '3733.0', high: '3735.5', low: '3732.0', close: '3735.0'},
            {datetime: toTdUtc(actualLastTime), open: '3731.0', high: '3733.5', low: '3730.0', close: '3733.0'},
          ],
        }),
        {status: 200, headers: {'Content-Type': 'application/json'}}
      );
    }) as typeof fetch;

    const {refreshRecentLiveCandles, unloadDeepHistoryCache} = await import('./marketData');
    const res = await refreshRecentLiveCandles('5m');

    // Strictly 1 Twelve Data API call with outputsize=100 & timezone=UTC
    assert.equal(requestedUrls.length, 1);
    const parsed = new URL(requestedUrls[0]);
    assert.equal(parsed.searchParams.get('outputsize'), '100');
    assert.equal(parsed.searchParams.get('timezone'), 'UTC');
    assert.equal(res.refreshed, true);
    assert.equal(res.addedBars, 2);
    assert.equal(res.dataset.h1Source, 'NATIVE_1H');
    assert.equal(res.dataset.deepHistoryActive, true);
    assert.equal(res.dataset.chartCandles.length, existingChart.length + 2);
    assert.equal(
      res.dataset.chartCandles.some((c) => c.time === sundayGlitchSec),
      false,
      'Sunday weekend glitch bar must be filtered out during Refresh Live'
    );
    assert.equal(res.dataset.chartCandles[res.dataset.chartCandles.length - 1].close, 3736.5);
    assert.equal(
      res.dataset.chartCandles[res.dataset.chartCandles.length - 1].volume,
      0,
      'Missing Twelve Data spot volume must be preserved as 0 so Range-Proxy VWAP activates'
    );

    // Now test Unload Deep -> trims back to <= 5,000 bars with ZERO additional API calls while keeping Native 1h intact
    const trimmed = unloadDeepHistoryCache('5m');
    assert.ok(trimmed);
    assert.equal(trimmed.deepHistoryActive, false);
    assert.equal(trimmed.chartCandles.length, Math.min(5000, existingChart.length + 2));
    assert.equal(trimmed.h1Source, 'NATIVE_1H');

    const postUnload = await loadMarketCandles('5m', {deepHistory: false});
    assert.equal(requestedUrls.length, 1); // ZERO extra API calls!
    assert.equal(postUnload.deepHistoryActive, false);
    assert.equal(postUnload.h1Source, 'NATIVE_1H');
    assert.equal(postUnload.chartCandles.length, Math.min(5000, existingChart.length + 2));
  } finally {
    globalThis.fetch = origFetch;
    clearMarketDataCaches();
    if (prevTd === undefined) delete process.env.TWELVE_DATA_API_KEY;
    else process.env.TWELVE_DATA_API_KEY = prevTd;
  }
});

test('fetchNativeH1Candles uses symbol=XAU/USD&interval=1h&outputsize=5000&timezone=UTC, caches per UTC hour, and falls back gracefully on 429', async () => {
  const prevTd = process.env.TWELVE_DATA_API_KEY;
  const origFetch = globalThis.fetch;
  clearMarketDataCaches();

  const h1Calls: string[] = [];
  try {
    process.env.TWELVE_DATA_API_KEY = 'td_test_native_h1_key';

    // Anchor at 14:10 UTC so we can deterministically test same-hour cache hit & next-hour rollover
    const hour14Min10Ms = Date.UTC(2026, 11, 10, 14, 10, 0);
    const hour14Min55Ms = Date.UTC(2026, 11, 10, 14, 55, 0);
    const hour15Min02Ms = Date.UTC(2026, 11, 10, 15, 2, 0);

    const makeTdValues = (count: number, endSec: number) => {
      const rows: Array<{datetime: string; open: string; high: string; low: string; close: string}> = [];
      let ts = endSec;
      while (rows.length < count) {
        const px = 3700 + (count - rows.length) * 0.5;
        if (filterActiveMarketBars([{time: ts, open: px, high: px + 2, low: px - 2, close: px + 0.8, volume: 0}]).length === 1) {
          rows.push({
            datetime: formatTwelveDataUtcDate(ts),
            open: px.toFixed(2),
            high: (px + 2).toFixed(2),
            low: (px - 2).toFixed(2),
            close: (px + 0.8).toFixed(2),
          });
        }
        ts -= 3600;
      }
      return rows;
    };

    let shouldRateLimit = false;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      h1Calls.push(String(input));
      if (shouldRateLimit) {
        return new Response(
          JSON.stringify({status: 'error', code: 429, message: 'API credits rate limit exceeded'}),
          {status: 429, headers: {'Content-Type': 'application/json'}}
        );
      }
      return new Response(
        JSON.stringify({
          status: 'ok',
          values: makeTdValues(80, Math.floor(hour14Min10Ms / 1000) - 3600),
        }),
        {status: 200, headers: {'Content-Type': 'application/json'}}
      );
    }) as typeof fetch;

    const first = await fetchNativeH1Candles({nowMs: hour14Min10Ms});
    assert.equal(h1Calls.length, 1);
    const parsed = new URL(h1Calls[0]);
    assert.equal(parsed.searchParams.get('symbol'), 'XAU/USD');
    assert.equal(parsed.searchParams.get('interval'), '1h');
    assert.equal(parsed.searchParams.get('outputsize'), '5000');
    assert.equal(parsed.searchParams.get('timezone'), 'UTC');
    assert.equal(first.h1Source, 'NATIVE_1H');
    assert.equal(first.barCount, 80);
    assert.ok(first.cachedAt);

    // Same UTC hour (14:55 UTC) -> ZERO extra API calls
    const sameHour = await fetchNativeH1Candles({nowMs: hour14Min55Ms});
    assert.equal(h1Calls.length, 1);
    assert.equal(sameHour.h1Source, 'NATIVE_1H');
    assert.equal(sameHour.stale, false);

    // Verify pure freshness helper across hour boundary
    const fakeEntry = {fetchedAt: hour14Min10Ms, utcHourBucket: Math.floor(hour14Min10Ms / 3_600_000), candles: first.candles};
    assert.equal(isNativeH1CacheFresh(fakeEntry, hour14Min55Ms), true);
    assert.equal(isNativeH1CacheFresh(fakeEntry, hour15Min02Ms), false);

    // Next UTC hour (15:02 UTC) hitting 429 -> keeps serving last cached NATIVE_1H (never fake data)
    shouldRateLimit = true;
    const staleNative = await fetchNativeH1Candles({nowMs: hour15Min02Ms});
    assert.equal(h1Calls.length, 2);
    assert.equal(staleNative.h1Source, 'NATIVE_1H');
    assert.equal(staleNative.barCount, 80);
    assert.equal(staleNative.stale, true);

    // Cold H1 cache hitting 429 -> falls back cleanly to resampled 1h from cached 5m bars
    clearMarketDataCaches();
    const fallback5m = makeSyntheticCandles(240, 1_700_000_000, 300);
    const resampledFb = await fetchNativeH1Candles({
      nowMs: hour15Min02Ms,
      fallbackCandles: fallback5m,
    });
    assert.equal(resampledFb.h1Source, 'RESAMPLED_FALLBACK');
    assert.ok(resampledFb.barCount >= 18);
    assert.equal(resampledFb.stale, true);
  } finally {
    globalThis.fetch = origFetch;
    clearMarketDataCaches();
    if (prevTd === undefined) delete process.env.TWELVE_DATA_API_KEY;
    else process.env.TWELVE_DATA_API_KEY = prevTd;
  }
});

test('loadMarketCandles spaces initial 1h fetch by >=1s after 5m fetch, derives 4h from native 1h with 0 4h calls, and never refetches 1h during same-hour 5m cron scans', async () => {
  const prevTd = process.env.TWELVE_DATA_API_KEY;
  const origFetch = globalThis.fetch;
  clearMarketDataCaches();

  const callLog: Array<{interval: string; outputsize: string; ts: number}> = [];
  try {
    process.env.TWELVE_DATA_API_KEY = 'td_test_spacing_key';
    const weekdayAnchorSec = getRecentActiveWeekdaySec();
    const aligned5mEnd = Math.floor(weekdayAnchorSec / 300) * 300;
    const aligned1hEnd = Math.floor((weekdayAnchorSec - 3600) / 3600) * 3600;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const u = new URL(String(input));
      const interval = u.searchParams.get('interval') || '';
      const outputsize = u.searchParams.get('outputsize') || '';
      callLog.push({interval, outputsize, ts: Date.now()});

      const stepSec = interval === '1h' ? 3600 : 300;
      const count = 120;
      let ts = interval === '1h' ? aligned1hEnd : aligned5mEnd;
      const values: Array<{datetime: string; open: string; high: string; low: string; close: string}> = [];
      while (values.length < count) {
        const px = 3710 + Math.sin(values.length / 4) * 3;
        if (filterActiveMarketBars([{time: ts, open: px, high: px + 1.5, low: px - 1.5, close: px + 0.4, volume: 0}]).length === 1) {
          values.push({
            datetime: formatTwelveDataUtcDate(ts),
            open: px.toFixed(2),
            high: (px + 1.5).toFixed(2),
            low: (px - 1.5).toFixed(2),
            close: (px + 0.4).toFixed(2),
          });
        }
        ts -= stepSec;
      }

      return new Response(JSON.stringify({status: 'ok', values}), {
        status: 200,
        headers: {'Content-Type': 'application/json'},
      });
    }) as typeof fetch;

    // 1. Initial cold load: fetches 5min (outputsize=5000), waits >=1000ms, fetches 1h (outputsize=5000), ZERO 4h calls
    const initial = await loadMarketCandles('5m');
    assert.equal(callLog.length, 2);
    assert.equal(callLog[0].interval, '5min');
    assert.equal(callLog[1].interval, '1h');
    assert.equal(callLog[1].outputsize, '5000');
    assert.ok(
      callLog[1].ts - callLog[0].ts >= 900,
      `Expected >= ~1s spacing between 5m and 1h fetch, got ${callLog[1].ts - callLog[0].ts}ms`
    );
    assert.equal(initial.h1Source, 'NATIVE_1H');
    assert.equal(initial.h1BarCount, 120);
    assert.ok(initial.candles4h.length >= 25, 'Expected 4h bars resampled from native 1h');
    assert.equal(callLog.some((c) => c.interval === '4h'), false);

    // 2. Intermediate 5m cron scan inside the same UTC hour (forceRefresh / maxCacheAgeMs=0) -> refreshes ONLY 5min, ZERO extra 1h calls!
    const cronScan = await loadMarketCandles('5m', {forceRefresh: true});
    assert.equal(callLog.length, 3);
    assert.equal(callLog[2].interval, '5min');
    assert.equal(callLog.filter((c) => c.interval === '1h').length, 1);
    assert.equal(cronScan.h1Source, 'NATIVE_1H');
    assert.equal(cronScan.h1BarCount, 120);
  } finally {
    globalThis.fetch = origFetch;
    clearMarketDataCaches();
    if (prevTd === undefined) delete process.env.TWELVE_DATA_API_KEY;
    else process.env.TWELVE_DATA_API_KEY = prevTd;
  }
});

test('filterActiveMarketBars strips Gold weekend closure (Fri >=17:00 NY through Sun <18:00 NY) in EST & EDT and flat Mon-Thu 17:00 NY maintenance bars', () => {
  const bar = (utcMs: number, range = 2.0): Candle => ({
    time: Math.floor(utcMs / 1000),
    open: 3730,
    high: Number((3730 + range).toFixed(2)),
    low: 3730,
    close: Number((3730 + range * 0.5).toFixed(2)),
    volume: 0,
  });

  // --- Winter EST (UTC-5): Dec 4 (Fri) -> Dec 6 (Sun) 2026 ---
  const fri1655Est = bar(Date.UTC(2026, 11, 4, 21, 55, 0), 1.5); // KEEP (Fri 16:55 EST)
  const fri1700Est = bar(Date.UTC(2026, 11, 4, 22, 0, 0), 0.23); // DROP (Fri 17:00 EST)
  const satNoonEst = bar(Date.UTC(2026, 11, 5, 17, 0, 0), 0.23); // DROP (Sat 12:00 EST)
  const sun0900Est = bar(Date.UTC(2026, 11, 6, 14, 0, 0), 0.23); // DROP (Sun 09:00 EST barcode glitch)
  const sun1755Est = bar(Date.UTC(2026, 11, 6, 22, 55, 0), 0.23); // DROP (Sun 17:55 EST)
  const sun1800Est = bar(Date.UTC(2026, 11, 6, 23, 0, 0), 2.5); // KEEP (Sun 18:00 EST reopen)

  // --- Summer EDT (UTC-4): Jul 3 (Fri) -> Jul 5 (Sun) 2026 ---
  const fri1655Edt = bar(Date.UTC(2026, 6, 3, 20, 55, 0), 1.5); // KEEP (Fri 16:55 EDT)
  const fri1700Edt = bar(Date.UTC(2026, 6, 3, 21, 0, 0), 0.23); // DROP (Fri 17:00 EDT)
  const sun1755Edt = bar(Date.UTC(2026, 6, 5, 21, 55, 0), 0.23); // DROP (Sun 17:55 EDT)
  const sun1800Edt = bar(Date.UTC(2026, 6, 5, 22, 0, 0), 2.5); // KEEP (Sun 18:00 EDT reopen)

  // --- Mon-Thu 17:00-17:59 NY daily maintenance pause ---
  const tue1715EstFlat = bar(Date.UTC(2026, 11, 8, 22, 15, 0), 0.03); // DROP (range < 0.05)
  const tue1720EstEdge = bar(Date.UTC(2026, 11, 8, 22, 20, 0), 0.05); // KEEP (range === 0.05)
  const tue1725EstActive = bar(Date.UTC(2026, 11, 8, 22, 25, 0), 0.8); // KEEP (range >= 0.05)
  const tue1000EstNarrow = bar(Date.UTC(2026, 11, 8, 15, 0, 0), 0.02); // KEEP (active NY morning hour)

  const filtered = filterActiveMarketBars([
    fri1655Est,
    fri1700Est,
    satNoonEst,
    sun0900Est,
    sun1755Est,
    sun1800Est,
    fri1655Edt,
    fri1700Edt,
    sun1755Edt,
    sun1800Edt,
    tue1715EstFlat,
    tue1720EstEdge,
    tue1725EstActive,
    tue1000EstNarrow,
  ]);

  assert.deepEqual(
    filtered.map((c) => c.time),
    [
      fri1655Est.time,
      sun1800Est.time,
      fri1655Edt.time,
      sun1800Edt.time,
      tue1720EstEdge.time,
      tue1725EstActive.time,
      tue1000EstNarrow.time,
    ]
  );
});

