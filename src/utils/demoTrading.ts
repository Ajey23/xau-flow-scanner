import type {
  DemoEngineLabel,
  DemoExitReason,
  DemoHistoryTrade,
  DemoPosition,
  DemoRiskMode,
  DemoWallet,
  SessionName,
  TradeDirection,
} from '../../shared/types.ts';
import {SHARED_WORKSPACE_ID} from './journalAndNews.ts';

export const DEFAULT_STARTING_CAPITAL_INR = 100_000;
export const CAPITAL_PRESETS_INR = [50_000, 100_000, 500_000] as const;
export const INR_RISK_PRESETS = [1_000, 2_000, 5_000] as const;
export const DEFAULT_USD_INR_RATE = 92.4;
export const DEMO_LEVERAGE = 20;
export const DEMO_BUYING_POWER_CLAMP = 0.9;
export const TP1_PARTIAL_RATIO = 0.6;
export const RUNNER_RATIO = 0.4;

export function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function round4(v: number): number {
  return Math.round(v * 10_000) / 10_000;
}

export function createDefaultDemoWallet(
  ownerId = 'shared-desk',
  startingCapitalInr = DEFAULT_STARTING_CAPITAL_INR,
  usdInrRate = DEFAULT_USD_INR_RATE
): DemoWallet {
  const safeCap = Math.max(1_000, Math.min(100_000_000, round2(startingCapitalInr)));
  const safeFx = Math.max(50, Math.min(200, round2(usdInrRate)));
  return {
    workspaceId: SHARED_WORKSPACE_ID,
    ownerId,
    startingCapitalInr: safeCap,
    balanceInr: safeCap,
    usdInrRate: safeFx,
    updatedAt: new Date().toISOString(),
  };
}

export interface DemoOrderInput {
  direction: TradeDirection;
  entryPrice: number;
  stopLoss: number;
  tp1Price: number;
  tp2Price: number;
  bePlusPrice?: number;
  useTp2: boolean;
  riskMode: DemoRiskMode;
  riskPct: number; // e.g., 1.0 (%)
  riskInrDirect: number; // e.g., 1000 (₹)
  availableBalanceInr: number;
  usdInrRate: number;
}

export interface DemoOrderPreview {
  isValid: boolean;
  validationError: string | null;
  slDistanceUsd: number;
  tp1DistanceUsd: number;
  tp2DistanceUsd: number;
  bePlusPrice: number;
  riskBudgetInr: number;
  qtyOz: number;
  mt5Lots: number; // 1 standard lot = 100 oz
  notionalInr: number;
  marginRequiredInr: number;
  marginCapped: boolean;
  potentialLossInr: number;
  potentialProfitTp1Inr: number;
  potentialProfitTotalInr: number;
  tp1QtyOz: number;
  runnerQtyOz: number;
  tp1RMultiple: number;
  tp2RMultiple: number;
}

export function computeDefaultBePlusPrice(
  direction: TradeDirection,
  entryPrice: number,
  stopLoss: number,
  tp1Price: number
): number {
  const risk = Math.abs(entryPrice - stopLoss);
  const tp1Dist = Math.abs(tp1Price - entryPrice);
  const rawOffset = Math.max(0.1 * risk, 0.5);
  const cappedOffset = tp1Dist > 0 ? Math.min(rawOffset, 0.25 * tp1Dist) : rawOffset;
  return direction === 'CALL'
    ? round2(entryPrice + cappedOffset)
    : round2(entryPrice - cappedOffset);
}

