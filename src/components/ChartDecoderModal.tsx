import React, {useEffect} from 'react';
import {ArrowDown, ArrowUp, Clock, ShieldCheck, X} from 'lucide-react';

interface ChartDecoderModalProps {
  open: boolean;
  onClose: () => void;
}

export const ChartDecoderModal: React.FC<ChartDecoderModalProps> = ({open, onClose}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="chart-decoder-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        data-testid="chart-decoder-modal"
        className="w-full max-w-md h-full bg-[#0B1120] border-l border-[#1E293B] flex flex-col overflow-hidden shadow-2xl"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#1E293B] flex items-center justify-between gap-3 bg-[#070B14]">
          <div>
            <h2 id="chart-decoder-title" className="text-base font-bold text-slate-100">
              Chart Decoder Guide
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Understand every line, dashed rail, arrow, and session in 30 seconds.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close chart guide"
            className="w-9 h-9 inline-flex items-center justify-center rounded-lg bg-[#0F172A] border border-[#1E293B] text-slate-400 hover:text-slate-100 hover:border-amber-500/40 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Decoder Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6 text-xs leading-relaxed">
          {/* 1. Indicator Lines */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold text-amber-400 uppercase tracking-wider">
              1. Continuous Indicator Lines
            </h3>
            <div className="space-y-2.5">
              <div className="rounded-lg bg-[#0F172A] border border-[#1E293B] p-3 space-y-1">
                <div className="flex items-center gap-2.5">
                  <span className="w-7 h-[2px] rounded-full bg-[#1A73E8] shrink-0" />
                  <span className="font-semibold text-slate-100">EMA 20 — Fast Trend &amp; Pullback Magnet</span>
                </div>
                <p className="text-slate-400">
                  Tracks institutional short-term momentum. Healthy pullbacks dip into EMA 20 and reclaim it before continuing.
                </p>
              </div>

              <div className="rounded-lg bg-[#0F172A] border border-[#1E293B] p-3 space-y-1">
                <div className="flex items-center gap-2.5">
                  <span className="w-7 h-[3px] rounded-full bg-[#FA903E] shrink-0" />
                  <span className="font-semibold text-slate-100">EMA 50 — Structural Guardrail</span>
                </div>
                <p className="text-slate-400">
                  Defines medium-term bias. If a pullback slices deeply past EMA 50, the setup is automatically invalidated.
                </p>
              </div>

              <div className="rounded-lg bg-[#0F172A] border border-[#1E293B] p-3 space-y-1">
                <div className="flex items-center gap-2.5">
                  <span className="w-7 h-[3px] rounded-full bg-[#C58AF9] shrink-0" />
                  <span className="font-semibold text-slate-100">Session VWAP — Institutional Fair Value</span>
                </div>
                <p className="text-slate-400">
                  Volume-weighted average price anchored to the daily Gold futures open (18:00 NY ET). Institutions defend entries near VWAP.
                </p>
              </div>
            </div>
          </section>

          {/* 2. Four Horizontal Trade Rails */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold text-amber-400 uppercase tracking-wider">
              2. The 4 Horizontal Trade Rails
            </h3>
            <div className="rounded-lg bg-[#0F172A] border border-[#1E293B] divide-y divide-[#1E293B]">
              <div className="p-3 flex items-start gap-3">
                <span className="w-8 h-[2px] bg-[#1A73E8] mt-2 shrink-0" />
                <div>
                  <div className="font-semibold text-blue-300">Solid Blue — Entry (Market Next Open)</div>
                  <p className="text-slate-400">Executed strictly on the open of the candle after the closed signal bar (zero repainting).</p>
                </div>
              </div>
              <div className="p-3 flex items-start gap-3">
                <span className="w-8 border-t-2 border-dashed border-[#D93025] mt-2 shrink-0" />
                <div>
                  <div className="font-semibold text-red-300">Dashed Red — Hard Stop Loss (1.0% Risk)</div>
                  <p className="text-slate-400">Sized beyond the 5-bar swing + ATR buffer, clamped between $6 and $32/oz in Balanced mode.</p>
                </div>
              </div>
              <div className="p-3 flex items-start gap-3">
                <span className="w-8 border-t-2 border-dashed border-[#12B5CB] mt-2 shrink-0" />
                <div>
                  <div className="font-semibold text-cyan-300">Dashed Cyan — Target 1 (TP1 + BE+ Lock)</div>
                  <p className="text-slate-400">Books 60% profit at 1.25R and automatically moves the remaining stop to commission-clearing BE+.</p>
                </div>
              </div>
              <div className="p-3 flex items-start gap-3">
                <span className="w-8 border-t-2 border-dashed border-[#1E8E3E] mt-2 shrink-0" />
                <div>
                  <div className="font-semibold text-emerald-300">Dashed Green — Target 2 (Runner Exit)</div>
                  <p className="text-slate-400">Final 40% runner target at 2.25R to capture institutional trend expansion.</p>
                </div>
              </div>
            </div>
          </section>

          {/* 3. Signal Arrows */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold text-amber-400 uppercase tracking-wider">
              3. Closed-Bar Signal Arrows
            </h3>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-lg bg-[#081C18] border border-emerald-500/35 p-3 space-y-1">
                <div className="flex items-center gap-1.5 text-emerald-300 font-semibold">
                  <ArrowUp className="w-4 h-4" />
                  <span>CALL (Buy)</span>
                </div>
                <p className="text-slate-300">Confirmed bullish Pullback reclaim or Volatility Squeeze breakout in an H1 uptrend.</p>
              </div>
              <div className="rounded-lg bg-[#1D0C12] border border-red-500/35 p-3 space-y-1">
                <div className="flex items-center gap-1.5 text-red-300 font-semibold">
                  <ArrowDown className="w-4 h-4" />
                  <span>PUT (Sell)</span>
                </div>
                <p className="text-slate-300">Confirmed bearish Pullback rejection or Volatility Squeeze breakdown in an H1 downtrend.</p>
              </div>
            </div>
          </section>

          {/* 4. Market Regime Traffic Light & Session Windows */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold text-amber-400 uppercase tracking-wider">
              4. Traffic Light &amp; Active Session Windows
            </h3>
            <div className="rounded-lg bg-[#0F172A] border border-[#1E293B] p-3.5 space-y-2.5">
              <div className="flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <div className="space-y-1 text-slate-300">
                  <div><strong className="text-emerald-400">H1 BULL / Red H1 BEAR:</strong> Hourly trend &amp; EMA20 slope aligned; engine actively evaluates setups.</div>
                  <div><strong className="text-amber-400">CHOP WAIT (ADX &lt; 18):</strong> Low directional trend strength; staying flat protects your win rate.</div>
                  <div><strong className="text-red-400">DAILY STOP (-2R):</strong> Daily drawdown breaker triggered; entries pause until the next trading day.</div>
                </div>
              </div>

              <div className="pt-2.5 border-t border-[#1E293B] flex items-start gap-2.5">
                <Clock className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1 text-slate-300 font-mono text-[11px]">
                  <div><span className="text-amber-300">LONDON:</span> 07:00–12:00 London (Max 2 signals)</div>
                  <div><span className="text-blue-300">NY AM:</span> 08:00–13:30 NY ET (Max 2 signals)</div>
                  <div><span className="text-slate-400">AUTO-FLAT:</span> 16:45 NY ET (No overnight risk)</div>
                </div>
              </div>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-[#1E293B] bg-[#070B14]">
          <button
            type="button"
            onClick={onClose}
            className="w-full py-2.5 rounded-lg bg-amber-500 text-slate-950 font-semibold text-xs hover:bg-amber-400 transition-colors cursor-pointer"
          >
            Got It — Back to Chart
          </button>
        </div>
      </div>
    </div>
  );
};
