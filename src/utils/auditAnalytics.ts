import type {
  ClosedTrade,
  EntryEngine,
  StrategyConfig,
  TradeDirection,
} from '../../shared/types';

export interface MonthlyPnlDatum {
  monthKey: string; // YYYY-MM
  label: string; // e.g., "Oct 26"
  netPnlUsd: number;
  setups: number;
  wins: number;
  losses: number;
  winRatePct: number;
}

export interface EngineBreakdownStat {
  engine: EntryEngine;
  shortLabel: string;
  enabled: boolean;
  setups: number;
  wins: number;
  losses: number;
  winRatePct: number;
  profitFactor: number;
  netPnlUsd: number;
  avgR: number;
}

export interface TailRiskAssessment {
  level: 'SAFE' | 'MODERATE' | 'ELEVATED' | 'NO_WINS';
  displayValue: string;
  badgeLabel: string;
  badgeClass: string;
  textClass: string;
  explanation: string;
}

export type AccountCurrency = 'USD' | 'INR';

export interface PositionCalcInput {
  accountBalance: number;
  currency: AccountCurrency;
  usdInrRate: number;
  riskPct: number;
  direction: TradeDirection;
  entryPrice: number;
  stopLoss: number;
  config: Pick<
    StrategyConfig,
    | 'presetName'
    | 'presetShortLabel'
    | 'tp1Pct'
    | 'tp1R'
    | 'tp2Pct'
    | 'tp2R'
    | 'bePlusR'
    | 'bePlusMinDollars'
    | 'bePlusMaxTp1Fraction'
    | 'leverageCap'
    | 'buyingPowerClamp'
  >;
  spreadCostPerOz: number;
}