export function calculateDemoOrderPreview(input: DemoOrderInput): DemoOrderPreview {
  const entry = Number(input.entryPrice);
  const sl = Number(input.stopLoss);
  const tp1 = Number(input.tp1Price);
  const tp2 = Number(input.tp2Price);
  const fx = Math.max(50, Math.min(200, Number(input.usdInrRate) || DEFAULT_USD_INR_RATE));
  const avail = Math.max(0, Number(input.availableBalanceInr) || 0);

  const empty: DemoOrderPreview = {
    isValid: false,
    validationError: null,
    slDistanceUsd: 0,
    tp1DistanceUsd: 0,
    tp2DistanceUsd: 0,
    bePlusPrice: entry || 0,
    riskBudgetInr: 0,
    qtyOz: 0,
    mt5Lots: 0,
    notionalInr: 0,
    marginRequiredInr: 0,
    marginCapped: false,
    potentialLossInr: 0,
    potentialProfitTp1Inr: 0,
    potentialProfitTotalInr: 0,
    tp1QtyOz: 0,
    runnerQtyOz: 0,
    tp1RMultiple: 0,
    tp2RMultiple: 0,
  };

  if (!Number.isFinite(entry) || entry <= 0) {
    return {...empty, validationError: 'Waiting for live XAU/USD price.'};
  }
  if (!Number.isFinite(sl) || sl <= 0) {
    return {...empty, validationError: 'Enter a valid Stop Loss price.'};
  }
  if (!Number.isFinite(tp1) || tp1 <= 0) {
    return {...empty, validationError: 'Enter a valid Target 1 (TP1) price.'};
  }

  const isLong = input.direction === 'CALL';
  if (isLong && sl >= entry) {
    return {...empty, validationError: 'For BUY orders, Stop Loss must be below Entry price.'};
  }
  if (!isLong && sl <= entry) {
    return {...empty, validationError: 'For SELL orders, Stop Loss must be above Entry price.'};
  }
  if (isLong && tp1 <= entry) {
    return {...empty, validationError: 'For BUY orders, Target 1 (TP1) must be above Entry price.'};
  }
  if (!isLong && tp1 >= entry) {
    return {...empty, validationError: 'For SELL orders, Target 1 (TP1) must be below Entry price.'};
  }
  if (input.useTp2) {
    if (!Number.isFinite(tp2) || tp2 <= 0) {
      return {...empty, validationError: 'Enter a valid Target 2 (TP2) price.'};
    }
    if (isLong && tp2 <= tp1) {
      return {...empty, validationError: 'For BUY orders, Target 2 (TP2) must be above Target 1.'};
    }
    if (!isLong && tp2 >= tp1) {
      return {...empty, validationError: 'For SELL orders, Target 2 (TP2) must be below Target 1.'};
    }
  }
  if (avail < 100) {
    return {...empty, validationError: 'Insufficient Available Balance (₹) for margin.'};
  }

  const slDistanceUsd = Math.abs(entry - sl);
  const tp1DistanceUsd = Math.abs(tp1 - entry);
  const tp2DistanceUsd = input.useTp2 ? Math.abs(tp2 - entry) : tp1DistanceUsd;

  const requestedRiskInr =
    input.riskMode === 'pct'
      ? avail * (Math.max(0.1, Math.min(10, Number(input.riskPct) || 1)) / 100)
      : Math.max(100, Number(input.riskInrDirect) || 1000);

  const riskBudgetInr = round2(Math.min(requestedRiskInr, avail * 0.5));
  if (riskBudgetInr <= 0 || slDistanceUsd <= 0) {
    return {...empty, validationError: 'Risk amount and SL distance must be greater than zero.'};
  }

  // Raw oz from INR risk budget: loss(₹) = qtyOz * slDistanceUsd * usdInrRate
  const rawQtyOz = riskBudgetInr / (slDistanceUsd * fx);

  // Margin constraint: notionalInr / DEMO_LEVERAGE <= availableBalanceInr * 0.90
  const maxNotionalInr = avail * DEMO_BUYING_POWER_CLAMP * DEMO_LEVERAGE;
  const maxQtyByMargin = maxNotionalInr / (entry * fx);
  const marginCapped = rawQtyOz > maxQtyByMargin;
  const qtyOz = Math.max(0.01, round4(Math.min(rawQtyOz, maxQtyByMargin)));

  const notionalInr = round2(qtyOz * entry * fx);
  const marginRequiredInr = round2(notionalInr / DEMO_LEVERAGE);

  if (marginRequiredInr > avail) {
    return {
      ...empty,
      validationError: `Minimum position needs ₹${marginRequiredInr.toLocaleString('en-IN')} margin (exceeds available balance).`,
    };
  }

  const tp1QtyOz = input.useTp2 ? round4(qtyOz * TP1_PARTIAL_RATIO) : qtyOz;
  const runnerQtyOz = input.useTp2 ? round4(Math.max(0, qtyOz - tp1QtyOz)) : 0;

  const potentialLossInr = round2(qtyOz * slDistanceUsd * fx);
  const potentialProfitTp1Inr = round2(tp1QtyOz * tp1DistanceUsd * fx);
  const potentialProfitTotalInr = input.useTp2
    ? round2(potentialProfitTp1Inr + runnerQtyOz * tp2DistanceUsd * fx)
    : potentialProfitTp1Inr;

  const computedBePlus =
    input.bePlusPrice &&
    ((isLong && input.bePlusPrice > entry && input.bePlusPrice < tp1) ||
      (!isLong && input.bePlusPrice < entry && input.bePlusPrice > tp1))
      ? round2(input.bePlusPrice)
      : computeDefaultBePlusPrice(input.direction, entry, sl, tp1);

  return {
    isValid: true,
    validationError: null,
    slDistanceUsd: round2(slDistanceUsd),
    tp1DistanceUsd: round2(tp1DistanceUsd),
    tp2DistanceUsd: round2(tp2DistanceUsd),
    bePlusPrice: computedBePlus,
    riskBudgetInr,
    qtyOz,
    mt5Lots: round4(qtyOz / 100),
    notionalInr,
    marginRequiredInr,
    marginCapped,
    potentialLossInr,
    potentialProfitTp1Inr,
    potentialProfitTotalInr,
    tp1QtyOz,
    runnerQtyOz,
    tp1RMultiple: round2(tp1DistanceUsd / slDistanceUsd),
    tp2RMultiple: round2(tp2DistanceUsd / slDistanceUsd),
  };
}

