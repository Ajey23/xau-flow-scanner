import type {
  JournalOutcome,
  JournalTrade,
  MacroEventCategory,
  MacroNewsEvent,
} from '../../shared/types.ts';

export const SHARED_WORKSPACE_ID = 'shared-xau-desk';
export const VALIDATION_GOAL_TRADES = 20;
export const BLACKOUT_BEFORE_MINUTES = 15;
export const BLACKOUT_AFTER_MINUTES = 30;

export const JOURNAL_OUTCOMES: JournalOutcome[] = [
  'TP1 + TP2 Full Win',
  'TP1 + BE+ Protected Win',
  'Full Stop Loss',
  'EOD Flat',
  'Skipped - News/Chop',
];

export const MACRO_CATEGORIES: MacroEventCategory[] = [
  'US CPI',
  'US PPI',
  'US NFP',
  'US Retail Sales',
  'FOMC',
  'ECB',
  'BoE',
  'Custom',
];

export interface LiveValidationStats {
  verifiedCount: number;
  skippedCount: number;
  totalLogged: number;
  goalTarget: number;
  progressPct: number;
  wins: number;
  losses: number;
  breakevens: number;
  liveWinRatePct: number;
  liveProfitFactor: number;
  liveNetR: number;
  liveNetUsd: number;
  disciplineCount: number;
  disciplineRatePct: number;
}

/**
 * Computes live 20-trade validation statistics from shared journal trades.
 * Skipped trades ("Skipped - News/Chop") are tracked separately and do not count
 * toward the 20 executed live signals goal.
 */
export function computeLiveValidationStats(trades: JournalTrade[]): LiveValidationStats {
  const executed = trades.filter((t) => t.outcome !== 'Skipped - News/Chop');
  const skippedCount = trades.length - executed.length;

  let wins = 0;
  let losses = 0;
  let breakevens = 0;
  let grossProfitR = 0;
  let grossLossR = 0;
  let liveNetR = 0;
  let liveNetUsd = 0;
  let disciplineCount = 0;

  for (const t of executed) {
    const r = Number.isFinite(t.realizedR) ? t.realizedR : 0;
    const usd = Number.isFinite(t.realizedPnlUsd) ? t.realizedPnlUsd : 0;
    liveNetR += r;
    liveNetUsd += usd;
    if (t.followedRules) disciplineCount += 1;

    if (r > 0 || (r === 0 && usd > 0)) {
      wins += 1;
      grossProfitR += Math.max(0, r);
    } else if (r < 0 || (r === 0 && usd < 0)) {
      losses += 1;
      grossLossR += Math.abs(Math.min(0, r));
    } else {
      breakevens += 1;
    }
  }

  const verifiedCount = executed.length;
  const decidedCount = wins + losses;
  const liveWinRatePct = decidedCount > 0 ? Number(((wins / decidedCount) * 100).toFixed(1)) : 0;

  let liveProfitFactor = 0;
  if (grossLossR > 0) {
    liveProfitFactor = Number((grossProfitR / grossLossR).toFixed(2));
  } else if (grossProfitR > 0) {
    liveProfitFactor = 9.99;
  }

  const disciplineRatePct =
    verifiedCount > 0 ? Number(((disciplineCount / verifiedCount) * 100).toFixed(0)) : 0;

  return {
    verifiedCount,
    skippedCount,
    totalLogged: trades.length,
    goalTarget: VALIDATION_GOAL_TRADES,
    progressPct: Math.min(100, Number(((verifiedCount / VALIDATION_GOAL_TRADES) * 100).toFixed(1))),
    wins,
    losses,
    breakevens,
    liveWinRatePct,
    liveProfitFactor,
    liveNetR: Number(liveNetR.toFixed(2)),
    liveNetUsd: Number(liveNetUsd.toFixed(2)),
    disciplineCount,
    disciplineRatePct,
  };
}

/**
 * Escapes a single CSV field (RFC-4180) and guards against spreadsheet formula injection.
 */
