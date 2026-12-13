import test from 'node:test';
import assert from 'node:assert/strict';
import type {Candle, DemoHistoryTrade, MacroNewsEvent, SignalCard} from '../shared/types';
import {buildCronSummaryReport, formatCronSummaryHtml} from './dailySummary';
import {
  createActiveTrackedSignal,
  evaluateActiveSignalOnClosedBars,
} from './tradeLifecycle';

function makeSignal(): SignalCard {
  const barSec = Math.floor(Date.UTC(2026, 10, 10, 14, 0, 0) / 1000); // 09:00 NY AM
  return {
    id: 'SIG-100',
    signalBarTime: barSec,
    entryBarTime: barSec + 300,
    direction: 'CALL',
    engine: 'EMA/VWAP Pullback',
    session: 'NY AM',
    presetShortLabel: 'BALANCED',
    entryPrice: 3700.0,
    stopLoss: 3690.0,
    riskDollars: 10.0,
    tp1Price: 3712.5,
    tp1Pct: 0.6,
    tp1R: 1.25,
    bePlusPrice: 3701.0,
    tp2Price: 3722.5,
    tp2Pct: 0.4,
    tp2R: 2.25,
    blendedRR: 1.65,
    qtyOz: 10,
    riskUsd: 100,
    status: 'OPEN',
  };
}

test('tradeLifecycle emits TP1 once, shifts SL to BE+, deduplicates re-scans, and emits TP2 or BE+ cleanly', () => {
  const sig = makeSignal();
  const active = createActiveTrackedSignal(sig);
  const t0 = sig.signalBarTime;

  // Bar 1 hits TP1 (high >= 3712.50)
  const bars1: Candle[] = [
    {time: t0 + 300, open: 3700, high: 3713.2, low: 3699, close: 3711, volume: 100},
  ];
  const r1 = evaluateActiveSignalOnClosedBars(active, bars1, '16:45');
  assert.equal(r1.triggeredEvents.length, 1);
  assert.equal(r1.triggeredEvents[0].stage, 'TP1');
  assert.ok(r1.triggeredEvents[0].html.includes('TP1 Hit — Book 60% &amp; Move SL to BE+ $3701.00'));
  assert.ok(r1.nextActive);
  assert.equal(r1.nextActive.tp1Hit, true);
  assert.equal(r1.nextActive.stopLoss, 3701.0);

  // Re-scanning the exact same bars emits ZERO duplicate alerts
  const rDup = evaluateActiveSignalOnClosedBars(r1.nextActive, bars1, '16:45');
  assert.equal(rDup.triggeredEvents.length, 0);

  // Bar 2 hits BE+ stop (low <= 3701.0) -> closes runner safely
  const barsBe: Candle[] = [
    ...bars1,
    {time: t0 + 600, open: 3711, high: 3712, low: 3700.5, close: 3702, volume: 90},
  ];
  const rBe = evaluateActiveSignalOnClosedBars(r1.nextActive, barsBe, '16:45');
  assert.equal(rBe.triggeredEvents.length, 1);
  assert.equal(rBe.triggeredEvents[0].stage, 'BE_PLUS');
  assert.ok(rBe.triggeredEvents[0].html.includes('Runner Closed Safely at BE+'));
  assert.equal(rBe.nextActive, null);

  // Alternative Bar 2 hits TP2 (high >= 3722.5) -> closes full target
  const barsTp2: Candle[] = [
    ...bars1,
    {time: t0 + 600, open: 3711, high: 3723.0, low: 3710, close: 3721, volume: 120},
  ];
  const rTp2 = evaluateActiveSignalOnClosedBars(r1.nextActive, barsTp2, '16:45');
  assert.equal(rTp2.triggeredEvents.length, 1);
  assert.equal(rTp2.triggeredEvents[0].stage, 'TP2');
  assert.ok(rTp2.triggeredEvents[0].html.includes('TP2 Full Target Hit'));
  assert.equal(rTp2.nextActive, null);
});