export interface PositionCalcResult {
  slDirectionValid: boolean;
  slDist: number;
  accountUsd: number;
  accountInr: number;
  usdInrRate: number;
  targetRiskUsd: number;
  actualRiskUsd: number;
  actualRiskInr: number;
  isLeverageCapped: boolean;
  goldOz: number;
  oandaUnits: number;
  mt5Lots: number;
  tp1Pct: number;
  tp2Pct: number;
  tp1Oz: number;
  tp1Lots: number;
  runnerOz: number;
  runnerLots: number;
  tp1Price: number;
  bePlusPrice: number;
  beOffsetDollars: number;
  tp2Price: number;
  frictionUsd: number;
  tp1BeGrossUsd: number;
  tp1BeNetUsd: number;
  tp1BeNetInr: number;
  tp1Tp2GrossUsd: number;
  tp1Tp2NetUsd: number;
  tp1Tp2NetInr: number;
  notionalUsd: number;
  marginReqUsd: number;
  blendedRR: number;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export function formatMonthShort(monthKey: string): string {
  const parts = monthKey.split('-');
  if (parts.length !== 2) return monthKey;
  const year = parts[0].slice(-2);
  const monthIdx = Number(parts[1]) - 1;
  if (monthIdx < 0 || monthIdx > 11) return monthKey;
  return `${MONTH_NAMES[monthIdx]} '${year}`;
}

export function computeMonthlyPnl(trades: ClosedTrade[]): MonthlyPnlDatum[] {
  const map = new Map<string, {netPnl: number; setups: number; wins: number; losses: number}>();

  for (const t of trades) {
    const key = t.monthKey || 'Unknown';
    const cur = map.get(key) || {netPnl: 0, setups: 0, wins: 0, losses: 0};
    cur.netPnl += t.netPnlUsd;
    cur.setups += 1;
    if (t.netPnlUsd > 0) cur.wins += 1;
    else if (t.netPnlUsd < 0) cur.losses += 1;
    map.set(key, cur);
  }

  return Array.from(map.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([monthKey, stats]) => ({
      monthKey,
      label: formatMonthShort(monthKey),
      netPnlUsd: round2(stats.netPnl),
      setups: stats.setups,
      wins: stats.wins,
      losses: stats.losses,
      winRatePct: stats.setups > 0 ? round2((stats.wins / stats.setups) * 100) : 0,
    }));
}

export function computeEngineBreakdown(
  trades: ClosedTrade[],
  config: Pick<StrategyConfig, 'enableModuleA' | 'enableModuleB'>
): EngineBreakdownStat[] {
  const engines: Array<{engine: EntryEngine; shortLabel: string; enabled: boolean}> = [
    {engine: 'EMA/VWAP Pullback', shortLabel: 'Module A · Pullback', enabled: config.enableModuleA},
    {engine: 'Volatility Squeeze', shortLabel: 'Module B · Squeeze', enabled: config.enableModuleB},
  ];

  return engines.map(({engine, shortLabel, enabled}) => {
    const subset = trades.filter((t) => t.engine === engine);
    const setups = subset.length;
    const winsList = subset.filter((t) => t.netPnlUsd > 0);
    const lossesList = subset.filter((t) => t.netPnlUsd < 0);
    const wins = winsList.length;
    const losses = lossesList.length;
    const winRatePct = setups > 0 ? round2((wins / setups) * 100) : 0;

    const grossWins = winsList.reduce((acc, t) => acc + t.netPnlUsd, 0);
    const grossLossAbs = Math.abs(lossesList.reduce((acc, t) => acc + t.netPnlUsd, 0));
    const profitFactor =
      grossLossAbs > 0 ? round2(grossWins / grossLossAbs) : grossWins > 0 ? 9.99 : 0;

    const netPnlUsd = round2(subset.reduce((acc, t) => acc + t.netPnlUsd, 0));
    const avgR = setups > 0 ? round2(subset.reduce((acc, t) => acc + t.realizedR, 0) / setups) : 0;

    return {
      engine,
      shortLabel,
      enabled,
      setups,
      wins,
      losses,
      winRatePct,
      profitFactor,
      netPnlUsd,
      avgR,
    };
  });
}

export const DEFAULT_USD_INR_RATE = 92.4;

export function getTailRiskAssessment(tailRiskRatio: number, wins?: number): TailRiskAssessment {
  if (wins !== undefined && wins === 0) {
    return {
      level: 'NO_WINS',
      displayValue: 'N/A (0 Wins)',
      badgeLabel: '0 WINS',
      badgeClass: 'bg-slate-700/50 border-amber-500/35 text-amber-200',
      textClass: 'text-slate-300',
      explanation:
        'No winning trades have closed in the loaded window yet, so the ratio of 1 Stop Loss to average wins cannot be calculated.',
    };
  }
  if (tailRiskRatio <= 1.25) {
    return {
      level: 'SAFE',
      displayValue: `${tailRiskRatio.toFixed(2)} Avg Wins`,
      badgeLabel: 'SAFE <= 1.25',
      badgeClass: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300',
      textClass: 'text-emerald-400',
      explanation:
        'A single full Stop Loss takes 1.25 or fewer average wins to recover. Payoff symmetry is healthy and protects against losing streaks.',
    };
  }
  if (tailRiskRatio <= 2.0) {
    return {
      level: 'MODERATE',
      displayValue: `${tailRiskRatio.toFixed(2)} Avg Wins`,
      badgeLabel: 'CAUTION <= 2.00',
      badgeClass: 'bg-amber-500/15 border-amber-500/40 text-amber-300',
      textClass: 'text-amber-300',
      explanation:
        'A single full Stop Loss wipes between 1.26 and 2.00 average wins. Maintain strict win rate discipline and never widen stops.',
    };
  }
  return {
    level: 'ELEVATED',
    displayValue: `${tailRiskRatio.toFixed(2)} Avg Wins`,
    badgeLabel: 'HIGH > 2.00',
    badgeClass: 'bg-red-500/15 border-red-500/40 text-red-300',
    textClass: 'text-red-400',
    explanation:
      'One full Stop Loss erases more than 2 average wins. High win rate is mandatory here, as clustered stop-outs draw down equity quickly.',
  };
}

export function calculatePositionSizing(input: PositionCalcInput): PositionCalcResult {
  const safeRate = Math.max(
    1,
    Number.isFinite(input.usdInrRate) ? input.usdInrRate : DEFAULT_USD_INR_RATE
  );
  const safeBalance = Math.max(1, Number.isFinite(input.accountBalance) ? input.accountBalance : 10000);
  const accountUsd = input.currency === 'INR' ? safeBalance / safeRate : safeBalance;
  const accountInr = accountUsd * safeRate;

  const riskPct = Math.max(0.1, Math.min(5.0, Number.isFinite(input.riskPct) ? input.riskPct : 1.0));
  const entryPrice = Math.max(100, Number.isFinite(input.entryPrice) ? input.entryPrice : 3730);
  const stopLoss = Math.max(50, Number.isFinite(input.stopLoss) ? input.stopLoss : 3716);
  const dirSign = input.direction === 'CALL' ? 1 : -1;

  const slDirectionValid = input.direction === 'CALL' ? stopLoss < entryPrice : stopLoss > entryPrice;
  const slDist = Math.max(0.5, Math.abs(entryPrice - stopLoss));

  const targetRiskUsd = accountUsd * (riskPct / 100);
  const rawOz = targetRiskUsd / slDist;
  const maxOz = (accountUsd * input.config.leverageCap * input.config.buyingPowerClamp) / entryPrice;
  const isLeverageCapped = rawOz > maxOz;
  const goldOz = Math.max(0, Math.min(rawOz, maxOz));
  const oandaUnits = Math.round(goldOz * 100) / 100;
  const mt5Lots = goldOz / 100; // 1 standard XAU/USD lot = 100 oz

  const actualRiskUsd = goldOz * slDist;
  const actualRiskInr = actualRiskUsd * safeRate;

  const tp1Pct = input.config.tp1Pct;
  const tp2Pct = input.config.tp2Pct;
  const tp1Oz = goldOz * tp1Pct;
  const runnerOz = goldOz - tp1Oz;
  const tp1Lots = tp1Oz / 100;
  const runnerLots = runnerOz / 100;

  const tp1Dist = input.config.tp1R * slDist;
  const tp2Dist = input.config.tp2R * slDist;
  const tp1Price = round2(entryPrice + dirSign * tp1Dist);
  const tp2Price = round2(entryPrice + dirSign * tp2Dist);

  const beOffsetDollars = Math.min(
    Math.max(input.config.bePlusR * slDist, input.config.bePlusMinDollars),
    input.config.bePlusMaxTp1Fraction * tp1Dist
  );
  const bePlusPrice = round2(entryPrice + dirSign * beOffsetDollars);

  const frictionUsd = goldOz * Math.max(0, input.spreadCostPerOz);

  // Scenario 1: TP1 hits (tp1Pct @ tp1R) + remaining runner stopped at BE+ lock
  const tp1GrossUsd = tp1Oz * tp1Dist;
  const runnerBeGrossUsd = runnerOz * beOffsetDollars;
  const tp1BeGrossUsd = tp1GrossUsd + runnerBeGrossUsd;
  const tp1BeNetUsd = tp1BeGrossUsd - frictionUsd;
  const tp1BeNetInr = tp1BeNetUsd * safeRate;

  // Scenario 2: Full target TP1 + TP2 hits
  const tp2GrossUsd = runnerOz * tp2Dist;
  const tp1Tp2GrossUsd = tp1GrossUsd + tp2GrossUsd;
  const tp1Tp2NetUsd = tp1Tp2GrossUsd - frictionUsd;
  const tp1Tp2NetInr = tp1Tp2NetUsd * safeRate;

  const notionalUsd = goldOz * entryPrice;
  const marginReqUsd = notionalUsd / input.config.leverageCap;
  const blendedRR = round2(tp1Pct * input.config.tp1R + tp2Pct * input.config.tp2R);

  return {
    slDirectionValid,
    slDist: round2(slDist),
    accountUsd: round2(accountUsd),
    accountInr: Math.round(accountInr),
    usdInrRate: safeRate,
    targetRiskUsd: round2(targetRiskUsd),
    actualRiskUsd: round2(actualRiskUsd),
    actualRiskInr: Math.round(actualRiskInr),
    isLeverageCapped,
    goldOz: round2(goldOz),
    oandaUnits,
    mt5Lots: round3(mt5Lots),
    tp1Pct,
    tp2Pct,
    tp1Oz: round2(tp1Oz),
    tp1Lots: round3(tp1Lots),
    runnerOz: round2(runnerOz),
    runnerLots: round3(runnerLots),
    tp1Price,
    bePlusPrice,
    beOffsetDollars: round2(beOffsetDollars),
    tp2Price,
    frictionUsd: round2(frictionUsd),
    tp1BeGrossUsd: round2(tp1BeGrossUsd),
    tp1BeNetUsd: round2(tp1BeNetUsd),
    tp1BeNetInr: Math.round(tp1BeNetInr),
    tp1Tp2GrossUsd: round2(tp1Tp2GrossUsd),
    tp1Tp2NetUsd: round2(tp1Tp2NetUsd),
    tp1Tp2NetInr: Math.round(tp1Tp2NetInr),
    notionalUsd: round2(notionalUsd),
    marginReqUsd: round2(marginReqUsd),
    blendedRR,
  };
}

export function formatWhatsAppTradePlan(params: {
  direction: TradeDirection;
  entryPrice: number;
  stopLoss: number;
  riskPct: number;
  presetShortLabel: string;
  tp1R: number;
  tp2R: number;
  calc: PositionCalcResult;
}): string {
  const {direction, entryPrice, stopLoss, riskPct, presetShortLabel, tp1R, tp2R, calc} = params;
  const isCall = direction === 'CALL';
  const tp1PctInt = Math.round(calc.tp1Pct * 100);
  const tp2PctInt = Math.round(calc.tp2Pct * 100);
  const inr = (n: number) => `₹${Math.abs(Math.round(n)).toLocaleString('en-IN')}`;
  const usd = (n: number) => `$${Math.abs(n).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;

  return [
    `${isCall ? '🟢 BUY (CALL)' : '🔴 SELL (PUT)'} | XAU/USD Trade Plan (${presetShortLabel})`,
    `• Entry: $${entryPrice.toFixed(2)} | Stop Loss: $${stopLoss.toFixed(2)} (-$${calc.slDist.toFixed(2)}/oz)`,
    `• Risk (${riskPct.toFixed(1)}%): ${usd(calc.actualRiskUsd)} (${inr(calc.actualRiskInr)})`,
    `• Total Size: ${calc.goldOz.toFixed(2)} oz (OANDA Units) | ${calc.mt5Lots.toFixed(3)} MT5 Lots`,
    `• TP1 (${tp1PctInt}% @ ${tp1R.toFixed(2)}R): $${calc.tp1Price.toFixed(2)} — Close ${calc.tp1Lots.toFixed(3)} lots (${calc.tp1Oz.toFixed(2)} oz) -> Move SL to BE+ $${calc.bePlusPrice.toFixed(2)}`,
    `• TP2 (${tp2PctInt}% @ ${tp2R.toFixed(2)}R): $${calc.tp2Price.toFixed(2)} — Runner ${calc.runnerLots.toFixed(3)} lots (${calc.runnerOz.toFixed(2)} oz)`,
    `• Projected TP1 + BE+: +${usd(calc.tp1BeNetUsd)} (+${inr(calc.tp1BeNetInr)})`,
    `• Projected TP1 + TP2: +${usd(calc.tp1Tp2NetUsd)} (+${inr(calc.tp1Tp2NetInr)})`,
    `(USD/INR @ ₹${calc.usdInrRate.toFixed(2)} · Net of $${calc.frictionUsd.toFixed(2)} spread friction)`,
  ].join('\n');
}
