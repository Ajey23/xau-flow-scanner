import test from 'node:test';
import assert from 'node:assert/strict';
import {getPresetConfig} from '../../server/strategyEngine';
import type {ClosedTrade} from '../../shared/types';
import {
  calculatePositionSizing,
  computeEngineBreakdown,
  computeMonthlyPnl,
  formatWhatsAppTradePlan,
  getTailRiskAssessment,
} from './auditAnalytics';

const MOCK_TRADES: ClosedTrade[] = [
  {
    id: 'T1',
    signalBarTime: 1700000000,
    entryTime: 1700000300,
    exitTime: 1700003600,
    direction: 'CALL',
    engine: 'EMA/VWAP Pullback',
    session: 'LONDON',
    entryPrice: 3720,
    stopLoss: 3708,
    tp1Price: 3735,
    tp2Price: 3747,
    bePlusPrice: 3721.2,
    exitPrice: 3747,
    riskDollars: 12,
    qtyOz: 8.333,
    riskUsd: 100,
    tp1Hit: true,
    exitReason: 'TP2 FULL',
    grossPnlUsd: 165,
    frictionUsd: 4.17,
    netPnlUsd: 160.83,
    realizedR: 1.61,
    equityAfter: 10160.83,
    monthKey: '2026-10',
  },
  {
    id: 'T2',
    signalBarTime: 1700100000,
    entryTime: 1700100300,
    exitTime: 1700103600,
    direction: 'PUT',
    engine: 'Volatility Squeeze',
    session: 'NY AM',
    entryPrice: 3740,
    stopLoss: 3750,
    tp1Price: 3727.5,
    tp2Price: 3717.5,
    bePlusPrice: 3739,
    exitPrice: 3750,
    riskDollars: 10,
    qtyOz: 10,
    riskUsd: 100,
    tp1Hit: false,
    exitReason: 'STOP LOSS',
    grossPnlUsd: -100,
    frictionUsd: 5,
    netPnlUsd: -105,
    realizedR: -1.05,
    equityAfter: 10055.83,
    monthKey: '2026-10',
  },
  {
    id: 'T3',
    signalBarTime: 1702500000,
    entryTime: 1702500300,
    exitTime: 1702503600,
    direction: 'CALL',
    engine: 'EMA/VWAP Pullback',
    session: 'NY AM',
    entryPrice: 3760,
    stopLoss: 3748,
    tp1Price: 3775,
    tp2Price: 3787,
    bePlusPrice: 3761.2,
    exitPrice: 3761.2,
    riskDollars: 12,
    qtyOz: 8.333,
    riskUsd: 100,
    tp1Hit: true,
    exitReason: 'TP1 + BE+',
    grossPnlUsd: 79,
    frictionUsd: 4.17,
    netPnlUsd: 74.83,
    realizedR: 0.75,
    equityAfter: 10130.66,
    monthKey: '2026-11',
  },
];

test('computeMonthlyPnl aggregates chronological monthly net P&L and win rates', () => {
  const monthly = computeMonthlyPnl(MOCK_TRADES);
  assert.equal(monthly.length, 2);
  assert.equal(monthly[0].monthKey, '2026-10');
  assert.equal(monthly[0].label, "Oct '26");
  assert.equal(monthly[0].netPnlUsd, 55.83);
  assert.equal(monthly[0].setups, 2);
  assert.equal(monthly[0].winRatePct, 50);

  assert.equal(monthly[1].monthKey, '2026-11');
  assert.equal(monthly[1].netPnlUsd, 74.83);
  assert.equal(monthly[1].winRatePct, 100);
});

test('computeEngineBreakdown separates Module A Pullback and Module B Squeeze', () => {
  const balancedCfg = getPresetConfig('balanced');
  const breakdown = computeEngineBreakdown(MOCK_TRADES, balancedCfg);
  assert.equal(breakdown.length, 2);

  const pullback = breakdown[0];
  assert.equal(pullback.engine, 'EMA/VWAP Pullback');
  assert.equal(pullback.enabled, true);
  assert.equal(pullback.setups, 2);
  assert.equal(pullback.winRatePct, 100);
  assert.equal(pullback.netPnlUsd, 235.66);

  const squeeze = breakdown[1];
  assert.equal(squeeze.engine, 'Volatility Squeeze');
  assert.equal(squeeze.setups, 1);
  assert.equal(squeeze.winRatePct, 0);
  assert.equal(squeeze.netPnlUsd, -105);
});

