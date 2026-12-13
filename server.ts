import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import type {
  DemoEngineLabel,
  DemoExitReason,
  DemoHistoryTrade,
  DemoPosition,
  EntryEngine,
  JournalNote,
  JournalOutcome,
  JournalTrade,
  MacroEventCategory,
  MacroNewsEvent,
  PresetId,
  ScannerLogEntry,
  SessionName,
  SignalCard,
  StrategyConfig,
  Timeframe,
} from './shared/types.ts';
import {
  buildCronSummaryReport,
  formatCronSummaryHtml,
  type SummaryPeriod,
} from './server/dailySummary.ts';
import {
  fetchUserFirestoreDoc,
  persistServerScannerState,
  serverState,
} from './server/firestoreRest.ts';
import {
  clearMarketDataCaches,
  fetchLiveGoldQuote,
  getNativeH1Diagnostics,
  isTwelveDataConfigured,
  LiveFeedRateLimitError,
  loadMarketCandles,
  refreshRecentLiveCandles,
  unloadDeepHistoryCache,
  type MarketDataset,
} from './server/marketData.ts';
import {parseHistoryWindow, sliceAnalysisToHistoryWindow} from './server/historyWindow.ts';
import {
  ensureLockedBaselineConfig,
  FRESH_SIGNAL_MAX_AGE_SEC,
  getScannerStateBackend,
  getScannerStoreDiagnostics,
  hydrateScannerStore,
  isSignalWithinFreshAlertWindow,
  markStateBackend,
  saveScannerStore,
} from './server/scannerStore.ts';
import {appendScannerLog, evaluateActiveTradingSession} from './server/scannerUtils.ts';
import {sanitizeErrorMessage} from './server/securityUtils.ts';
import {getTelegramConfig, sendTelegramHtmlAlert} from './server/telegram.ts';
import {formatTelegramSignalHtml, getPresetConfig, runStrategyEngine} from './server/strategyEngine.ts';
import {
  createActiveTrackedSignal,
  evaluateActiveSignalOnClosedBars,
  isWithinActiveTradeMonitoringWindow,
} from './server/tradeLifecycle.ts';
import {createDefaultDemoWallet, round2} from './src/utils/demoTrading.ts';
import {
  evaluateNewsBlackout,
  JOURNAL_OUTCOMES,
  MACRO_CATEGORIES,
  SHARED_WORKSPACE_ID,
} from './src/utils/journalAndNews.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

function parseTimeframe(raw: unknown): Timeframe {
  return raw === '15m' ? '15m' : '5m';
}

function parsePreset(raw: unknown): PresetId {
  if (raw === 'sniper' || raw === 'ultra') return raw;
  return 'balanced';
}

function parseSummaryPeriod(raw: unknown): SummaryPeriod {
  return raw === 'weekly' ? 'weekly' : 'daily';
}

function safeTimingEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function extractBearerToken(authHeader?: string): string | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const tok = authHeader.slice(7).trim();
  return tok.length > 20 ? tok : null;
}

const clampNum = (v: unknown, min: number, max: number, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
};

function buildWindowedAnalysisFromDataset(params: {
  dataset: MarketDataset;
  timeframe: Timeframe;
  config: StrategyConfig;
  historyWindow: 'today' | '3d' | '17d' | '60d';
}) {
  const {dataset, timeframe, config, historyWindow} = params;
  // ALWAYS run strategyEngine over the full loaded candle buffer FIRST so H1 EMA20/50,
  // Wilder ADX(14), ATR(14), RSI(14), and Session VWAP have full indicator warmup.
  const fullResult = runStrategyEngine({
    chartCandles: dataset.chartCandles,
    candles1h: dataset.candles1h,
    candles4h: dataset.candles4h,
    timeframe,
    source: 'live',
    liveFeedAvailable: dataset.liveFeedAvailable,
    config,
  });

  // Then strictly slice audit stats, setups, equity curve, and signals to the selected HistoryWindow.
  const sliced = sliceAnalysisToHistoryWindow(fullResult, historyWindow);

  return {
    ...sliced,
    h1Source: dataset.h1Source,
    h1BarCount: dataset.h1BarCount,
    h1CachedAt: dataset.h1CachedAt,
    fallbackNotice: dataset.fallbackNotice,
    rateLimited: dataset.rateLimited,
    servedFromStaleCache: dataset.servedFromStaleCache,
    cacheExpiresAt: dataset.cacheExpiresAt,
    deepHistoryActive: dataset.deepHistoryActive,
    deepHistoryCachedUntil: dataset.deepHistoryCachedUntil,
  };
}

function extractAnalysisParams(body: Record<string, unknown>) {
  const timeframe = parseTimeframe(body.timeframe);
  const preset = parsePreset(body.preset);
  const historyWindow = parseHistoryWindow(body.historyWindow);
  const overrides =
    body.customConfig && typeof body.customConfig === 'object'
      ? {...(body.customConfig as Partial<StrategyConfig>)}
      : {};

  if (body.spreadTier === 1 || body.spreadTier === 2 || body.spreadTier === 3) {
    overrides.spreadTier = body.spreadTier;
  }

  const config = getPresetConfig(preset, overrides);
  return {timeframe, preset, historyWindow, config};
}

/**
 * Runs a LIVE closed-bar analysis request with full indicator warmup, then slices
 * audit stats, setups, equity curve, and signals strictly to the selected historyWindow.
 */
async function handleAnalysisRequest(body: Record<string, unknown>) {
  const {timeframe, historyWindow, config} = extractAnalysisParams(body);
  const deepHistory = historyWindow === '60d' || Boolean(body.deepHistory);
  const forceRefresh = Boolean(body.forceRefresh);
  const dataset = await loadMarketCandles(timeframe, {
    deepHistory,
    forceRefresh,
  });

  return buildWindowedAnalysisFromDataset({
    dataset,
    timeframe,
    config,
    historyWindow: deepHistory && body.historyWindow === undefined ? '60d' : historyWindow,
  });
}

