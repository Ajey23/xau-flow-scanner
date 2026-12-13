/**
 * Security utilities for preventing accidental leakage of server-side secrets
 * (Twelve Data API key, Telegram Bot token, Telegram chat IDs, Cron secret)
 * in error messages, fallback banners, or HTTP responses.
 */

export function sanitizeErrorMessage(err: unknown, fallback = 'Unexpected server error'): string {
  const raw =
    typeof err === 'string'
      ? err
      : err instanceof Error
        ? err.message
        : fallback;

  if (!raw || typeof raw !== 'string') return fallback;

  let clean = raw;

  // Strip known query parameter secrets & Telegram bot token URL paths
  clean = clean.replace(/([?&](?:apikey|api_key|token|secret)=)[^&\s"'<>]+/gi, '$1[REDACTED]');
  clean = clean.replace(/\/bot\d+:[A-Za-z0-9_-]+/g, '/bot[REDACTED]');
  clean = clean.replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, 'Bearer [REDACTED]');

  // Redact literal configured env secret values if present in any error message
  const secretEnvVars = [
    process.env.TWELVE_DATA_API_KEY,
    process.env.TELEGRAM_BOT_TOKEN,
    process.env.CRON_SECRET,
  ];
  for (const val of secretEnvVars) {
    const trimmed = (val || '').trim();
    if (trimmed.length >= 6) {
      clean = clean.split(trimmed).join('[REDACTED]');
    }
  }

  // Redact configured chat IDs if longer than 5 digits
  const chatIds = (process.env.TELEGRAM_CHAT_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length >= 6);
  for (const cid of chatIds) {
    clean = clean.split(cid).join('[REDACTED_CHAT]');
  }

  return clean.slice(0, 260);
}

/**
 * Escapes HTML special characters for safe interpolation inside Telegram HTML messages.
 */
export function escapeHtml(input: string): string {
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