export function buildDemoPositionFromOrder(params: {
  id: string;
  ownerId: string;
  signalId?: string;
  direction: TradeDirection;
  engine: DemoEngineLabel;
  session: SessionName;
  entryPrice: number;
  stopLoss: number;
  tp1Price: number;
  tp2Price: number;
  useTp2: boolean;
  preview: DemoOrderPreview;
  usdInrRate: number;
  nowIso?: string;
}): DemoPosition {
  const nowIso = params.nowIso || new Date().toISOString();
  return {
    id: params.id,
    workspaceId: SHARED_WORKSPACE_ID,
    ownerId: params.ownerId,
    signalId: params.signalId,
    direction: params.direction,
    engine: params.engine,
    session: params.session,
    entryPrice: round2(params.entryPrice),
    stopLoss: round2(params.stopLoss),
    originalStopLoss: round2(params.stopLoss),
    tp1Price: round2(params.tp1Price),
    tp2Price: round2(params.tp2Price),
    bePlusPrice: round2(params.preview.bePlusPrice),
    useTp2: params.useTp2,
    tp1Hit: false,
    status: 'OPEN',
    initialQtyOz: params.preview.qtyOz,
    remainingQtyOz: params.preview.qtyOz,
    riskInr: params.preview.potentialLossInr,
    marginUsedInr: params.preview.marginRequiredInr,
    usdInrRate: round2(params.usdInrRate),
    partialRealizedPnlInr: 0,
    openedAt: nowIso,
    updatedAt: nowIso,
  };
}

export function computePositionFloatingPnlInr(pos: DemoPosition, livePrice: number): number {
  if (!Number.isFinite(livePrice) || livePrice <= 0) return 0;
  const priceDiff =
    pos.direction === 'CALL' ? livePrice - pos.entryPrice : pos.entryPrice - livePrice;
  return round2(priceDiff * pos.remainingQtyOz * pos.usdInrRate);
}