test('tradeLifecycle emits Stop Loss Hit and 16:45 NY EOD Auto-Flat accurately', () => {
  const sig = makeSignal();
  const active = createActiveTrackedSignal(sig);

  // Stop Loss hit before TP1
  const slRes = evaluateActiveSignalOnClosedBars(
    active,
    [{time: sig.signalBarTime + 300, open: 3700, high: 3702, low: 3689.5, close: 3691, volume: 100}],
    '16:45'
  );
  assert.equal(slRes.triggeredEvents.length, 1);
  assert.equal(slRes.triggeredEvents[0].stage, 'SL');
  assert.ok(slRes.triggeredEvents[0].html.includes('Stop Loss Hit'));
  assert.equal(slRes.nextActive, null);

  // 16:45 NY (21:45 UTC in EST winter) EOD Auto-Flat
  const eodTime = Math.floor(Date.UTC(2026, 10, 10, 21, 45, 0) / 1000);
  const eodRes = evaluateActiveSignalOnClosedBars(
    active,
    [{time: eodTime, open: 3705, high: 3708, low: 3702, close: 3706.5, volume: 60}],
    '16:45'
  );
  assert.equal(eodRes.triggeredEvents.length, 1);
  assert.equal(eodRes.triggeredEvents[0].stage, 'EOD_FLAT');
  assert.ok(eodRes.triggeredEvents[0].html.includes('16:45 NY EOD Auto-Flat'));
  assert.equal(eodRes.nextActive, null);
});

test('dailySummary aggregates live signals, INR Demo closed trades, and upcoming macro news into Telegram HTML', () => {
  const now = new Date('2026-11-10T16:30:00.000Z'); // 22:00 IST on Nov 10
  const sig = makeSignal();
  const demoTrades: DemoHistoryTrade[] = [
    {
      id: 'dh_1',
      workspaceId: 'shared-xau-desk',
      ownerId: 'u1',
      direction: 'CALL',
      engine: 'EMA/VWAP Pullback',
      session: 'NY AM',
      entryPrice: 3700,
      exitPrice: 3712.5,
      stopLoss: 3690,
      tp1Price: 3712.5,
      tp2Price: 3722.5,
      useTp2: false,
      tp1Hit: true,
      qtyOz: 1.08,
      riskInr: 1000,
      realizedPnlInr: 1250,
      realizedR: 1.25,
      usdInrRate: 92.4,
      exitReason: 'TP1 FULL',
      openedAt: '2026-11-10T13:00:00.000Z',
      closedAt: '2026-11-10T14:30:00.000Z',
    },
    {
      id: 'dh_2',
      workspaceId: 'shared-xau-desk',
      ownerId: 'u1',
      direction: 'PUT',
      engine: 'Manual Market',
      session: 'LONDON',
      entryPrice: 3710,
      exitPrice: 3720,
      stopLoss: 3720,
      tp1Price: 3697.5,
      tp2Price: 3687.5,
      useTp2: false,
      tp1Hit: false,
      qtyOz: 1.08,
      riskInr: 1000,
      realizedPnlInr: -500,
      realizedR: -0.5,
      usdInrRate: 92.4,
      exitReason: 'STOP LOSS',
      openedAt: '2026-11-10T08:00:00.000Z',
      closedAt: '2026-11-10T09:00:00.000Z',
    },
  ];
  const macroEvents: MacroNewsEvent[] = [
    {
      id: 'me_1',
      workspaceId: 'shared-xau-desk',
      ownerId: 'u1',
      title: 'US Core CPI m/m',
      category: 'US CPI',
      scheduledAtIso: '2026-11-11T13:30:00.000Z',
      impact: 'HIGH',
      createdAt: '2026-11-10T00:00:00.000Z',
      updatedAt: '2026-11-10T00:00:00.000Z',
    },
  ];

  const report = buildCronSummaryReport({
    period: 'daily',
    now,
    signals: [sig],
    demoHistory: demoTrades,
    macroEvents,
  });

  assert.equal(report.liveSignalsTotal, 1);
  assert.equal(report.demoTradesClosed, 2);
  assert.equal(report.demoWinRatePct, 50);
  assert.equal(report.demoNetPnlInr, 750);
  assert.equal(report.demoNetR, 0.75);
  assert.equal(report.upcomingNews.length, 1);

  const html = formatCronSummaryHtml(report);
  assert.ok(html.includes('XAU-INST-FLOW · Daily Recap'));
  assert.ok(html.includes('+₹750'));
  assert.ok(html.includes('50.0% WR'));
  assert.ok(html.includes('US Core CPI m/m'));
});