test('getTailRiskAssessment handles 0 wins as N/A (0 Wins) and enforces <=1.25 green, <=2.00 amber, >2.00 red bands', () => {
  const zeroWins = getTailRiskAssessment(0, 0);
  assert.equal(zeroWins.level, 'NO_WINS');
  assert.equal(zeroWins.displayValue, 'N/A (0 Wins)');
  assert.notEqual(zeroWins.level, 'SAFE');

  assert.equal(getTailRiskAssessment(1.1, 5).level, 'SAFE');
  assert.equal(getTailRiskAssessment(1.25, 5).level, 'SAFE');
  assert.equal(getTailRiskAssessment(1.26, 5).level, 'MODERATE');
  assert.equal(getTailRiskAssessment(2.0, 5).level, 'MODERATE');
  assert.equal(getTailRiskAssessment(2.01, 5).level, 'ELEVATED');
});

test('calculatePositionSizing defaults fallback USD/INR rate to 92.4', () => {
  const cfg = getPresetConfig('balanced');
  const calc = calculatePositionSizing({
    accountBalance: 10000,
    currency: 'USD',
    usdInrRate: Number.NaN,
    riskPct: 1.0,
    direction: 'CALL',
    entryPrice: 3750,
    stopLoss: 3740,
    config: cfg,
    spreadCostPerOz: 0.5,
  });
  assert.equal(calc.usdInrRate, 92.4);
  assert.equal(calc.actualRiskInr, 9240);
});

test('calculatePositionSizing computes USD and INR sizing, partial TP1/TP2 lots, and projected payouts accurately', () => {
  const cfg = getPresetConfig('balanced');

  // $10,000 USD account, 1.0% risk ($100), $10 SL distance -> 10.00 oz (0.100 MT5 lots)
  const usdCalc = calculatePositionSizing({
    accountBalance: 10000,
    currency: 'USD',
    usdInrRate: 84.5,
    riskPct: 1.0,
    direction: 'CALL',
    entryPrice: 3750,
    stopLoss: 3740,
    config: cfg,
    spreadCostPerOz: 0.5,
  });

  assert.equal(usdCalc.slDirectionValid, true);
  assert.equal(usdCalc.goldOz, 10);
  assert.equal(usdCalc.mt5Lots, 0.1);
  assert.equal(usdCalc.tp1Oz, 6);
  assert.equal(usdCalc.tp1Lots, 0.06);
  assert.equal(usdCalc.runnerOz, 4);
  assert.equal(usdCalc.runnerLots, 0.04);
  assert.equal(usdCalc.actualRiskUsd, 100);
  assert.equal(usdCalc.actualRiskInr, 8450);
  assert.equal(usdCalc.tp1Price, 3762.5);
  assert.equal(usdCalc.tp2Price, 3772.5);
  // BE+ = max(0.10*10=1.0, 0.70) = 1.0 -> 3751.00
  assert.equal(usdCalc.bePlusPrice, 3751);
  // TP1 + BE+ gross: (6 oz * $12.50) + (4 oz * $1.00) = $75 + $4 = $79; minus friction ($5) = $74 net
  assert.equal(usdCalc.tp1BeNetUsd, 74);
  assert.equal(usdCalc.tp1BeNetInr, Math.round(74 * 84.5));
  // TP1 + TP2 gross: (6 oz * $12.50) + (4 oz * $22.50) = $75 + $90 = $165; minus friction ($5) = $160 net
  assert.equal(usdCalc.tp1Tp2NetUsd, 160);
  assert.equal(usdCalc.tp1Tp2NetInr, Math.round(160 * 84.5));

  // INR mode: ₹845,000 @ 84.5 USD/INR === $10,000 USD -> identical sizing!
  const inrCalc = calculatePositionSizing({
    accountBalance: 845000,
    currency: 'INR',
    usdInrRate: 84.5,
    riskPct: 1.0,
    direction: 'CALL',
    entryPrice: 3750,
    stopLoss: 3740,
    config: cfg,
    spreadCostPerOz: 0.5,
  });

  assert.equal(inrCalc.accountUsd, 10000);
  assert.equal(inrCalc.goldOz, 10);
  assert.equal(inrCalc.tp1Tp2NetUsd, 160);

  // WhatsApp/Telegram formatter output sanity
  const text = formatWhatsAppTradePlan({
    direction: 'CALL',
    entryPrice: 3750,
    stopLoss: 3740,
    riskPct: 1.0,
    presetShortLabel: cfg.presetShortLabel,
    tp1R: cfg.tp1R,
    tp2R: cfg.tp2R,
    calc: usdCalc,
  });
  assert.ok(text.includes('BUY (CALL)'));
  assert.ok(text.includes('0.100 MT5 Lots'));
  assert.ok(text.includes('0.060 lots'));
  assert.ok(text.includes('₹8,450'));
});
