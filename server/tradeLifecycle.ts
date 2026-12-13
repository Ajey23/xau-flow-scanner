import type {
  ActiveTrackedSignal,
  Candle,
  LifecycleStage,
  SignalCard,
} from '../shared/types.ts';
import {escapeHtml} from './securityUtils.ts';

const nyHmFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour12: false,
  hour: '2-digit',
  minute: '2-digit',
});

const istTimeFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const nyWeekdayFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  weekday: 'short',
});

function parseHmMinutes(hm: string): number {
  const [h, m] = hm.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 16 * 60 + 45;
  return h * 60 + m;
}

function getNyMinutesOfDay(unixSec: number): number {
  const parts = nyHmFormatter.formatToParts(new Date(unixSec * 1000));
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return h * 60 + m;
}

function isNyWeekday(unixSec: number): boolean {
  const day = nyWeekdayFormatter.format(new Date(unixSec * 1000));
  return day !== 'Sat' && day !== 'Sun';
}

function formatIstStamp(unixSec: number): string {
  return `${istTimeFormatter.format(new Date(unixSec * 1000))} IST`;
}

export function createActiveTrackedSignal(signal: SignalCard): ActiveTrackedSignal {
  return {
    signalId: signal.id,
    direction: signal.direction,
    engine: signal.engine,
    session: signal.session,
    presetShortLabel: signal.presetShortLabel,
    signalBarTime: signal.signalBarTime,
    entryBarTime: signal.entryBarTime,
    entryPrice: signal.entryPrice,
    stopLoss: signal.stopLoss,
    originalStopLoss: signal.stopLoss,
    riskDollars: signal.riskDollars,
    tp1Price: signal.tp1Price,
    tp1Pct: signal.tp1Pct,
    tp1R: signal.tp1R,
    tp2Price: signal.tp2Price,
    tp2Pct: signal.tp2Pct,
    tp2R: signal.tp2R,
    bePlusPrice: signal.bePlusPrice,
    tp1Hit: false,
    alertedStages: ['ENTRY'],
    lastCheckedBarTime: signal.signalBarTime,
  };
}

export interface LifecycleAlertEvent {
  stage: Exclude<LifecycleStage, 'ENTRY'>;
  price: number;
  barTime: number;
  summary: string;
  html: string;
}

export function formatLifecycleMilestoneHtml(
  active: ActiveTrackedSignal,
  stage: Exclude<LifecycleStage, 'ENTRY'>,
  triggerPrice: number,
  barTime: number
): string {
  const dirLabel = active.direction === 'CALL' ? 'BUY (CALL)' : 'SELL (PUT)';
  const stampIst = escapeHtml(formatIstStamp(barTime));
  const sessionSafe = escapeHtml(active.session);
  const engineSafe = escapeHtml(active.engine);

  let headline = '';
  let actionNote = '';
  let icon = '🔔';

  switch (stage) {
    case 'TP1':
      icon = '🎯';
      headline = `TP1 Hit — Book 60% &amp; Move SL to BE+ $${active.bePlusPrice.toFixed(2)}`;
      actionNote = `Book <b>60%</b> profit at <b>$${triggerPrice.toFixed(2)}</b> (+${active.tp1R.toFixed(2)}R). Shift stop loss on remaining 40% runner to <b>BE+ $${active.bePlusPrice.toFixed(2)}</b> targeting TP2 $${active.tp2Price.toFixed(2)}.`;
      break;
    case 'TP2':
      icon = '🏆';
      headline = 'TP2 Full Target Hit';
      actionNote = `Remaining 40% runner hit <b>TP2 $${triggerPrice.toFixed(2)}</b> (+${active.tp2R.toFixed(2)}R). Full position closed in profit.`;
      break;
    case 'BE_PLUS':
      icon = '🛡️';
      headline = 'Runner Closed Safely at BE+';
      actionNote = `Remaining 40% runner stopped safely at <b>BE+ $${triggerPrice.toFixed(2)}</b> after TP1 was banked. Protected win locked in.`;
      break;
    case 'SL':
      icon = '🛑';
      headline = 'Stop Loss Hit';
      actionNote = `Position closed at Stop Loss <b>$${triggerPrice.toFixed(2)}</b> (-1.00R). Trade lifecycle ended cleanly.`;
      break;
    case 'EOD_FLAT':
      icon = '⏰';
      headline = '16:45 NY EOD Auto-Flat';
      actionNote = `End-of-day cutoff reached. Close any remaining open position flat near <b>$${triggerPrice.toFixed(2)}</b> to avoid overnight rollover risk.`;
      break;
  }

  return [
    `${icon} <b>XAU-INST-FLOW · ${headline}</b>`,
    `<b>XAU/USD ${dirLabel}</b> · ${sessionSafe} (${engineSafe})`,
    `<b>Entry:</b> $${active.entryPrice.toFixed(2)} · <b>Trigger:</b> $${triggerPrice.toFixed(2)}`,
    actionNote,
    `<i>Confirmed 5m Bar: ${stampIst}</i>`,
  ].join('\n');
}

