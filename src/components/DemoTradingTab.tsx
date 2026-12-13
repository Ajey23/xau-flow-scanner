import React, {useEffect, useMemo, useState} from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Check,
  Edit3,
  RefreshCw,
  RotateCcw,
  Shield,
  Sliders,
  Wallet,
  X,
} from 'lucide-react';
import type {
  DemoEngineLabel,
  DemoHistoryTrade,
  DemoPosition,
  DemoRiskMode,
  DemoWallet,
  SessionName,
  SignalCard,
  TradeDirection,
} from '../../shared/types';
import {
  buildDemoPositionFromOrder,
  calculateDemoOrderPreview,
  CAPITAL_PRESETS_INR,
  computeDefaultBePlusPrice,
  computePositionFloatingPnlInr,
  computeWalletSummary,
  INR_RISK_PRESETS,
  round2,
} from '../utils/demoTrading';
import {formatBarDateTimeIST, formatInr, formatPrice, formatR} from '../utils/formatters';

interface DemoTradingTabProps {
  wallet: DemoWallet;
  positions: DemoPosition[];
  history: DemoHistoryTrade[];
  livePrice: number;
  quoteUpdatedAt: string | null;
  quoteLoading: boolean;
  onRefreshQuote: () => Promise<void>;
  signals: SignalCard[];
  prefillSignal: SignalCard | null;
  activeSession: SessionName;
  usdInrRate: number;
  onChangeUsdInrRate: (nextRate: number) => void;
  onPlaceOrder: (position: DemoPosition) => Promise<void>;
  onModifyPosition: (
    id: string,
    updates: {stopLoss: number; tp1Price: number; tp2Price: number}
  ) => Promise<void>;
  onMoveSlToBePlus: (position: DemoPosition) => Promise<void>;
  onClosePositionNow: (position: DemoPosition) => Promise<void>;
  onResetWallet: (startingCapitalInr: number, clearHistory: boolean) => Promise<void>;
  ownerId: string;
}

function formatIsoTimeIst(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return `${new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d)} IST`;
}

