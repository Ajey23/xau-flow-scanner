import path from 'path';
import {pathToFileURL} from 'url';
import type {Candle, SignalCard, StrategyConfig} from '../shared/types.ts';
import {resampleCandles} from '../server/candleUtils.ts';
import {
  buildTwelveDataUrl,
  filterActiveMarketBars,
  H1_FETCH_SPACING_MS,
  mergeAndDedupeCandles,
  type TwelveDataInterval,
} from '../server/marketData.ts';
import {
  FRESH_SIGNAL_MAX_AGE_SEC,
  isSignalWithinFreshAlertWindow,
  LOCKED_BALANCED_STEP1_DEFAULTS,
} from '../server/scannerStore.ts';
import {formatTelegramIstTimestamp} from '../server/scannerUtils.ts';
import {sanitizeErrorMessage} from '../server/securityUtils.ts';
import {formatTelegramSignalHtml, runStrategyEngine} from '../server/strategyEngine.ts';
import {getTelegramConfig, sendTelegramHtmlAlert, type TelegramDispatchResult} from '../server/telegram.ts';

export const GITHUB_SCAN_5M_OUTPUTSIZE = 500;
export const GITHUB_SCAN_1H_OUTPUTSIZE = 300;
export const GITHUB_SCAN_FETCH_SPACING_MS = H1_FETCH_SPACING_MS; // 1000ms (< 8 calls/min Twelve Data free limit)

interface TwelveDataValueRow {
  datetime: string;
  open: string;
  high: string;
  low: string;
  close: string;
  volume?: string;
}

interface TwelveDataApiPayload {
  status?: string;
  code?: number;
  message?: string;
  values?: TwelveDataValueRow[];
}

export interface GithubScanSummary {
  ok: boolean;
  forceTest: boolean;
  raw5mBars: number;
  active5mBars: number;
  raw1hBars: number;
  active1hBars: number;
  latestBarTime: number | null;
  latestBarIst: string;
  latestClose: number | null;
  regime: string;
  signalStatus:
    | 'FRESH_SIGNAL'
    | 'STALE_SIGNAL_SUPPRESSED'
    | 'NO_SIGNAL'
    | 'FORCE_TEST_SIGNAL'
    | 'FORCE_TEST_SAMPLE'
    | 'FETCH_ERROR'
    | 'MISSING_API_KEY';
  signalId: string | null;
  telegramSent: boolean;
  telegramMessage: string;
}