export interface ActiveLifecycleResult {
  nextActive: ActiveTrackedSignal | null;
  triggeredEvents: LifecycleAlertEvent[];
}

/**
 * Evaluates closed 5m bars chronologically after `active.lastCheckedBarTime` for trade lifecycle milestones:
 * 1. SL hit (before TP1) -> closes trade
 * 2. TP1 hit -> emits TP1 alert, moves SL to BE+ (keeps trade open for 40% runner)
 * 3. BE+ stop hit (after TP1) -> closes runner safely
 * 4. TP2 hit (after TP1) -> closes full target
 * 5. 16:45 NY EOD Auto-Flat -> closes trade for the day
 *
 * Every stage is deduplicated via `alertedStages` so each milestone fires strictly ONCE.
 */
export function evaluateActiveSignalOnClosedBars(
  active: ActiveTrackedSignal | null,
  closedBars: Candle[],
  autoFlatNy = '16:45'
): ActiveLifecycleResult {
  if (!active) {
    return {nextActive: null, triggeredEvents: []};
  }

  const autoFlatMin = parseHmMinutes(autoFlatNy);
  const current: ActiveTrackedSignal = {
    ...active,
    alertedStages: [...active.alertedStages],
  };

  const barsToCheck = closedBars
    .filter((b) => b.time > current.lastCheckedBarTime)
    .sort((a, b) => a.time - b.time);

  const triggeredEvents: LifecycleAlertEvent[] = [];
  const isLong = current.direction === 'CALL';

  const emitStage = (
    stage: Exclude<LifecycleStage, 'ENTRY'>,
    price: number,
    barTime: number,
    summary: string
  ) => {
    if (current.alertedStages.includes(stage)) return;
    current.alertedStages.push(stage);
    triggeredEvents.push({
      stage,
      price,
      barTime,
      summary,
      html: formatLifecycleMilestoneHtml(current, stage, price, barTime),
    });
  };

  for (const bar of barsToCheck) {
    current.lastCheckedBarTime = bar.time;

    // Step A: Stop Loss / BE+ check first (conservative intrabar assumption)
    const hitStop = isLong ? bar.low <= current.stopLoss : bar.high >= current.stopLoss;
    if (hitStop) {
      if (current.tp1Hit) {
        emitStage(
          'BE_PLUS',
          current.stopLoss,
          bar.time,
          `Runner Closed Safely at BE+ ($${current.stopLoss.toFixed(2)})`
        );
      } else {
        emitStage(
          'SL',
          current.stopLoss,
          bar.time,
          `Stop Loss Hit ($${current.stopLoss.toFixed(2)})`
        );
      }
      return {nextActive: null, triggeredEvents};
    }

    // Step B: TP1 check
    const hitTp1 = isLong ? bar.high >= current.tp1Price : bar.low <= current.tp1Price;
    if (!current.tp1Hit && hitTp1) {
      current.tp1Hit = true;
      current.stopLoss = current.bePlusPrice;
      emitStage(
        'TP1',
        current.tp1Price,
        bar.time,
        `TP1 Hit — Book 60% & Move SL to BE+ $${current.bePlusPrice.toFixed(2)}`
      );
    }

    // Step C: TP2 check (can occur on the same strong expansion candle after TP1 or a later bar)
    const hitTp2 = isLong ? bar.high >= current.tp2Price : bar.low <= current.tp2Price;
    if (current.tp1Hit && hitTp2) {
      emitStage('TP2', current.tp2Price, bar.time, `TP2 Full Target Hit ($${current.tp2Price.toFixed(2)})`);
      return {nextActive: null, triggeredEvents};
    }

    // Step D: 16:45 NY EOD Auto-Flat check (weekdays Mon–Fri only — never on Sunday 18:00 NY reopen)
    const nyMin = getNyMinutesOfDay(bar.time);
    if (isNyWeekday(bar.time) && nyMin >= autoFlatMin) {
      emitStage(
        'EOD_FLAT',
        bar.close,
        bar.time,
        `16:45 NY EOD Auto-Flat ($${bar.close.toFixed(2)})`
      );
      return {nextActive: null, triggeredEvents};
    }
  }

  return {nextActive: current, triggeredEvents};
}

/**
 * Determines whether the automated cron scanner should run even outside the entry window
 * because an active tracked live trade still needs milestone monitoring up through 16:55 NY.
 */
export function isWithinActiveTradeMonitoringWindow(now: Date, autoFlatNy = '16:45'): boolean {
  const dayStr = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
  }).format(now);
  if (dayStr === 'Sat' || dayStr === 'Sun') return false;
  const nyMin = getNyMinutesOfDay(Math.floor(now.getTime() / 1000));
  const cutoff = Math.min(23 * 60 + 55, parseHmMinutes(autoFlatNy) + 10); // e.g., 16:55 NY
  return nyMin <= cutoff;
}
