import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {MonthlyPnlDatum} from '../utils/auditAnalytics';
import {formatUsd} from '../utils/formatters';

interface MonthlyPnlChartProps {
  data: MonthlyPnlDatum[];
}

export const MonthlyPnlChart: React.FC<MonthlyPnlChartProps> = ({data}) => {
  if (data.length === 0) {
    return (
      <div
        data-testid="monthly-pnl-chart"
        className="w-full h-[220px] rounded-xl bg-[#060711] border border-indigo-300/12 flex items-center justify-center text-xs text-slate-500"
      >
        No closed monthly P&amp;L records for this preset.
      </div>
    );
  }

  const maxAbs = Math.max(
    100,
    ...data.map((d) => Math.abs(d.netPnlUsd))
  );
  const bound = Math.ceil((maxAbs * 1.28) / 50) * 50;

  return (
    <div
      data-testid="monthly-pnl-chart"
      className="w-full h-[220px] rounded-xl bg-[#060711] border border-indigo-300/12 pt-3 pr-2 pb-1 pl-0"
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{top: 16, right: 12, left: 4, bottom: 2}} maxBarSize={48}>
          <CartesianGrid stroke="rgba(129, 140, 248, 0.1)" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="label"
            stroke="#64748B"
            tick={{fill: '#CBD5E1', fontSize: 11, fontFamily: 'JetBrains Mono, monospace'}}
            tickLine={false}
            axisLine={{stroke: '#1E293B'}}
          />
          <YAxis
            domain={[-bound, bound]}
            stroke="#64748B"
            tick={{fill: '#94A3B8', fontSize: 10, fontFamily: 'JetBrains Mono, monospace'}}
            tickLine={false}
            axisLine={false}
            width={62}
            tickFormatter={(v: number) => (v >= 0 ? `$${v}` : `-$${Math.abs(v)}`)}
          />
          <ReferenceLine y={0} stroke="#475569" strokeWidth={1} />
          <Tooltip
            cursor={{fill: 'rgba(148, 163, 184, 0.08)'}}
            content={({active, payload}) => {
              if (!active || !payload || payload.length === 0) return null;
              const d = payload[0].payload as MonthlyPnlDatum;
              return (
                <div className="rounded-lg bg-[#0F172A]/95 border border-[#334155] px-3 py-2.5 text-xs shadow-xl font-mono tabular-nums space-y-1">
                  <div className="text-[11px] font-sans font-semibold text-slate-200">
                    {d.label} ({d.monthKey})
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-slate-400 font-sans">Net P&amp;L</span>
                    <span className={`font-bold ${d.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                      {formatUsd(d.netPnlUsd, true)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-slate-400 font-sans">Setups</span>
                    <span className="text-slate-200">
                      {d.setups} ({d.wins}W / {d.losses}L)
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-slate-400 font-sans">Win Rate</span>
                    <span className={d.winRatePct > 55 ? 'text-emerald-400' : 'text-amber-300'}>
                      {d.winRatePct.toFixed(1)}%
                    </span>
                  </div>
                </div>
              );
            }}
          />
          <Bar dataKey="netPnlUsd" radius={[4, 4, 4, 4]} isAnimationActive={false}>
            {data.map((entry) => (
              <Cell
                key={entry.monthKey}
                fill={entry.netPnlUsd >= 0 ? '#00D4AA' : '#FF4B6E'}
                fillOpacity={0.9}
              />
            ))}
            <LabelList
              dataKey="netPnlUsd"
              position="top"
              formatter={(value: unknown) => {
                const n = Number(value);
                if (!Number.isFinite(n)) return '';
                return `${n >= 0 ? '+' : '-'}$${Math.round(Math.abs(n))}`;
              }}
              style={{
                fill: '#E2E8F0',
                fontSize: 10,
                fontFamily: 'JetBrains Mono, monospace',
                fontWeight: 600,
              }}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
};
