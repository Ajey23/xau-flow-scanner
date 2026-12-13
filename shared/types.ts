export type Timeframe = '5m' | '15m';
export type HistoryWindow = 'today' | '3d' | '17d' | '60d';
export type DataSource = 'live';
export type PresetId = 'balanced' | 'sniper' | 'ultra';
export type TradeDirection = 'CALL' | 'PUT';
export type EntryEngine = 'EMA/VWAP Pullback' | 'Volatility Squeeze';
export type SessionName = 'LONDON' | 'NY AM' | 'OFF-SESSION';
export type MarketRegime = 'H1 BULL' | 'H1 BEAR' | 'CHOP WAIT' | 'DAILY STOP -2R';
export type AcceptanceGateStatus = 'KEEP STRATEGY (PASS)' | 'LOW SAMPLE (<30)' | 'REJECT (FAIL GATE)';
export type VwapWeighting = 'range_proxy' | 'equal';

export interface Candle {
  time: number; // Unix timestamp in seconds (bar open time)
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface LiveQuoteResponse {
  price: number;
  timestamp: string;
  source: 'quote' | 'cached_candle';
  stale: boolean;
}

export interface StrategyConfig {
  preset: PresetId;
  presetName: string;
  presetShortLabel: string;
  requireH4: boolean;
  enableModuleA: boolean;
  enableModuleB: boolean;
  minAdx: number;
  maxEma20StretchAtr: number;
  rsiBullMax: number;
  rsiBearMin: number;
  minCloseConviction: number;
  minReclaimBodyRatio: number;
  minVolActivity: number;
  maxSpikeAtr: number;
  slSwingBufferAtr: number;
  slMinAtrMult: number;
  slMinDollars: number;
  slMaxDollars: number;
  tp1Pct: number;
  tp1R: number;
  tp2Pct: number;
  tp2R: number;
  bePlusR: number;
  bePlusMinDollars: number;
  bePlusMaxTp1Fraction: number;
  londonStart: string;
  londonEnd: string;
  nyStart: string;
  nyEnd: string;
  autoFlatNy: string;
  maxLondonSignals: number;
  maxNySignals: number;
  maxDailySignals: number;
  dailyLossBreakerR: number;
  cooldownBars5m: number;
  cooldownBars15m: number;
  startingCapital: number;
  riskPct: number;
  leverageCap: number;
  buyingPowerClamp: number;
  spreadTier: 1 | 2 | 3;
  vwapWeighting: VwapWeighting;
}

export interface IndicatorPoint {
  time: number;
  value: number;
}

export interface SignalCard {
  id: string;
  signalBarTime: number;
  entryBarTime: number;
  direction: TradeDirection;
  engine: EntryEngine;
  session: Exclude<SessionName, 'OFF-SESSION'>;
  presetShortLabel: string;
  entryPrice: number;
  stopLoss: number;
  riskDollars: number;
  tp1Price: number;
  tp1Pct: number;
  tp1R: number;
  bePlusPrice: number;
  tp2Price: number;
  tp2Pct: number;
  tp2R: number;
  blendedRR: number;
  qtyOz: number;
  riskUsd: number;
  status: 'OPEN' | 'CLOSED';
  exitReason?: 'TP2 FULL' | 'TP1 + BE+' | 'TP1 + EOD' | 'STOP LOSS' | 'EOD FLAT';
  netPnlUsd?: number;
  realizedR?: number;
}

export interface ClosedTrade {
  id: string;
  signalBarTime: number;
  entryTime: number;
  exitTime: number;
  direction: TradeDirection;
  engine: EntryEngine;
  session: Exclude<SessionName, 'OFF-SESSION'>;
  entryPrice: number;
  stopLoss: number;
  tp1Price: number;
  tp2Price: number;
  bePlusPrice: number;
  exitPrice: number;
  riskDollars: number;
  qtyOz: number;
  riskUsd: number;
  tp1Hit: boolean;
  exitReason: 'TP2 FULL' | 'TP1 + BE+' | 'TP1 + EOD' | 'STOP LOSS' | 'EOD FLAT';
  grossPnlUsd: number;
  frictionUsd: number;
  netPnlUsd: number;
  realizedR: number;
  equityAfter: number;
  monthKey: string;
}

export interface EquityPoint {
  time: number;
  equity: number;
  peakEquity: number;
  drawdownUsd: number;
  drawdownPct: number;
}

export interface AuditMetrics {
  presetName: string;
  loadedDays: number;
  totalSetups: number;
  callSetups: number;
  putSetups: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRatePct: number;
  profitFactor: number;
  expectancyUsd: number;
  expectancyR: number;
  avgWinUsd: number;
  avgLossUsd: number;
  avgRealizedRR: number;
  tailRiskRatio: number; // 1 SL Wipes X Avg Wins
  maxDrawdownPct: number;
  maxDrawdownUsd: number;
  netClosedPnlUsd: number;
  endingEquityUsd: number;
  returnPct: number;
  bestMonthLabel: string;
  bestMonthPnlUsd: number;
  worstMonthLabel: string;
  worstMonthPnlUsd: number;
  acceptanceGate: AcceptanceGateStatus;
  acceptanceReason: string;
  spreadCostPerOz: number;
}

export interface RegimeSnapshot {
  regime: MarketRegime;
  h1Trend: 'BULL' | 'BEAR' | 'NEUTRAL';
  h4Trend: 'BULL' | 'BEAR' | 'NEUTRAL';
  h1Close: number;
  h1Ema20: number;
  h1Ema50: number;
  h1Adx: number;
  chartAdx: number;
  rsi14: number;
  atr14: number;
  vwap: number;
  lastPrice: number;
  lastBarTime: number;
  activeSession: SessionName;
  londonUsed: number;
  londonMax: number;
  nyUsed: number;
  nyMax: number;
  dailyUsed: number;
  dailyMax: number;
  dailyPnlR: number;
}

export interface SessionShadePoint {
  time: number;
  session: SessionName;
}

export type LifecycleStage = 'ENTRY' | 'TP1' | 'TP2' | 'BE_PLUS' | 'SL' | 'EOD_FLAT';

export interface ActiveTrackedSignal {
  signalId: string;
  direction: TradeDirection;
  engine: EntryEngine;
  session: Exclude<SessionName, 'OFF-SESSION'>;
  presetShortLabel: string;
  signalBarTime: number;
  entryBarTime: number;
  entryPrice: number;
  stopLoss: number;
  originalStopLoss: number;
  riskDollars: number;
  tp1Price: number;
  tp1Pct: number;
  tp1R: number;
  tp2Price: number;
  tp2Pct: number;
  tp2R: number;
  bePlusPrice: number;
  tp1Hit: boolean;
  alertedStages: LifecycleStage[];
  lastCheckedBarTime: number;
}

export type H1DataSource = 'NATIVE_1H' | 'RESAMPLED_FALLBACK';
export type StateBackendType = 'FIRESTORE_CLIENT' | 'EPHEMERAL_TMP';

export interface ScannerLogEntry {
  id: string;
  scannedAt: string; // ISO timestamp
  trigger: 'cron' | 'manual';
  source: DataSource;
  h1Source?: H1DataSource;
  regime: string;
  signalFound: boolean;
  alertSent: boolean;
  direction?: TradeDirection;
  barTime?: number | null;
  summary: string;
}

export interface AnalysisResponse {
  source: DataSource;
  liveFeedAvailable: boolean;
  h1Source?: H1DataSource;
  h1BarCount?: number;
  h1CachedAt?: string | null;
  fallbackNotice?: string;
  rateLimited?: boolean;
  servedFromStaleCache?: boolean;
  cacheExpiresAt?: string | null;
  deepHistoryActive?: boolean;
  deepHistoryCachedUntil?: string | null;
  historyWindow?: HistoryWindow;
  historyWindowLabel?: string;
  historyWindowStartSec?: number | null;
  historyWindowIsLatestFallback?: boolean;
  totalBarsAnalyzed?: number;
  timeframe: Timeframe;
  config: StrategyConfig;
  candles: Candle[];
  indicators: {
    ema20: IndicatorPoint[];
    ema50: IndicatorPoint[];
    vwap: IndicatorPoint[];
  };
  sessionTrack: SessionShadePoint[];
  /** Signals sliced strictly to the selected Audit HistoryWindow (Today / 3D / 17D / 60D) */
  signals: SignalCard[];
  /** Unfiltered signals across all visible chart candles so Audit window slicing never hides Chart markers */
  chartSignals?: SignalCard[];
  trades: ClosedTrade[];
  equityCurve: EquityPoint[];
  metrics: AuditMetrics;
  regime: RegimeSnapshot;
}

// ---------- INR Paper/Demo Trading ("Demo ₹") ----------
export type DemoRiskMode = 'pct' | 'inr';
export type DemoPositionStatus = 'OPEN' | 'TP1_BE_ACTIVE';
export type DemoEngineLabel = EntryEngine | 'Manual Market';
export type DemoExitReason =
  | 'TP1 FULL'
  | 'TP1 + TP2 FULL'
  | 'TP1 + BE+'
  | 'STOP LOSS'
  | 'MANUAL CLOSE'
  | 'TP1 + MANUAL';

export interface DemoWallet {
  workspaceId: string;
  ownerId: string;
  startingCapitalInr: number;
  balanceInr: number; // Realized cash balance (startingCapitalInr + sum of realized P&L)
  usdInrRate: number;
  updatedAt: string;
}

export interface DemoPosition {
  id: string;
  workspaceId: string;
  ownerId: string;
  signalId?: string;
  direction: TradeDirection;
  engine: DemoEngineLabel;
  session: SessionName;
  entryPrice: number;
  stopLoss: number;
  originalStopLoss: number;
  tp1Price: number;
  tp2Price: number;
  bePlusPrice: number;
  useTp2: boolean;
  tp1Hit: boolean;
  status: DemoPositionStatus;
  initialQtyOz: number;
  remainingQtyOz: number;
  riskInr: number;
  marginUsedInr: number;
  usdInrRate: number;
  partialRealizedPnlInr: number;
  openedAt: string;
  updatedAt: string;
}

export interface DemoHistoryTrade {
  id: string;
  workspaceId: string;
  ownerId: string;
  signalId?: string;
  direction: TradeDirection;
  engine: DemoEngineLabel;
  session: SessionName;
  entryPrice: number;
  exitPrice: number;
  stopLoss: number;
  tp1Price: number;
  tp2Price: number;
  useTp2: boolean;
  tp1Hit: boolean;
  qtyOz: number;
  riskInr: number;
  realizedPnlInr: number;
  realizedR: number;
  usdInrRate: number;
  exitReason: DemoExitReason;
  openedAt: string;
  closedAt: string;
}

export interface DemoTradingState {
  wallet: DemoWallet;
  positions: DemoPosition[];
  history: DemoHistoryTrade[];
}

export interface JournalNote {
  id: string;
  ownerId: string;
  tradeId?: string;
  direction: TradeDirection;
  session: Exclude<SessionName, 'OFF-SESSION'>;
  entryPrice: number;
  outcomeR: number;
  title: string;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export type JournalOutcome =
  | 'TP1 + TP2 Full Win'
  | 'TP1 + BE+ Protected Win'
  | 'Full Stop Loss'
  | 'EOD Flat'
  | 'Skipped - News/Chop';

export interface JournalTrade {
  id: string;
  workspaceId: string;
  ownerId: string;
  traderName: string;
  signalId?: string;
  direction: TradeDirection;
  engine: EntryEngine;
  session: Exclude<SessionName, 'OFF-SESSION'>;
  signalTimeIst: string;
  plannedEntry: number;
  actualFillPrice: number;
  stopLoss: number;
  tp1Price: number;
  tp2Price: number;
  outcome: JournalOutcome;
  realizedPnlUsd: number;
  realizedR: number;
  followedRules: boolean;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export type MacroEventCategory =
  | 'US CPI'
  | 'US PPI'
  | 'US NFP'
  | 'US Retail Sales'
  | 'FOMC'
  | 'ECB'
  | 'BoE'
  | 'Custom';

export interface MacroNewsEvent {
  id: string;
  workspaceId: string;
  ownerId: string;
  title: string;
  category: MacroEventCategory;
  scheduledAtIso: string; // ISO UTC timestamp
  impact: 'HIGH';
  createdAt: string;
  updatedAt: string;
}

export interface NewsGuardConfig {
  pauseAlertsDuringBlackout: boolean;
  events: MacroNewsEvent[];
}

export interface ToastMessage {
  id: string;
  variant: 'success' | 'info' | 'warning' | 'error';
  title: string;
  description?: string;
}

export interface SystemSecretsStatus {
  twelveDataConfigured: boolean;
  telegramConfigured: boolean;
  telegramBotTokenConfigured: boolean;
  telegramChatIdsConfigured: boolean;
  telegramChatCount: number;
  cronSecretConfigured: boolean;
  lastAlertedBarTime: number | null;
  lastScanAt: string | null;
  lastRegime: string | null;
  lastScanResult: string | null;
  recentAlerts: ScannerLogEntry[];
  activeSignal?: ActiveTrackedSignal | null;
  pauseAlertsDuringBlackout?: boolean;
  h1Source?: H1DataSource | null;
  h1BarCount?: number;
  h1CachedAt?: string | null;
  stateBackend?: StateBackendType;
  freshAlertWindowSec?: number;
}