function csvCell(raw: string | number | boolean | undefined): string {
  let str = raw === undefined || raw === null ? '' : String(raw);
  if (typeof raw === 'string' && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function generateJournalCsv(trades: JournalTrade[]): string {
  const headers = [
    'Date/Time (IST)',
    'Trader',
    'Direction',
    'Session',
    'Engine',
    'Planned Entry',
    'Actual Fill',
    'Stop Loss',
    'TP1',
    'TP2',
    'Outcome',
    'Realized P&L ($)',
    'Realized R',
    'Followed Rules',
    'Notes',
  ];

  const rows = trades.map((t) =>
    [
      csvCell(t.signalTimeIst),
      csvCell(t.traderName),
      csvCell(t.direction),
      csvCell(t.session),
      csvCell(t.engine),
      csvCell(t.plannedEntry.toFixed(2)),
      csvCell(t.actualFillPrice.toFixed(2)),
      csvCell(t.stopLoss.toFixed(2)),
      csvCell(t.tp1Price.toFixed(2)),
      csvCell(t.tp2Price.toFixed(2)),
      csvCell(t.outcome),
      csvCell(t.realizedPnlUsd.toFixed(2)),
      csvCell(t.realizedR.toFixed(2)),
      csvCell(t.followedRules ? 'Yes' : 'No'),
      csvCell(t.notes),
    ].join(',')
  );

  return [headers.join(','), ...rows].join('\r\n');
}

export interface NewsBlackoutStatus {
  inBlackout: boolean;
  phase: 'CLEAR' | 'PRE_EVENT' | 'POST_EVENT';
  activeEvent: MacroNewsEvent | null;
  minutesDelta: number | null; // negative = before event, positive = after event
  minutesRemainingInBlackout: number;
  nextUpcomingEvent: MacroNewsEvent | null;
  minutesUntilNext: number | null;
}

/**
 * Evaluates whether `now` falls inside the High-Impact Gold News Blackout window:
 * 15 minutes BEFORE through 30 minutes AFTER any scheduled event.
 */
export function evaluateNewsBlackout(events: MacroNewsEvent[], now: Date = new Date()): NewsBlackoutStatus {
  const nowMs = now.getTime();
  const sorted = [...events]
    .filter((e) => Number.isFinite(Date.parse(e.scheduledAtIso)))
    .sort((a, b) => Date.parse(a.scheduledAtIso) - Date.parse(b.scheduledAtIso));

  const beforeMs = BLACKOUT_BEFORE_MINUTES * 60_000;
  const afterMs = BLACKOUT_AFTER_MINUTES * 60_000;

  for (const ev of sorted) {
    const evMs = Date.parse(ev.scheduledAtIso);
    if (nowMs >= evMs - beforeMs && nowMs <= evMs + afterMs) {
      const diffMin = Math.round((nowMs - evMs) / 60_000);
      const remainingMin = Math.max(1, Math.ceil((evMs + afterMs - nowMs) / 60_000));
      return {
        inBlackout: true,
        phase: diffMin < 0 ? 'PRE_EVENT' : 'POST_EVENT',
        activeEvent: ev,
        minutesDelta: diffMin,
        minutesRemainingInBlackout: remainingMin,
        nextUpcomingEvent: ev,
        minutesUntilNext: diffMin < 0 ? Math.abs(diffMin) : 0,
      };
    }
  }

  const nextUpcoming = sorted.find((ev) => Date.parse(ev.scheduledAtIso) > nowMs) || null;
  const minutesUntilNext = nextUpcoming
    ? Math.max(1, Math.round((Date.parse(nextUpcoming.scheduledAtIso) - nowMs) / 60_000))
    : null;

  return {
    inBlackout: false,
    phase: 'CLEAR',
    activeEvent: null,
    minutesDelta: null,
    minutesRemainingInBlackout: 0,
    nextUpcomingEvent: nextUpcoming,
    minutesUntilNext,
  };
}

/**
 * Converts an IST date ("YYYY-MM-DD") and time ("HH:MM") into a strict UTC ISO string.
 * IST is fixed at UTC+05:30 with no daylight saving shifts.
 */
export function istDateTimeToIso(dateYmd: string, timeHm: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateYmd) || !/^[0-2]\d:[0-5]\d$/.test(timeHm)) {
    return null;
  }
  const parsed = Date.parse(`${dateYmd}T${timeHm}:00+05:30`);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString();
}

/**
 * Formats an ISO UTC timestamp into clean IST display string, e.g. "12 Dec, 07:00 PM IST".
 */
