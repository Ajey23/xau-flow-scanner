import React, {useEffect, useMemo, useState} from 'react';
import {Calculator, Check, Copy, RefreshCw} from 'lucide-react';
import type {SignalCard, StrategyConfig, TradeDirection} from '../../shared/types';
import {
  calculatePositionSizing,
  formatWhatsAppTradePlan,
  type AccountCurrency,
} from '../utils/auditAnalytics';
import {formatInr, formatPrice, formatUsd} from '../utils/formatters';

interface LiveRiskCalculatorProps {
  config: StrategyConfig;
  spreadCostPerOz: number;
  spreadTier: 1 | 2 | 3;
  lastPrice: number;
  prefillSignal: SignalCard | null;
  usdInrRate?: number;
  onChangeUsdInrRate?: (nextRate: number) => void;
}

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export const LiveRiskCalculator: React.FC<LiveRiskCalculatorProps> = ({
  config,
  spreadCostPerOz,
  spreadTier,
  lastPrice,
  prefillSignal,
  usdInrRate: syncedUsdInrRate = 92.4,
  onChangeUsdInrRate,
}) => {
  const [currency, setCurrency] = useState<AccountCurrency>('USD');
  const [usdInrRateStr, setUsdInrRateStr] = useState<string>(syncedUsdInrRate.toFixed(2));
  const [accountStr, setAccountStr] = useState<string>('10000');
  const [riskPct, setRiskPct] = useState<number>(1.0);
  const [direction, setDirection] = useState<TradeDirection>(prefillSignal?.direction ?? 'CALL');
  const [entryStr, setEntryStr] = useState<string>(
    prefillSignal ? prefillSignal.entryPrice.toFixed(2) : lastPrice.toFixed(2)
  );
  const [slStr, setSlStr] = useState<string>(
    prefillSignal ? prefillSignal.stopLoss.toFixed(2) : (lastPrice - 12.5).toFixed(2)
  );
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setUsdInrRateStr(syncedUsdInrRate.toFixed(2));
  }, [syncedUsdInrRate]);

  // Auto-prefill whenever the user selects a different signal on the chart
  useEffect(() => {
    if (prefillSignal) {
      setDirection(prefillSignal.direction);
      setEntryStr(prefillSignal.entryPrice.toFixed(2));
      setSlStr(prefillSignal.stopLoss.toFixed(2));
    }
  }, [prefillSignal]);

  const usdInrRate = Math.max(50, Math.min(200, Number(usdInrRateStr) || syncedUsdInrRate));
  const accountNum = Math.max(1, Number(accountStr) || (currency === 'INR' ? 924000 : 10000));
  const entryNum = Math.max(100, Number(entryStr) || lastPrice);
  const slNum = Math.max(50, Number(slStr) || lastPrice - 12.5);

  const handleSwitchCurrency = (next: AccountCurrency) => {
    if (next === currency) return;
    const currentVal = Number(accountStr) || (currency === 'INR' ? 924000 : 10000);
    if (next === 'INR') {
      setAccountStr(String(Math.round(currentVal * usdInrRate)));
    } else {
      setAccountStr(String(Math.round((currentVal / usdInrRate) * 100) / 100));
    }
    setCurrency(next);
  };

  const handleSyncSignal = () => {
    if (!prefillSignal) return;
    setDirection(prefillSignal.direction);
    setEntryStr(prefillSignal.entryPrice.toFixed(2));
    setSlStr(prefillSignal.stopLoss.toFixed(2));
  };

  const calc = useMemo(
    () =>
      calculatePositionSizing({
        accountBalance: accountNum,
        currency,
        usdInrRate,
        riskPct,
        direction,
        entryPrice: entryNum,
        stopLoss: slNum,
        config,
        spreadCostPerOz,
      }),
    [accountNum, currency, usdInrRate, riskPct, direction, entryNum, slNum, config, spreadCostPerOz]
  );

  const tp1PctInt = Math.round(calc.tp1Pct * 100);
  const tp2PctInt = Math.round(calc.tp2Pct * 100);

  const handleCopyPlan = async () => {
    const planText = formatWhatsAppTradePlan({
      direction,
      entryPrice: entryNum,
      stopLoss: slNum,
      riskPct,
      presetShortLabel: config.presetShortLabel,
      tp1R: config.tp1R,
      tp2R: config.tp2R,
      calc,
    });
    const ok = await copyTextSafe(planText);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    }
  };

  return (
    <section
      aria-label="Live trade risk calculator"
      data-testid="live-risk-calculator"
      className="glass-card rounded-2xl overflow-hidden"
    >
      {/* Header Row */}
      <div className="px-4 sm:px-5 py-3.5 border-b border-indigo-300/14 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Calculator className="w-4 h-4 text-amber-400 shrink-0" />
            <h2 className="text-sm sm:text-base font-bold text-slate-100">
              Live Trade Risk &amp; Payout Calculator
            </h2>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Auto-filled from selected chart signal · Dual USD &amp; INR sizing with partial TP1 ({tp1PctInt}%) + BE+ lock
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {prefillSignal && (
            <button
              type="button"
              onClick={handleSyncSignal}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#060711] border border-indigo-300/14 text-slate-300 hover:text-amber-300 hover:border-amber-500/40 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Sync {prefillSignal.direction} @ ${prefillSignal.entryPrice.toFixed(2)}
            </button>
          )}

          <button
            type="button"
            onClick={handleCopyPlan}
            data-testid="copy-trade-plan-btn"
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              copied
                ? 'bg-emerald-500 text-slate-950'
                : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
            }`}
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied Trade Plan' : 'Copy Trade Plan'}
          </button>
        </div>
      </div>

      {/* Body Grid: Left Inputs (5 cols) | Right Instant Sizing & Payouts (7 cols) */}
      <div className="p-4 sm:p-5 grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Inputs Column */}
        <div className="xl:col-span-5 space-y-4">
          {/* Currency Toggle + Account Balance + USD/INR Rate */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-4">
              <span className="block text-[11px] font-medium text-slate-400 mb-1.5">Currency</span>
              <div
                className="grid grid-cols-2 rounded-lg bg-[#060711] p-0.5 border border-indigo-300/14"
                role="group"
                aria-label="Account currency toggle"
              >
                <button
                  type="button"
                  onClick={() => handleSwitchCurrency('USD')}
                  className={`py-1.5 text-xs font-mono font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    currency === 'USD'
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  USD $
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchCurrency('INR')}
                  className={`py-1.5 text-xs font-mono font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    currency === 'INR'
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  INR ₹
                </button>
              </div>
            </div>

            <div className="sm:col-span-5">
              <label htmlFor="calc-balance" className="block text-[11px] font-medium text-slate-400 mb-1.5">
                Account Balance ({currency === 'USD' ? '$' : '₹'})
              </label>
              <input
                id="calc-balance"
                type="number"
                min={100}
                step={currency === 'INR' ? 10000 : 500}
                value={accountStr}
                onChange={(e) => setAccountStr(e.target.value)}
                className="w-full rounded-lg bg-[#060711] border border-indigo-300/14 px-3 py-2 text-xs font-mono tabular-nums text-slate-100 focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="sm:col-span-3">
              <label htmlFor="calc-fx" className="block text-[11px] font-medium text-slate-400 mb-1.5">
                USD/INR
              </label>
              <input
                id="calc-fx"
                type="number"
                min={50}
                max={200}
                step={0.1}
                value={usdInrRateStr}
                onChange={(e) => {
                  setUsdInrRateStr(e.target.value);
                  const parsed = Number(e.target.value);
                  if (onChangeUsdInrRate && Number.isFinite(parsed) && parsed >= 50 && parsed <= 200) {
                    onChangeUsdInrRate(Math.round(parsed * 100) / 100);
                  }
                }}
                className="w-full rounded-lg bg-[#060711] border border-indigo-300/14 px-2.5 py-2 text-xs font-mono tabular-nums text-amber-300 focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          <div className="text-[11px] font-mono tabular-nums text-slate-400 flex items-center justify-between px-0.5">
            <span>
              Equivalent Capital: <strong className="text-slate-200">{formatUsd(calc.accountUsd)}</strong> ·{' '}
              <strong className="text-slate-200">{formatInr(calc.accountInr)}</strong>
            </span>
          </div>

          {/* Risk % Slider (0.5% to 2.0%) */}
          <div className="rounded-lg bg-[#060711] border border-indigo-300/14 p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <label htmlFor="calc-risk-slider" className="text-xs font-medium text-slate-300">
                Risk Per Trade
              </label>
              <span
                data-testid="calc-risk-pct-value"
                className="text-sm font-mono font-bold text-amber-400 tabular-nums"
              >
                {riskPct.toFixed(1)}%
              </span>
            </div>
            <input
              id="calc-risk-slider"
              type="range"
              min={0.5}
              max={2.0}
              step={0.1}
              value={riskPct}
              onChange={(e) => setRiskPct(Number(e.target.value))}
              className="w-full accent-amber-500 cursor-pointer"
            />
            <div className="flex items-center justify-between gap-1">
              {[0.5, 1.0, 1.5, 2.0].map((val) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setRiskPct(val)}
                  className={`px-2 py-0.5 rounded text-[11px] font-mono transition-colors cursor-pointer ${
                    Math.abs(riskPct - val) < 0.01
                      ? 'bg-amber-500/20 text-amber-300 font-semibold'
                      : 'text-slate-500 hover:text-slate-200'
                  }`}
                >
                  {val.toFixed(1)}%
                </button>
              ))}
            </div>
          </div>

          {/* Direction + Entry + Stop Loss */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <span className="block text-[11px] font-medium text-slate-400 mb-1.5">Direction</span>
              <div
                className="grid grid-cols-2 rounded-lg bg-[#060711] p-0.5 border border-indigo-300/14"
                role="group"
                aria-label="Trade direction"
              >
                <button
                  type="button"
                  onClick={() => setDirection('CALL')}
                  className={`py-1.5 text-xs font-mono font-semibold rounded-md transition-colors cursor-pointer ${
                    direction === 'CALL'
                      ? 'bg-emerald-500/25 text-emerald-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  CALL
                </button>
                <button
                  type="button"
                  onClick={() => setDirection('PUT')}
                  className={`py-1.5 text-xs font-mono font-semibold rounded-md transition-colors cursor-pointer ${
                    direction === 'PUT'
                      ? 'bg-red-500/25 text-red-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  PUT
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="calc-entry" className="block text-[11px] font-medium text-slate-400 mb-1.5">
                Entry Price ($/oz)
              </label>
              <input
                id="calc-entry"
                type="number"
                step={0.1}
                value={entryStr}
                onChange={(e) => setEntryStr(e.target.value)}
                className="w-full rounded-lg bg-[#060711] border border-indigo-300/14 px-3 py-2 text-xs font-mono tabular-nums text-blue-300 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label htmlFor="calc-sl" className="block text-[11px] font-medium text-slate-400 mb-1.5">
                Stop Loss ($/oz)
              </label>
              <input
                id="calc-sl"
                type="number"
                step={0.1}
                value={slStr}
                onChange={(e) => setSlStr(e.target.value)}
                className="w-full rounded-lg bg-[#060711] border border-indigo-300/14 px-3 py-2 text-xs font-mono tabular-nums text-red-300 focus:outline-none focus:border-red-500"
              />
            </div>
          </div>

          {!calc.slDirectionValid && (
            <div className="rounded-lg bg-red-500/10 border border-red-500/35 px-3 py-2 text-xs text-red-300">
              For a <strong>{direction}</strong> position, Stop Loss must sit{' '}
              {direction === 'CALL' ? 'below' : 'above'} Entry price.
            </div>
          )}
        </div>

        {/* Instant Sizing & Payout Outputs Column */}
        <div className="xl:col-span-7 space-y-4">
          {/* Primary Sizing Strip: Exact Risk ($ & ₹) | Total Position Size (OANDA Units & MT5 Lots) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono tabular-nums">
            <div className="rounded-lg bg-[#060711] border border-indigo-300/14 p-3.5">
              <div className="flex items-center justify-between text-[11px] font-sans text-slate-400">
                <span>Exact Risk Amount</span>
                <span className="font-mono text-red-400">-${calc.slDist.toFixed(2)}/oz</span>
              </div>
              <div
                data-testid="calc-risk-usd"
                className="text-lg font-bold text-red-400 mt-1"
              >
                {formatUsd(calc.actualRiskUsd)}
              </div>
              <div
                data-testid="calc-risk-inr"
                className="text-xs font-semibold text-slate-300 mt-0.5"
              >
                {formatInr(calc.actualRiskInr)}
                {calc.isLeverageCapped && (
                  <span className="ml-2 text-amber-400 font-sans">· 20:1 Buying Power Cap</span>
                )}
              </div>
            </div>

            <div className="rounded-lg bg-[#060711] border border-amber-500/30 p-3.5">
              <div className="flex items-center justify-between text-[11px] font-sans text-slate-400">
                <span>Total Position Size</span>
                <span className="font-mono text-slate-400">1 Lot = 100 oz</span>
              </div>
              <div
                data-testid="calc-oanda-units"
                className="text-lg font-bold text-amber-300 mt-1"
              >
                {calc.goldOz.toFixed(2)} oz{' '}
                <span className="text-xs font-normal text-slate-400">(OANDA Units)</span>
              </div>
              <div
                data-testid="calc-mt5-lots"
                className="text-xs font-semibold text-slate-200 mt-0.5"
              >
                {calc.mt5Lots.toFixed(3)} Standard MT5 Lots
              </div>
            </div>
          </div>

          {/* Two-Leg Execution Split: TP1 Partial Close + BE+ | TP2 Runner */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono tabular-nums">
            <div className="rounded-lg bg-[#060711] border border-indigo-300/14 p-3.5 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-sans font-semibold text-cyan-300">
                  TP1 Partial Close ({tp1PctInt}% @ {config.tp1R.toFixed(2)}R)
                </span>
                <span className="text-xs font-bold text-cyan-300">${formatPrice(calc.tp1Price)}</span>
              </div>
              <div className="text-sm font-bold text-slate-100">
                Close {calc.tp1Lots.toFixed(3)} Lots{' '}
                <span className="text-xs font-normal text-slate-400">({calc.tp1Oz.toFixed(2)} oz)</span>
              </div>
              <div className="text-[11px] text-amber-300 pt-1 border-t border-indigo-300/14">
                Then move SL to BE+: <strong>${formatPrice(calc.bePlusPrice)}</strong> (+${calc.beOffsetDollars.toFixed(2)}/oz)
              </div>
            </div>

            <div className="rounded-lg bg-[#060711] border border-indigo-300/14 p-3.5 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-sans font-semibold text-emerald-400">
                  TP2 Runner ({tp2PctInt}% @ {config.tp2R.toFixed(2)}R)
                </span>
                <span className="text-xs font-bold text-emerald-400">${formatPrice(calc.tp2Price)}</span>
              </div>
              <div className="text-sm font-bold text-slate-100">
                Hold {calc.runnerLots.toFixed(3)} Lots{' '}
                <span className="text-xs font-normal text-slate-400">({calc.runnerOz.toFixed(2)} oz)</span>
              </div>
              <div className="text-[11px] text-slate-400 pt-1 border-t border-indigo-300/14">
                Blended R:R <strong className="text-slate-200">1 : {calc.blendedRR.toFixed(2)}</strong> · Auto-flat 16:45 ET
              </div>
            </div>
          </div>

          {/* Projected Net Payout Scenarios (USD + INR) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono tabular-nums">
            <div className="rounded-lg bg-cyan-950/25 border border-cyan-500/30 p-3.5">
              <div className="text-[11px] font-sans text-cyan-200/80">
                Projected Net Profit · If TP1 + BE+ Hits
              </div>
              <div className="flex items-baseline justify-between gap-2 mt-1">
                <span data-testid="calc-tp1be-usd" className="text-base font-bold text-cyan-300">
                  {formatUsd(calc.tp1BeNetUsd, true)}
                </span>
                <span data-testid="calc-tp1be-inr" className="text-sm font-semibold text-cyan-200/90">
                  {formatInr(calc.tp1BeNetInr, true)}
                </span>
              </div>
            </div>

            <div className="rounded-lg bg-emerald-950/30 border border-emerald-500/35 p-3.5">
              <div className="text-[11px] font-sans text-emerald-200/85">
                Projected Net Profit · If TP1 + TP2 Hits
              </div>
              <div className="flex items-baseline justify-between gap-2 mt-1">
                <span data-testid="calc-tp1tp2-usd" className="text-base font-bold text-emerald-400">
                  {formatUsd(calc.tp1Tp2NetUsd, true)}
                </span>
                <span data-testid="calc-tp1tp2-inr" className="text-sm font-semibold text-emerald-300/90">
                  {formatInr(calc.tp1Tp2NetInr, true)}
                </span>
              </div>
            </div>
          </div>

          {/* Footer Meta: Notional, Margin, Friction */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 font-mono tabular-nums px-0.5">
            <span>
              Notional: {formatUsd(calc.notionalUsd)} · Margin (20:1): {formatUsd(calc.marginReqUsd)}
            </span>
            <span>
              Est. OANDA Friction ({spreadTier}x @ ${spreadCostPerOz.toFixed(2)}/oz): -{formatUsd(calc.frictionUsd)}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
};
