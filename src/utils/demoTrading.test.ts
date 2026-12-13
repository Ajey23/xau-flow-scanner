import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDemoPositionFromOrder,
  calculateDemoOrderPreview,
  closeDemoPositionManually,
  computePositionFloatingPnlInr,
  computeWalletSummary,
  createDefaultDemoWallet,
  evaluateDemoPositionTick,
} from './demoTrading';

test('calculateDemoOrderPreview computes exact INR risk sizing for % mode and direct ₹ mode', () => {
  // 1% of ₹1,00,000 = ₹1,000 risk; SL $10/oz at ₹92.40/$ => ₹924/oz risk => 1.0823 oz
  const pctPreview = calculateDemoOrderPreview({
    direction: 'CALL',
    entryPrice: 3700,
    stopLoss: 3690,
    tp1Price: 3712.5,
    tp2Price: 3722.5,
    useTp2: false,
    riskMode: 'pct',
    riskPct: 1.0,
    riskInrDirect: 1000,
    availableBalanceInr: 100_000,
    usdInrRate: 92.4,
  });

  assert.equal(pctPreview.isValid, true);
  assert.ok(Math.abs(pctPreview.potentialLossInr - 1000) < 1.5);
  // TP1 is 1.25R -> 100% closed at TP1 -> ~₹1,250 profit
  assert.ok(Math.abs(pctPreview.potentialProfitTp1Inr - 1250) < 2);
  assert.equal(pctPreview.potentialProfitTotalInr, pctPreview.potentialProfitTp1Inr);

  // Direct ₹2,000 risk with TP2 ON -> 60% at 1.25R (₹1,500) + 40% at 2.25R (₹1,800) = ₹3,300
  const inrTp2Preview = calculateDemoOrderPreview({
    direction: 'PUT',
    entryPrice: 3700,
    stopLoss: 3710,
    tp1Price: 3687.5,
    tp2Price: 3677.5,
    useTp2: true,
    riskMode: 'inr',
    riskPct: 1.0,
    riskInrDirect: 2000,
    availableBalanceInr: 100_000,
    usdInrRate: 92.4,
  });

  assert.equal(inrTp2Preview.isValid, true);
  assert.ok(Math.abs(inrTp2Preview.potentialLossInr - 2000) < 2);
  assert.ok(Math.abs(inrTp2Preview.potentialProfitTp1Inr - 1500) < 3);
  assert.ok(Math.abs(inrTp2Preview.potentialProfitTotalInr - 3300) < 5);
});

test('TP2 OFF (1-Target Mode) closes 100% automatically when live price hits TP1', () => {
  const preview = calculateDemoOrderPreview({
    direction: 'CALL',
    entryPrice: 3700,
    stopLoss: 3690,
    tp1Price: 3712.5,
    tp2Price: 3712.5,
    useTp2: false,
    riskMode: 'inr',
    riskPct: 1,
    riskInrDirect: 1000,
    availableBalanceInr: 100_000,
    usdInrRate: 92.4,
  });
  const pos = buildDemoPositionFromOrder({
    id: 'dp_1',
    ownerId: 'u1',
    direction: 'CALL',
    engine: 'EMA/VWAP Pullback',
    session: 'NY AM',
    entryPrice: 3700,
    stopLoss: 3690,
    tp1Price: 3712.5,
    tp2Price: 3712.5,
    useTp2: false,
    preview,
    usdInrRate: 92.4,
  });

  // Below TP1 -> stays open
  const midTick = evaluateDemoPositionTick(pos, 3705);
  assert.equal(midTick.action, 'NONE');
  assert.ok(computePositionFloatingPnlInr(pos, 3705) > 0);

  // Hits TP1 -> closes 100% as TP1 FULL
  const tp1Tick = evaluateDemoPositionTick(pos, 3713.0);
  assert.equal(tp1Tick.action, 'CLOSE');
  assert.equal(tp1Tick.closedTrade?.exitReason, 'TP1 FULL');
  assert.ok((tp1Tick.closedTrade?.realizedPnlInr ?? 0) > 1200);
});