export function formatIsoToIstDisplay(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return (
    new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(ms)) + ' IST'
  );
}

/**
 * Returns current IST date ("YYYY-MM-DD") and time ("HH:MM") strings for form defaults.
 */
export function getIstDateAndTimeParts(date: Date = new Date()): {dateYmd: string; timeHm: string} {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  const hour = parts.hour === '24' ? '00' : parts.hour;
  return {
    dateYmd: `${parts.year}-${parts.month}-${parts.day}`,
    timeHm: `${hour}:${parts.minute}`,
  };
}

export interface QuickMacroTemplate {
  title: string;
  category: MacroEventCategory;
  istTimeLabel: string;
  istTimeHm: string;
  scheduledAtIso: string;
  note: string;
}

/**
 * Generates quick-add templates for recurring high-impact Gold macro catalysts
 * (major 7:00 PM IST US releases + FOMC / ECB / BoE decisions) on the next upcoming weekday slot.
 */
export function buildQuickMacroTemplates(now: Date = new Date()): QuickMacroTemplate[] {
  const nextSlotIso = (istTimeHm: string, preferredWeekday?: number): string => {
    const baseIst = getIstDateAndTimeParts(now);
    const [y, m, d] = baseIst.dateYmd.split('-').map(Number);

    for (let offset = 0; offset <= 7; offset++) {
      const candidateDate = new Date(Date.UTC(y, m - 1, d + offset));
      const dayOfWeek = candidateDate.getUTCDay(); // 0 Sun .. 6 Sat
      if (dayOfWeek === 0 || dayOfWeek === 6) continue;
      if (preferredWeekday !== undefined && dayOfWeek !== preferredWeekday) continue;

      const ymd = candidateDate.toISOString().slice(0, 10);
      const iso = istDateTimeToIso(ymd, istTimeHm);
      if (iso && Date.parse(iso) > now.getTime() + 60_000) {
        return iso;
      }
    }
    // Fallback tomorrow at requested IST time
    const tomorrow = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
    return istDateTimeToIso(tomorrow, istTimeHm) || now.toISOString();
  };

  return [
    {
      title: 'US CPI Inflation Release',
      category: 'US CPI',
      istTimeLabel: '7:00 PM IST',
      istTimeHm: '19:00',
      scheduledAtIso: nextSlotIso('19:00'),
      note: 'Tier-1 USD / XAU volatility catalyst',
    },
    {
      title: 'US PPI Producer Prices',
      category: 'US PPI',
      istTimeLabel: '7:00 PM IST',
      istTimeHm: '19:00',
      scheduledAtIso: nextSlotIso('19:00'),
      note: 'Core wholesale inflation release',
    },
    {
      title: 'US Non-Farm Payrolls (NFP)',
      category: 'US NFP',
      istTimeLabel: '7:00 PM IST',
      istTimeHm: '19:00',
      scheduledAtIso: nextSlotIso('19:00', 5), // Next Friday 7:00 PM IST
      note: 'First Friday US jobs report',
    },
    {
      title: 'US Retail Sales',
      category: 'US Retail Sales',
      istTimeLabel: '7:00 PM IST',
      istTimeHm: '19:00',
      scheduledAtIso: nextSlotIso('19:00'),
      note: 'Consumer demand Gold trigger',
    },
    {
      title: 'FOMC Rate Decision & Powell Presser',
      category: 'FOMC',
      istTimeLabel: '11:30 PM IST',
      istTimeHm: '23:30',
      scheduledAtIso: nextSlotIso('23:30', 3), // Wednesday 11:30 PM IST
      note: 'Federal Reserve policy rate',
    },
    {
      title: 'ECB Interest Rate Decision',
      category: 'ECB',
      istTimeLabel: '5:45 PM IST',
      istTimeHm: '17:45',
      scheduledAtIso: nextSlotIso('17:45', 4), // Thursday 5:45 PM IST
      note: 'European Central Bank rate statement',
    },
    {
      title: 'BoE Monetary Policy Decision',
      category: 'BoE',
      istTimeLabel: '4:30 PM IST',
      istTimeHm: '16:30',
      scheduledAtIso: nextSlotIso('16:30', 4), // Thursday 4:30 PM IST
      note: 'Bank of England rate vote',
    },
  ];
}
