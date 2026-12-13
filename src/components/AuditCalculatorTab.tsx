import React, {useMemo, useState} from 'react';
import {
  AlertTriangle,
  Info,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {AnalysisResponse, HistoryWindow, PresetId, SignalCard} from '../../shared/types';
import {
  computeEngineBreakdown,
  computeMonthlyPnl,
  formatMonthShort,
  getTailRiskAssessment,
} from '../utils/auditAnalytics';
import {formatR, formatUsd} from '../utils/formatters';
import {EquityChart} from './EquityChart';
import {HistoryWindowControl} from './HistoryWindowControl';
import {LiveRiskCalculator} from './LiveRiskCalculator';
import {MonthlyPnlChart} from './MonthlyPnlChart';

interface AuditCalculatorTabProps {
  analysis: AnalysisResponse;
  historyWindow: HistoryWindow;
  preset: PresetId;
  spreadTier: 1 | 2 | 3;
  loading?: boolean;
  deepHistoryLoading?: boolean;
  refreshingLive?: boolean;
  unloadingDeep?: boolean;
  onChangePreset: (p: PresetId) => void;
  onChangeSpreadTier: (tier: 1 | 2 | 3) => void;
  onChangeHistoryWindow: (w: HistoryWindow) => void;
  onRefreshLive: () => void;
  onUnloadDeep: () => void;
  prefillSignal: SignalCard | null;
  usdInrRate: number;
  onChangeUsdInrRate: (nextRate: number) => void;
}

export const AuditCalculatorTab: React.FC<AuditCalculatorTabProps> = ({
  analysis,
  historyWindow,
  preset,
  spreadTier,
  loading = false,
  deepHistoryLoading = false,
  refreshingLive = false,
  unloadingDeep = false,
  onChangePreset,
  onChangeSpreadTier,
  onChangeHistoryWindow,
  onRefreshLive,
  onUnloadDeep,
  prefillSignal,
  usdInrRate,
  onChangeUsdInrRate,
}) => {
  const {metrics, config, equityCurve, trades, regime} = analysis;
  const [showTailTooltip, setShowTailTooltip] = useState(false);

  const monthlyData = useMemo(() => computeMonthlyPnl(trades), [trades]);
  const engineStats = useMemo(() => computeEngineBreakdown(trades, config), [trades, config]);
  const tailRisk = useMemo(
    () => getTailRiskAssessment(metrics.tailRiskRatio, metrics.wins),
    [metrics.tailRiskRatio, metrics.wins]
  );

  const gateStyle =
    metrics.acceptanceGate === 'KEEP STRATEGY (PASS)'
      ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300'
      : metrics.acceptanceGate === 'LOW SAMPLE (<30)'
        ? 'bg-amber-500/15 border-amber-500/45 text-amber-300'
        : 'bg-red-500/15 border-red-500/45 text-red-300';

  const GateIcon =
    metrics.acceptanceGate === 'KEEP STRATEGY (PASS)'
      ? ShieldCheck
      : metrics.acceptanceGate === 'LOW SAMPLE (<30)'
        ? AlertTriangle
        : ShieldAlert;

  const spreadHealthy = metrics.profitFactor > 1.4;
  const spreadLabel =
    spreadTier === 1
      ? '1x Normal ($0.50/oz)'
      : spreadTier === 2
        ? '2x Stress ($1.00/oz)'
        : '3x Extreme ($1.50/oz)';

  return (
    <div className="p-3 sm:p-5 max-w-[1600px] mx-auto space-y-5">
      {/* Top Controls Header: Preset + 1-Click OANDA Spread Stress Test */}
      <section className="glass-card-violet rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-lg font-bold text-slate-100">
            Institutional Audit &amp; Risk Calculator
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Consolidated position-level verification ($10,000 base · 1.0% risk · 20:1 cap · closed-bar execution)
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          {/* Accuracy Mode Switcher */}
          <div className="flex flex-col gap-1 w-full sm:w-auto">
            <span className="text-[11px] font-medium text-slate-400">Accuracy Mode</span>
            <div
              className="grid grid-cols-3 sm:inline-flex rounded-lg bg-[#060711] p-0.5 border border-indigo-300/14"
              role="group"
              aria-label="Audit preset switcher"
            >
              {(
                [
                  {id: 'balanced', label: 'Balanced Step 1', shortLabel: 'Balanced'},
                  {id: 'sniper', label: 'Sniper', shortLabel: 'Sniper'},
                  {id: 'ultra', label: 'Ultra-WR', shortLabel: 'Ultra-WR'},
                ] as Array<{id: PresetId; label: string; shortLabel: string}>
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onChangePreset(p.id)}
                  className={`min-h-[44px] sm:min-h-0 px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer text-center ${
                    preset === p.id
                      ? 'bg-amber-500 text-slate-950 font-semibold'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  <span className="hidden sm:inline">{p.label}</span>
                  <span className="sm:hidden">{p.shortLabel}</span>
                </button>
              ))}
            </div>
          </div>

          {/* 1-Click OANDA Spread Stress Test */}
          <div className="flex flex-col gap-1 w-full sm:w-auto">
            <span className="text-[11px] font-medium text-slate-400">
              OANDA Spread Stress Test
            </span>
            <div
              className="grid grid-cols-3 sm:inline-flex rounded-lg bg-[#060711] p-0.5 border border-indigo-300/14"
              role="group"
              aria-label="OANDA spread stress test"
            >
              {(
                [
                  {tier: 1, fullLabel: '1x Normal $0.50/oz', shortLabel: '1x $0.50'},
                  {tier: 2, fullLabel: '2x Stress $1.00/oz', shortLabel: '2x $1.00'},
                  {tier: 3, fullLabel: '3x Extreme $1.50/oz', shortLabel: '3x $1.50'},
                ] as Array<{tier: 1 | 2 | 3; fullLabel: string; shortLabel: string}>
              ).map((s) => (
                <button
                  key={s.tier}
                  type="button"
                  aria-label={s.fullLabel}
                  onClick={() => onChangeSpreadTier(s.tier)}
                  className={`min-h-[44px] sm:min-h-0 px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs font-mono font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer text-center ${
                    spreadTier === s.tier
                      ? 'bg-blue-500/20 text-blue-300 border border-blue-500/45'
                      : 'text-slate-400 hover:text-slate-100 border border-transparent'
                  }`}
                >
                  <span className="hidden sm:inline">{s.fullLabel}</span>
                  <span className="sm:hidden">{s.shortLabel}</span>
                </button>
              ))}
            </div>
          </div>
          {/* Interactive 4-Option Live History Window Switcher + Refresh Live + Unload Deep */}
          <div className="flex flex-col gap-1 w-full sm:w-auto">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-slate-400">
                Live 5m History Depth
              </span>
              {analysis.historyWindowLabel && (
                <span
                  data-testid="audit-window-badge"
                  className="text-[10px] font-mono text-amber-300/90"
                >
                  {analysis.historyWindowLabel}
                </span>
              )}
            </div>
            <HistoryWindowControl
              value={historyWindow}
              deepHistoryActive={Boolean(analysis.deepHistoryActive)}
              loading={loading}
              deepHistoryLoading={deepHistoryLoading}
              refreshingLive={refreshingLive}
              unloadingDeep={unloadingDeep}
              onChange={onChangeHistoryWindow}
              onRefreshLive={onRefreshLive}
              onUnloadDeep={onUnloadDeep}
            />
          </div>
        </div>
      </section>

      {/* Main Analytics Grid: Audit Table (Left 5 cols) + Performance Charts & Engine Breakdown (Right 7 cols) */}
      <div
        className={`grid grid-cols-1 xl:grid-cols-12 gap-5 items-start transition-opacity duration-200 ${
          loading ? 'opacity-65' : 'opacity-100'
        }`}
      >
        {/* Institutional Audit Table */}
        <section
          aria-label="Institutional audit table"
          data-testid="audit-metrics-table"
          className="xl:col-span-5 glass-card rounded-2xl overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-indigo-300/14 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Institutional Strategy Audit</h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                {loading ? 'Recalculating under spread tier...' : `${spreadLabel} round-trip friction`}
              </p>
            </div>
            <span
              data-testid="spread-health-status"
              className={`text-xs font-mono font-semibold text-right ${
                spreadHealthy ? 'text-emerald-400' : 'text-red-400'
              }`}
            >
              PF {metrics.profitFactor.toFixed(2)} · {spreadHealthy ? 'Healthy' : 'Below 1.40'}
            </span>
          </div>

          <div className="divide-y divide-indigo-300/12 text-xs sm:text-[13px]">
            <AuditRow
              label="Accuracy Mode"
              value={metrics.presetName}
              valueClass="text-amber-300 font-semibold font-sans"
            />
            <AuditRow
              label="Loaded Chart History"
              value={`${analysis.historyWindowLabel || `${metrics.loadedDays} Days`}${
                analysis.totalBarsAnalyzed
                  ? ` (${analysis.totalBarsAnalyzed.toLocaleString('en-US')} bars${
                      analysis.deepHistoryActive ? ' · 60D Cached' : ''
                    })`
                  : ''
              }`}
            />
            <AuditRow
              label="Setups (Total · C / P)"
              value={`${metrics.totalSetups} (${metrics.callSetups} Calls / ${metrics.putSetups} Puts)`}
            />
            <AuditRow
              label="Win / Loss Count"
              value={`${metrics.wins} W / ${metrics.losses} L${metrics.breakevens ? ` / ${metrics.breakevens} BE` : ''}`}
            />
            <AuditRow
              label="Win Rate"
              sublabel="Gate > 55%"
              value={`${metrics.winRatePct.toFixed(2)}%`}
              valueClass={
                metrics.winRatePct > 55
                  ? 'text-emerald-400 font-bold'
                  : metrics.winRatePct >= 48
                    ? 'text-amber-300 font-semibold'
                    : 'text-red-400 font-bold'
              }
            />
            <AuditRow
              label="Profit Factor"
              sublabel="Gate > 1.40"
              value={metrics.profitFactor.toFixed(2)}
              valueClass={
                metrics.profitFactor > 1.4
                  ? 'text-emerald-400 font-bold'
                  : metrics.profitFactor >= 1.15
                    ? 'text-amber-300 font-semibold'
                    : 'text-red-400 font-bold'
              }
            />
            <AuditRow
              label="Expectancy / Setup"
              value={`${formatUsd(metrics.expectancyUsd, true)} (${formatR(metrics.expectancyR)})`}
              valueClass={
                metrics.expectancyUsd >= 0
                  ? 'text-emerald-400 font-semibold'
                  : 'text-red-400 font-semibold'
              }
            />
            <AuditRow
              label="Avg Realized R:R"
              value={`1 : ${metrics.avgRealizedRR.toFixed(2)}`}
            />

            {/* Tail Risk Row with Color-Coded Safety Badge + Interactive Plain-English Tooltip */}
            <div className="px-4 py-2.5 hover:bg-slate-800/25 transition-colors">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 text-slate-400 min-w-0">
                  <span>Tail Risk (1 SL Wipes)</span>
                  <button
                    type="button"
                    aria-label="Explain Tail Risk metric"
                    aria-expanded={showTailTooltip}
                    onClick={() => setShowTailTooltip((v) => !v)}
                    className="inline-flex items-center justify-center w-5 h-5 rounded-md text-slate-400 hover:text-amber-300 hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
                    title={tailRisk.explanation}
                  >
                    <Info className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span
                    data-testid="tail-risk-value"
                    className={`font-mono tabular-nums font-semibold ${tailRisk.textClass}`}
                  >
                    {tailRisk.displayValue}
                  </span>
                  <span
                    data-testid="tail-risk-badge"
                    className={`px-1.5 py-0.5 rounded border text-[10px] font-mono font-bold whitespace-nowrap ${tailRisk.badgeClass}`}
                  >
                    {tailRisk.badgeLabel}
                  </span>
                </div>
              </div>

              {showTailTooltip && (
                <div
                  role="note"
                  data-testid="tail-risk-tooltip"
                  className="mt-2 rounded-lg bg-[#060711] border border-[#334155] p-2.5 text-xs text-slate-300 flex items-start justify-between gap-2"
                >
                  <p className="leading-relaxed">
                    <strong className="text-amber-300">Plain English:</strong> {tailRisk.explanation}
                  </p>
                  <button
                    type="button"
                    aria-label="Close Tail Risk explanation"
                    onClick={() => setShowTailTooltip(false)}
                    className="text-slate-500 hover:text-slate-200 cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            <AuditRow
              label="Max Drawdown"
              value={`-${metrics.maxDrawdownPct.toFixed(2)}% (-${formatUsd(metrics.maxDrawdownUsd)})`}
              valueClass={
                metrics.maxDrawdownPct <= 8
                  ? 'text-slate-200'
                  : 'text-red-400 font-semibold'
              }
            />
            <AuditRow
              label="Net Closed P&L"
              value={`${formatUsd(metrics.netClosedPnlUsd, true)} (${metrics.returnPct >= 0 ? '+' : ''}${metrics.returnPct.toFixed(2)}%)`}
              valueClass={
                metrics.netClosedPnlUsd >= 0
                  ? 'text-emerald-400 font-bold'
                  : 'text-red-400 font-bold'
              }
            />
            <AuditRow
              label="Best | Worst Month"
              value={`${formatMonthShort(metrics.bestMonthLabel)} ${metrics.bestMonthPnlUsd >= 0 ? '+' : '-'}$${Math.round(Math.abs(metrics.bestMonthPnlUsd)).toLocaleString('en-US')} | ${formatMonthShort(metrics.worstMonthLabel)} ${metrics.worstMonthPnlUsd >= 0 ? '+' : '-'}$${Math.round(Math.abs(metrics.worstMonthPnlUsd)).toLocaleString('en-US')}`}
              valueClass="text-slate-200 whitespace-nowrap text-xs"
            />
          </div>

          {/* Bold Color-Coded ACCEPTANCE GATE Banner */}
          <div className="p-4 border-t border-indigo-300/14 bg-[#080917]/80">
            <div
              data-testid="acceptance-gate-badge"
              className={`rounded-lg border px-3.5 py-3 flex items-start gap-3 ${gateStyle}`}
            >
              <GateIcon className="w-5 h-5 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-mono font-bold tracking-wide">
                  ACCEPTANCE GATE: {metrics.acceptanceGate}
                </div>
                <div className="text-xs opacity-90 mt-1">{metrics.acceptanceReason}</div>
                <div className="text-[11px] font-mono opacity-80 mt-1.5">
                  Criteria: Setups &gt;= 30 · Win Rate &gt; 55% · Profit Factor &gt; 1.40
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Right Side (7 cols): Equity Curve + Monthly P&L Bar Chart + Engine Breakdown */}
        <div className="xl:col-span-7 space-y-5">
          {/* 1. Equity Curve Chart with Shaded Drawdown Peaks */}
          <section className="glass-card rounded-2xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-slate-100">
                  Equity Curve ($10,000 Base &amp; Drawdown Peaks)
                </h2>
                <p className="text-xs text-slate-400">
                  Net growth after {spreadLabel} friction
                </p>
              </div>
              <div className="flex items-center gap-4 font-mono tabular-nums sm:text-right shrink-0">
                <div>
                  <div className="text-[11px] font-sans text-slate-400">Max DD</div>
                  <div className="text-xs font-semibold text-red-400">
                    -{metrics.maxDrawdownPct.toFixed(2)}%
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-slate-400">Ending Equity</div>
                  <div
                    data-testid="ending-equity-value"
                    className={`text-base font-bold ${
                      metrics.endingEquityUsd >= config.startingCapital
                        ? 'text-emerald-400'
                        : 'text-red-400'
                    }`}
                  >
                    {formatUsd(metrics.endingEquityUsd)}
                  </div>
                </div>
              </div>
            </div>

            <EquityChart points={equityCurve} startingCapital={config.startingCapital} />
          </section>

          {/* 2. Monthly P&L Bar Chart + Engine Breakdown Side-by-Side */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-stretch">
            {/* Monthly P&L Bar Chart */}
            <section className="md:col-span-7 glass-card rounded-2xl p-4 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">Monthly P&amp;L Breakdown</h2>
                  <p className="text-xs text-slate-400">
                    Green winning months vs red losing months
                  </p>
                </div>
                <span className="text-xs font-mono text-slate-400 tabular-nums">
                  {monthlyData.length} {monthlyData.length === 1 ? 'Month' : 'Months'}
                </span>
              </div>

              <MonthlyPnlChart data={monthlyData} />
            </section>

            {/* Engine Breakdown Card: EMA/VWAP Pullback vs Volatility Squeeze */}
            <section
              aria-label="Engine breakdown"
              data-testid="engine-breakdown-card"
              className="md:col-span-5 glass-card rounded-2xl p-4 flex flex-col justify-between gap-3"
            >
              <div>
                <h2 className="text-sm font-semibold text-slate-100">Engine Breakdown</h2>
                <p className="text-xs text-slate-400">
                  Pullback vs Volatility Squeeze performance
                </p>
              </div>

              <div className="space-y-3 flex-1 flex flex-col justify-center">
                {engineStats.map((eng) => {
                  const isPullback = eng.engine === 'EMA/VWAP Pullback';
                  const accentText = isPullback ? 'text-blue-300' : 'text-purple-300';
                  const barBg = isPullback ? 'bg-blue-500' : 'bg-purple-400';

                  return (
                    <div
                      key={eng.engine}
                      className="rounded-lg bg-[#060711] border border-indigo-300/14 p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className={`text-xs font-semibold ${accentText}`}>
                          {eng.engine}
                        </span>
                        <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                          {eng.enabled ? `${eng.setups} setups` : 'Disabled in preset'}
                        </span>
                      </div>

                      {eng.enabled && eng.setups > 0 ? (
                        <>
                          <div className="grid grid-cols-3 gap-2 font-mono tabular-nums text-xs">
                            <div>
                              <div className="text-[10px] font-sans text-slate-500">Win Rate</div>
                              <div
                                className={`font-bold ${
                                  eng.winRatePct > 55 ? 'text-emerald-400' : 'text-amber-300'
                                }`}
                              >
                                {eng.winRatePct.toFixed(1)}%
                              </div>
                            </div>
                            <div>
                              <div className="text-[10px] font-sans text-slate-500">Profit Factor</div>
                              <div
                                className={`font-bold ${
                                  eng.profitFactor > 1.4 ? 'text-emerald-400' : 'text-slate-200'
                                }`}
                              >
                                {eng.profitFactor.toFixed(2)}
                              </div>
                            </div>
                            <div className="text-right">
                              <div className="text-[10px] font-sans text-slate-500">Net Profit</div>
                              <div
                                className={`font-bold ${
                                  eng.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-red-400'
                                }`}
                              >
                                {formatUsd(eng.netPnlUsd, true)}
                              </div>
                            </div>
                          </div>

                          {/* Win Rate Visual Bar */}
                          <div className="space-y-1">
                            <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${barBg}`}
                                style={{width: `${Math.min(100, Math.max(4, eng.winRatePct))}%`}}
                              />
                            </div>
                            <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 tabular-nums">
                              <span>
                                {eng.wins}W / {eng.losses}L
                              </span>
                              <span>Avg {formatR(eng.avgR)}</span>
                            </div>
                          </div>
                        </>
                      ) : (
                        <div className="text-xs text-slate-500 py-1">
                          {eng.enabled
                            ? '0 closed setups fired in loaded window.'
                            : 'Module B is turned off in Sniper & Ultra-WR presets to prioritize higher win rate.'}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        </div>
      </div>

      {/* Full-Width Live Position Size & Payout Calculator (USD + INR + Copy Trade Plan) */}
      <LiveRiskCalculator
        config={config}
        spreadCostPerOz={metrics.spreadCostPerOz}
        spreadTier={spreadTier}
        lastPrice={regime.lastPrice}
        prefillSignal={prefillSignal}
        usdInrRate={usdInrRate}
        onChangeUsdInrRate={onChangeUsdInrRate}
      />
    </div>
  );
};

const AuditRow: React.FC<{
  label: string;
  sublabel?: string;
  value: string;
  valueClass?: string;
}> = ({label, sublabel, value, valueClass = 'text-slate-200'}) => (
  <div className="px-4 py-2.5 flex items-center justify-between gap-4 hover:bg-slate-800/25 transition-colors">
    <div className="flex items-baseline gap-2 min-w-0">
      <span className="text-slate-400">{label}</span>
      {sublabel && <span className="text-[11px] font-mono text-slate-500">{sublabel}</span>}
    </div>
    <span className={`font-mono tabular-nums text-right ${valueClass}`}>{value}</span>
  </div>
);