test('TP2 ON (2-Stage v8.0 Mode) books 60% at TP1, shifts SL to BE+, and closes remaining 40% at BE+ or TP2', () => {
  const preview = calculateDemoOrderPreview({
    direction: 'CALL',
    entryPrice: 3700,
    stopLoss: 3690,
    tp1Price: 3712.5,
    tp2Price: 3722.5,
    bePlusPrice: 3701.0,
    useTp2: true,
    riskMode: 'inr',
    riskPct: 1,
    riskInrDirect: 1000,
    availableBalanceInr: 100_000,
    usdInrRate: 92.4,
  });
  const pos = buildDemoPositionFromOrder({
    id: 'dp_2',
    ownerId: 'u1',
    direction: 'CALL',
    engine: 'Volatility Squeeze',
    session: 'LONDON',
    entryPrice: 3700,
    stopLoss: 3690,
    tp1Price: 3712.5,
    tp2Price: 3722.5,
    useTp2: true,
    preview,
    usdInrRate: 92.4,
  });

  // Step 1: Price reaches TP1 -> 60% booked, SL shifted to BE+ 3701.00, status TP1_BE_ACTIVE
  const tp1Eval = evaluateDemoPositionTick(pos, 3713.0);
  assert.equal(tp1Eval.action, 'PARTIAL_TP1');
  assert.ok(tp1Eval.updatedPosition);
  assert.equal(tp1Eval.updatedPosition.status, 'TP1_BE_ACTIVE');
  assert.equal(tp1Eval.updatedPosition.stopLoss, 3701.0);
  assert.ok(tp1Eval.realizedDeltaInr > 700 && tp1Eval.realizedDeltaInr < 800);

  // Step 2a: If runner retraces to BE+ -> closes remaining 40% safely as TP1 + BE+
  const beEval = evaluateDemoPositionTick(tp1Eval.updatedPosition, 3700.5);
  assert.equal(beEval.action, 'CLOSE');
  assert.equal(beEval.closedTrade?.exitReason, 'TP1 + BE+');
  assert.ok((beEval.closedTrade?.realizedPnlInr ?? 0) > tp1Eval.realizedDeltaInr);

  // Step 2b: If runner expands to TP2 -> closes remaining 40% as TP1 + TP2 FULL (~₹1,650 total)
  const tp2Eval = evaluateDemoPositionTick(tp1Eval.updatedPosition, 3723.0);
  assert.equal(tp2Eval.action, 'CLOSE');
  assert.equal(tp2Eval.closedTrade?.exitReason, 'TP1 + TP2 FULL');
  assert.ok(Math.abs((tp2Eval.closedTrade?.realizedPnlInr ?? 0) - 1650) < 5);
});

test('SL close, manual close, and INR wallet summary KPIs calculate accurately', () => {
  const wallet = createDefaultDemoWallet('u1', 100_000, 92.4);
  const preview = calculateDemoOrderPreview({
    direction: 'PUT',
    entryPrice: 3700,
    stopLoss: 3710,
    tp1Price: 3687.5,
    tp2Price: 3677.5,
    useTp2: false,
    riskMode: 'inr',
    riskPct: 1,
    riskInrDirect: 1000,
    availableBalanceInr: 100_000,
    usdInrRate: 92.4,
  });
  const pos = buildDemoPositionFromOrder({
    id: 'dp_3',
    ownerId: 'u1',
    direction: 'PUT',
    engine: 'Manual Market',
    session: 'NY AM',
    entryPrice: 3700,
    stopLoss: 3710,
    tp1Price: 3687.5,
    tp2Price: 3677.5,
    useTp2: false,
    preview,
    usdInrRate: 92.4,
  });

  // SL hit on PUT (price rises >= 3710)
  const slEval = evaluateDemoPositionTick(pos, 3711.0);
  assert.equal(slEval.action, 'CLOSE');
  assert.equal(slEval.closedTrade?.exitReason, 'STOP LOSS');
  assert.ok(slEval.realizedDeltaInr < -990);

  // Manual close in profit
  const nowIso = new Date().toISOString();
  const manual = closeDemoPositionManually(pos, 3695, nowIso);
  assert.equal(manual.closedTrade.exitReason, 'MANUAL CLOSE');
  assert.ok(manual.realizedDeltaInr > 490);

  const summary = computeWalletSummary(
    {...wallet, balanceInr: 100_000 + manual.realizedDeltaInr},
    [pos],
    [manual.closedTrade],
    3695
  );
  assert.equal(summary.totalClosed, 1);
  assert.equal(summary.winRatePct, 100);
  assert.ok(summary.todayRealizedPnlInr > 490);
  assert.ok(summary.marginUsedInr > 0);
  assert.ok(summary.floatingPnlInr > 490);
});
