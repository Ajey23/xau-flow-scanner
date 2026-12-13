import {sanitizeErrorMessage} from './securityUtils.ts';

export interface TelegramDispatchResult {
  ok: boolean;
  sentCount: number;
  failedCount: number;
  message: string;
}

export function getTelegramConfig(): {token: string; chatIds: string[]; configured: boolean} {
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const rawChats = (process.env.TELEGRAM_CHAT_IDS || '').trim();
  const chatIds = rawChats
    .split(',')
    .map((id) => id.trim())
    .filter((id) => /^-?\d+$/.test(id));
  return {
    token,
    chatIds,
    configured: Boolean(token && chatIds.length > 0),
  };
}

/**
 * Sends a formatted HTML alert message to every configured Telegram chat ID.
 * Tokens never leave the server process.
 */
export async function sendTelegramHtmlAlert(htmlMessage: string): Promise<TelegramDispatchResult> {
  const cfg = getTelegramConfig();
  if (!cfg.token) {
    return {
      ok: false,
      sentCount: 0,
      failedCount: 0,
      message: 'TELEGRAM_BOT_TOKEN is not configured in server secrets.',
    };
  }
  if (cfg.chatIds.length === 0) {
    return {
      ok: false,
      sentCount: 0,
      failedCount: 0,
      message: 'TELEGRAM_CHAT_IDS is empty or has no valid numeric chat IDs.',
    };
  }

  const endpoint = `https://api.telegram.org/bot${cfg.token}/sendMessage`;
  let sentCount = 0;
  let failedCount = 0;
  let lastError = '';

  for (const chatId of cfg.chatIds) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          chat_id: chatId,
          text: htmlMessage,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      const data = (await res.json()) as {ok?: boolean; description?: string};
      if (res.ok && data.ok) {
        sentCount++;
      } else {
        failedCount++;
        lastError = sanitizeErrorMessage(data.description || `HTTP ${res.status}`, `HTTP ${res.status}`);
      }
    } catch (err) {
      failedCount++;
      lastError = sanitizeErrorMessage(err, 'Network error');
    }
  }

  if (sentCount > 0 && failedCount === 0) {
    return {
      ok: true,
      sentCount,
      failedCount,
      message: `Delivered alert to ${sentCount} Telegram chat${sentCount > 1 ? 's' : ''}.`,
    };
  }
  if (sentCount > 0) {
    return {
      ok: true,
      sentCount,
      failedCount,
      message: `Delivered to ${sentCount} chat(s); ${failedCount} failed (${lastError}).`,
    };
  }
  return {
    ok: false,
    sentCount,
    failedCount,
    message: `Telegram delivery failed: ${lastError || 'Unknown error'}`,
  };
}
