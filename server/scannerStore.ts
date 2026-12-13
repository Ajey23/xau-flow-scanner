import type {
  ActiveTrackedSignal,
  MacroNewsEvent,
  PresetId,
  ScannerLogEntry,
  StateBackendType,
  StrategyConfig,
} from '../shared/types.ts';
import {
  fetchUserFirestoreDoc,
  persistServerScannerState,
  serverState,
} from './firestoreRest.ts';
import {getPresetConfig} from './strategyEngine.ts';

/**
 * Maximum age (in seconds) after a confirmed 5m bar closes during which an automated
 * `/api/cron/scan` call is allowed to fire a NEW Telegram entry alert.
 *
 * 6 minutes (360s) covers a standard 5-minute cron schedule plus minor jitter, while
 * guaranteeing that a Cloud Run scale-to-zero cold start (where `/tmp` resets) can NEVER
 * replay older historical signals as duplicate Telegram alerts.
 */
export const FRESH_SIGNAL_MAX_AGE_SEC = 6 * 60;

/**
 * Locked Balanced Institutional (Step 1) baseline configuration.
 * Guarantees that even after a cold start on Google-hosted Starter Tier (without IAM),
 * the scanner starts directly on verified Step 1 parameters (`vwapWeighting: 'range_proxy'`,
 * `slMinDollars: 6`, `minAdx: 18`, `minReclaimBodyRatio: 0.42`, `minVolActivity: 0.70`, etc.).
 */
export const LOCKED_BALANCED_STEP1_DEFAULTS: Readonly<StrategyConfig> = Object.freeze(
  getPresetConfig('balanced', {
    vwapWeighting: 'range_proxy',
    slMinDollars: 6.0,
    minAdx: 18.0,
    minReclaimBodyRatio: 0.42,
    minVolActivity: 0.7,
    maxEma20StretchAtr: 1.5,
    minCloseConviction: 0.6,
    rsiBearMin: 30,
    rsiBullMax: 70,
    dailyLossBreakerR: -2.0,
    tp1Pct: 0.6,
    tp1R: 1.25,
    tp2Pct: 0.4,
    tp2R: 2.25,
  })
);

export interface FreshSignalWindowCheck {
  fresh: boolean;
  barCloseTime: number;
  ageSec: number;
  reason?: string;
}

/**
 * Pure anti-duplicate cold-start guard:
 * Only allows a new entry Telegram alert when the confirmed signal bar closed within the
 * last `maxAgeSec` seconds (default 360s = 6 minutes).
 */
export function isSignalWithinFreshAlertWindow(
  signalBarTime: number,
  nowSec: number,
  barDurationSec = 300,
  maxAgeSec = FRESH_SIGNAL_MAX_AGE_SEC
): FreshSignalWindowCheck {
  const barCloseTime = signalBarTime + barDurationSec;
  const ageSec = nowSec - barCloseTime;
  if (!Number.isFinite(signalBarTime) || signalBarTime <= 0 || !Number.isFinite(nowSec)) {
    return {
      fresh: false,
      barCloseTime,
      ageSec: Number.NaN,
      reason: 'Invalid signal bar timestamp.',
    };
  }
  if (ageSec > maxAgeSec) {
    const minsAgo = Math.max(1, Math.round(ageSec / 60));
    return {
      fresh: false,
      barCloseTime,
      ageSec,
      reason: `Signal bar closed ${minsAgo}m ago (> ${Math.round(maxAgeSec / 60)}m fresh-bar guard) — suppressed to prevent cold-start duplicate.`,
    };
  }
  if (ageSec < -60) {
    return {
      fresh: false,
      barCloseTime,
      ageSec,
      reason: 'Signal bar has not closed yet — suppressed.',
    };
  }
  return {
    fresh: true,
    barCloseTime,
    ageSec,
  };
}

let activeStateBackend: StateBackendType = 'EPHEMERAL_TMP';
let lastFirestoreHydratedAt: string | null = null;

function parsePresetSafe(val: unknown): PresetId {
  if (val === 'sniper' || val === 'ultra' || val === 'balanced') return val;
  return 'balanced';
}

export function getScannerStateBackend(): StateBackendType {
  return activeStateBackend;
}

export function getScannerStoreDiagnostics(): {
  stateBackend: StateBackendType;
  freshAlertWindowSec: number;
  lastFirestoreHydratedAt: string | null;
} {
  return {
    stateBackend: activeStateBackend,
    freshAlertWindowSec: FRESH_SIGNAL_MAX_AGE_SEC,
    lastFirestoreHydratedAt,
  };
}

export function markStateBackend(backend: StateBackendType): void {
  activeStateBackend = backend;
  if (backend === 'FIRESTORE_CLIENT') {
    lastFirestoreHydratedAt = new Date().toISOString();
  }
}

/**
 * Ensures serverState.activeConfig is initialized cleanly to LOCKED_BALANCED_STEP1_DEFAULTS
 * when no valid persisted config is loaded.
 */
export function ensureLockedBaselineConfig(): StrategyConfig {
  if (!serverState.activeConfig || !serverState.activeConfig.preset) {
    serverState.activeConfig = {...LOCKED_BALANCED_STEP1_DEFAULTS};
  }
  return serverState.activeConfig;
}

