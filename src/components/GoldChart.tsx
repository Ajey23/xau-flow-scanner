import React, {useEffect, useRef} from 'react';
import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  TickMarkType,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type LineWidth,
  type SeriesMarker,
  type Time,
} from 'lightweight-charts';
import type {
  Candle,
  IndicatorPoint,
  SessionShadePoint,
  SignalCard,
} from '../../shared/types';
import {formatBarDateTimeIST} from '../utils/formatters';

const IST_TIME_FMT = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const IST_DAY_FMT = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
});

const IST_MONTH_FMT = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  month: 'short',
  year: '2-digit',
});

const IST_YEAR_FMT = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
});

const LDN_WEEKDAY_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/London',
  weekday: 'short',
});

const NY_WEEKDAY_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  weekday: 'short',
});

const sessionWeekdayCache = new Map<string, boolean>();

function isActiveWeekdaySession(unixSec: number, session: SessionShadePoint['session']): boolean {
  if (session === 'OFF-SESSION') return false;
  const hourBucket = Math.floor(unixSec / 3600);
  const key = `${session}:${hourBucket}`;
  const cached = sessionWeekdayCache.get(key);
  if (cached !== undefined) return cached;

  const d = new Date(unixSec * 1000);
  const wd = session === 'NY AM' ? NY_WEEKDAY_FMT.format(d) : LDN_WEEKDAY_FMT.format(d);
  const isWeekday = wd !== 'Sat' && wd !== 'Sun';
  sessionWeekdayCache.set(key, isWeekday);
  return isWeekday;
}

function formatChartTickIST(time: Time, tickMarkType: TickMarkType): string {
  if (typeof time !== 'number') return String(time);
  const d = new Date(time * 1000);
  switch (tickMarkType) {
    case TickMarkType.Year:
      return IST_YEAR_FMT.format(d);
    case TickMarkType.Month:
      return IST_MONTH_FMT.format(d);
    case TickMarkType.DayOfMonth:
      return IST_DAY_FMT.format(d);
    default:
      return IST_TIME_FMT.format(d);
  }
}

interface GoldChartProps {
  candles: Candle[];
  ema20: IndicatorPoint[];
  ema50: IndicatorPoint[];
  vwap: IndicatorPoint[];
  sessionTrack: SessionShadePoint[];
  signals: SignalCard[];
  selectedSignal: SignalCard | null;
  onSelectSignal: (signal: SignalCard) => void;
  showEma20: boolean;
  showEma50: boolean;
  showVwap: boolean;
  showTradeRails: boolean;
  showSessions: boolean;
  fitTrigger: number;
}

