import test from 'node:test';
import assert from 'node:assert/strict';
import type {JournalTrade, MacroNewsEvent} from '../../shared/types';
import {
  buildQuickMacroTemplates,
  computeLiveValidationStats,
  evaluateNewsBlackout,
  generateJournalCsv,
  istDateTimeToIso,
  SHARED_WORKSPACE_ID,
} from './journalAndNews';

function makeTrade(overrides: Partial<JournalTrade>): JournalTrade {
  return {
    id: 'jt_1',
    workspaceId: SHARED_WORKSPACE_ID,
    ownerId: 'u1',
    traderName: 'Ajay',
    direction: 'CALL',
    engine: 'EMA/VWAP Pullback',
    session: 'NY AM',
    signalTimeIst: '12 Dec, 06:30 PM IST',
    plannedEntry: 3730,
    actualFillPrice: 3730.2,
    stopLoss: 3720,
    tp1Price: 3742.5,
    tp2Price: 3755,
    outcome: 'TP1 + TP2 Full Win',
    realizedPnlUsd: 200,
    realizedR: 2.0,
    followedRules: true,
    notes: 'Clean EMA20 reclaim',
    createdAt: '2026-12-12T13:00:00.000Z',
    updatedAt: '2026-12-12T13:00:00.000Z',
    ...overrides,
  };
}

test('computeLiveValidationStats excludes skipped trades from 20-trade goal and computes WR/PF/Net R', () => {
  const trades: JournalTrade[] = [
    makeTrade({id: '1', outcome: 'TP1 + TP2 Full Win', realizedR: 2.0, realizedPnlUsd: 200, followedRules: true}),
    makeTrade({id: '2', outcome: 'TP1 + BE+ Protected Win', realizedR: 0.85, realizedPnlUsd: 85, followedRules: true}),
    makeTrade({id: '3', outcome: 'Full Stop Loss', realizedR: -1.0, realizedPnlUsd: -100, followedRules: false}),
    makeTrade({id: '4', outcome: 'Skipped - News/Chop', realizedR: 0, realizedPnlUsd: 0, followedRules: true}),
  ];

  const stats = computeLiveValidationStats(trades);
  assert.equal(stats.verifiedCount, 3);
  assert.equal(stats.skippedCount, 1);
  assert.equal(stats.goalTarget, 20);
  assert.equal(stats.progressPct, 15);
  assert.equal(stats.wins, 2);
  assert.equal(stats.losses, 1);
  assert.equal(stats.liveWinRatePct, 66.7);
  assert.equal(stats.liveProfitFactor, 2.85);
  assert.equal(stats.liveNetR, 1.85);
  assert.equal(stats.liveNetUsd, 185);
  assert.equal(stats.disciplineRatePct, 67);
});

test('generateJournalCsv escapes commas, quotes, and leading formula characters', () => {
  const csv = generateJournalCsv([
    makeTrade({
      traderName: 'Friend, "Desk"',
      notes: '=SUM(A1:A2) clean bounce',
    }),
  ]);
  const lines = csv.split('\r\n');
  assert.equal(lines.length, 2);
  assert.equal(lines[0].startsWith('Date/Time (IST),Trader,Direction'), true);
  assert.equal(lines[1].includes('"Friend, ""Desk"""'), true);
  assert.equal(lines[1].includes("'=SUM(A1:A2) clean bounce"), true);
});

test('evaluateNewsBlackout triggers strictly from -15 min before to +30 min after scheduled event', () => {
  const eventIso = istDateTimeToIso('2026-12-14', '19:00');
  assert.ok(eventIso);
  const events: MacroNewsEvent[] = [
    {
      id: 'ev_1',
      workspaceId: SHARED_WORKSPACE_ID,
      ownerId: 'u1',
      title: 'US CPI Inflation Release',
      category: 'US CPI',
      scheduledAtIso: eventIso!,
      impact: 'HIGH',
      createdAt: eventIso!,
      updatedAt: eventIso!,
    },
  ];

  const eventMs = Date.parse(eventIso!);

  // 16 min before -> CLEAR
  const clearBefore = evaluateNewsBlackout(events, new Date(eventMs - 16 * 60_000));
  assert.equal(clearBefore.inBlackout, false);
  assert.equal(clearBefore.nextUpcomingEvent?.id, 'ev_1');

  // 15 min before -> PRE_EVENT blackout
  const pre = evaluateNewsBlackout(events, new Date(eventMs - 15 * 60_000));
  assert.equal(pre.inBlackout, true);
  assert.equal(pre.phase, 'PRE_EVENT');

  // 29 min after -> POST_EVENT blackout
  const post = evaluateNewsBlackout(events, new Date(eventMs + 29 * 60_000));
  assert.equal(post.inBlackout, true);
  assert.equal(post.phase, 'POST_EVENT');

  // 31 min after -> CLEAR
  const clearAfter = evaluateNewsBlackout(events, new Date(eventMs + 31 * 60_000));
  assert.equal(clearAfter.inBlackout, false);
});

test('buildQuickMacroTemplates provides 7 recurring high-impact IST gold catalysts', () => {
  const templates = buildQuickMacroTemplates(new Date('2026-12-14T10:00:00.000Z'));
  assert.equal(templates.length, 7);
  assert.equal(templates[0].istTimeLabel, '7:00 PM IST');
  assert.ok(templates.some((t) => t.category === 'US CPI'));
  assert.ok(templates.some((t) => t.category === 'FOMC'));
  assert.ok(templates.some((t) => t.category === 'ECB'));
  assert.ok(templates.some((t) => t.category === 'BoE'));
});