/**
 * Starter-Tier-safe hydration helper:
 * - When a verified Firebase user Bearer token is supplied (e.g. signed-in browser client
 *   syncing settings or running a manual scan), reads `config/strategy`, `scanner/state`,
 *   and `config/news_guard` via Firestore REST API using that user's credentials and marks
 *   `stateBackend = 'FIRESTORE_CLIENT'`.
 * - When called unauthenticated (e.g. external `cron-job.org` hitting `/api/cron/scan` on a
 *   Google-hosted Starter Tier project where Firestore rules block anonymous access), safely
 *   uses `/tmp` warm persistence + locked Balanced Step 1 defaults and reports `EPHEMERAL_TMP`.
 */
export async function hydrateScannerStore(options?: {
  bearerToken?: string | null;
  uid?: string | null;
}): Promise<{
  stateBackend: StateBackendType;
  hydratedFromFirestore: boolean;
}> {
  ensureLockedBaselineConfig();
  const token = options?.bearerToken?.trim() || null;

  if (!token) {
    // Starter Tier unauthenticated cron path: never attempt anonymous Firestore bypass;
    // rely on warm `/tmp` state + locked Balanced Step 1 defaults + 6m fresh-bar guard.
    return {
      stateBackend: activeStateBackend,
      hydratedFromFirestore: false,
    };
  }

  let hydratedAny = false;

  try {
    const [strategyDoc, scannerDoc, newsGuardDoc] = await Promise.all([
      fetchUserFirestoreDoc('config/strategy', token),
      fetchUserFirestoreDoc('scanner/state', token),
      fetchUserFirestoreDoc('config/news_guard', token),
    ]);

    let resolvedStrategy = strategyDoc;
    if (!resolvedStrategy && options?.uid && /^[a-zA-Z0-9_-]{1,128}$/.test(options.uid)) {
      resolvedStrategy = await fetchUserFirestoreDoc(`strategySettings/${options.uid}`, token);
    }

    if (resolvedStrategy && typeof resolvedStrategy.preset === 'string') {
      serverState.activeConfig = getPresetConfig(
        parsePresetSafe(resolvedStrategy.preset),
        resolvedStrategy as Partial<StrategyConfig>
      );
      hydratedAny = true;
    }

    if (scannerDoc) {
      if (
        typeof scannerDoc.lastAlertedBarTime === 'number' &&
        scannerDoc.lastAlertedBarTime > 0 &&
        (serverState.lastAlertedBarTime === null ||
          scannerDoc.lastAlertedBarTime > serverState.lastAlertedBarTime)
      ) {
        serverState.lastAlertedBarTime = scannerDoc.lastAlertedBarTime;
      }
      if (typeof scannerDoc.lastScanAt === 'string' && !serverState.lastScanAt) {
        serverState.lastScanAt = scannerDoc.lastScanAt;
      }
      if (typeof scannerDoc.lastRegime === 'string' && !serverState.lastRegime) {
        serverState.lastRegime = scannerDoc.lastRegime;
      }
      if (typeof scannerDoc.lastScanResult === 'string' && !serverState.lastScanResult) {
        serverState.lastScanResult = scannerDoc.lastScanResult;
      }
      if (Array.isArray(scannerDoc.recentAlerts) && serverState.recentAlerts.length === 0) {
        serverState.recentAlerts = (scannerDoc.recentAlerts as ScannerLogEntry[]).slice(0, 10);
      }
      if (
        scannerDoc.activeSignal &&
        typeof scannerDoc.activeSignal === 'object' &&
        !serverState.activeSignal
      ) {
        serverState.activeSignal = scannerDoc.activeSignal as ActiveTrackedSignal;
      }
      hydratedAny = true;
    }

    if (newsGuardDoc && typeof newsGuardDoc.pauseAlertsDuringBlackout === 'boolean') {
      serverState.pauseAlertsDuringBlackout = newsGuardDoc.pauseAlertsDuringBlackout;
      hydratedAny = true;
    }

    if (hydratedAny) {
      markStateBackend('FIRESTORE_CLIENT');
      persistServerScannerState();
    }
  } catch {
    // Non-fatal: keep warm `/tmp` state + locked Balanced Step 1 defaults
  }

  return {
    stateBackend: activeStateBackend,
    hydratedFromFirestore: hydratedAny,
  };
}

/**
 * Syncs client-persisted macro events or scanner state into the server store and marks
 * Firestore client sync active when backed by a signed-in Firestore write.
 */
export function syncScannerStoreFromClient(patch: {
  config?: StrategyConfig;
  macroEvents?: MacroNewsEvent[];
  pauseAlertsDuringBlackout?: boolean;
  firestoreSynced?: boolean;
}): void {
  if (patch.config) {
    serverState.activeConfig = getPresetConfig(patch.config.preset, patch.config);
  }
  if (Array.isArray(patch.macroEvents)) {
    serverState.macroEvents = patch.macroEvents.slice(0, 100);
  }
  if (typeof patch.pauseAlertsDuringBlackout === 'boolean') {
    serverState.pauseAlertsDuringBlackout = patch.pauseAlertsDuringBlackout;
  }
  if (patch.firestoreSynced) {
    markStateBackend('FIRESTORE_CLIENT');
  }
  persistServerScannerState();
}

/**
 * Saves current scanner state immediately to `/tmp` (warm persistence).
 */
export function saveScannerStore(): void {
  persistServerScannerState();
}
