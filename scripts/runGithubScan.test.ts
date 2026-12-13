import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GITHUB_SCAN_1H_OUTPUTSIZE,
  GITHUB_SCAN_5M_OUTPUTSIZE,
  GITHUB_SCAN_FETCH_SPACING_MS,
  runGithubScanner,
} from './runGithubScan.ts';

function formatUtcDatetime(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(
    d.getUTCHours()
  )}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

function buildWeekdayCandles(
  count: number,
  stepSec: number,
  endUtcSec: number
): Array<{datetime: string; open: string; high: string; low: string; close: string}> {
  const rows: Array<{datetime: string; open: string; high: string; low: string; close: string}> = [];
  let price = 3700;
  // Walk backwards from endUtcSec skipping Sat/Sun UTC so bars stay inside active weekday sessions
  let t = endUtcSec;
  while (rows.length < count) {
    const day = new Date(t * 1000).getUTCDay();
    if (day !== 0 && day !== 6) {
      const open = price;
      const close = price + 0.4;
      const high = Math.max(open, close) + 1.2;
      const low = Math.min(open, close) - 1.1;
      rows.push({
        datetime: formatUtcDatetime(t),
        open: open.toFixed(2),
        high: high.toFixed(2),
        low: low.toFixed(2),
        close: close.toFixed(2),
      });
      price = open - 0.15;
    }
    t -= stepSec;
  }
  return rows;
}

test('runGithubScanner fetches 5m (500, UTC) and Native 1h (300, UTC) spaced 1s apart, filters weekend bars, and respects FORCE_TEST', async () => {
  // Wednesday 2026-12-09 14:00:00 UTC (09:00 AM NY — active weekday session)
  const latest5mOpen = Math.floor(Date.UTC(2026, 11, 9, 14, 0, 0) / 1000);
  const nowSec = latest5mOpen + 300 + 30; // 30s after latest 5m bar closed

  const fiveMinRows = buildWeekdayCandles(240, 300, latest5mOpen);
  // Inject a Saturday closed-market weekend bar to verify filterActiveMarketBars removes it
  fiveMinRows.push({
    datetime: '2026-12-05 15:00:00',
    open: '3700.00',
    high: '3700.20',
    low: '3700.00',
    close: '3700.10',
  });
  const h1Rows = buildWeekdayCandles(120, 3600, Math.floor(Date.UTC(2026, 11, 9, 13, 0, 0) / 1000));

  const requestedUrls: string[] = [];
  const sleepDelays: number[] = [];
  const sentMessages: string[] = [];

  const mockFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    requestedUrls.push(url);
    const isH1 = url.includes('interval=1h');
    return new Response(
      JSON.stringify({
        status: 'ok',
        values: isH1 ? h1Rows : fiveMinRows,
      }),
      {status: 200, headers: {'Content-Type': 'application/json'}}
    );
  }) as typeof fetch;

  const logs: string[] = [];
  const summaryNormal = await runGithubScanner({
    env: {
      TWELVE_DATA_API_KEY: 'test-td-key-secret',
      TELEGRAM_BOT_TOKEN: '12345:test-bot',
      TELEGRAM_CHAT_IDS: '999999',
      FORCE_TEST: 'false',
    },
    nowSec,
    fetchFn: mockFetch,
    sleepFn: async (ms) => {
      sleepDelays.push(ms);
    },
    sendTelegramFn: async (html) => {
      sentMessages.push(html);
      return {ok: true, sentCount: 1, failedCount: 0, message: 'Sent to 1 chat'};
    },
    logger: (line) => logs.push(line),
  });

  assert.equal(requestedUrls.length, 2);
  assert.ok(requestedUrls[0].includes('interval=5min'));
  assert.ok(requestedUrls[0].includes(`outputsize=${GITHUB_SCAN_5M_OUTPUTSIZE}`));
  assert.ok(requestedUrls[0].includes('timezone=UTC'));
  assert.ok(requestedUrls[1].includes('interval=1h'));
  assert.ok(requestedUrls[1].includes(`outputsize=${GITHUB_SCAN_1H_OUTPUTSIZE}`));
  assert.ok(requestedUrls[1].includes('timezone=UTC'));
  assert.deepEqual(sleepDelays, [GITHUB_SCAN_FETCH_SPACING_MS]);
  assert.equal(summaryNormal.ok, true);
  // Saturday bar must be filtered out (raw had 241, active <= 240)
  assert.equal(summaryNormal.raw5mBars, 241);
  assert.ok(summaryNormal.active5mBars <= 240);
  // Ensure API key never leaks into logs
  assert.equal(logs.some((l) => l.includes('test-td-key-secret')), false);

  // Now run with FORCE_TEST=true (simulating weekend test) and verify Telegram sends!
  sentMessages.length = 0;
  const summaryForce = await runGithubScanner({
    env: {
      TWELVE_DATA_API_KEY: 'test-td-key-secret',
      TELEGRAM_BOT_TOKEN: '12345:test-bot',
      TELEGRAM_CHAT_IDS: '999999',
      FORCE_TEST: 'true',
    },
    nowSec: nowSec + 48 * 3600, // 48 hours later (weekend)
    fetchFn: mockFetch,
    sleepFn: async () => {},
    sendTelegramFn: async (html) => {
      sentMessages.push(html);
      return {ok: true, sentCount: 1, failedCount: 0, message: 'Sent to 1 chat'};
    },
    logger: () => {},
  });

  assert.equal(summaryForce.ok, true);
  assert.equal(summaryForce.forceTest, true);
  assert.equal(summaryForce.telegramSent, true);
  assert.equal(sentMessages.length, 1);
  assert.ok(sentMessages[0].includes('GITHUB ACTIONS FORCE TEST'));
});

test('runGithubScanner never falls back to simulated data when API key is missing or rate-limited and redacts secrets', async () => {
  const logs: string[] = [];
  const missingSummary = await runGithubScanner({
    env: {FORCE_TEST: 'false'},
    logger: (line) => logs.push(line),
  });
  assert.equal(missingSummary.ok, false);
  assert.equal(missingSummary.signalStatus, 'MISSING_API_KEY');
  assert.equal(missingSummary.telegramSent, false);

  const errorLogs: string[] = [];
  const rateLimitedSummary = await runGithubScanner({
    env: {
      TWELVE_DATA_API_KEY: 'super-secret-apikey-999',
      FORCE_TEST: 'false',
    },
    fetchFn: (async () =>
      new Response(
        JSON.stringify({
          status: 'error',
          code: 429,
          message: 'You have run out of API credits for apikey=super-secret-apikey-999',
        }),
        {status: 429, headers: {'Content-Type': 'application/json'}}
      )) as typeof fetch,
    logger: (line) => errorLogs.push(line),
  });

  assert.equal(rateLimitedSummary.ok, false);
  assert.equal(rateLimitedSummary.signalStatus, 'FETCH_ERROR');
  assert.equal(rateLimitedSummary.telegramSent, false);
  assert.equal(
    errorLogs.some((line) => line.includes('super-secret-apikey-999')),
    false
  );
});
