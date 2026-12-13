import type {ScannerLogEntry, SessionName, StrategyConfig} from '../shared/types.ts';

function parseHmToMinutes(hm: string, fallback: number): number {
  const m = /^(\d{2}):(\d{2})$/.exec(hm.trim());
  if (!m) return fallback;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return fallback;
  return hh * 60 + mm;
}

function getTzClock(now: Date, timeZone: string): {weekday: string; minutesOfDay: number} {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const weekday = parts.find((p) => p.type === 'weekday')?.value || '';
  const hour = Number(parts.find((p) => p.type === 'hour')?.value || 0) % 24;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value || 0);
  return {weekday, minutesOfDay: hour * 60 + minute};
}

/**
 * Checks whether a timestamp falls inside active weekday London (07:00-12:00 Europe/London)
 * or New York (08:00-13:30 America/New_York) sessions configured in StrategyConfig.
 */
export function evaluateActiveTradingSession(
  now: Date,
  config: Pick<StrategyConfig, 'londonStart' | 'londonEnd' | 'nyStart' | 'nyEnd'>
): {inActiveSession: boolean; activeSession: SessionName; isWeekend: boolean} {
  const ny = getTzClock(now, 'America/New_York');
  const ldn = getTzClock(now, 'Europe/London');

  const isWeekend =
    ny.weekday === 'Sat' ||
    ny.weekday === 'Sun' ||
    ldn.weekday === 'Sat' ||
    ldn.weekday === 'Sun';

  if (isWeekend) {
    return {inActiveSession: false, activeSession: 'OFF-SESSION', isWeekend: true};
  }

  const londonStartMin = parseHmToMinutes(config.londonStart, 7 * 60);
  const londonEndMin = parseHmToMinutes(config.londonEnd, 12 * 60);
  const nyStartMin = parseHmToMinutes(config.nyStart, 8 * 60);
  const nyEndMin = parseHmToMinutes(config.nyEnd, 13 * 60 + 30);

  const inNy = ny.minutesOfDay >= nyStartMin && ny.minutesOfDay < nyEndMin;
  const inLondon = ldn.minutesOfDay >= londonStartMin && ldn.minutesOfDay < londonEndMin;

  if (inNy) return {inActiveSession: true, activeSession: 'NY AM', isWeekend: false};
  if (inLondon) return {inActiveSession: true, activeSession: 'LONDON', isWeekend: false};
  return {inActiveSession: false, activeSession: 'OFF-SESSION', isWeekend: false};
}

/**
 * Formats a Unix epoch timestamp (seconds) into a clean India Standard Time (IST) label for Telegram alerts.
 */
export function formatTelegramIstTimestamp(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const formatted = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
  return `${formatted} IST`;
}

/**
 * Prepends a scanner log entry and bounds the rolling history strictly to `maxEntries` (default 10).
 */
export function appendScannerLog(
  existing: ScannerLogEntry[],
  entry: ScannerLogEntry,
  maxEntries = 10
): ScannerLogEntry[] {
  return [entry, ...existing].slice(0, maxEntries);
}
