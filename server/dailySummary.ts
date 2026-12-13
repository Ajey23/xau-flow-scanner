import type {DemoHistoryTrade, MacroNewsEvent, SignalCard} from '../shared/types.ts';
import {escapeHtml} from './securityUtils.ts';

export type SummaryPeriod = 'daily' | 'weekly';

export interface CronSummaryReport {
  period: SummaryPeriod;
  periodLabel: string;
  generatedAtIst: string;
  liveSignalsTotal: number;
  liveCalls: number;
  livePuts: number;
  demoTradesClosed: number;
  demoWins: number;
  demoLosses: number;
  demoWinRatePct: number;
  demoNetPnlInr: number;
  demoNetR: number;
  upcomingNews: Array<{
    title: string;
    category: string;
    istTimeLabel: string;
  }>;
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function getIstStartOfDayUtcMs(now: Date): number {
  const istShifted = new Date(now.getTime() + IST_OFFSET_MS);
  const y = istShifted.getUTCFullYear();
  const m = istShifted.getUTCMonth();
  const d = istShifted.getUTCDate();
  return Date.UTC(y, m, d, 0, 0, 0) - IST_OFFSET_MS;
}

function formatIstFull(date: Date): string {
  return `${new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date)} IST`;
}

function formatInrPlain(amount: number, showSign = false): string {
  const abs = Math.abs(Math.round(amount));
  const formatted = abs.toLocaleString('en-IN');
  if (amount < 0) return `-₹${formatted}`;
  if (showSign && amount > 0) return `+₹${formatted}`;
  return `₹${formatted}`;
}

export function buildCronSummaryReport(params: {
  period: SummaryPeriod;
  now?: Date;
  signals: SignalCard[];
  demoHistory: DemoHistoryTrade[];
  macroEvents: MacroNewsEvent[];
}): CronSummaryReport {
  const now = params.now || new Date();
  const nowMs = now.getTime();
  const startOfTodayIstMs = getIstStartOfDayUtcMs(now);
  const windowStartMs =
    params.period === 'weekly'
      ? startOfTodayIstMs - 6 * 24 * 60 * 60 * 1000
      : startOfTodayIstMs;

  const periodSignals = params.signals.filter((s) => s.signalBarTime * 1000 >= windowStartMs);
  const liveCalls = periodSignals.filter((s) => s.direction === 'CALL').length;
  const livePuts = periodSignals.filter((s) => s.direction === 'PUT').length;

  const periodDemo = params.demoHistory.filter((t) => {
    const ms = Date.parse(t.closedAt);
    return Number.isFinite(ms) && ms >= windowStartMs && ms <= nowMs + 60_000;
  });

  const demoWins = periodDemo.filter((t) => t.realizedPnlInr > 0).length;
  const demoLosses = periodDemo.filter((t) => t.realizedPnlInr < 0).length;
  const demoWinRatePct =
    periodDemo.length > 0 ? Math.round((demoWins / periodDemo.length) * 1000) / 10 : 0;
  const demoNetPnlInr =
    Math.round(periodDemo.reduce((acc, t) => acc + t.realizedPnlInr, 0) * 100) / 100;
  const demoNetR =
    Math.round(periodDemo.reduce((acc, t) => acc + t.realizedR, 0) * 100) / 100;

  const lookaheadMs =
    params.period === 'weekly' ? 7 * 24 * 60 * 60 * 1000 : 48 * 60 * 60 * 1000;
  const upcomingNews = params.macroEvents
    .filter((ev) => {
      const ms = Date.parse(ev.scheduledAtIso);
      return Number.isFinite(ms) && ms >= nowMs && ms <= nowMs + lookaheadMs;
    })
    .sort((a, b) => Date.parse(a.scheduledAtIso) - Date.parse(b.scheduledAtIso))
    .slice(0, 5)
    .map((ev) => ({
      title: ev.title,
      category: ev.category,
      istTimeLabel: formatIstFull(new Date(ev.scheduledAtIso)),
    }));

  const dateLabel = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(now);

  return {
    period: params.period,
    periodLabel: params.period === 'weekly' ? `Weekly Recap (7d ending ${dateLabel})` : `Daily Recap (${dateLabel})`,
    generatedAtIst: formatIstFull(now),
    liveSignalsTotal: periodSignals.length,
    liveCalls,
    livePuts,
    demoTradesClosed: periodDemo.length,
    demoWins,
    demoLosses,
    demoWinRatePct,
    demoNetPnlInr,
    demoNetR,
    upcomingNews,
  };
}

export function formatCronSummaryHtml(report: CronSummaryReport): string {
  const pnlEmoji = report.demoNetPnlInr > 0 ? '🟢' : report.demoNetPnlInr < 0 ? '🔴' : '⚪';
  const rSign = report.demoNetR > 0 ? '+' : '';
  const newsLines =
    report.upcomingNews.length > 0
      ? report.upcomingNews.map(
          (n) => `• <b>${escapeHtml(n.category)}</b> — ${escapeHtml(n.title)} (${escapeHtml(n.istTimeLabel)})`
        )
      : ['• None scheduled in News Blackout Shield'];

  return [
    `📊 <b>XAU-INST-FLOW · ${escapeHtml(report.periodLabel)}</b>`,
    ``,
    `<b>Live XAU/USD Signals:</b> ${report.liveSignalsTotal} (${report.liveCalls} BUY / ${report.livePuts} SELL)`,
    `<b>Demo ₹ Closed Trades:</b> ${report.demoTradesClosed} (${report.demoWins}W / ${report.demoLosses}L · <b>${report.demoWinRatePct.toFixed(1)}% WR</b>)`,
    `${pnlEmoji} <b>Net Demo P&amp;L:</b> <b>${escapeHtml(formatInrPlain(report.demoNetPnlInr, true))}</b> (${rSign}${report.demoNetR.toFixed(2)}R)`,
    ``,
    `⚠️ <b>Upcoming High-Impact Gold News:</b>`,
    ...newsLines,
    ``,
    `<i>Generated: ${escapeHtml(report.generatedAtIst)}</i>`,
  ].join('\n');
}