export const GoldChart: React.FC<GoldChartProps> = ({
  candles,
  ema20,
  ema50,
  vwap,
  sessionTrack,
  signals,
  selectedSignal,
  onSelectSignal,
  showEma20,
  showEma50,
  showVwap,
  showTradeRails,
  showSessions,
  fitTrigger,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const ema20SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ema50SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const vwapSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const sessionSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const markersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const signalsRef = useRef<SignalCard[]>(signals);
  const onSelectRef = useRef(onSelectSignal);

  signalsRef.current = signals;
  onSelectRef.current = onSelectSignal;

  // Mount chart once using lightweight-charts v5 API so switching timeframes never creates duplicate series
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: {type: ColorType.Solid, color: '#060711'},
        textColor: '#94A3B8',
        fontFamily: '"JetBrains Mono", ui-monospace, monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: {color: 'rgba(129, 140, 248, 0.08)'},
        horzLines: {color: 'rgba(129, 140, 248, 0.08)'},
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {color: 'rgba(167, 139, 250, 0.45)', style: LineStyle.Dashed, labelBackgroundColor: '#1E1B4B'},
        horzLine: {color: 'rgba(167, 139, 250, 0.45)', style: LineStyle.Dashed, labelBackgroundColor: '#1E1B4B'},
      },
      rightPriceScale: {
        borderColor: 'rgba(129, 140, 248, 0.14)',
        scaleMargins: {top: 0.1, bottom: 0.1},
      },
      localization: {
        locale: 'en-IN',
        timeFormatter: (time: Time) =>
          typeof time === 'number' ? formatBarDateTimeIST(time) : String(time),
      },
      timeScale: {
        borderColor: 'rgba(129, 140, 248, 0.14)',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 10,
        tickMarkFormatter: (time: Time, tickMarkType: TickMarkType) =>
          formatChartTickIST(time, tickMarkType),
      },
      handleScroll: {mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false},
      handleScale: {axisPressedMouseMove: true, mouseWheel: true, pinch: true},
    });

    // Subtle London & NY background session shading on dedicated hidden overlay scale
    const sessionSeries = chart.addSeries(HistogramSeries, {
      priceScaleId: 'session-shade',
      priceLineVisible: false,
      lastValueVisible: false,
      base: 0,
    });
    chart.priceScale('session-shade').applyOptions({
      visible: false,
      scaleMargins: {top: 0, bottom: 0},
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#00D4AA',
      downColor: '#FF4B6E',
      borderUpColor: '#00D4AA',
      borderDownColor: '#FF4B6E',
      wickUpColor: '#00D4AA',
      wickDownColor: '#FF4B6E',
      priceFormat: {type: 'price', precision: 2, minMove: 0.05},
    });

    // Exact requested indicator colors and widths
    const ema20Series = chart.addSeries(LineSeries, {
      color: '#1A73E8',
      lineWidth: 1.5 as LineWidth,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const ema50Series = chart.addSeries(LineSeries, {
      color: '#FA903E',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const vwapSeries = chart.addSeries(LineSeries, {
      color: '#C58AF9',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const markersPlugin = createSeriesMarkers(candleSeries, []);

    chart.subscribeClick((param) => {
      if (!param.time || typeof param.time !== 'number') return;
      const clickedTime = param.time;
      let best: SignalCard | null = null;
      let bestDist = Infinity;
      for (const s of signalsRef.current) {
        const d = Math.min(Math.abs(s.signalBarTime - clickedTime), Math.abs(s.entryBarTime - clickedTime));
        if (d < bestDist && d <= 1800) {
          best = s;
          bestDist = d;
        }
      }
      if (best) {
        onSelectRef.current(best);
      }
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    ema20SeriesRef.current = ema20Series;
    ema50SeriesRef.current = ema50Series;
    vwapSeriesRef.current = vwapSeries;
    sessionSeriesRef.current = sessionSeries;
    markersPluginRef.current = markersPlugin;

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const {width, height} = entry.contentRect;
        if (width > 0 && height > 0) {
          chart.applyOptions({width, height});
        }
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      ema20SeriesRef.current = null;
      ema50SeriesRef.current = null;
      vwapSeriesRef.current = null;
      sessionSeriesRef.current = null;
      markersPluginRef.current = null;
      priceLinesRef.current = [];
    };
  }, []);

  // Update candles, indicators, session shade, and closed-bar CALL/PUT markers
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    const ema20Series = ema20SeriesRef.current;
    const ema50Series = ema50SeriesRef.current;
    const vwapSeries = vwapSeriesRef.current;
    const sessionSeries = sessionSeriesRef.current;
    const markersPlugin = markersPluginRef.current;
    if (!candleSeries || !ema20Series || !ema50Series || !vwapSeries || !sessionSeries || !markersPlugin) return;

    candleSeries.setData(
      candles.map((c) => ({
        time: c.time as Time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    ema20Series.setData(showEma20 ? ema20.map((p) => ({time: p.time as Time, value: p.value})) : []);
    ema50Series.setData(showEma50 ? ema50.map((p) => ({time: p.time as Time, value: p.value})) : []);
    vwapSeries.setData(showVwap ? vwap.map((p) => ({time: p.time as Time, value: p.value})) : []);

    sessionSeries.setData(
      showSessions
        ? sessionTrack.map((s) => {
            const active = isActiveWeekdaySession(s.time, s.session);
            return {
              time: s.time as Time,
              value: active ? 1 : 0,
              color: !active
                ? 'rgba(0,0,0,0)'
                : s.session === 'NY AM'
                  ? 'rgba(26, 115, 232, 0.08)'
                  : 'rgba(245, 158, 11, 0.07)',
            };
          })
        : []
    );

    const minTime = candles.length > 0 ? candles[0].time : 0;
    const markers: SeriesMarker<Time>[] = signals
      .filter((s) => s.signalBarTime >= minTime)
      .map((s) => ({
        time: s.signalBarTime as Time,
        position: s.direction === 'CALL' ? 'belowBar' : 'aboveBar',
        color: s.direction === 'CALL' ? '#10B981' : '#EF4444',
        shape: s.direction === 'CALL' ? 'arrowUp' : 'arrowDown',
        text: s.direction,
      }));
    markersPlugin.setMarkers(markers);

    if (chartRef.current && candles.length > 20) {
      const fromIdx = Math.max(0, candles.length - 140);
      chartRef.current.timeScale().setVisibleLogicalRange({
        from: fromIdx,
        to: candles.length + 8,
      });
    }
  }, [
    candles,
    ema20,
    ema50,
    vwap,
    sessionTrack,
    signals,
    showEma20,
    showEma50,
    showVwap,
    showSessions,
  ]);

  // Fit/reset zoom trigger
  useEffect(() => {
    if (fitTrigger === 0 || !chartRef.current || candles.length === 0) return;
    const fromIdx = Math.max(0, candles.length - 140);
    chartRef.current.timeScale().setVisibleLogicalRange({
      from: fromIdx,
      to: candles.length + 8,
    });
  }, [fitTrigger, candles]);

  // Draw the 4 exact horizontal Trade Rails & smoothly scroll to the selected signal bar
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    if (!candleSeries) return;

    for (const line of priceLinesRef.current) {
      try {
        candleSeries.removePriceLine(line);
      } catch {
        // already removed
      }
    }
    priceLinesRef.current = [];

    if (!selectedSignal) return;

    if (showTradeRails) {
      const lines: IPriceLine[] = [
        candleSeries.createPriceLine({
          price: selectedSignal.entryPrice,
          color: '#1A73E8',
          lineWidth: 2,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          title: `ENTRY ${selectedSignal.direction}`,
        }),
        candleSeries.createPriceLine({
          price: selectedSignal.stopLoss,
          color: '#D93025',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: `SL (-$${selectedSignal.riskDollars.toFixed(2)})`,
        }),
        candleSeries.createPriceLine({
          price: selectedSignal.tp1Price,
          color: '#12B5CB',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: `TP1 ${Math.round(selectedSignal.tp1Pct * 100)}% (BE+ ${selectedSignal.bePlusPrice.toFixed(2)})`,
        }),
        candleSeries.createPriceLine({
          price: selectedSignal.tp2Price,
          color: '#1E8E3E',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: `TP2 ${Math.round(selectedSignal.tp2Pct * 100)}%`,
        }),
      ];
      priceLinesRef.current = lines;
    }

    // Smoothly scroll chart to center on the selected signal
    if (chartRef.current && candles.length > 0) {
      const idx = candles.findIndex((c) => c.time >= selectedSignal.signalBarTime);
      if (idx >= 0) {
        chartRef.current.timeScale().setVisibleLogicalRange({
          from: Math.max(0, idx - 55),
          to: Math.min(candles.length + 10, idx + 65),
        });
      }
    }
  }, [selectedSignal, showTradeRails, candles]);

  return (
    <div
      ref={containerRef}
      data-testid="xau-candlestick-chart"
      className="w-full h-[380px] sm:h-[460px] lg:h-[520px] rounded-lg overflow-hidden"
    />
  );
};
