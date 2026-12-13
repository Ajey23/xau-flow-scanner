import test from 'node:test';
import assert from 'node:assert/strict';
import {getPresetConfig} from './strategyEngine';
import {
  appendScannerLog,
  evaluateActiveTradingSession,
  formatTelegramIstTimestamp,
} from './scannerUtils';

test('evaluateActiveTradingSession correctly distinguishes London, NY AM, off-session, and weekends', () => {
  const cfg = getPresetConfig('balanced');

  // Tuesday 2026-12-08 09:00 UTC -> 09:00 London (in London), 04:00 NY
  const londonTime = new Date(Date.UTC(2026, 11, 8, 9, 0, 0));
  const ldnRes = evaluateActiveTradingSession(londonTime, cfg);
  assert.equal(ldnRes.inActiveSession, true);
  assert.equal(ldnRes.activeSession, 'LONDON');

  // Tuesday 2026-12-08 14:30 UTC -> 09:30 NY (EST UTC-5, in NY AM)
  const nyTime = new Date(Date.UTC(2026, 11, 8, 14, 30, 0));
  const nyRes = evaluateActiveTradingSession(nyTime, cfg);
  assert.equal(nyRes.inActiveSession, true);
  assert.equal(nyRes.activeSession, 'NY AM');

  // Tuesday 2026-12-08 21:00 UTC -> 21:00 London, 16:00 NY (off-session)
  const offTime = new Date(Date.UTC(2026, 11, 8, 21, 0, 0));
  const offRes = evaluateActiveTradingSession(offTime, cfg);
  assert.equal(offRes.inActiveSession, false);
  assert.equal(offRes.activeSession, 'OFF-SESSION');
  assert.equal(offRes.isWeekend, false);

  // Saturday 2026-12-12 14:30 UTC -> weekend (closed)
  const satTime = new Date(Date.UTC(2026, 11, 12, 14, 30, 0));
  const satRes = evaluateActiveTradingSession(satTime, cfg);
  assert.equal(satRes.inActiveSession, false);
  assert.equal(satRes.isWeekend, true);
});

test('formatTelegramIstTimestamp formats Unix seconds into India Standard Time (IST)', () => {
  // 2026-12-08 14:30 UTC === 20:00 IST
  const ts = Date.UTC(2026, 11, 8, 14, 30, 0) / 1000;
  const formatted = formatTelegramIstTimestamp(ts);
  assert.ok(formatted.includes('20:00'));
  assert.ok(formatted.endsWith('IST'));
});

test('appendScannerLog caps rolling history to 10 most recent entries newest-first', () => {
  let logs: ReturnType<typeof appendScannerLog> = [];
  for (let i = 1; i <= 14; i++) {
    logs = appendScannerLog(
      logs,
      {
        id: `scan-${i}`,
        scannedAt: new Date(1700000000000 + i * 60000).toISOString(),
        trigger: 'cron',
        source: 'live',
        regime: 'H1 BULL',
        signalFound: false,
        alertSent: false,
        summary: `Scan #${i}`,
      },
      10
    );
  }
  assert.equal(logs.length, 10);
  assert.equal(logs[0].id, 'scan-14');
  assert.equal(logs[9].id, 'scan-5');
});