export interface DemoTickEvaluation {
  action: 'NONE' | 'PARTIAL_TP1' | 'CLOSE';
  updatedPosition?: DemoPosition;
  closedTrade?: DemoHistoryTrade;
  realizedDeltaInr: number;
  eventLabel?: string;
}

/**
 * Evaluates a single live price tick against an open INR Demo position.
 * - Checks Stop Loss / BE+ first (conservative protection).
 * - If TP2 is OFF and price reaches TP1 -> auto-closes 100% ("TP1 FULL").
 * - If TP2 is ON and price reaches TP1 (not yet hit) -> auto-books 60%, moves SL to BE+, leaves 40% runner ("TP1_BE_ACTIVE").
 * - If TP2 is ON and runner reaches TP2 -> auto-closes remaining 40% ("TP1 + TP2 FULL").
 */
export function evaluateDemoPositionTick(
  pos: DemoPosition,
  livePrice: number,
  nowIso: string = new Date().toISOString()
): DemoTickEvaluation {
  if (!Number.isFinite(livePrice) || livePrice <= 0) {
    return {action: 'NONE', realizedDeltaInr: 0};
  }

  const isLong = pos.direction === 'CALL';
  const hitSl = isLong ? livePrice <= pos.stopLoss : livePrice >= pos.stopLoss;
  const hitTp1 = isLong ? livePrice >= pos.tp1Price : livePrice <= pos.tp1Price;
  const hitTp2 = isLong ? livePrice >= pos.tp2Price : livePrice <= pos.tp2Price;

  const finalizeClose = (exitPrice: number, exitReason: DemoExitReason, eventLabel: string): DemoTickEvaluation => {
    const legDiff = isLong ? exitPrice - pos.entryPrice : pos.entryPrice - exitPrice;
    const legPnlInr = round2(legDiff * pos.remainingQtyOz * pos.usdInrRate);
    const totalPnlInr = round2(pos.partialRealizedPnlInr + legPnlInr);
    const realizedR = pos.riskInr > 0 ? round2(totalPnlInr / pos.riskInr) : 0;

    const closedTrade: DemoHistoryTrade = {
      id: `dh_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      workspaceId: pos.workspaceId || SHARED_WORKSPACE_ID,
      ownerId: pos.ownerId,
      signalId: pos.signalId,
      direction: pos.direction,
      engine: pos.engine,
      session: pos.session,
      entryPrice: pos.entryPrice,
      exitPrice: round2(exitPrice),
      stopLoss: pos.originalStopLoss,
      tp1Price: pos.tp1Price,
      tp2Price: pos.tp2Price,
      useTp2: pos.useTp2,
      tp1Hit: pos.tp1Hit || exitReason === 'TP1 FULL' || exitReason === 'TP1 + TP2 FULL',
      qtyOz: pos.initialQtyOz,
      riskInr: pos.riskInr,
      realizedPnlInr: totalPnlInr,
      realizedR,
      usdInrRate: pos.usdInrRate,
      exitReason,
      openedAt: pos.openedAt,
      closedAt: nowIso,
    };

    return {
      action: 'CLOSE',
      closedTrade,
      realizedDeltaInr: legPnlInr,
      eventLabel,
    };
  };

  // 1. Stop Loss or BE+ Stop triggered
  if (hitSl) {
    const reason: DemoExitReason = pos.tp1Hit ? 'TP1 + BE+' : 'STOP LOSS';
    const label = pos.tp1Hit
      ? `BE+ Protected Stop hit at $${pos.stopLoss.toFixed(2)}`
      : `Stop Loss hit at $${pos.stopLoss.toFixed(2)}`;
    return finalizeClose(pos.stopLoss, reason, label);
  }

  // 2. TP1 evaluation
  if (!pos.tp1Hit && hitTp1) {
    if (!pos.useTp2) {
      return finalizeClose(pos.tp1Price, 'TP1 FULL', `Target 1 hit at $${pos.tp1Price.toFixed(2)} (100% closed)`);
    }

    // 2-Stage v8.0 Mode: book 60% at TP1, shift SL to BE+, keep 40% runner
    const partialQty = round4(pos.initialQtyOz * TP1_PARTIAL_RATIO);
    const runnerQty = round4(Math.max(0, pos.initialQtyOz - partialQty));
    const tp1Diff = isLong ? pos.tp1Price - pos.entryPrice : pos.entryPrice - pos.tp1Price;
    const partialPnlInr = round2(tp1Diff * partialQty * pos.usdInrRate);
    const nextMarginInr = round2(pos.marginUsedInr * RUNNER_RATIO);

    // If livePrice already gapped straight through TP2 on the same tick, close the full 2-stage trade immediately
    if (hitTp2 || runnerQty <= 0) {
      const tp2Diff = isLong ? pos.tp2Price - pos.entryPrice : pos.entryPrice - pos.tp2Price;
      const runnerPnlInr = round2(tp2Diff * runnerQty * pos.usdInrRate);
      const totalPnlInr = round2(partialPnlInr + runnerPnlInr);
      const realizedR = pos.riskInr > 0 ? round2(totalPnlInr / pos.riskInr) : 0;
      const closedTrade: DemoHistoryTrade = {
        id: `dh_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        workspaceId: pos.workspaceId || SHARED_WORKSPACE_ID,
        ownerId: pos.ownerId,
        signalId: pos.signalId,
        direction: pos.direction,
        engine: pos.engine,
        session: pos.session,
        entryPrice: pos.entryPrice,
        exitPrice: round2(pos.tp2Price),
        stopLoss: pos.originalStopLoss,
        tp1Price: pos.tp1Price,
        tp2Price: pos.tp2Price,
        useTp2: true,
        tp1Hit: true,
        qtyOz: pos.initialQtyOz,
        riskInr: pos.riskInr,
        realizedPnlInr: totalPnlInr,
        realizedR,
        usdInrRate: pos.usdInrRate,
        exitReason: 'TP1 + TP2 FULL',
        openedAt: pos.openedAt,
        closedAt: nowIso,
      };
      return {
        action: 'CLOSE',
        closedTrade,
        realizedDeltaInr: totalPnlInr,
        eventLabel: `TP1 + TP2 Full Target hit at $${pos.tp2Price.toFixed(2)}`,
      };
    }

    const updatedPosition: DemoPosition = {
      ...pos,
      tp1Hit: true,
      status: 'TP1_BE_ACTIVE',
      stopLoss: pos.bePlusPrice,
      remainingQtyOz: runnerQty,
      marginUsedInr: nextMarginInr,
      partialRealizedPnlInr: round2(pos.partialRealizedPnlInr + partialPnlInr),
      updatedAt: nowIso,
    };

    return {
      action: 'PARTIAL_TP1',
      updatedPosition,
      realizedDeltaInr: partialPnlInr,
      eventLabel: `TP1 hit at $${pos.tp1Price.toFixed(2)} — 60% booked & SL moved to BE+ $${pos.bePlusPrice.toFixed(2)}`,
    };
  }

  // 3. Runner TP2 hit (after TP1 already booked)
  if (pos.tp1Hit && pos.useTp2 && hitTp2) {
    return finalizeClose(
      pos.tp2Price,
      'TP1 + TP2 FULL',
      `Target 2 hit at $${pos.tp2Price.toFixed(2)} (40% runner closed)`
    );
  }

  return {action: 'NONE', realizedDeltaInr: 0};
}

