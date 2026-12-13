import test from 'node:test';
import assert from 'node:assert/strict';
import {sanitizeErrorMessage} from './securityUtils';

test('sanitizeErrorMessage redacts Twelve Data apikey query params and Telegram bot paths', () => {
  const tdErr = new Error(
    'Fetch failed for https://api.twelvedata.com/time_series?symbol=XAU/USD&apikey=td_live_secret_987654&interval=5min'
  );
  const cleanTd = sanitizeErrorMessage(tdErr);
  assert.equal(cleanTd.includes('td_live_secret_987654'), false);
  assert.equal(cleanTd.includes('apikey=[REDACTED]'), true);

  const tgErr = new Error('Timeout calling https://api.telegram.org/bot123456789:AAH_secret_token_XYZ/sendMessage');
  const cleanTg = sanitizeErrorMessage(tgErr);
  assert.equal(cleanTg.includes('AAH_secret_token_XYZ'), false);
  assert.equal(cleanTg.includes('/bot[REDACTED]'), true);
});

test('sanitizeErrorMessage redacts literal env secrets and bearer tokens', () => {
  const prev = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'ultra_secret_cron_val_42';
  try {
    const cleaned = sanitizeErrorMessage('Rejected token ultra_secret_cron_val_42 with Bearer abc.def.ghi');
    assert.equal(cleaned.includes('ultra_secret_cron_val_42'), false);
    assert.equal(cleaned.includes('abc.def.ghi'), false);
    assert.equal(cleaned.includes('[REDACTED]'), true);
  } finally {
    if (prev === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prev;
  }
});
