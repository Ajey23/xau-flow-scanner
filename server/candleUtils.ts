import type {Candle} from '../shared/types.ts';

/**
 * Resample lower-timeframe candles (e.g. 5m) into strictly closed higher-timeframe candles (15m, 1H, 4H).
 * Each output candle's `time` is the UTC bucket open timestamp in seconds.
 */
export function resampleCandles(candles: Candle[], intervalMinutes: number): Candle[] {
  if (candles.length === 0) return [];
  const bucketSec = intervalMinutes * 60;
  const result: Candle[] = [];

  let currentBucket = -1;
  let agg: Candle | null = null;

  for (const c of candles) {
    const bucket = Math.floor(c.time / bucketSec) * bucketSec;
    if (bucket !== currentBucket) {
      if (agg) result.push(agg);
      currentBucket = bucket;
      agg = {
        time: bucket,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
      };
    } else if (agg) {
      if (c.high > agg.high) agg.high = c.high;
      if (c.low < agg.low) agg.low = c.low;
      agg.close = c.close;
      agg.volume += c.volume;
    }
  }
  if (agg) result.push(agg);
  return result;
}