async function runScannerCheck(
  triggerLabel: 'cron' | 'manual',
  force: boolean,
  bearerToken?: string | null
) {
  await hydrateScannerStore({bearerToken});
  const config = ensureLockedBaselineConfig();
  const stateBackend = getScannerStateBackend();
  const now = new Date();
  const nowSec = Math.floor(now.getTime() / 1000);
  const scannedAt = now.toISOString();
  const hasActiveSignal = Boolean(serverState.activeSignal);
  const sessionCheck = evaluateActiveTradingSession(now, config);
  const monitorActiveTrade =
    hasActiveSignal && isWithinActiveTradeMonitoringWindow(now, config.autoFlatNy);

  // Enforce active London / NY weekday session gate on automated cron scans unless &force=true
  // OR an active tracked trade still needs TP1 / TP2 / BE+ / SL / EOD monitoring up through 16:55 NY.
  if (!force && !sessionCheck.inActiveSession && !monitorActiveTrade) {
    const reason = sessionCheck.isWeekend
      ? 'Weekend market closed — skipped API fetch to preserve quota.'
      : `Outside active London (${config.londonStart}-${config.londonEnd}) and NY (${config.nyStart}-${config.nyEnd}) windows — skipped.`;
    const entry: ScannerLogEntry = {
      id: `scan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      scannedAt,
      trigger: triggerLabel,
      source: 'live',
      regime: 'OFF-SESSION',
      signalFound: false,
      alertSent: false,
      barTime: null,
      summary: reason,
    };
    serverState.lastScanAt = scannedAt;
    serverState.lastRegime = 'OFF-SESSION';
    serverState.lastScanResult = reason;
    serverState.recentAlerts = appendScannerLog(serverState.recentAlerts, entry, 10);
    saveScannerStore();

    return {
      ok: true,
      scannedAt,
      regime: 'OFF-SESSION',
      signalFound: false,
      alertSent: false,
      source: 'live' as const,
      stateBackend,
      freshAlertWindowSec: FRESH_SIGNAL_MAX_AGE_SEC,
      ...getNativeH1Diagnostics(),
      skippedOffSession: true,
      message: reason,
      lastAlertedBarTime: serverState.lastAlertedBarTime,
      activeSignal: serverState.activeSignal,
      recentAlerts: serverState.recentAlerts,
    };
  }

  const dataset = await loadMarketCandles('5m', {maxCacheAgeMs: 60_000});
  const analysis = runStrategyEngine({
    chartCandles: dataset.chartCandles,
    candles1h: dataset.candles1h,
    candles4h: dataset.candles4h,
    timeframe: '5m',
    source: 'live',
    liveFeedAvailable: dataset.liveFeedAvailable,
    config,
  });

  const tgCfg = getTelegramConfig();
  const latestClosedBar = dataset.chartCandles[dataset.chartCandles.length - 1];
  const latestSignal = analysis.signals[analysis.signals.length - 1] || null;
  const regime = analysis.regime.regime;

  serverState.lastScanAt = scannedAt;
  serverState.lastRegime = regime;

  // 1. Evaluate Active Trade Lifecycle Milestones (TP1, TP2, BE+, SL, 16:45 NY EOD Auto-Flat)
  // Always check lifecycle milestones even during news blackout or after entry window closes.
  const lifecycleEventsSent: string[] = [];
  if (serverState.activeSignal) {
    const lifecycle = evaluateActiveSignalOnClosedBars(
      serverState.activeSignal,
      dataset.chartCandles,
      config.autoFlatNy
    );
    serverState.activeSignal = lifecycle.nextActive;

    for (const ev of lifecycle.triggeredEvents) {
      let sent = false;
      if (tgCfg.configured) {
        const dispatch = await sendTelegramHtmlAlert(ev.html);
        sent = dispatch.ok;
      }
      lifecycleEventsSent.push(ev.summary);
      const entry: ScannerLogEntry = {
        id: `life-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        scannedAt,
        trigger: triggerLabel,
        source: 'live',
        h1Source: dataset.h1Source,
        regime,
        signalFound: true,
        alertSent: sent,
        barTime: ev.barTime,
        summary: `Lifecycle: ${ev.summary}`,
      };
      serverState.lastScanResult = `Lifecycle: ${ev.summary}`;
      serverState.recentAlerts = appendScannerLog(serverState.recentAlerts, entry, 10);
    }
    if (lifecycle.triggeredEvents.length > 0) {
      persistServerScannerState();
    }
  }

  // 2. Check Gold Macro News Blackout Pause for NEW entry alerts (unless &force=true)
  if (!force && serverState.pauseAlertsDuringBlackout) {
    const blackout = evaluateNewsBlackout(serverState.macroEvents, now);
    if (blackout.inBlackout && blackout.activeEvent) {
      const reason = `New entries paused by News Blackout Guard (${blackout.activeEvent.title}) — ${blackout.minutesRemainingInBlackout}m left.`;
      const entry: ScannerLogEntry = {
        id: `scan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        scannedAt,
        trigger: triggerLabel,
        source: 'live',
        h1Source: dataset.h1Source,
        regime: 'NEWS BLACKOUT',
        signalFound: false,
        alertSent: false,
        barTime: latestClosedBar?.time ?? null,
        summary: reason,
      };
      serverState.lastScanResult = reason;
      serverState.recentAlerts = appendScannerLog(serverState.recentAlerts, entry, 10);
      persistServerScannerState();

      return {
        ok: true,
        scannedAt,
        regime: 'NEWS BLACKOUT',
        signalFound: false,
        alertSent: lifecycleEventsSent.length > 0,
        lifecycleEvents: lifecycleEventsSent,
        source: 'live' as const,
        stateBackend,
        freshAlertWindowSec: FRESH_SIGNAL_MAX_AGE_SEC,
        h1Source: dataset.h1Source,
        h1BarCount: dataset.h1BarCount,
        h1CachedAt: dataset.h1CachedAt,
        pausedByNewsBlackout: true,
        activeNewsEvent: blackout.activeEvent,
        message: reason,
        lastAlertedBarTime: serverState.lastAlertedBarTime,
        activeSignal: serverState.activeSignal,
        recentAlerts: serverState.recentAlerts,
      };
    }
  }

  // 3. Check for a fresh confirmed closed-bar entry signal (only during entry window or forced)
  const canAlertNewEntry = force || sessionCheck.inActiveSession;
  const matchesLatestBar = Boolean(
    canAlertNewEntry &&
      latestSignal &&
      latestClosedBar &&
      latestSignal.signalBarTime === latestClosedBar.time &&
      serverState.lastAlertedBarTime !== latestSignal.signalBarTime
  );

  // Strict 6-minute fresh-bar anti-duplicate guard:
  // Even after a Cloud Run cold start where `/tmp` resets `lastAlertedBarTime` to null,
  // never replay an older signal bar whose close occurred > 6 minutes ago (unless &force=true).
  const freshWindowCheck =
    latestSignal && matchesLatestBar
      ? isSignalWithinFreshAlertWindow(latestSignal.signalBarTime, nowSec, 300, FRESH_SIGNAL_MAX_AGE_SEC)
      : null;
  const suppressedByFreshGuard = Boolean(
    !force && matchesLatestBar && freshWindowCheck && !freshWindowCheck.fresh
  );
  const isFreshSignal = Boolean(matchesLatestBar && (force || freshWindowCheck?.fresh));

  if (isFreshSignal && latestSignal) {
    const html = formatTelegramSignalHtml(latestSignal, '5m');
    let alertSent = false;
    let summary = '';

    if (tgCfg.configured) {
      const dispatch = await sendTelegramHtmlAlert(html);
      alertSent = dispatch.ok;
      if (dispatch.ok) {
        serverState.lastAlertedBarTime = latestSignal.signalBarTime;
      }
      summary = `Fresh ${latestSignal.direction} confirmed (${triggerLabel}) — ${dispatch.message}`;
    } else {
      serverState.lastAlertedBarTime = latestSignal.signalBarTime;
      summary = `Fresh ${latestSignal.direction} confirmed on latest 5m bar (Telegram secrets not set).`;
    }

    // Start tracking active trade lifecycle for TP1, TP2, BE+, SL, and EOD Auto-Flat
    serverState.activeSignal = createActiveTrackedSignal(latestSignal);

    const entry: ScannerLogEntry = {
      id: `scan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      scannedAt,
      trigger: triggerLabel,
      source: 'live',
      h1Source: dataset.h1Source,
      regime,
      signalFound: true,
      alertSent,
      direction: latestSignal.direction,
      barTime: latestSignal.signalBarTime,
      summary,
    };
    serverState.lastScanResult = summary;
    serverState.recentAlerts = appendScannerLog(serverState.recentAlerts, entry, 10);
    saveScannerStore();

    return {
      ok: true,
      scannedAt,
      regime,
      signalFound: true,
      alertSent,
      lifecycleEvents: lifecycleEventsSent,
      source: 'live' as const,
      stateBackend,
      freshAlertWindowSec: FRESH_SIGNAL_MAX_AGE_SEC,
      h1Source: dataset.h1Source,
      h1BarCount: dataset.h1BarCount,
      h1CachedAt: dataset.h1CachedAt,
      preset: config.presetName,
      scannedBarTime: latestClosedBar.time,
      signal: latestSignal,
      activeSignal: serverState.activeSignal,
      telegramPreviewHtml: html,
      message: summary,
      lastAlertedBarTime: serverState.lastAlertedBarTime,
      recentAlerts: serverState.recentAlerts,
    };
  }

  const summary =
    lifecycleEventsSent.length > 0
      ? `LIVE 5m lifecycle alert: ${lifecycleEventsSent.join(' · ')}`
      : suppressedByFreshGuard && freshWindowCheck?.reason
        ? freshWindowCheck.reason
        : `Scanned LIVE 5m closed bar (${regime}) — No new signal on latest candle.`;
  const entry: ScannerLogEntry = {
    id: `scan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    scannedAt,
    trigger: triggerLabel,
    source: 'live',
    h1Source: dataset.h1Source,
    regime,
    signalFound: lifecycleEventsSent.length > 0,
    alertSent: lifecycleEventsSent.length > 0 && tgCfg.configured,
    barTime: latestClosedBar?.time ?? null,
    summary,
  };
  serverState.lastScanResult = summary;
  serverState.recentAlerts = appendScannerLog(serverState.recentAlerts, entry, 10);
  saveScannerStore();

  return {
    ok: true,
    scannedAt,
    regime,
    signalFound: lifecycleEventsSent.length > 0,
    alertSent: lifecycleEventsSent.length > 0 && tgCfg.configured,
    lifecycleEvents: lifecycleEventsSent,
    suppressedStaleSignal: suppressedByFreshGuard,
    source: 'live' as const,
    stateBackend,
    freshAlertWindowSec: FRESH_SIGNAL_MAX_AGE_SEC,
    h1Source: dataset.h1Source,
    h1BarCount: dataset.h1BarCount,
    h1CachedAt: dataset.h1CachedAt,
    preset: config.presetName,
    scannedBarTime: latestClosedBar?.time ?? null,
    latestHistoricalSignal: latestSignal,
    activeSignal: serverState.activeSignal,
    message: summary,
    lastAlertedBarTime: serverState.lastAlertedBarTime,
    recentAlerts: serverState.recentAlerts,
  };
}

async function runSummaryDispatch(period: SummaryPeriod) {
  let signals: SignalCard[] = [];
  try {
    const dataset = await loadMarketCandles('5m');
    const analysis = runStrategyEngine({
      chartCandles: dataset.chartCandles,
      candles1h: dataset.candles1h,
      candles4h: dataset.candles4h,
      timeframe: '5m',
      source: 'live',
      liveFeedAvailable: dataset.liveFeedAvailable,
      config: serverState.activeConfig,
    });
    signals = analysis.signals;
  } catch {
    // Still deliver summary using Demo ₹ history & macro events if live feed is temporarily busy
  }

  const report = buildCronSummaryReport({
    period,
    now: new Date(),
    signals,
    demoHistory: serverState.demoHistory,
    macroEvents: serverState.macroEvents,
  });
  const html = formatCronSummaryHtml(report);
  const tgCfg = getTelegramConfig();
  const dispatch = await sendTelegramHtmlAlert(html);

  return {
    ok: dispatch.ok,
    configured: tgCfg.configured,
    chatCount: tgCfg.chatIds.length,
    message: dispatch.message,
    report,
    previewHtml: html,
  };
}

async function createServer() {
  // Clear any stale in-memory / /tmp candle caches on startup so unfiltered weekend bars never linger
  clearMarketDataCaches();
  // Lock Balanced Institutional (Step 1) baseline defaults immediately on cold start
  ensureLockedBaselineConfig();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({limit: '256kb'}));

  app.get('/api/health', (_req, res) => {
    res.json({ok: true, service: 'XAU-INST-FLOW', version: '8.0'});
  });

  // Booleans & non-sensitive metadata ONLY — never expose secret values to the client
  app.get('/api/status', (_req, res) => {
    const tg = getTelegramConfig();
    const h1Diag = getNativeH1Diagnostics();
    const storeDiag = getScannerStoreDiagnostics();
    res.json({
      twelveDataConfigured: isTwelveDataConfigured(),
      telegramConfigured: tg.configured,
      telegramBotTokenConfigured: Boolean(tg.token),
      telegramChatIdsConfigured: tg.chatIds.length > 0,
      telegramChatCount: tg.chatIds.length,
      cronSecretConfigured: Boolean((process.env.CRON_SECRET || '').trim()),
      lastAlertedBarTime: serverState.lastAlertedBarTime,
      lastScanAt: serverState.lastScanAt,
      lastRegime: serverState.lastRegime,
      lastScanResult: serverState.lastScanResult,
      recentAlerts: serverState.recentAlerts,
      activeSignal: serverState.activeSignal,
      pauseAlertsDuringBlackout: serverState.pauseAlertsDuringBlackout,
      h1Source: h1Diag.h1Source,
      h1BarCount: h1Diag.h1BarCount,
      h1CachedAt: h1Diag.h1CachedAt,
      stateBackend: storeDiag.stateBackend,
      freshAlertWindowSec: storeDiag.freshAlertWindowSec,
    });
  });

  // GET /api/quote — Lightweight 15s-cached LIVE XAU/USD spot price for Demo ₹ tab
  app.get('/api/quote', async (_req, res) => {
    try {
      const quote = await fetchLiveGoldQuote();
      res.json(quote);
    } catch (err) {
      if (err instanceof LiveFeedRateLimitError) {
        res.status(503).json({
          error: err.message,
          rateLimited: true,
        });
        return;
      }
      res.status(500).json({error: sanitizeErrorMessage(err, 'Live quote unavailable')});
    }
  });

  // GET /api/candles?tf=5m|15m (Strictly LIVE Twelve Data)
  app.get('/api/candles', async (req, res) => {
    try {
      const tf = parseTimeframe(req.query.tf);
      const forceRefresh = req.query.forceRefresh === 'true';
      const dataset = await loadMarketCandles(tf, {forceRefresh});
      res.json({
        source: 'live',
        liveFeedAvailable: dataset.liveFeedAvailable,
        h1Source: dataset.h1Source,
        h1BarCount: dataset.h1BarCount,
        h1CachedAt: dataset.h1CachedAt,
        rateLimited: dataset.rateLimited,
        servedFromStaleCache: dataset.servedFromStaleCache,
        cacheExpiresAt: dataset.cacheExpiresAt,
        fallbackNotice: dataset.fallbackNotice,
        timeframe: tf,
        count: dataset.chartCandles.length,
        candles: dataset.chartCandles.slice(-2400),
      });
    } catch (err) {
      if (err instanceof LiveFeedRateLimitError) {
        res.status(503).json({
          error: err.message,
          rateLimited: true,
          liveFeedAvailable: isTwelveDataConfigured(),
        });
        return;
      }
      res.status(500).json({error: sanitizeErrorMessage(err, 'Failed to load candles')});
    }
  });

  // POST /api/analyze & POST /api/backtest (Strictly LIVE Twelve Data)
  app.post('/api/analyze', async (req, res) => {
    try {
      const payload = await handleAnalysisRequest((req.body || {}) as Record<string, unknown>);
      res.json(payload);
    } catch (err) {
      if (err instanceof LiveFeedRateLimitError) {
        res.status(503).json({
          error: err.message,
          rateLimited: true,
          liveFeedAvailable: isTwelveDataConfigured(),
        });
        return;
      }
      res.status(500).json({error: sanitizeErrorMessage(err, 'Analysis failed')});
    }
  });

  app.post('/api/backtest', async (req, res) => {
    try {
      const payload = await handleAnalysisRequest((req.body || {}) as Record<string, unknown>);
      res.json(payload);
    } catch (err) {
      if (err instanceof LiveFeedRateLimitError) {
        res.status(503).json({
          error: err.message,
          rateLimited: true,
          liveFeedAvailable: isTwelveDataConfigured(),
        });
        return;
      }
      res.status(500).json({error: sanitizeErrorMessage(err, 'Backtest failed')});
    }
  });

  // POST /api/market/refresh-live — Lightweight 1-call (outputsize=100, UTC) merge onto existing cache
  app.post('/api/market/refresh-live', async (req, res) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const {timeframe, historyWindow, config} = extractAnalysisParams(body);
      const {dataset, addedBars, refreshed} = await refreshRecentLiveCandles(timeframe);
      const payload = buildWindowedAnalysisFromDataset({
        dataset,
        timeframe,
        config,
        historyWindow,
      });
      res.json({
        ...payload,
        addedBars,
        refreshed,
      });
    } catch (err) {
      if (err instanceof LiveFeedRateLimitError) {
        res.status(503).json({
          error: err.message,
          rateLimited: true,
          liveFeedAvailable: isTwelveDataConfigured(),
        });
        return;
      }
      res.status(500).json({error: sanitizeErrorMessage(err, 'Live refresh failed')});
    }
  });

  // POST /api/market/unload-deep — Clears 60D deep cache back to lightweight 17D live window (0 API calls)
  app.post('/api/market/unload-deep', async (req, res) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const {timeframe, historyWindow, config} = extractAnalysisParams(body);
      const targetWindow = historyWindow === '60d' ? '17d' : historyWindow;
      unloadDeepHistoryCache(timeframe);
      const dataset = await loadMarketCandles(timeframe, {deepHistory: false});
      const payload = buildWindowedAnalysisFromDataset({
        dataset,
        timeframe,
        config,
        historyWindow: targetWindow,
      });
      res.json(payload);
    } catch (err) {
      if (err instanceof LiveFeedRateLimitError) {
        res.status(503).json({
          error: err.message,
          rateLimited: true,
          liveFeedAvailable: isTwelveDataConfigured(),
        });
        return;
      }
      res.status(500).json({error: sanitizeErrorMessage(err, 'Unable to unload deep history')});
    }
  });

  // GET /api/cron/scan?token=<CRON_SECRET>[&force=true]
  app.get('/api/cron/scan', async (req, res) => {
    const expectedSecret = (process.env.CRON_SECRET || '').trim();
    const providedToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';

    if (!expectedSecret || !providedToken || !safeTimingEqual(providedToken, expectedSecret)) {
      res.status(401).json({
        ok: false,
        error: expectedSecret
          ? 'Unauthorized: invalid CRON_SECRET token.'
          : 'Unauthorized: CRON_SECRET is not configured in server Secrets.',
      });
      return;
    }

    const force = req.query.force === 'true';
    const bearerToken = extractBearerToken(req.headers.authorization);
    try {
      const result = await runScannerCheck('cron', force, bearerToken);
      res.json(result);
    } catch (err) {
      if (err instanceof LiveFeedRateLimitError) {
        res.status(503).json({
          ok: false,
          rateLimited: true,
          stateBackend: getScannerStateBackend(),
          error: err.message,
        });
        return;
      }
      res.status(500).json({
        ok: false,
        stateBackend: getScannerStateBackend(),
        error: sanitizeErrorMessage(err, 'Scanner error'),
      });
    }
  });

  // POST /api/cron/manual — UI-triggered manual scan without exposing CRON_SECRET
  app.post('/api/cron/manual', async (req, res) => {
    const force = req.body?.force !== false;
    const bearerToken = extractBearerToken(req.headers.authorization);
    try {
      const result = await runScannerCheck('manual', force, bearerToken);
      res.json(result);
    } catch (err) {
      if (err instanceof LiveFeedRateLimitError) {
        res.status(503).json({
          ok: false,
          rateLimited: true,
          stateBackend: getScannerStateBackend(),
          error: err.message,
        });
        return;
      }
      res.status(500).json({
        ok: false,
        stateBackend: getScannerStateBackend(),
        error: sanitizeErrorMessage(err, 'Manual scan failed'),
      });
    }
  });

  // GET /api/cron/summary?token=<CRON_SECRET>[&period=daily|weekly]
  app.get('/api/cron/summary', async (req, res) => {
    const expectedSecret = (process.env.CRON_SECRET || '').trim();
    const providedToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';

    if (!expectedSecret || !providedToken || !safeTimingEqual(providedToken, expectedSecret)) {
      res.status(401).json({
        ok: false,
        error: expectedSecret
          ? 'Unauthorized: invalid CRON_SECRET token.'
          : 'Unauthorized: CRON_SECRET is not configured in server Secrets.',
      });
      return;
    }

    const period = parseSummaryPeriod(req.query.period);
    try {
      const result = await runSummaryDispatch(period);
      res.json(result);
    } catch (err) {
      res.status(500).json({ok: false, error: sanitizeErrorMessage(err, 'Summary dispatch failed')});
    }
  });

  // POST /api/cron/summary/test — UI-triggered "Send Daily Summary Now" without exposing CRON_SECRET
  app.post('/api/cron/summary/test', async (req, res) => {
    const period = parseSummaryPeriod(req.body?.period);
    try {
      const result = await runSummaryDispatch(period);
      res.json(result);
    } catch (err) {
      res.status(500).json({ok: false, error: sanitizeErrorMessage(err, 'Summary test failed')});
    }
  });

  // POST /api/telegram/test — sends a sample institutional ticket to configured TELEGRAM_CHAT_IDS
  app.post('/api/telegram/test', async (req, res) => {
    const preset = parsePreset(req.body?.preset);
    const cfg = getPresetConfig(preset);
    const nowSec = Math.floor(Date.now() / 1000);
    const sampleSignal = {
      id: 'TEST-TICKET',
      signalBarTime: nowSec,
      entryBarTime: nowSec,
      direction: 'CALL' as const,
      engine: 'EMA/VWAP Pullback' as const,
      session: 'NY AM' as const,
      presetShortLabel: cfg.presetShortLabel,
      entryPrice: 3732.4,
      stopLoss: 3718.2,
      riskDollars: 14.2,
      tp1Price: 3750.15,
      tp1Pct: cfg.tp1Pct,
      tp1R: cfg.tp1R,
      bePlusPrice: 3733.82,
      tp2Price: 3764.35,
      tp2Pct: cfg.tp2Pct,
      tp2R: cfg.tp2R,
      blendedRR: Number((cfg.tp1Pct * cfg.tp1R + cfg.tp2Pct * cfg.tp2R).toFixed(2)),
      qtyOz: 7.04,
      riskUsd: 100,
      status: 'OPEN' as const,
    };

    const tgCfg = getTelegramConfig();
    const html = formatTelegramSignalHtml(sampleSignal, '5m');
    const result = await sendTelegramHtmlAlert(html);
    res.status(200).json({
      ...result,
      botTokenConfigured: Boolean(tgCfg.token),
      chatCount: tgCfg.chatIds.length,
      previewHtml: html,
    });
  });

  // ---------- Demo ₹ Paper Trading Server Mirror (/api/demo/*) ----------
  const VALID_DEMO_ENGINES: DemoEngineLabel[] = [
    'EMA/VWAP Pullback',
    'Volatility Squeeze',
    'Manual Market',
  ];
  const VALID_DEMO_SESSIONS: SessionName[] = ['LONDON', 'NY AM', 'OFF-SESSION'];
  const VALID_DEMO_EXIT_REASONS: DemoExitReason[] = [
    'TP1 FULL',
    'TP1 + TP2 FULL',
    'TP1 + BE+',
    'STOP LOSS',
    'MANUAL CLOSE',
    'TP1 + MANUAL',
  ];

  app.get('/api/demo/state', (_req, res) => {
    res.json({
      wallet: serverState.demoWallet,
      positions: serverState.demoPositions,
      history: serverState.demoHistory,
    });
  });

  app.put('/api/demo/wallet', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const updated = {
      ...serverState.demoWallet,
      startingCapitalInr:
        body.startingCapitalInr !== undefined
          ? round2(clampNum(body.startingCapitalInr, 1_000, 100_000_000, serverState.demoWallet.startingCapitalInr))
          : serverState.demoWallet.startingCapitalInr,
      balanceInr:
        body.balanceInr !== undefined
          ? round2(clampNum(body.balanceInr, -100_000_000, 1_000_000_000, serverState.demoWallet.balanceInr))
          : serverState.demoWallet.balanceInr,
      usdInrRate:
        body.usdInrRate !== undefined
          ? round2(clampNum(body.usdInrRate, 50, 200, serverState.demoWallet.usdInrRate))
          : serverState.demoWallet.usdInrRate,
      updatedAt: new Date().toISOString(),
    };
    serverState.demoWallet = updated;
    persistServerScannerState();
    res.json({ok: true, wallet: updated});
  });

  app.post('/api/demo/positions', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const entryPrice = clampNum(body.entryPrice, 0.01, 100_000, 0);
    const stopLoss = clampNum(body.stopLoss, 0.01, 100_000, 0);
    const tp1Price = clampNum(body.tp1Price, 0.01, 100_000, 0);
    const tp2Price = clampNum(body.tp2Price, 0.01, 100_000, tp1Price);
    const initialQtyOz = clampNum(body.initialQtyOz, 0.0001, 10_000, 0);
    if (entryPrice <= 0 || stopLoss <= 0 || tp1Price <= 0 || initialQtyOz <= 0) {
      res.status(400).json({error: 'Invalid demo order parameters'});
      return;
    }
    const nowIso = new Date().toISOString();
    const id =
      typeof body.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(body.id)
        ? body.id
        : `dp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const engine: DemoEngineLabel = VALID_DEMO_ENGINES.includes(body.engine as DemoEngineLabel)
      ? (body.engine as DemoEngineLabel)
      : 'Manual Market';
    const session: SessionName = VALID_DEMO_SESSIONS.includes(body.session as SessionName)
      ? (body.session as SessionName)
      : 'NY AM';

    const position: DemoPosition = {
      id,
      workspaceId: SHARED_WORKSPACE_ID,
      ownerId: typeof body.ownerId === 'string' ? body.ownerId.slice(0, 128) : 'shared-desk',
      signalId: typeof body.signalId === 'string' ? body.signalId.trim().slice(0, 80) : undefined,
      direction: body.direction === 'PUT' ? 'PUT' : 'CALL',
      engine,
      session,
      entryPrice: round2(entryPrice),
      stopLoss: round2(stopLoss),
      originalStopLoss: round2(clampNum(body.originalStopLoss, 0.01, 100_000, stopLoss)),
      tp1Price: round2(tp1Price),
      tp2Price: round2(tp2Price),
      bePlusPrice: round2(clampNum(body.bePlusPrice, 0.01, 100_000, entryPrice)),
      useTp2: Boolean(body.useTp2),
      tp1Hit: Boolean(body.tp1Hit),
      status: body.status === 'TP1_BE_ACTIVE' ? 'TP1_BE_ACTIVE' : 'OPEN',
      initialQtyOz,
      remainingQtyOz: clampNum(body.remainingQtyOz, 0, 10_000, initialQtyOz),
      riskInr: round2(clampNum(body.riskInr, 0, 100_000_000, 0)),
      marginUsedInr: round2(clampNum(body.marginUsedInr, 0, 100_000_000, 0)),
      usdInrRate: round2(clampNum(body.usdInrRate, 50, 200, serverState.demoWallet.usdInrRate)),
      partialRealizedPnlInr: round2(clampNum(body.partialRealizedPnlInr, -100_000_000, 100_000_000, 0)),
      openedAt: typeof body.openedAt === 'string' ? body.openedAt.slice(0, 40) : nowIso,
      updatedAt: nowIso,
    };

    serverState.demoPositions = [
      position,
      ...serverState.demoPositions.filter((p) => p.id !== position.id),
    ].slice(0, 50);
    persistServerScannerState();
    res.status(201).json({ok: true, position});
  });

  app.put('/api/demo/positions/:id', (req, res) => {
    const id = req.params.id;
    const idx = serverState.demoPositions.findIndex((p) => p.id === id);
    if (idx === -1) {
      res.status(404).json({error: 'Demo position not found'});
      return;
    }
    const existing = serverState.demoPositions[idx];
    const body = (req.body || {}) as Record<string, unknown>;
    const updated: DemoPosition = {
      ...existing,
      stopLoss:
        body.stopLoss !== undefined
          ? round2(clampNum(body.stopLoss, 0.01, 100_000, existing.stopLoss))
          : existing.stopLoss,
      tp1Price:
        body.tp1Price !== undefined
          ? round2(clampNum(body.tp1Price, 0.01, 100_000, existing.tp1Price))
          : existing.tp1Price,
      tp2Price:
        body.tp2Price !== undefined
          ? round2(clampNum(body.tp2Price, 0.01, 100_000, existing.tp2Price))
          : existing.tp2Price,
      bePlusPrice:
        body.bePlusPrice !== undefined
          ? round2(clampNum(body.bePlusPrice, 0.01, 100_000, existing.bePlusPrice))
          : existing.bePlusPrice,
      useTp2: body.useTp2 !== undefined ? Boolean(body.useTp2) : existing.useTp2,
      tp1Hit: body.tp1Hit !== undefined ? Boolean(body.tp1Hit) : existing.tp1Hit,
      status:
        body.status === 'TP1_BE_ACTIVE'
          ? 'TP1_BE_ACTIVE'
          : body.status === 'OPEN'
            ? 'OPEN'
            : existing.status,
      remainingQtyOz:
        body.remainingQtyOz !== undefined
          ? clampNum(body.remainingQtyOz, 0, 10_000, existing.remainingQtyOz)
          : existing.remainingQtyOz,
      marginUsedInr:
        body.marginUsedInr !== undefined
          ? round2(clampNum(body.marginUsedInr, 0, 100_000_000, existing.marginUsedInr))
          : existing.marginUsedInr,
      partialRealizedPnlInr:
        body.partialRealizedPnlInr !== undefined
          ? round2(clampNum(body.partialRealizedPnlInr, -100_000_000, 100_000_000, existing.partialRealizedPnlInr))
          : existing.partialRealizedPnlInr,
      updatedAt: new Date().toISOString(),
    };
    serverState.demoPositions[idx] = updated;
    if (body.walletBalanceInr !== undefined) {
      serverState.demoWallet = {
        ...serverState.demoWallet,
        balanceInr: round2(clampNum(body.walletBalanceInr, -100_000_000, 1_000_000_000, serverState.demoWallet.balanceInr)),
        updatedAt: new Date().toISOString(),
      };
    }
    persistServerScannerState();
    res.json({ok: true, position: updated, wallet: serverState.demoWallet});
  });

  app.post('/api/demo/positions/:id/close', (req, res) => {
    const id = req.params.id;
    const body = (req.body || {}) as Record<string, unknown>;
    const tradeRaw = (body.closedTrade && typeof body.closedTrade === 'object'
      ? body.closedTrade
      : body) as Record<string, unknown>;
    const existing = serverState.demoPositions.find((p) => p.id === id);

    const exitReason: DemoExitReason = VALID_DEMO_EXIT_REASONS.includes(
      tradeRaw.exitReason as DemoExitReason
    )
      ? (tradeRaw.exitReason as DemoExitReason)
      : 'MANUAL CLOSE';
    const engine: DemoEngineLabel = VALID_DEMO_ENGINES.includes(tradeRaw.engine as DemoEngineLabel)
      ? (tradeRaw.engine as DemoEngineLabel)
      : existing?.engine || 'Manual Market';
    const session: SessionName = VALID_DEMO_SESSIONS.includes(tradeRaw.session as SessionName)
      ? (tradeRaw.session as SessionName)
      : existing?.session || 'NY AM';
    const nowIso = new Date().toISOString();

    const closedTrade: DemoHistoryTrade = {
      id:
        typeof tradeRaw.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(tradeRaw.id)
          ? tradeRaw.id
          : `dh_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      workspaceId: SHARED_WORKSPACE_ID,
      ownerId:
        typeof tradeRaw.ownerId === 'string'
          ? tradeRaw.ownerId.slice(0, 128)
          : existing?.ownerId || 'shared-desk',
      signalId:
        typeof tradeRaw.signalId === 'string'
          ? tradeRaw.signalId.trim().slice(0, 80)
          : existing?.signalId,
      direction:
        tradeRaw.direction === 'PUT'
          ? 'PUT'
          : tradeRaw.direction === 'CALL'
            ? 'CALL'
            : existing?.direction || 'CALL',
      engine,
      session,
      entryPrice: round2(clampNum(tradeRaw.entryPrice, 0.01, 100_000, existing?.entryPrice || 0)),
      exitPrice: round2(clampNum(tradeRaw.exitPrice, 0.01, 100_000, existing?.entryPrice || 0)),
      stopLoss: round2(clampNum(tradeRaw.stopLoss, 0.01, 100_000, existing?.originalStopLoss || 0)),
      tp1Price: round2(clampNum(tradeRaw.tp1Price, 0.01, 100_000, existing?.tp1Price || 0)),
      tp2Price: round2(clampNum(tradeRaw.tp2Price, 0.01, 100_000, existing?.tp2Price || 0)),
      useTp2: tradeRaw.useTp2 !== undefined ? Boolean(tradeRaw.useTp2) : Boolean(existing?.useTp2),
      tp1Hit: tradeRaw.tp1Hit !== undefined ? Boolean(tradeRaw.tp1Hit) : Boolean(existing?.tp1Hit),
      qtyOz: clampNum(tradeRaw.qtyOz, 0.0001, 10_000, existing?.initialQtyOz || 0.01),
      riskInr: round2(clampNum(tradeRaw.riskInr, 0, 100_000_000, existing?.riskInr || 0)),
      realizedPnlInr: round2(clampNum(tradeRaw.realizedPnlInr, -100_000_000, 100_000_000, 0)),
      realizedR: round2(clampNum(tradeRaw.realizedR, -100, 200, 0)),
      usdInrRate: round2(
        clampNum(tradeRaw.usdInrRate, 50, 200, existing?.usdInrRate || serverState.demoWallet.usdInrRate)
      ),
      exitReason,
      openedAt: typeof tradeRaw.openedAt === 'string' ? tradeRaw.openedAt.slice(0, 40) : existing?.openedAt || nowIso,
      closedAt: typeof tradeRaw.closedAt === 'string' ? tradeRaw.closedAt.slice(0, 40) : nowIso,
    };

    serverState.demoPositions = serverState.demoPositions.filter((p) => p.id !== id);
    serverState.demoHistory = [
      closedTrade,
      ...serverState.demoHistory.filter((t) => t.id !== closedTrade.id),
    ].slice(0, 200);
    if (body.walletBalanceInr !== undefined) {
      serverState.demoWallet = {
        ...serverState.demoWallet,
        balanceInr: round2(
          clampNum(body.walletBalanceInr, -100_000_000, 1_000_000_000, serverState.demoWallet.balanceInr)
        ),
        updatedAt: nowIso,
      };
    }
    persistServerScannerState();
    res.json({ok: true, closedTrade, wallet: serverState.demoWallet});
  });

  app.post('/api/demo/reset', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const startingCapitalInr = clampNum(
      body.startingCapitalInr,
      1_000,
      100_000_000,
      serverState.demoWallet.startingCapitalInr || 100_000
    );
    const usdInrRate = clampNum(
      body.usdInrRate,
      50,
      200,
      serverState.demoWallet.usdInrRate || 92.4
    );
    const clearHistory = body.clearHistory !== false;
    serverState.demoWallet = createDefaultDemoWallet('shared-desk', startingCapitalInr, usdInrRate);
    serverState.demoPositions = [];
    if (clearHistory) {
      serverState.demoHistory = [];
    }
    persistServerScannerState();
    res.json({
      ok: true,
      wallet: serverState.demoWallet,
      positions: serverState.demoPositions,
      history: serverState.demoHistory,
    });
  });

  // GET / POST /api/settings — syncs active strategy config for scanner + optional Firestore lookup
  app.get('/api/settings', async (req, res) => {
    const token = extractBearerToken(req.headers.authorization);
    const uid =
      typeof req.query.uid === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(req.query.uid)
        ? req.query.uid
        : null;
    if (token) {
      const hydrated = await hydrateScannerStore({bearerToken: token, uid});
      if (hydrated.hydratedFromFirestore) {
        res.json({
          config: serverState.activeConfig,
          source: 'firestore',
          stateBackend: hydrated.stateBackend,
        });
        return;
      }
      const globalDoc = await fetchUserFirestoreDoc('config/strategy', token);
      if (globalDoc && typeof globalDoc.preset === 'string') {
        const synced = getPresetConfig(parsePreset(globalDoc.preset), globalDoc as Partial<StrategyConfig>);
        serverState.activeConfig = synced;
        markStateBackend('FIRESTORE_CLIENT');
        saveScannerStore();
        res.json({config: synced, source: 'firestore', stateBackend: getScannerStateBackend()});
        return;
      }
    }
    res.json({
      config: serverState.activeConfig,
      source: 'server',
      stateBackend: getScannerStateBackend(),
    });
  });

  app.post('/api/settings', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const preset = parsePreset(body.preset);
    const merged = getPresetConfig(preset, body as Partial<StrategyConfig>);
    serverState.activeConfig = merged;
    if (extractBearerToken(req.headers.authorization)) {
      markStateBackend('FIRESTORE_CLIENT');
    }
    saveScannerStore();
    res.json({ok: true, config: merged, stateBackend: getScannerStateBackend()});
  });

  // GET / POST /api/journal — legacy notes fallback
  app.get('/api/journal', (_req, res) => {
    res.json({notes: serverState.memoryJournal});
  });

  app.post('/api/journal', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 120) : '';
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 1500) : '';
    if (!title || !note) {
      res.status(400).json({error: 'Title and note are required'});
      return;
    }
    const nowIso = new Date().toISOString();
    const entry: JournalNote = {
      id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      ownerId: typeof body.ownerId === 'string' ? body.ownerId.slice(0, 128) : 'local',
      tradeId: typeof body.tradeId === 'string' ? body.tradeId.slice(0, 80) : undefined,
      direction: body.direction === 'PUT' ? 'PUT' : 'CALL',
      session: body.session === 'LONDON' ? 'LONDON' : 'NY AM',
      entryPrice: Number.isFinite(Number(body.entryPrice)) ? Number(body.entryPrice) : 0,
      outcomeR: Number.isFinite(Number(body.outcomeR)) ? Number(body.outcomeR) : 0,
      title,
      note,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    serverState.memoryJournal = [entry, ...serverState.memoryJournal].slice(0, 100);
    res.status(201).json({ok: true, note: entry});
  });

  // Shared Live Trade Journal (/api/journal-trades)
  app.get('/api/journal-trades', (_req, res) => {
    res.json({trades: serverState.journalTrades});
  });

  app.post('/api/journal-trades', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const traderName = typeof body.traderName === 'string' ? body.traderName.trim().slice(0, 40) : '';
    const signalTimeIst =
      typeof body.signalTimeIst === 'string' ? body.signalTimeIst.trim().slice(0, 64) : '';
    if (!traderName) {
      res.status(400).json({error: 'Trader name is required'});
      return;
    }
    const outcome: JournalOutcome = JOURNAL_OUTCOMES.includes(body.outcome as JournalOutcome)
      ? (body.outcome as JournalOutcome)
      : 'TP1 + TP2 Full Win';
    const engine: EntryEngine =
      body.engine === 'Volatility Squeeze' ? 'Volatility Squeeze' : 'EMA/VWAP Pullback';
    const nowIso = new Date().toISOString();
    const trade: JournalTrade = {
      id:
        typeof body.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(body.id)
          ? body.id
          : `jt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      workspaceId: SHARED_WORKSPACE_ID,
      ownerId: typeof body.ownerId === 'string' ? body.ownerId.slice(0, 128) : 'shared-desk',
      traderName,
      signalId: typeof body.signalId === 'string' ? body.signalId.trim().slice(0, 80) : undefined,
      direction: body.direction === 'PUT' ? 'PUT' : 'CALL',
      engine,
      session: body.session === 'LONDON' ? 'LONDON' : 'NY AM',
      signalTimeIst: signalTimeIst || nowIso,
      plannedEntry: clampNum(body.plannedEntry, 0, 100000),
      actualFillPrice: clampNum(body.actualFillPrice, 0, 100000),
      stopLoss: clampNum(body.stopLoss, 0, 100000),
      tp1Price: clampNum(body.tp1Price, 0, 100000),
      tp2Price: clampNum(body.tp2Price, 0, 100000),
      outcome,
      realizedPnlUsd: clampNum(body.realizedPnlUsd, -1000000, 1000000),
      realizedR: clampNum(body.realizedR, -50, 100),
      followedRules: Boolean(body.followedRules),
      notes: typeof body.notes === 'string' ? body.notes.trim().slice(0, 1000) : '',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    serverState.journalTrades = [
      trade,
      ...serverState.journalTrades.filter((t) => t.id !== trade.id),
    ].slice(0, 200);
    persistServerScannerState();
    res.status(201).json({ok: true, trade});
  });

  app.put('/api/journal-trades/:id', (req, res) => {
    const id = req.params.id;
    const idx = serverState.journalTrades.findIndex((t) => t.id === id);
    if (idx === -1) {
      res.status(404).json({error: 'Journal trade not found'});
      return;
    }
    const existing = serverState.journalTrades[idx];
    const body = (req.body || {}) as Record<string, unknown>;
    const traderName =
      typeof body.traderName === 'string' && body.traderName.trim()
        ? body.traderName.trim().slice(0, 40)
        : existing.traderName;
    const outcome: JournalOutcome = JOURNAL_OUTCOMES.includes(body.outcome as JournalOutcome)
      ? (body.outcome as JournalOutcome)
      : existing.outcome;
    const engine: EntryEngine =
      body.engine === 'Volatility Squeeze'
        ? 'Volatility Squeeze'
        : body.engine === 'EMA/VWAP Pullback'
          ? 'EMA/VWAP Pullback'
          : existing.engine;
    const updated: JournalTrade = {
      ...existing,
      traderName,
      direction: body.direction === 'PUT' ? 'PUT' : body.direction === 'CALL' ? 'CALL' : existing.direction,
      engine,
      session: body.session === 'LONDON' ? 'LONDON' : body.session === 'NY AM' ? 'NY AM' : existing.session,
      signalTimeIst:
        typeof body.signalTimeIst === 'string' && body.signalTimeIst.trim()
          ? body.signalTimeIst.trim().slice(0, 64)
          : existing.signalTimeIst,
      plannedEntry: body.plannedEntry !== undefined ? clampNum(body.plannedEntry, 0, 100000) : existing.plannedEntry,
      actualFillPrice:
        body.actualFillPrice !== undefined ? clampNum(body.actualFillPrice, 0, 100000) : existing.actualFillPrice,
      stopLoss: body.stopLoss !== undefined ? clampNum(body.stopLoss, 0, 100000) : existing.stopLoss,
      tp1Price: body.tp1Price !== undefined ? clampNum(body.tp1Price, 0, 100000) : existing.tp1Price,
      tp2Price: body.tp2Price !== undefined ? clampNum(body.tp2Price, 0, 100000) : existing.tp2Price,
      outcome,
      realizedPnlUsd:
        body.realizedPnlUsd !== undefined
          ? clampNum(body.realizedPnlUsd, -1000000, 1000000)
          : existing.realizedPnlUsd,
      realizedR: body.realizedR !== undefined ? clampNum(body.realizedR, -50, 100) : existing.realizedR,
      followedRules: body.followedRules !== undefined ? Boolean(body.followedRules) : existing.followedRules,
      notes: typeof body.notes === 'string' ? body.notes.trim().slice(0, 1000) : existing.notes,
      updatedAt: new Date().toISOString(),
    };
    serverState.journalTrades[idx] = updated;
    persistServerScannerState();
    res.json({ok: true, trade: updated});
  });

  app.delete('/api/journal-trades/:id', (req, res) => {
    const id = req.params.id;
    serverState.journalTrades = serverState.journalTrades.filter((t) => t.id !== id);
    persistServerScannerState();
    res.json({ok: true});
  });

  // High-Impact Gold News Blackout Guard (/api/news-guard)
  app.get('/api/news-guard', (_req, res) => {
    res.json({
      pauseAlertsDuringBlackout: serverState.pauseAlertsDuringBlackout,
      events: serverState.macroEvents,
    });
  });

  app.post('/api/news-guard/toggle', (req, res) => {
    serverState.pauseAlertsDuringBlackout = Boolean(req.body?.pauseAlertsDuringBlackout);
    persistServerScannerState();
    res.json({
      ok: true,
      pauseAlertsDuringBlackout: serverState.pauseAlertsDuringBlackout,
    });
  });

  app.post('/api/news-guard/events', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 100) : '';
    const scheduledAtIso =
      typeof body.scheduledAtIso === 'string' ? body.scheduledAtIso.trim().slice(0, 40) : '';
    if (!title || !scheduledAtIso || !Number.isFinite(Date.parse(scheduledAtIso))) {
      res.status(400).json({error: 'Valid event title and IST date/time are required'});
      return;
    }
    const category: MacroEventCategory = MACRO_CATEGORIES.includes(body.category as MacroEventCategory)
      ? (body.category as MacroEventCategory)
      : 'Custom';
    const nowIso = new Date().toISOString();
    const ev: MacroNewsEvent = {
      id:
        typeof body.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(body.id)
          ? body.id
          : `me_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      workspaceId: SHARED_WORKSPACE_ID,
      ownerId: typeof body.ownerId === 'string' ? body.ownerId.slice(0, 128) : 'shared-desk',
      title,
      category,
      scheduledAtIso: new Date(Date.parse(scheduledAtIso)).toISOString(),
      impact: 'HIGH',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    serverState.macroEvents = [
      ev,
      ...serverState.macroEvents.filter((e) => e.id !== ev.id),
    ]
      .sort((a, b) => Date.parse(a.scheduledAtIso) - Date.parse(b.scheduledAtIso))
      .slice(0, 100);
    persistServerScannerState();
    res.status(201).json({ok: true, event: ev});
  });

  app.delete('/api/news-guard/events/:id', (req, res) => {
    const id = req.params.id;
    serverState.macroEvents = serverState.macroEvents.filter((e) => e.id !== id);
    persistServerScannerState();
    res.json({ok: true});
  });

  if (!IS_PROD) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });

    // Zero-WebSocket shim for Vite 8 /@vite/client so preview never logs WebSocket errors
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.send(`
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if ("document" in globalThis) {
  document.querySelectorAll("style[data-vite-dev-id]").forEach((el) => {
    sheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
}
let lastInsertedStyle;
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => {
        lastInsertedStyle = void 0;
      }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement("afterend", style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll(\`link[rel="stylesheet"][data-vite-dev-id="\${CSS.escape(id)}"]\`).forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== "." && url[0] !== "/") return url;
  const pathname = url.replace(/[?#].*$/, "");
  const { search, hash } = new URL(url, "http://vite.dev");
  return \`\${pathname}?\${queryToInject}\${search ? "&" + search.slice(1) : ""}\${hash || ""}\`;
}
export class ErrorOverlay {}
`);
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.get('/manifest.json', (_req, res, next) => {
      const manifestPath = path.join(distDir, 'manifest.json');
      if (fs.existsSync(manifestPath)) {
        res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(manifestPath);
        return;
      }
      next();
    });
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`XAU-INST-FLOW server listening on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start XAU-INST-FLOW server:', err);
  process.exit(1);
});