export interface GithubScanDeps {
  env?: NodeJS.ProcessEnv;
  nowSec?: number;
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
  sendTelegramFn?: (html: string) => Promise<TelegramDispatchResult>;
  logger?: (line: string) => void;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function parseTwelveDataValuesUtc(values: TwelveDataValueRow[]): Candle[] {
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
    // Preserve true API volume (0 when spot FX feed omits volume) so Range-Proxy Session VWAP activates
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

async function fetchLiveSeries(params: {
  interval: TwelveDataInterval;
  outputsize: number;
  apiKey: string;
  fetchFn: typeof fetch;
}): Promise<Candle[]> {
  const url = buildTwelveDataUrl({
    interval: params.interval,
    outputsize: params.outputsize,
    apiKey: params.apiKey,
  });

  const res = await params.fetchFn(url, {
    headers: {Accept: 'application/json'},
    signal: AbortSignal.timeout(15_000),
  });

  let data: TwelveDataApiPayload;
  try {
    data = (await res.json()) as TwelveDataApiPayload;
  } catch {
    throw new Error(`Twelve Data ${params.interval} returned non-JSON HTTP ${res.status}`);
  }

  if (!res.ok || data.status === 'error' || !Array.isArray(data.values)) {
    const code = data.code || res.status;
    const msg = sanitizeErrorMessage(data.message || `HTTP ${code}`, `HTTP ${code}`);
    throw new Error(`Twelve Data ${params.interval} error (${code}): ${msg}`);
  }

  return parseTwelveDataValuesUtc(data.values);
}

function buildFallbackForceTestSignal(latestBar: Candle, config: StrategyConfig): SignalCard {
  const entryPrice = Number(latestBar.close.toFixed(2));
  const riskDollars = Math.max(config.slMinDollars, 10.0);
  const stopLoss = Number((entryPrice - riskDollars).toFixed(2));
  const tp1Price = Number((entryPrice + riskDollars * config.tp1R).toFixed(2));
  const bePlusOffset = Math.max(config.bePlusMinDollars, riskDollars * config.bePlusR);
  const bePlusPrice = Number((entryPrice + bePlusOffset).toFixed(2));
  const tp2Price = Number((entryPrice + riskDollars * config.tp2R).toFixed(2));

  return {
    id: `GH-TEST-${latestBar.time}`,
    signalBarTime: latestBar.time,
    entryBarTime: latestBar.time + 300,
    direction: 'CALL',
    engine: 'EMA/VWAP Pullback',
    session: 'NY AM',
    presetShortLabel: config.presetShortLabel,
    entryPrice,
    stopLoss,
    riskDollars,
    tp1Price,
    tp1Pct: config.tp1Pct,
    tp1R: config.tp1R,
    bePlusPrice,
    tp2Price,
    tp2Pct: config.tp2Pct,
    tp2R: config.tp2R,
    blendedRR: Number((config.tp1Pct * config.tp1R + config.tp2Pct * config.tp2R).toFixed(2)),
    qtyOz: Number((100 / riskDollars).toFixed(2)),
    riskUsd: 100,
    status: 'OPEN',
  };
}

function redactKeyFromMessage(raw: unknown, apiKey: string, fallback: string): string {
  const base = sanitizeErrorMessage(raw, fallback);
  return apiKey ? base.split(apiKey).join('[REDACTED]') : base;
}

export async function runGithubScanner(deps: GithubScanDeps = {}): Promise<GithubScanSummary> {
  const env = deps.env ?? process.env;
  const nowSec = deps.nowSec ?? Math.floor(Date.now() / 1000);
  const fetchFn = deps.fetchFn ?? fetch;
  const sleepFn = deps.sleepFn ?? defaultSleep;
  const sendTelegramFn = deps.sendTelegramFn ?? sendTelegramHtmlAlert;
  const log = deps.logger ?? ((line: string) => console.log(line));

  const apiKey = (env.TWELVE_DATA_API_KEY || '').trim();
  const forceTest = String(env.FORCE_TEST || '').trim().toLowerCase() === 'true';
  const config: StrategyConfig = {...LOCKED_BALANCED_STEP1_DEFAULTS};

  if (!apiKey) {
    const summary: GithubScanSummary = {
      ok: false,
      forceTest,
      raw5mBars: 0,
      active5mBars: 0,
      raw1hBars: 0,
      active1hBars: 0,
      latestBarTime: null,
      latestBarIst: 'N/A',
      latestClose: null,
      regime: 'UNAVAILABLE',
      signalStatus: 'MISSING_API_KEY',
      signalId: null,
      telegramSent: false,
      telegramMessage: 'Skipped — TWELVE_DATA_API_KEY is not set in environment secrets.',
    };
    printSummary(summary, log);
    return summary;
  }

  let raw5m: Candle[] = [];
  let raw1h: Candle[] = [];

  try {
    raw5m = await fetchLiveSeries({
      interval: '5min',
      outputsize: GITHUB_SCAN_5M_OUTPUTSIZE,
      apiKey,
      fetchFn,
    });
    // Space Native 1h request by 1s to stay safely under Twelve Data 8 calls/min free-tier quota
    await sleepFn(GITHUB_SCAN_FETCH_SPACING_MS);
    raw1h = await fetchLiveSeries({
      interval: '1h',
      outputsize: GITHUB_SCAN_1H_OUTPUTSIZE,
      apiKey,
      fetchFn,
    });
  } catch (err) {
    const safeMsg = redactKeyFromMessage(err, apiKey, 'Twelve Data live fetch failed');
    const summary: GithubScanSummary = {
      ok: false,
      forceTest,
      raw5mBars: raw5m.length,
      active5mBars: 0,
      raw1hBars: raw1h.length,
      active1hBars: 0,
      latestBarTime: null,
      latestBarIst: 'N/A',
      latestClose: null,
      regime: 'LIVE_FEED_ERROR',
      signalStatus: 'FETCH_ERROR',
      signalId: null,
      telegramSent: false,
      telegramMessage: `No simulated fallback used. ${safeMsg}`,
    };
    printSummary(summary, log);
    return summary;
  }

  // Strictly filter out closed-market weekend & Mon-Thu flat rollover bars, dedupe, sort ascending,
  // and drop any currently forming unclosed bar before running strategyEngine.ts.
  const active5mFiltered = filterActiveMarketBars(raw5m);
  const active1hFiltered = filterActiveMarketBars(raw1h);
  const chartCandles = mergeAndDedupeCandles([active5mFiltered], '5min', nowSec);
  const candles1h = mergeAndDedupeCandles([active1hFiltered], '1h', nowSec);
  const candles4h = resampleCandles(candles1h, 240);

  if (chartCandles.length === 0 || candles1h.length === 0) {
    const summary: GithubScanSummary = {
      ok: true,
      forceTest,
      raw5mBars: raw5m.length,
      active5mBars: chartCandles.length,
      raw1hBars: raw1h.length,
      active1hBars: candles1h.length,
      latestBarTime: null,
      latestBarIst: 'N/A',
      latestClose: null,
      regime: 'NO_ACTIVE_BARS',
      signalStatus: 'NO_SIGNAL',
      signalId: null,
      telegramSent: false,
      telegramMessage: 'No active closed XAU/USD bars available after weekend/rollover filter.',
    };
    printSummary(summary, log);
    return summary;
  }

  const analysis = runStrategyEngine({
    chartCandles,
    candles1h,
    candles4h,
    timeframe: '5m',
    source: 'live',
    liveFeedAvailable: true,
    config,
  });

  const latestBar = chartCandles[chartCandles.length - 1];
  const latestSignal = analysis.signals[analysis.signals.length - 1] ?? null;
  const freshCheck = latestSignal
    ? isSignalWithinFreshAlertWindow(
        latestSignal.signalBarTime,
        nowSec,
        300,
        FRESH_SIGNAL_MAX_AGE_SEC
      )
    : null;

  let signalStatus: GithubScanSummary['signalStatus'] = 'NO_SIGNAL';
  let signalId: string | null = latestSignal?.id ?? null;
  let htmlToSend: string | null = null;
  let reasonMessage = 'No fresh confirmed signal in the last 6 minutes.';

  if (forceTest) {
    if (latestSignal) {
      signalStatus = 'FORCE_TEST_SIGNAL';
      signalId = latestSignal.id;
      htmlToSend = `<b>🧪 [GITHUB ACTIONS FORCE TEST]</b>\n${formatTelegramSignalHtml(latestSignal, '5m')}`;
      reasonMessage = 'FORCE_TEST=true — sending latest confirmed signal ticket to Telegram.';
    } else {
      const sample = buildFallbackForceTestSignal(latestBar, config);
      signalStatus = 'FORCE_TEST_SAMPLE';
      signalId = sample.id;
      htmlToSend = `<b>🧪 [GITHUB ACTIONS FORCE TEST — LIVE PRICE SAMPLE]</b>\n${formatTelegramSignalHtml(sample, '5m')}`;
      reasonMessage = 'FORCE_TEST=true (0 setups in 500-bar window) — sending live-price test ticket to Telegram.';
    }
  } else if (latestSignal && freshCheck?.fresh) {
    signalStatus = 'FRESH_SIGNAL';
    signalId = latestSignal.id;
    htmlToSend = formatTelegramSignalHtml(latestSignal, '5m');
    reasonMessage = `Fresh confirmed ${latestSignal.direction} signal closed ${Math.max(0, Math.round(freshCheck.ageSec))}s ago.`;
  } else if (latestSignal && freshCheck && !freshCheck.fresh) {
    signalStatus = 'STALE_SIGNAL_SUPPRESSED';
    signalId = latestSignal.id;
    reasonMessage = freshCheck.reason || 'Latest signal is older than 6-minute fresh-bar guard — suppressed.';
  }

  let telegramSent = false;
  let telegramMessage = reasonMessage;

  if (htmlToSend) {
    // Check env credentials cleanly when using the default Telegram sender
    if (!deps.sendTelegramFn) {
      const tgCfg = getTelegramConfig();
      if (!tgCfg.configured) {
        telegramSent = false;
        telegramMessage = 'Telegram credentials missing (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_IDS).';
      } else {
        const dispatch = await sendTelegramFn(htmlToSend);
        telegramSent = dispatch.ok;
        telegramMessage = dispatch.message;
      }
    } else {
      const dispatch = await sendTelegramFn(htmlToSend);
      telegramSent = dispatch.ok;
      telegramMessage = dispatch.message;
    }
  }

  const summary: GithubScanSummary = {
    ok: true,
    forceTest,
    raw5mBars: raw5m.length,
    active5mBars: chartCandles.length,
    raw1hBars: raw1h.length,
    active1hBars: candles1h.length,
    latestBarTime: latestBar.time,
    latestBarIst: formatTelegramIstTimestamp(latestBar.time),
    latestClose: Number(latestBar.close.toFixed(2)),
    regime: analysis.regime.regime,
    signalStatus,
    signalId,
    telegramSent,
    telegramMessage,
  };

  printSummary(summary, log);
  return summary;
}

function printSummary(summary: GithubScanSummary, log: (line: string) => void): void {
  log('================ XAU LIVE SCANNER SUMMARY ================');
  log(`Strategy Config : Balanced Step 1 (vwapWeighting=${LOCKED_BALANCED_STEP1_DEFAULTS.vwapWeighting}, H1=NATIVE_1H)`);
  log(`Active 5m Bars  : ${summary.active5mBars} (raw fetched: ${summary.raw5mBars})`);
  log(`Active 1h Bars  : ${summary.active1hBars} (raw fetched: ${summary.raw1hBars})`);
  log(`Latest Bar (IST): ${summary.latestBarIst}${summary.latestClose !== null ? ` | Close: $${summary.latestClose.toFixed(2)}` : ''}`);
  log(`Market Regime   : ${summary.regime}`);
  log(`Signal Status   : ${summary.signalStatus}${summary.signalId ? ` (${summary.signalId})` : ''}`);
  log(`Force Test Mode : ${summary.forceTest ? 'YES' : 'NO'}`);
  log(`Telegram Sent   : ${summary.telegramSent ? 'YES' : 'NO'} — ${summary.telegramMessage}`);
  log('==========================================================');
}

const isMainEntry =
  typeof process !== 'undefined' &&
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMainEntry) {
  runGithubScanner()
    .then(() => {
      process.exitCode = 0;
    })
    .catch((err) => {
      console.error('XAU scanner unexpected error:', sanitizeErrorMessage(err, 'Unknown error'));
      process.exitCode = 0;
    });
}
