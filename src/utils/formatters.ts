import type {SessionName} from '../../shared/types';

export function formatPrice(v: number): string {
  if (!Number.isFinite(v)) return '0.00';
  return v.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
}

export function formatUsd(v: number, showSign = false): string {
  if (!Number.isFinite(v)) return '$0.00';
  const sign = showSign ? (v > 0 ? '+' : v < 0 ? '-' : '') : v < 0 ? '-' : '';
  return `${sign}$${Math.abs(v).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatInr(v: number, showSign = false): string {
  if (!Number.isFinite(v)) return '₹0';
  const sign = showSign ? (v > 0 ? '+' : v < 0 ? '-' : '') : v < 0 ? '-' : '';
  return `${sign}₹${Math.abs(v).toLocaleString('en-IN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;
}

export function formatR(v: number): string {
  if (!Number.isFinite(v)) return '0.00R';
  const sign = v > 0 ? '+' : '';
  return `${sign}${v.toFixed(2)}R`;
}

export function formatBarDateTime(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

export function formatBarDateTimeIST(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const formatted = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
  return `${formatted} IST`;
}

export function formatDualClocks(now: Date): {
  ist: string;
  ny: string;
  liveSession: SessionName;
} {
  const ist = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(now);

  const ny = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(now);

  // Determine current active session in real wall-clock time
  const getMin = (tz: string) => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const weekday = parts.find((p) => p.type === 'weekday')?.value || '';
    const hr = Number(parts.find((p) => p.type === 'hour')?.value || 0) % 24;
    const min = Number(parts.find((p) => p.type === 'minute')?.value || 0);
    return {weekday, mins: hr * 60 + min};
  };

  const nyInfo = getMin('America/New_York');
  const ldnInfo = getMin('Europe/London');
  const isNyWeekday = nyInfo.weekday !== 'Sat' && nyInfo.weekday !== 'Sun';
  const isLdnWeekday = ldnInfo.weekday !== 'Sat' && ldnInfo.weekday !== 'Sun';

  let liveSession: SessionName = 'OFF-SESSION';
  if (isNyWeekday && nyInfo.mins >= 8 * 60 && nyInfo.mins < 13 * 60 + 30) {
    liveSession = 'NY AM';
  } else if (isLdnWeekday && ldnInfo.mins >= 7 * 60 && ldnInfo.mins < 12 * 60) {
    liveSession = 'LONDON';
  }

  return {ist, ny, liveSession};
}