export function closeDemoPositionManually(
  pos: DemoPosition,
  exitPrice: number,
  nowIso: string = new Date().toISOString()
): {closedTrade: DemoHistoryTrade; realizedDeltaInr: number} {
  const isLong = pos.direction === 'CALL';
  const legDiff = isLong ? exitPrice - pos.entryPrice : pos.entryPrice - exitPrice;
  const legPnlInr = round2(legDiff * pos.remainingQtyOz * pos.usdInrRate);
  const totalPnlInr = round2(pos.partialRealizedPnlInr + legPnlInr);
  const realizedR = pos.riskInr > 0 ? round2(totalPnlInr / pos.riskInr) : 0;

  const closedTrade: DemoHistoryTrade = {
    id: `dh_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    workspaceId: pos.workspaceId || SHARED_WORKSPACE_ID,
    ownerId: pos.ownerId,
    signalId: pos.signalId,
    direction: pos.direction,
    engine: pos.engine,
    session: pos.session,
    entryPrice: pos.entryPrice,
    exitPrice: round2(exitPrice),
    stopLoss: pos.originalStopLoss,
    tp1Price: pos.tp1Price,
    tp2Price: pos.tp2Price,
    useTp2: pos.useTp2,
    tp1Hit: pos.tp1Hit,
    qtyOz: pos.initialQtyOz,
    riskInr: pos.riskInr,
    realizedPnlInr: totalPnlInr,
    realizedR,
    usdInrRate: pos.usdInrRate,
    exitReason: pos.tp1Hit ? 'TP1 + MANUAL' : 'MANUAL CLOSE',
    openedAt: pos.openedAt,
    closedAt: nowIso,
  };

  return {closedTrade, realizedDeltaInr: legPnlInr};
}

export function getIstDateKey(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (!Number.isFinite(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export interface DemoWalletSummary {
  startingCapitalInr: number;
  cashBalanceInr: number;
  marginUsedInr: number;
  availableBalanceInr: number;
  floatingPnlInr: number;
  floatingPnlPct: number;
  equityInr: number;
  totalReturnPct: number;
  todayRealizedPnlInr: number;
  totalClosed: number;
  wins: number;
  losses: number;
  winRatePct: number;
}

export function computeWalletSummary(
  wallet: DemoWallet,
  positions: DemoPosition[],
  history: DemoHistoryTrade[],
  livePrice: number | null,
  now: Date = new Date()
): DemoWalletSummary {
  const marginUsedInr = round2(positions.reduce((acc, p) => acc + Math.max(0, p.marginUsedInr), 0));
  const floatingPnlInr =
    livePrice && livePrice > 0
      ? round2(positions.reduce((acc, p) => acc + computePositionFloatingPnlInr(p, livePrice), 0))
      : 0;
  const cashBalanceInr = round2(wallet.balanceInr);
  const equityInr = round2(cashBalanceInr + floatingPnlInr);
  const availableBalanceInr = round2(Math.max(0, equityInr - marginUsedInr));
  const floatingPnlPct =
    cashBalanceInr > 0 ? round2((floatingPnlInr / cashBalanceInr) * 100) : 0;
  const totalReturnPct =
    wallet.startingCapitalInr > 0
      ? round2(((equityInr - wallet.startingCapitalInr) / wallet.startingCapitalInr) * 100)
      : 0;

  const todayIst = getIstDateKey(now);
  const todayRealizedPnlInr = round2(
    history
      .filter((t) => getIstDateKey(t.closedAt) === todayIst)
      .reduce((acc, t) => acc + t.realizedPnlInr, 0)
  );

  const totalClosed = history.length;
  const wins = history.filter((t) => t.realizedPnlInr > 0).length;
  const losses = history.filter((t) => t.realizedPnlInr < 0).length;
  const winRatePct = totalClosed > 0 ? round2((wins / totalClosed) * 100) : 0;

  return {
    startingCapitalInr: wallet.startingCapitalInr,
    cashBalanceInr,
    marginUsedInr,
    availableBalanceInr,
    floatingPnlInr,
    floatingPnlPct,
    equityInr,
    totalReturnPct,
    todayRealizedPnlInr,
    totalClosed,
    wins,
    losses,
    winRatePct,
  };
}