export const DemoTradingTab: React.FC<DemoTradingTabProps> = ({
  wallet,
  positions,
  history,
  livePrice,
  quoteUpdatedAt,
  quoteLoading,
  onRefreshQuote,
  signals,
  prefillSignal,
  activeSession,
  usdInrRate,
  onChangeUsdInrRate,
  onPlaceOrder,
  onModifyPosition,
  onMoveSlToBePlus,
  onClosePositionNow,
  onResetWallet,
  ownerId,
}) => {
  const latestSignal = signals.length > 0 ? signals[signals.length - 1] : null;
  const activeSignalSource = prefillSignal || latestSignal;

  const [orderMode, setOrderMode] = useState<'signal' | 'manual'>(
    activeSignalSource ? 'signal' : 'manual'
  );
  const [selectedSignalId, setSelectedSignalId] = useState<string>(activeSignalSource?.id || '');

  const chosenSignal = useMemo(() => {
    if (prefillSignal && prefillSignal.id === selectedSignalId) return prefillSignal;
    return signals.find((s) => s.id === selectedSignalId) || activeSignalSource || null;
  }, [signals, selectedSignalId, prefillSignal, activeSignalSource]);

  const [direction, setDirection] = useState<TradeDirection>(chosenSignal?.direction || 'CALL');
  const [slStr, setSlStr] = useState<string>('');
  const [tp1Str, setTp1Str] = useState<string>('');
  const [tp2Str, setTp2Str] = useState<string>('');
  const [useTp2, setUseTp2] = useState<boolean>(false); // Default OFF (1-Target Mode)

  const [riskMode, setRiskMode] = useState<DemoRiskMode>('pct');
  const [riskPct, setRiskPct] = useState<number>(1.0);
  const [riskInrDirectStr, setRiskInrDirectStr] = useState<string>('1000');

  const [placing, setPlacing] = useState(false);

  // Capital Reset / Edit modal-like inline panel
  const [showCapitalPanel, setShowCapitalPanel] = useState(false);
  const [capitalDraftStr, setCapitalDraftStr] = useState<string>(String(wallet.startingCapitalInr));
  const [clearHistoryOnReset, setClearHistoryOnReset] = useState(true);
  const [resetting, setResetting] = useState(false);

  // USD/INR local draft input
  const [fxDraftStr, setFxDraftStr] = useState<string>(usdInrRate.toFixed(2));

  // Position inline edit state
  const [editingPosId, setEditingPosId] = useState<string | null>(null);
  const [editSlStr, setEditSlStr] = useState('');
  const [editTp1Str, setEditTp1Str] = useState('');
  const [editTp2Str, setEditTp2Str] = useState('');

  useEffect(() => {
    setFxDraftStr(usdInrRate.toFixed(2));
  }, [usdInrRate]);

  useEffect(() => {
    setCapitalDraftStr(String(wallet.startingCapitalInr));
  }, [wallet.startingCapitalInr]);

  // Whenever user clicks "Trade in Demo (₹)" from Chart, switch straight to signal mode & prefill
  useEffect(() => {
    if (prefillSignal) {
      setOrderMode('signal');
      setSelectedSignalId(prefillSignal.id);
    }
  }, [prefillSignal]);

  // Populate SL / TP1 / TP2 whenever order mode or chosen signal changes
  useEffect(() => {
    if (orderMode === 'signal' && chosenSignal) {
      setDirection(chosenSignal.direction);
      const isLong = chosenSignal.direction === 'CALL';
      // Keep original signal SL/TP1/TP2 when valid relative to livePrice; otherwise anchor distances to livePrice
      const sigSlValid = isLong
        ? chosenSignal.stopLoss < livePrice
        : chosenSignal.stopLoss > livePrice;
      const sigTp1Valid = isLong
        ? chosenSignal.tp1Price > livePrice
        : chosenSignal.tp1Price < livePrice;

      if (sigSlValid && sigTp1Valid) {
        setSlStr(chosenSignal.stopLoss.toFixed(2));
        setTp1Str(chosenSignal.tp1Price.toFixed(2));
        setTp2Str(chosenSignal.tp2Price.toFixed(2));
      } else {
        const riskDist = Math.max(6, chosenSignal.riskDollars || 10);
        const sign = isLong ? 1 : -1;
        setSlStr(round2(livePrice - sign * riskDist).toFixed(2));
        setTp1Str(round2(livePrice + sign * riskDist * 1.25).toFixed(2));
        setTp2Str(round2(livePrice + sign * riskDist * 2.25).toFixed(2));
      }
    } else if (orderMode === 'manual' && livePrice > 0) {
      const sign = direction === 'CALL' ? 1 : -1;
      const defaultDist = 10;
      setSlStr(round2(livePrice - sign * defaultDist).toFixed(2));
      setTp1Str(round2(livePrice + sign * defaultDist * 1.25).toFixed(2));
      setTp2Str(round2(livePrice + sign * defaultDist * 2.25).toFixed(2));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderMode, chosenSignal?.id]);

  const handleManualDirectionChange = (nextDir: TradeDirection) => {
    setDirection(nextDir);
    if (livePrice > 0) {
      const sign = nextDir === 'CALL' ? 1 : -1;
      const dist = Math.max(4, Math.abs(livePrice - (Number(slStr) || livePrice - 10)));
      const clampedDist = Math.min(35, dist);
      setSlStr(round2(livePrice - sign * clampedDist).toFixed(2));
      setTp1Str(round2(livePrice + sign * clampedDist * 1.25).toFixed(2));
      setTp2Str(round2(livePrice + sign * clampedDist * 2.25).toFixed(2));
    }
  };

  const summary = useMemo(
    () => computeWalletSummary(wallet, positions, history, livePrice),
    [wallet, positions, history, livePrice]
  );

  const slNum = Number(slStr);
  const tp1Num = Number(tp1Str);
  const tp2Num = Number(tp2Str);
  const riskInrDirectNum = Math.max(100, Number(riskInrDirectStr) || 1000);

  const preview = useMemo(
    () =>
      calculateDemoOrderPreview({
        direction,
        entryPrice: livePrice,
        stopLoss: slNum,
        tp1Price: tp1Num,
        tp2Price: useTp2 ? tp2Num : tp1Num,
        bePlusPrice:
          orderMode === 'signal' && chosenSignal
            ? chosenSignal.bePlusPrice
            : computeDefaultBePlusPrice(direction, livePrice, slNum, tp1Num),
        useTp2,
        riskMode,
        riskPct,
        riskInrDirect: riskInrDirectNum,
        availableBalanceInr: summary.availableBalanceInr,
        usdInrRate,
      }),
    [
      direction,
      livePrice,
      slNum,
      tp1Num,
      tp2Num,
      useTp2,
      orderMode,
      chosenSignal,
      riskMode,
      riskPct,
      riskInrDirectNum,
      summary.availableBalanceInr,
      usdInrRate,
    ]
  );

  const handlePlaceDemoOrder = async () => {
    if (!preview.isValid || placing) return;
    setPlacing(true);
    try {
      const id = `dp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const engine: DemoEngineLabel =
        orderMode === 'signal' && chosenSignal ? chosenSignal.engine : 'Manual Market';
      const session: SessionName =
        orderMode === 'signal' && chosenSignal ? chosenSignal.session : activeSession;
      const pos = buildDemoPositionFromOrder({
        id,
        ownerId,
        signalId: orderMode === 'signal' && chosenSignal ? chosenSignal.id : undefined,
        direction,
        engine,
        session,
        entryPrice: livePrice,
        stopLoss: slNum,
        tp1Price: tp1Num,
        tp2Price: useTp2 ? tp2Num : tp1Num,
        useTp2,
        preview,
        usdInrRate,
      });
      await onPlaceOrder(pos);
    } finally {
      setPlacing(false);
    }
  };

  const handleCommitFxRate = () => {
    const parsed = Number(fxDraftStr);
    if (Number.isFinite(parsed) && parsed >= 50 && parsed <= 200) {
      onChangeUsdInrRate(round2(parsed));
    } else {
      setFxDraftStr(usdInrRate.toFixed(2));
    }
  };

  const handleApplyCapitalReset = async () => {
    const parsed = Number(capitalDraftStr);
    if (!Number.isFinite(parsed) || parsed < 1000) return;
    setResetting(true);
    try {
      await onResetWallet(round2(parsed), clearHistoryOnReset);
      setShowCapitalPanel(false);
    } finally {
      setResetting(false);
    }
  };

  const startEditPosition = (pos: DemoPosition) => {
    setEditingPosId(pos.id);
    setEditSlStr(pos.stopLoss.toFixed(2));
    setEditTp1Str(pos.tp1Price.toFixed(2));
    setEditTp2Str(pos.tp2Price.toFixed(2));
  };

  const saveEditPosition = async (pos: DemoPosition) => {
    const nextSl = Number(editSlStr);
    const nextTp1 = Number(editTp1Str);
    const nextTp2 = Number(editTp2Str);
    if (!Number.isFinite(nextSl) || !Number.isFinite(nextTp1) || nextSl <= 0 || nextTp1 <= 0) {
      return;
    }
    await onModifyPosition(pos.id, {
      stopLoss: round2(nextSl),
      tp1Price: round2(nextTp1),
      tp2Price: pos.useTp2 && Number.isFinite(nextTp2) && nextTp2 > 0 ? round2(nextTp2) : nextTp1,
    });
    setEditingPosId(null);
  };

  const recentSignalsDropdown = [...signals].reverse().slice(0, 6);
  const isBuy = direction === 'CALL';

  return (
    <div className="p-3 sm:p-5 max-w-[1600px] mx-auto space-y-5">
      {/* 1. INR Virtual Account Header & 5 KPI Cards */}
      <section
        aria-label="INR Virtual Paper Account"
        data-testid="demo-wallet-header"
        className="glass-card-violet rounded-2xl p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Wallet className="w-5 h-5 text-amber-400 shrink-0" />
              <h1 className="text-base sm:text-lg font-bold text-slate-100">
                INR Live Paper Trading Wallet (Demo ₹)
              </h1>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              100% live XAU/USD pricing · Auto-executes SL, TP1, BE+ lock &amp; optional TP2 runner in Indian Rupees
            </p>
          </div>

          {/* Right Controls: Live Spot Quote + USD/INR Rate + Reset Capital */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-2 rounded-lg bg-[#060711] border border-indigo-300/14 px-3 py-1.5">
              <div className="text-xs font-mono tabular-nums">
                <span className="text-slate-500 mr-1.5">LIVE XAU</span>
                <span data-testid="demo-live-spot" className="text-amber-400 font-bold">
                  ${formatPrice(livePrice)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onRefreshQuote()}
                disabled={quoteLoading}
                title={
                  quoteUpdatedAt
                    ? `Updated ${formatIsoTimeIst(quoteUpdatedAt)} · Auto-polls every 20s`
                    : 'Refresh live XAU/USD price'
                }
                aria-label="Refresh live XAU/USD spot price"
                className="p-1 rounded text-slate-400 hover:text-amber-300 transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${quoteLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>

            <div className="flex items-center gap-1.5 rounded-lg bg-[#060711] border border-indigo-300/14 px-2.5 py-1.5">
              <label htmlFor="demo-usd-inr" className="text-[11px] font-medium text-slate-400 whitespace-nowrap">
                USD/INR ₹
              </label>
              <input
                id="demo-usd-inr"
                data-testid="demo-usd-inr-input"
                type="number"
                step={0.1}
                min={50}
                max={200}
                value={fxDraftStr}
                onChange={(e) => setFxDraftStr(e.target.value)}
                onBlur={handleCommitFxRate}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCommitFxRate();
                }}
                className="w-16 bg-transparent text-xs font-mono font-semibold tabular-nums text-amber-300 focus:outline-none text-right"
              />
            </div>

            <button
              type="button"
              data-testid="open-reset-capital-btn"
              onClick={() => setShowCapitalPanel((v) => !v)}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#060711] border border-amber-500/40 text-amber-300 hover:bg-amber-500/15 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset / Edit Capital (₹)</span>
            </button>
          </div>
        </div>

        {/* Expandable Reset / Edit Capital Panel */}
        {showCapitalPanel && (
          <div
            data-testid="reset-capital-panel"
            className="rounded-xl bg-[#060711] border border-amber-500/35 p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-amber-300">
                Set Virtual INR Starting Capital
              </div>
              <button
                type="button"
                onClick={() => setShowCapitalPanel(false)}
                aria-label="Close capital panel"
                className="text-slate-400 hover:text-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {CAPITAL_PRESETS_INR.map((presetAmt) => (
                <button
                  key={presetAmt}
                  type="button"
                  onClick={() => setCapitalDraftStr(String(presetAmt))}
                  className={`px-3 py-1.5 rounded-lg text-xs font-mono font-semibold border transition-colors cursor-pointer ${
                    Number(capitalDraftStr) === presetAmt
                      ? 'bg-amber-500 text-slate-950 border-amber-400'
                      : 'bg-[#0F172A] border-indigo-300/14 text-slate-300 hover:border-amber-500/45'
                  }`}
                >
                  {formatInr(presetAmt)}
                </button>
              ))}

              <div className="flex items-center gap-1.5 ml-auto">
                <label htmlFor="custom-capital-inr" className="text-xs text-slate-400">
                  Custom ₹
                </label>
                <input
                  id="custom-capital-inr"
                  type="number"
                  min={1000}
                  step={10000}
                  value={capitalDraftStr}
                  onChange={(e) => setCapitalDraftStr(e.target.value)}
                  className="w-32 rounded-lg bg-[#0F172A] border border-indigo-300/14 px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-100 focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={clearHistoryOnReset}
                  onChange={(e) => setClearHistoryOnReset(e.target.checked)}
                  className="accent-amber-500"
                />
                <span>Also clear closed demo trade history</span>
              </label>

              <button
                type="button"
                data-testid="confirm-reset-capital-btn"
                disabled={resetting}
                onClick={handleApplyCapitalReset}
                className="min-h-[38px] px-4 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
              >
                {resetting ? 'Resetting...' : `Reset Wallet to ${formatInr(Number(capitalDraftStr) || 100000)}`}
              </button>
            </div>
          </div>
        )}

        {/* 5 Live INR KPI Summary Cards */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 font-mono tabular-nums">
          <div className="rounded-lg bg-[#060711] border border-indigo-300/14 p-3">
            <div className="text-[11px] font-sans text-slate-400">Available Balance</div>
            <div data-testid="demo-available-balance" className="text-base sm:text-lg font-bold text-slate-100 mt-1">
              {formatInr(summary.availableBalanceInr)}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              Start {formatInr(summary.startingCapitalInr)}
            </div>
          </div>

          <div className="rounded-lg bg-[#060711] border border-indigo-300/14 p-3">
            <div className="text-[11px] font-sans text-slate-400">Margin Used (20:1)</div>
            <div data-testid="demo-margin-used" className="text-base sm:text-lg font-bold text-amber-300 mt-1">
              {formatInr(summary.marginUsedInr)}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              {positions.length} open {positions.length === 1 ? 'position' : 'positions'}
            </div>
          </div>

          <div className="rounded-lg bg-[#060711] border border-indigo-300/14 p-3">
            <div className="text-[11px] font-sans text-slate-400">Live Floating P&amp;L</div>
            <div
              data-testid="demo-floating-pnl"
              className={`text-base sm:text-lg font-bold mt-1 ${
                summary.floatingPnlInr > 0
                  ? 'text-emerald-400'
                  : summary.floatingPnlInr < 0
                    ? 'text-red-400'
                    : 'text-slate-200'
              }`}
            >
              {formatInr(summary.floatingPnlInr, true)}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              {summary.floatingPnlPct >= 0 ? '+' : ''}
              {summary.floatingPnlPct.toFixed(2)}% of cash
            </div>
          </div>

          <div className="rounded-lg bg-[#060711] border border-indigo-300/14 p-3">
            <div className="text-[11px] font-sans text-slate-400">Today&apos;s Realized P&amp;L</div>
            <div
              data-testid="demo-today-pnl"
              className={`text-base sm:text-lg font-bold mt-1 ${
                summary.todayRealizedPnlInr > 0
                  ? 'text-emerald-400'
                  : summary.todayRealizedPnlInr < 0
                    ? 'text-red-400'
                    : 'text-slate-200'
              }`}
            >
              {formatInr(summary.todayRealizedPnlInr, true)}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">IST session closed</div>
          </div>

          <div className="col-span-2 md:col-span-1 rounded-lg bg-[#060711] border border-indigo-300/14 p-3">
            <div className="text-[11px] font-sans text-slate-400">Overall Win Rate</div>
            <div
              data-testid="demo-win-rate"
              className={`text-base sm:text-lg font-bold mt-1 ${
                summary.totalClosed === 0
                  ? 'text-slate-200'
                  : summary.winRatePct >= 55
                    ? 'text-emerald-400'
                    : 'text-amber-300'
              }`}
            >
              {summary.totalClosed > 0 ? `${summary.winRatePct.toFixed(1)}%` : '—'}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              {summary.wins}W / {summary.losses}L ({summary.totalClosed} closed)
            </div>
          </div>
        </div>
      </section>

      {/* 2. Main Split: Order Execution Ticket (Left 5 cols) + Live Open Positions Monitor (Right 7 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left: 1-Click Signal Order Ticket & Manual Market Order */}
        <section
          aria-label="Demo order ticket"
          data-testid="demo-order-ticket"
          className="xl:col-span-5 glass-card rounded-2xl p-4 space-y-4"
        >
          {/* Mode Toggle: Active Chart Signal vs Manual Market Order */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              className="grid grid-cols-2 rounded-lg bg-[#060711] p-0.5 border border-indigo-300/14 w-full sm:w-auto"
              role="group"
              aria-label="Demo order mode"
            >
              <button
                type="button"
                data-testid="mode-active-signal-btn"
                onClick={() => setOrderMode('signal')}
                className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  orderMode === 'signal'
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                Take Active Signal
              </button>
              <button
                type="button"
                data-testid="mode-manual-order-btn"
                onClick={() => setOrderMode('manual')}
                className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  orderMode === 'manual'
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                Manual Market Order
              </button>
            </div>
          </div>

          {/* Signal Context Card OR Manual BUY/SELL Selector */}
          {orderMode === 'signal' ? (
            chosenSignal ? (
              <div
                data-testid="active-signal-summary"
                className={`rounded-lg border p-3 space-y-2 ${
                  chosenSignal.direction === 'CALL'
                    ? 'bg-[#081C18] border-emerald-500/40'
                    : 'bg-[#1D0C12] border-red-500/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {chosenSignal.direction === 'CALL' ? (
                      <ArrowUpRight className="w-4 h-4 text-emerald-400" />
                    ) : (
                      <ArrowDownRight className="w-4 h-4 text-red-400" />
                    )}
                    <span
                      className={`text-xs font-bold tracking-wide ${
                        chosenSignal.direction === 'CALL' ? 'text-emerald-300' : 'text-red-300'
                      }`}
                    >
                      {chosenSignal.direction === 'CALL' ? 'BUY (CALL)' : 'SELL (PUT)'} SIGNAL
                    </span>
                  </div>
                  <span className="text-[11px] font-mono text-slate-300">
                    {chosenSignal.session}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300">
                  <span>{chosenSignal.engine}</span>
                  <span className="font-mono tabular-nums text-slate-400">
                    {formatBarDateTimeIST(chosenSignal.entryBarTime)}
                  </span>
                </div>

                {recentSignalsDropdown.length > 1 && (
                  <div className="pt-1">
                    <select
                      aria-label="Choose recent live chart signal"
                      value={chosenSignal.id}
                      onChange={(e) => setSelectedSignalId(e.target.value)}
                      className="w-full rounded-md bg-[#060711] border border-indigo-300/14 px-2.5 py-1.5 text-[11px] font-mono text-slate-200 focus:outline-none focus:border-amber-500 cursor-pointer"
                    >
                      {recentSignalsDropdown.map((sig) => (
                        <option key={sig.id} value={sig.id} className="bg-[#060711]">
                          {sig.direction === 'CALL' ? 'BUY' : 'SELL'} @ ${sig.entryPrice.toFixed(2)} ·{' '}
                          {sig.session} · {formatBarDateTimeIST(sig.entryBarTime)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-lg bg-[#060711] border border-indigo-300/14 p-3 text-xs text-slate-400">
                No confirmed chart signals in the loaded window yet. Switch to{' '}
                <button
                  type="button"
                  onClick={() => setOrderMode('manual')}
                  className="text-amber-300 underline cursor-pointer"
                >
                  Manual Market Order
                </button>{' '}
                to place a live paper trade.
              </div>
            )
          ) : (
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Manual order side">
              <button
                type="button"
                data-testid="manual-buy-btn"
                onClick={() => handleManualDirectionChange('CALL')}
                className={`min-h-[42px] rounded-lg border text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  isBuy
                    ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-300'
                    : 'bg-[#060711] border-indigo-300/14 text-slate-400 hover:text-slate-200'
                }`}
              >
                <ArrowUpRight className="w-4 h-4" />
                <span>BUY (LONG)</span>
              </button>
              <button
                type="button"
                data-testid="manual-sell-btn"
                onClick={() => handleManualDirectionChange('PUT')}
                className={`min-h-[42px] rounded-lg border text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  !isBuy
                    ? 'bg-red-500/20 border-red-500/60 text-red-300'
                    : 'bg-[#060711] border-indigo-300/14 text-slate-400 hover:text-slate-200'
                }`}
              >
                <ArrowDownRight className="w-4 h-4" />
                <span>SELL (SHORT)</span>
              </button>
            </div>
          )}

          {/* Price Levels: Live Entry + Auto SL + Auto Target 1 */}
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <span className="block text-[11px] text-slate-400 mb-1">Entry (Live $)</span>
              <div className="rounded-lg bg-[#060711] border border-indigo-300/14 px-2.5 py-2 text-xs font-mono font-bold tabular-nums text-blue-300">
                ${formatPrice(livePrice)}
              </div>
            </div>
            <div>
              <label htmlFor="demo-sl-input" className="block text-[11px] text-slate-400 mb-1">
                Auto SL ($)
              </label>
              <input
                id="demo-sl-input"
                data-testid="demo-sl-input"
                type="number"
                step={0.1}
                value={slStr}
                onChange={(e) => setSlStr(e.target.value)}
                className="w-full rounded-lg bg-[#060711] border border-indigo-300/14 px-2.5 py-2 text-xs font-mono tabular-nums text-red-300 focus:outline-none focus:border-red-500"
              />
            </div>
            <div>
              <label htmlFor="demo-tp1-input" className="block text-[11px] text-slate-400 mb-1">
                Target 1 (1.25R)
              </label>
              <input
                id="demo-tp1-input"
                data-testid="demo-tp1-input"
                type="number"
                step={0.1}
                value={tp1Str}
                onChange={(e) => setTp1Str(e.target.value)}
                className="w-full rounded-lg bg-[#060711] border border-indigo-300/14 px-2.5 py-2 text-xs font-mono tabular-nums text-cyan-300 focus:outline-none focus:border-cyan-500"
              />
            </div>
          </div>

          {/* Optional Target 2 (TP2 — 2.25R) Toggle Switch (Default OFF) */}
          <div className="rounded-lg bg-[#060711] border border-indigo-300/14 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-slate-100">
                  Optional Target 2 (TP2 · 2.25R)
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  {useTp2
                    ? '2-Stage v8.0 Mode: 60% books at TP1, SL moves to BE+, 40% runs to TP2.'
                    : '1-Target Mode: 100% closes automatically at TP1 (or SL).'}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={useTp2}
                data-testid="toggle-tp2-switch"
                onClick={() => setUseTp2((v) => !v)}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                  useTp2
                    ? 'bg-emerald-500 border-emerald-400'
                    : 'bg-slate-800 border-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    useTp2 ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {useTp2 && (
              <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-indigo-300/14">
                <div>
                  <label htmlFor="demo-tp2-input" className="block text-[11px] text-slate-400 mb-1">
                    Target 2 Price ($)
                  </label>
                  <input
                    id="demo-tp2-input"
                    data-testid="demo-tp2-input"
                    type="number"
                    step={0.1}
                    value={tp2Str}
                    onChange={(e) => setTp2Str(e.target.value)}
                    className="w-full rounded-lg bg-[#0F172A] border border-emerald-500/40 px-2.5 py-1.5 text-xs font-mono tabular-nums text-emerald-300 focus:outline-none focus:border-emerald-400"
                  />
                </div>
                <div>
                  <span className="block text-[11px] text-slate-400 mb-1">Auto BE+ Lock ($)</span>
                  <div className="rounded-lg bg-[#0F172A] border border-indigo-300/14 px-2.5 py-1.5 text-xs font-mono tabular-nums text-amber-300">
                    ${formatPrice(preview.bePlusPrice)}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Risk & Lot Sizing in INR (% or Direct ₹) */}
          <div className="rounded-lg bg-[#060711] border border-indigo-300/14 p-3 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                <Sliders className="w-3.5 h-3.5 text-amber-400" />
                Risk &amp; Lot Sizing (INR)
              </span>
              <div
                className="inline-flex rounded-md bg-[#0F172A] p-0.5 border border-indigo-300/14"
                role="group"
                aria-label="Risk sizing mode"
              >
                <button
                  type="button"
                  onClick={() => setRiskMode('pct')}
                  className={`px-2 py-0.5 text-[11px] font-mono rounded cursor-pointer ${
                    riskMode === 'pct' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400'
                  }`}
                >
                  Risk %
                </button>
                <button
                  type="button"
                  data-testid="risk-mode-inr-btn"
                  onClick={() => setRiskMode('inr')}
                  className={`px-2 py-0.5 text-[11px] font-mono rounded cursor-pointer ${
                    riskMode === 'inr' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400'
                  }`}
                >
                  Direct ₹
                </button>
              </div>
            </div>

            {riskMode === 'pct' ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-mono">
                  <span className="text-slate-400">Risk % of Available</span>
                  <span className="text-amber-300 font-bold">{riskPct.toFixed(1)}%</span>
                </div>
                <input
                  type="range"
                  aria-label="Risk percentage slider"
                  min={0.5}
                  max={3.0}
                  step={0.1}
                  value={riskPct}
                  onChange={(e) => setRiskPct(Number(e.target.value))}
                  className="w-full accent-amber-500 cursor-pointer"
                />
                <div className="flex items-center justify-between gap-1">
                  {[0.5, 1.0, 2.0, 3.0].map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setRiskPct(v)}
                      className={`px-2 py-0.5 rounded text-[11px] font-mono cursor-pointer ${
                        Math.abs(riskPct - v) < 0.01
                          ? 'bg-amber-500/20 text-amber-300 font-semibold'
                          : 'text-slate-500 hover:text-slate-200'
                      }`}
                    >
                      {v.toFixed(1)}%
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {INR_RISK_PRESETS.map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setRiskInrDirectStr(String(amt))}
                      className={`px-2.5 py-1 rounded-md text-xs font-mono border cursor-pointer ${
                        Number(riskInrDirectStr) === amt
                          ? 'bg-amber-500/20 border-amber-500/50 text-amber-300 font-bold'
                          : 'bg-[#0F172A] border-indigo-300/14 text-slate-300'
                      }`}
                    >
                      {formatInr(amt)}
                    </button>
                  ))}
                  <input
                    type="number"
                    aria-label="Custom Rupee risk amount"
                    min={100}
                    step={250}
                    value={riskInrDirectStr}
                    onChange={(e) => setRiskInrDirectStr(e.target.value)}
                    className="w-24 ml-auto rounded-md bg-[#0F172A] border border-indigo-300/14 px-2 py-1 text-xs font-mono tabular-nums text-amber-300 focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>
            )}

            {/* Instant INR Risk & Payout Preview */}
            {preview.isValid ? (
              <div
                data-testid="demo-order-preview"
                className="pt-2.5 border-t border-indigo-300/14 space-y-1.5 text-xs font-mono tabular-nums"
              >
                <div className="flex items-center justify-between text-slate-300">
                  <span className="font-sans text-slate-400">Auto Size · Margin</span>
                  <span>
                    {preview.qtyOz.toFixed(2)} oz ({preview.mt5Lots.toFixed(3)} lot) ·{' '}
                    <strong className="text-amber-300">{formatInr(preview.marginRequiredInr)}</strong>
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="font-sans text-slate-400">
                    Potential Loss (SL -${preview.slDistanceUsd.toFixed(2)})
                  </span>
                  <span data-testid="preview-loss-inr" className="text-red-400 font-bold">
                    -{formatInr(preview.potentialLossInr)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="font-sans text-slate-400">
                    Potential Profit at TP1 ({useTp2 ? '60%' : '100%'} · {preview.tp1RMultiple.toFixed(2)}R)
                  </span>
                  <span data-testid="preview-tp1-inr" className="text-cyan-300 font-bold">
                    {formatInr(preview.potentialProfitTp1Inr, true)}
                  </span>
                </div>
                {useTp2 && (
                  <div className="flex items-center justify-between">
                    <span className="font-sans text-slate-400">
                      Total Profit at TP1 + TP2 ({preview.tp2RMultiple.toFixed(2)}R)
                    </span>
                    <span data-testid="preview-total-inr" className="text-emerald-400 font-bold">
                      {formatInr(preview.potentialProfitTotalInr, true)}
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-md bg-red-500/10 border border-red-500/35 px-2.5 py-2 text-xs text-red-300">
                {preview.validationError}
              </div>
            )}
          </div>

          {/* Primary Place Order Button */}
          <button
            type="button"
            data-testid="place-demo-order-btn"
            disabled={!preview.isValid || placing}
            onClick={handlePlaceDemoOrder}
            className={`w-full min-h-[46px] rounded-xl text-sm font-bold tracking-wide transition-colors cursor-pointer disabled:opacity-45 ${
              isBuy
                ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                : 'bg-red-500 hover:bg-red-400 text-white'
            }`}
          >
            {placing
              ? 'Placing Demo Trade...'
              : isBuy
                ? 'Place BUY Demo Trade (₹)'
                : 'Place SELL Demo Trade (₹)'}
          </button>
        </section>

        {/* Right: Live Open Positions Monitor + Demo History */}
        <div className="xl:col-span-7 space-y-5">
          {/* Open Positions Card */}
          <section
            aria-label="Open Demo Positions"
            data-testid="open-demo-positions"
            className="glass-card rounded-2xl overflow-hidden"
          >
            <div className="px-4 py-3.5 border-b border-indigo-300/14 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  Live Position Monitor ({positions.length} Open)
                </h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Auto-evaluates SL, TP1, BE+ stop lock &amp; TP2 against live XAU/USD every 20s
                </p>
              </div>
              <span className="text-[11px] font-mono text-emerald-400">INR Auto-Exec ON</span>
            </div>

            {positions.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400 space-y-1">
                <p className="font-medium text-slate-300">No open demo positions right now.</p>
                <p>
                  Take the latest live chart signal on the left or place a manual BUY/SELL order in ₹.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-indigo-300/12">
                {positions.map((pos) => {
                  const floatingInr = computePositionFloatingPnlInr(pos, livePrice);
                  const totalEstInr = round2(pos.partialRealizedPnlInr + floatingInr);
                  const isPosLong = pos.direction === 'CALL';
                  const isEditing = editingPosId === pos.id;

                  return (
                    <div
                      key={pos.id}
                      data-testid={`open-position-${pos.id}`}
                      className="p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`px-2 py-0.5 rounded text-[11px] font-mono font-bold ${
                                isPosLong
                                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                  : 'bg-red-500/20 text-red-300 border border-red-500/40'
                              }`}
                            >
                              {isPosLong ? 'BUY (CALL)' : 'SELL (PUT)'}
                            </span>
                            <span className="text-xs font-mono text-slate-200 font-semibold">
                              {pos.remainingQtyOz.toFixed(2)} oz
                              {pos.tp1Hit ? ` / ${pos.initialQtyOz.toFixed(2)} oz` : ''}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold ${
                                pos.status === 'TP1_BE_ACTIVE'
                                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                                  : 'bg-slate-800 text-slate-300 border border-slate-700'
                              }`}
                            >
                              {pos.status === 'TP1_BE_ACTIVE' ? 'TP1 HIT · BE+ ACTIVE' : 'OPEN'}
                            </span>
                            <span className="text-[11px] text-slate-400">
                              {pos.engine} · {pos.session}
                            </span>
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-slate-400">
                            Entry ${formatPrice(pos.entryPrice)} → Live ${formatPrice(livePrice)} · Margin{' '}
                            {formatInr(pos.marginUsedInr)}
                          </div>
                        </div>

                        <div className="text-right font-mono tabular-nums">
                          <div
                            className={`text-base font-bold ${
                              floatingInr > 0
                                ? 'text-emerald-400'
                                : floatingInr < 0
                                  ? 'text-red-400'
                                  : 'text-slate-200'
                            }`}
                          >
                            {formatInr(floatingInr, true)}
                          </div>
                          {pos.partialRealizedPnlInr !== 0 && (
                            <div className="text-[10px] text-cyan-300">
                              TP1 Booked: {formatInr(pos.partialRealizedPnlInr, true)} · Total{' '}
                              {formatInr(totalEstInr, true)}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Price Rail Summary or Inline SL/TP Editor */}
                      {isEditing ? (
                        <div className="rounded-lg bg-[#060711] border border-amber-500/40 p-3 space-y-2.5">
                          <div className="grid grid-cols-3 gap-2">
                            <div>
                              <label className="block text-[10px] text-slate-400 mb-1">SL ($)</label>
                              <input
                                type="number"
                                step={0.1}
                                value={editSlStr}
                                onChange={(e) => setEditSlStr(e.target.value)}
                                className="w-full rounded bg-[#0F172A] border border-indigo-300/14 px-2 py-1 text-xs font-mono text-red-300"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-slate-400 mb-1">TP1 ($)</label>
                              <input
                                type="number"
                                step={0.1}
                                value={editTp1Str}
                                onChange={(e) => setEditTp1Str(e.target.value)}
                                className="w-full rounded bg-[#0F172A] border border-indigo-300/14 px-2 py-1 text-xs font-mono text-cyan-300"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-slate-400 mb-1">
                                {pos.useTp2 ? 'TP2 ($)' : 'TP2 (OFF)'}
                              </label>
                              <input
                                type="number"
                                step={0.1}
                                disabled={!pos.useTp2}
                                value={editTp2Str}
                                onChange={(e) => setEditTp2Str(e.target.value)}
                                className="w-full rounded bg-[#0F172A] border border-indigo-300/14 px-2 py-1 text-xs font-mono text-emerald-300 disabled:opacity-40"
                              />
                            </div>
                          </div>
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingPosId(null)}
                              className="px-2.5 py-1 rounded text-xs text-slate-400 hover:text-slate-100 cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => saveEditPosition(pos)}
                              className="inline-flex items-center gap-1 px-3 py-1 rounded bg-amber-500 text-slate-950 text-xs font-bold cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Save Levels
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 text-[11px] font-mono tabular-nums rounded-lg bg-[#060711] border border-indigo-300/14 px-3 py-2">
                          <div>
                            <span className="text-slate-500 block text-[10px]">
                              {pos.tp1Hit ? 'BE+ Stop' : 'Stop Loss'}
                            </span>
                            <span className={pos.tp1Hit ? 'text-amber-300 font-semibold' : 'text-red-300 font-semibold'}>
                              ${formatPrice(pos.stopLoss)}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500 block text-[10px]">
                              TP1 {pos.useTp2 ? '(60%)' : '(100%)'}
                            </span>
                            <span className="text-cyan-300 font-semibold">
                              ${formatPrice(pos.tp1Price)}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500 block text-[10px]">Target 2</span>
                            <span className="text-emerald-300 font-semibold">
                              {pos.useTp2 ? `$${formatPrice(pos.tp2Price)}` : 'OFF'}
                            </span>
                          </div>
                          <div className="hidden sm:block text-right">
                            <span className="text-slate-500 block text-[10px]">Max Risk</span>
                            <span className="text-slate-200">{formatInr(pos.riskInr)}</span>
                          </div>
                        </div>
                      )}

                      {/* Action Buttons: Modify SL/TP | Move SL to BE+ | Close Now (₹) */}
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => startEditPosition(pos)}
                          className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#060711] border border-indigo-300/14 text-xs font-medium text-slate-200 hover:border-amber-500/45 hover:text-amber-300 transition-colors cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Modify SL/TP</span>
                        </button>

                        <button
                          type="button"
                          data-testid={`move-be-btn-${pos.id}`}
                          onClick={() => onMoveSlToBePlus(pos)}
                          className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#060711] border border-cyan-500/35 text-xs font-medium text-cyan-300 hover:bg-cyan-500/15 transition-colors cursor-pointer"
                        >
                          <Shield className="w-3.5 h-3.5" />
                          <span>Move SL to BE+ (${formatPrice(pos.bePlusPrice)})</span>
                        </button>

                        <button
                          type="button"
                          data-testid={`close-now-btn-${pos.id}`}
                          onClick={() => onClosePositionNow(pos)}
                          className="min-h-[36px] ml-auto inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition-colors cursor-pointer"
                        >
                          <span>Close Now ({formatInr(floatingInr, true)})</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Closed Demo Trades History (INR) */}
          <section
            aria-label="Closed Demo Trade History"
            data-testid="demo-history-table"
            className="glass-card rounded-2xl overflow-hidden"
          >
            <div className="px-4 py-3.5 border-b border-indigo-300/14 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  Demo ₹ Trade History ({history.length})
                </h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Every auto-closed and manual INR paper trade · Included in Daily Telegram Summary
                </p>
              </div>
            </div>

            {history.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">
                Closed demo trades will appear here with realized INR P&amp;L and exit details.
              </div>
            ) : (
              <div className="divide-y divide-indigo-300/12 max-h-[380px] overflow-y-auto">
                {history.map((tr) => {
                  const win = tr.realizedPnlInr >= 0;
                  return (
                    <div
                      key={tr.id}
                      className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs hover:bg-slate-800/25 transition-colors"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 font-mono">
                          <span
                            className={`font-bold ${
                              tr.direction === 'CALL' ? 'text-emerald-400' : 'text-red-400'
                            }`}
                          >
                            {tr.direction === 'CALL' ? 'BUY' : 'SELL'}
                          </span>
                          <span className="text-slate-200 tabular-nums">
                            ${formatPrice(tr.entryPrice)} → ${formatPrice(tr.exitPrice)}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] text-slate-300">
                            {tr.exitReason}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {tr.engine} · {tr.qtyOz.toFixed(2)} oz · {formatIsoTimeIst(tr.closedAt)}
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <div className="text-right font-mono tabular-nums">
                          <div className={`font-bold ${win ? 'text-emerald-400' : 'text-red-400'}`}>
                            {formatInr(tr.realizedPnlInr, true)}
                          </div>
                          <div className="text-[10px] text-slate-400">{formatR(tr.realizedR)}</div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
