import React, {useMemo} from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {EquityPoint} from '../../shared/types';
import {formatUsd} from '../utils/formatters';

interface EquityChartProps {
  points: EquityPoint[];
  startingCapital: number;
}

interface ChartDatum {
  time: number;
  dateLabel: string;
  fullDate: string;
  equity: number;
  peakEquity: number;
  drawdownPct: number;
  drawdownUsd: number;
}

const shortDateFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  month: 'short',
  day: '2-digit',
});

const fullDateFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export const EquityChart: React.FC<EquityChartProps> = ({points, startingCapital}) => {
  const chartData = useMemo<ChartDatum[]>(() => {
    let runningPeak = startingCapital;
    return points.map((pt) => {
      const peak = Number.isFinite(pt.peakEquity) ? pt.peakEquity : Math.max(runningPeak, pt.equity);
      runningPeak = Math.max(runningPeak, peak);
      const ddUsd = Number.isFinite(pt.drawdownUsd) ? pt.drawdownUsd : Math.max(0, runningPeak - pt.equity);
      const d = new Date(pt.time * 1000);
      return {
        time: pt.time,
        dateLabel: shortDateFmt.format(d),
        fullDate: `${fullDateFmt.format(d)} ET`,
        equity: pt.equity,
        peakEquity: peak,
        drawdownPct: pt.drawdownPct,
        drawdownUsd: ddUsd,
      };
    });
  }, [points, startingCapital]);

  const {isProfit, minEq, maxEq, maxDd} = useMemo(() => {
    if (chartData.length === 0) {
      return {isProfit: true, minEq: startingCapital - 500, maxEq: startingCapital + 500, maxDd: 5};
    }
    const end = chartData[chartData.length - 1].equity;
    let lo = startingCapital;
    let hi = startingCapital;
    let dd = 0;
    for (const d of chartData) {
      if (d.equity < lo) lo = d.equity;
      if (d.peakEquity > hi) hi = d.peakEquity;
      if (d.drawdownPct > dd) dd = d.drawdownPct;
    }
    const pad = Math.max(120, (hi - lo) * 0.14);
    return {
      isProfit: end >= startingCapital,
      minEq: Math.floor((lo - pad) / 50) * 50,
      maxEq: Math.ceil((hi + pad) / 50) * 50,
      maxDd: Math.max(4, Math.ceil(dd * 2.8)),
    };
  }, [chartData, startingCapital]);

  if (chartData.length === 0) {
    return (
      <div
        data-testid="equity-curve-chart"
        className="w-full h-[260px] rounded-xl bg-[#060711] border border-indigo-300/12 flex items-center justify-center text-xs text-slate-500"
      >
        No closed trades available to plot equity curve.
      </div>
    );
  }

  const strokeColor = isProfit ? '#00D4AA' : '#FF4B6E';
  const gradientId = isProfit ? 'equityFillProfit' : 'equityFillLoss';

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-0.5 rounded-full" style={{backgroundColor: strokeColor}} />
          Net Equity
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-0.5 border-t border-dashed border-amber-400/80" />
          Peak High-Water Mark
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-red-500/35 border border-red-500/60" />
          Shaded Drawdown Peaks
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-0.5 border-t border-dashed border-slate-500" />
          ${startingCapital.toLocaleString('en-US')} Base
        </span>
      </div>

      <div
        data-testid="equity-curve-chart"
        className="w-full h-[250px] sm:h-[280px] rounded-xl bg-[#060711] border border-indigo-300/12 pt-3 pr-2 pb-1 pl-0"
      >
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={chartData} margin={{top: 6, right: 12, left: 4, bottom: 0}}>
            <defs>
              <linearGradient id="equityFillProfit" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#00D4AA" stopOpacity={0.34} />
                <stop offset="95%" stopColor="#00D4AA" stopOpacity={0.01} />
              </linearGradient>
              <linearGradient id="equityFillLoss" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#FF4B6E" stopOpacity={0.3} />
                <stop offset="95%" stopColor="#FF4B6E" stopOpacity={0.01} />
              </linearGradient>
              <linearGradient id="drawdownPeakFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#FF4B6E" stopOpacity={0.34} />
                <stop offset="100%" stopColor="#FF4B6E" stopOpacity={0.05} />
              </linearGradient>
            </defs>

            <CartesianGrid stroke="rgba(129, 140, 248, 0.1)" strokeDasharray="3 3" vertical={false} />

            <XAxis
              dataKey="dateLabel"
              stroke="#64748B"
              tick={{fill: '#94A3B8', fontSize: 10, fontFamily: 'JetBrains Mono, monospace'}}
              tickLine={false}
              axisLine={{stroke: '#1E293B'}}
              minTickGap={34}
            />

            <YAxis
              yAxisId="equity"
              domain={[minEq, maxEq]}
              stroke="#64748B"
              tick={{fill: '#94A3B8', fontSize: 10, fontFamily: 'JetBrains Mono, monospace'}}
              tickLine={false}
              axisLine={false}
              width={66}
              tickFormatter={(v: number) => `$${v.toLocaleString('en-US')}`}
            />

            {/* Reversed secondary axis pins underwater drawdown peaks cleanly to the top ceiling */}
            <YAxis
              yAxisId="dd"
              orientation="right"
              reversed
              domain={[0, maxDd]}
              hide
            />

            <Tooltip
              content={({active, payload}) => {
                if (!active || !payload || payload.length === 0) return null;
                const d = payload[0].payload as ChartDatum;
                const delta = d.equity - startingCapital;
                return (
                  <div className="rounded-lg bg-[#0F172A]/95 border border-[#334155] px-3 py-2.5 text-xs shadow-xl font-mono tabular-nums space-y-1">
                    <div className="text-[11px] font-sans text-slate-400">{d.fullDate}</div>
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-slate-400 font-sans">Equity</span>
                      <span className={`font-bold ${delta >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                        {formatUsd(d.equity)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-slate-400 font-sans">Peak HWM</span>
                      <span className="text-amber-300">{formatUsd(d.peakEquity)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-slate-400 font-sans">Drawdown</span>
                      <span className={d.drawdownPct > 0 ? 'text-red-400' : 'text-slate-300'}>
                        -{d.drawdownPct.toFixed(2)}% (-{formatUsd(d.drawdownUsd)})
                      </span>
                    </div>
                  </div>
                );
              }}
            />

            <ReferenceLine
              yAxisId="equity"
              y={startingCapital}
              stroke="#64748B"
              strokeDasharray="4 4"
              strokeOpacity={0.75}
            />

            {/* Shaded crimson drawdown peaks hanging from top */}
            <Area
              yAxisId="dd"
              type="stepAfter"
              dataKey="drawdownPct"
              stroke="#EF4444"
              strokeOpacity={0.5}
              strokeWidth={1}
              fill="url(#drawdownPeakFill)"
              isAnimationActive={false}
            />

            {/* Equity growth area */}
            <Area
              yAxisId="equity"
              type="monotone"
              dataKey="equity"
              stroke={strokeColor}
              strokeWidth={2}
              fill={`url(#${gradientId})`}
              isAnimationActive={false}
            />

            {/* Peak High-Water Mark line */}
            <Line
              yAxisId="equity"
              type="stepAfter"
              dataKey="peakEquity"
              stroke="#F59E0B"
              strokeWidth={1.25}
              strokeOpacity={0.65}
              strokeDasharray="3 3"
              dot={false}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};
