import fs from 'fs';
import os from 'os';
import path from 'path';
import type {
  ActiveTrackedSignal,
  DemoHistoryTrade,
  DemoPosition,
  DemoWallet,
  JournalNote,
  JournalTrade,
  MacroNewsEvent,
  ScannerLogEntry,
  StrategyConfig,
} from '../shared/types.ts';
import {createDefaultDemoWallet} from '../src/utils/demoTrading.ts';
import {getPresetConfig} from './strategyEngine.ts';

interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      return JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as FirebaseAppletConfig;
    }
  } catch {
    // ignore missing config
  }
  return {};
}

const fbCfg = loadFirebaseConfig();
const LOCAL_STATE_FILE = path.join(os.tmpdir(), 'xau-inst-flow-scanner-state.json');

export interface ServerScannerState {
  activeConfig: StrategyConfig;
  lastAlertedBarTime: number | null;
  lastScanAt: string | null;
  lastRegime: string | null;
  lastScanResult: string | null;
  recentAlerts: ScannerLogEntry[];
  activeSignal: ActiveTrackedSignal | null;
  memoryJournal: JournalNote[];
  journalTrades: JournalTrade[];
  macroEvents: MacroNewsEvent[];
  pauseAlertsDuringBlackout: boolean;
  demoWallet: DemoWallet;
  demoPositions: DemoPosition[];
  demoHistory: DemoHistoryTrade[];
}

function loadPersistedLocalState(): Partial<ServerScannerState> {
  try {
    if (fs.existsSync(LOCAL_STATE_FILE)) {
      const raw = JSON.parse(fs.readFileSync(LOCAL_STATE_FILE, 'utf-8')) as Partial<ServerScannerState>;
      return raw || {};
    }
  } catch {
    // ignore corrupted local cache
  }
  return {};
}

const hydrated = loadPersistedLocalState();

export const serverState: ServerScannerState = {
  activeConfig: hydrated.activeConfig
    ? getPresetConfig(hydrated.activeConfig.preset || 'balanced', hydrated.activeConfig)
    : getPresetConfig('balanced'),
  lastAlertedBarTime: typeof hydrated.lastAlertedBarTime === 'number' ? hydrated.lastAlertedBarTime : null,
  lastScanAt: typeof hydrated.lastScanAt === 'string' ? hydrated.lastScanAt : null,
  lastRegime: typeof hydrated.lastRegime === 'string' ? hydrated.lastRegime : null,
  lastScanResult: typeof hydrated.lastScanResult === 'string' ? hydrated.lastScanResult : null,
  recentAlerts: Array.isArray(hydrated.recentAlerts) ? hydrated.recentAlerts.slice(0, 10) : [],
  activeSignal:
    hydrated.activeSignal && typeof hydrated.activeSignal === 'object'
      ? hydrated.activeSignal
      : null,
  memoryJournal: [],
  journalTrades: Array.isArray(hydrated.journalTrades) ? hydrated.journalTrades.slice(0, 200) : [],
  macroEvents: Array.isArray(hydrated.macroEvents) ? hydrated.macroEvents.slice(0, 100) : [],
  pauseAlertsDuringBlackout: Boolean(hydrated.pauseAlertsDuringBlackout),
  demoWallet:
    hydrated.demoWallet && typeof hydrated.demoWallet === 'object'
      ? {
          ...createDefaultDemoWallet(),
          ...hydrated.demoWallet,
        }
      : createDefaultDemoWallet(),
  demoPositions: Array.isArray(hydrated.demoPositions) ? hydrated.demoPositions.slice(0, 50) : [],
  demoHistory: Array.isArray(hydrated.demoHistory) ? hydrated.demoHistory.slice(0, 200) : [],
};

export function persistServerScannerState(): void {
  try {
    const payload = {
      activeConfig: serverState.activeConfig,
      lastAlertedBarTime: serverState.lastAlertedBarTime,
      lastScanAt: serverState.lastScanAt,
      lastRegime: serverState.lastRegime,
      lastScanResult: serverState.lastScanResult,
      recentAlerts: serverState.recentAlerts.slice(0, 10),
      activeSignal: serverState.activeSignal,
      journalTrades: serverState.journalTrades.slice(0, 200),
      macroEvents: serverState.macroEvents.slice(0, 100),
      pauseAlertsDuringBlackout: serverState.pauseAlertsDuringBlackout,
      demoWallet: serverState.demoWallet,
      demoPositions: serverState.demoPositions.slice(0, 50),
      demoHistory: serverState.demoHistory.slice(0, 200),
    };
    fs.writeFileSync(LOCAL_STATE_FILE, JSON.stringify(payload), 'utf-8');
  } catch {
    // Non-fatal in read-only runtimes
  }
}

function getFirestoreDocUrl(docPath: string): string | null {
  if (!fbCfg.projectId) return null;
  const dbId = fbCfg.firestoreDatabaseId || '(default)';
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    fbCfg.projectId
  )}/databases/${encodeURIComponent(dbId)}/documents/${docPath}`;
}

/**
 * Reads a Firestore document via REST API using a verified Firebase ID token.
 */
export async function fetchUserFirestoreDoc(
  docPath: string,
  bearerToken: string
): Promise<Record<string, unknown> | null> {
  const url = getFirestoreDocUrl(docPath);
  if (!url) return null;
  try {
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${bearerToken}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const raw = (await res.json()) as {fields?: Record<string, Record<string, unknown>>};
    if (!raw.fields) return null;
    return decodeFirestoreFields(raw.fields);
  } catch {
    return null;
  }
}

function decodeFirestoreValue(val: Record<string, unknown>): unknown {
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('timestampValue' in val) return String(val.timestampValue);
  if ('nullValue' in val) return null;
  if ('mapValue' in val) {
    const mv = val.mapValue as {fields?: Record<string, Record<string, unknown>>};
    return mv.fields ? decodeFirestoreFields(mv.fields) : {};
  }
  if ('arrayValue' in val) {
    const av = val.arrayValue as {values?: Array<Record<string, unknown>>};
    return (av.values || []).map(decodeFirestoreValue);
  }
  return null;
}

function decodeFirestoreFields(fields: Record<string, Record<string, unknown>>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeFirestoreValue(v);
  }
  return out;
}
