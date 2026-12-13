import React, {useEffect, useState} from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Play,
  RotateCcw,
  Save,
  Send,
  Shield,
} from 'lucide-react';
import type {
  H1DataSource,
  PresetId,
  ScannerLogEntry,
  StateBackendType,
  StrategyConfig,
  SystemSecretsStatus,
  ToastMessage,
  VwapWeighting,
} from '../../shared/types';
import {auth} from '../firebase';
import {PWAInstallButton} from './PWAInstallButton';

interface SettingsAlertsTabProps {
  config: StrategyConfig;
  preset: PresetId;
  secretsStatus: SystemSecretsStatus | null;
  h1Source?: H1DataSource | null;
  h1BarCount?: number;
  h1CachedAt?: string | null;
  onSelectPreset: (p: PresetId) => void;
  onApplyCustomConfig: (next: Partial<StrategyConfig>) => Promise<void>;
  onResetDefaults: () => Promise<void>;
  onRefreshStatus: () => Promise<SystemSecretsStatus | null>;
  onSyncScannerState?: (status: SystemSecretsStatus) => Promise<void>;
  onNotify?: (toast: Omit<ToastMessage, 'id'>) => void;
}

const PRESET_OPTIONS: Array<{
  id: PresetId;
  title: string;
  subtitle: string;
  summary: string;
}> = [
  {
    id: 'balanced',
    title: 'Balanced Institutional (Step 1)',
    subtitle: 'Default · H1 Trend + Slope · Modules A & B',
    summary: 'ADX >= 18 · Stretch <= 1.50*ATR · Min SL $6 · TP1 60% @ 1.25R · TP2 40% @ 2.25R',
  },
  {
    id: 'sniper',
    title: 'High-Accuracy Sniper',
    subtitle: 'H4 + H1 Confluence · Module A Only',
    summary: 'ADX >= 20 · Stretch <= 1.25*ATR · Min SL $8 · TP1 65% @ 0.65R · TP2 35% @ 1.75R',
  },
  {
    id: 'ultra',
    title: 'Ultra-High WR Lock',
    subtitle: 'H4 + H1 Strict · Module A Only',
    summary: 'ADX >= 21 · Stretch <= 1.10*ATR · Min SL $8 · TP1 75% @ 0.38R · TP2 25% @ 1.20R',
  },
];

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

function formatScanTimeIST(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const formatted = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(d);
  return `${formatted} IST`;
}

export const SettingsAlertsTab: React.FC<SettingsAlertsTabProps> = ({
  config,
  preset,
  secretsStatus,
  h1Source,
  h1BarCount,
  h1CachedAt,
  onSelectPreset,
  onApplyCustomConfig,
  onResetDefaults,
  onRefreshStatus,
  onSyncScannerState,
  onNotify,
}) => {
  const [draft, setDraft] = useState<StrategyConfig>(config);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [tgResult, setTgResult] = useState<{
    ok: boolean;
    message: string;
    sentCount?: number;
    failedCount?: number;
    chatCount?: number;
    previewHtml?: string;
  } | null>(null);
  const [tgSending, setTgSending] = useState(false);

  const [scanResult, setScanResult] = useState<{
    ok: boolean;
    scannedAt?: string;
    regime?: string;
    signalFound?: boolean;
    alertSent?: boolean;
    source?: string;
    h1Source?: H1DataSource;
    stateBackend?: StateBackendType;
    message: string;
  } | null>(null);
  const [scanning, setScanning] = useState(false);

  const [summaryResult, setSummaryResult] = useState<{
    ok: boolean;
    message: string;
    previewHtml?: string;
  } | null>(null);
  const [summarySending, setSummarySending] = useState(false);

  const [copiedCron, setCopiedCron] = useState(false);
  const [copiedSummaryCron, setCopiedSummaryCron] = useState(false);

  useEffect(() => {
    setDraft(config);
  }, [config]);

  const cronUrlTemplate =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/cron/scan?token=YOUR_CRON_SECRET`
      : 'https://<current-host>/api/cron/scan?token=YOUR_CRON_SECRET';

  const summaryCronUrlTemplate =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/cron/summary?token=YOUR_CRON_SECRET`
      : 'https://<current-host>/api/cron/summary?token=YOUR_CRON_SECRET';

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveNotice(null);
    try {
      await onApplyCustomConfig(draft);
      setSaveNotice('Synced settings saved to live scanner and Firestore (config/strategy).');
      onNotify?.({
        variant: 'success',
        title: 'Strategy Settings Saved',
        description: 'Synced across live scanner and cloud preferences.',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save settings.';
      setSaveNotice(msg);
      onNotify?.({variant: 'error', title: 'Save Failed', description: msg});
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    setSaveNotice(null);
    try {
      await onResetDefaults();
      setSaveNotice('Restored Balanced Institutional (Step 1) defaults.');
      onNotify?.({
        variant: 'info',
        title: 'Defaults Restored',
        description: 'Balanced Institutional (Step 1) parameters active.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSendTestTelegram = async () => {
    setTgSending(true);
    setTgResult(null);
    try {
      const res = await fetch('/api/telegram/test', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({preset}),
      });
      const data = (await res.json()) as {
        ok: boolean;
        message: string;
        sentCount?: number;
        failedCount?: number;
        chatCount?: number;
        previewHtml?: string;
      };
      setTgResult(data);
      onNotify?.({
        variant: data.ok ? 'success' : 'warning',
        title: data.ok ? 'Test Telegram Alert Sent' : 'Telegram Alert Notice',
        description: data.message,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error';
      setTgResult({ok: false, message: msg});
      onNotify?.({variant: 'error', title: 'Telegram Request Failed', description: msg});
    } finally {
      setTgSending(false);
    }
  };

  const handleRunLiveScan = async () => {
    setScanning(true);
    setScanResult(null);
    try {
      const headers: Record<string, string> = {'Content-Type': 'application/json'};
      if (auth.currentUser) {
        const idToken = await auth.currentUser.getIdToken().catch(() => null);
        if (idToken) headers.Authorization = `Bearer ${idToken}`;
      }
      const res = await fetch('/api/cron/manual', {
        method: 'POST',
        headers,
        body: JSON.stringify({force: true}),
      });
      const data = (await res.json()) as {
        ok: boolean;
        scannedAt?: string;
        regime?: string;
        signalFound?: boolean;
        alertSent?: boolean;
        source?: string;
        h1Source?: H1DataSource;
        stateBackend?: StateBackendType;
        message: string;
      };
      setScanResult(data);
      onNotify?.({
        variant: data.signalFound ? 'success' : 'info',
        title: data.signalFound ? 'Fresh Signal Confirmed' : 'Live Scan Completed',
        description: data.message,
      });
      const latestStatus = await onRefreshStatus();
      if (latestStatus && onSyncScannerState) {
        await onSyncScannerState(latestStatus);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Live scan error';
      setScanResult({ok: false, message: msg});
      onNotify?.({variant: 'error', title: 'Live Scan Failed', description: msg});
    } finally {
      setScanning(false);
    }
  };

  const handleSendDailySummary = async () => {
    setSummarySending(true);
    setSummaryResult(null);
    try {
      const res = await fetch('/api/cron/summary/test', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({period: 'daily'}),
      });
      const data = (await res.json()) as {
        ok: boolean;
        message: string;
        previewHtml?: string;
      };
      setSummaryResult(data);
      onNotify?.({
        variant: data.ok ? 'success' : 'warning',
        title: data.ok ? 'Daily Summary Sent to Telegram' : 'Daily Summary Notice',
        description: data.message,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Summary request failed';
      setSummaryResult({ok: false, message: msg});
      onNotify?.({variant: 'error', title: 'Summary Failed', description: msg});
    } finally {
      setSummarySending(false);
    }
  };

  const handleCopyCron = async () => {
    const ok = await copyTextSafe(cronUrlTemplate);
    if (ok) {
      setCopiedCron(true);
      onNotify?.({
        variant: 'success',
        title: 'Scanner Cron URL Copied',
        description: 'Replace YOUR_CRON_SECRET with your configured secret on cron-job.org.',
      });
      window.setTimeout(() => setCopiedCron(false), 2500);
    }
  };

  const handleCopySummaryCron = async () => {
    const ok = await copyTextSafe(summaryCronUrlTemplate);
    if (ok) {
      setCopiedSummaryCron(true);
      onNotify?.({
        variant: 'success',
        title: 'Daily Summary Cron URL Copied',
        description: 'Schedule at 22:30 IST (Mon–Fri) or add &period=weekly for Sunday recaps.',
      });
      window.setTimeout(() => setCopiedSummaryCron(false), 2500);
    }
  };

  const recentLogs: ScannerLogEntry[] = secretsStatus?.recentAlerts ?? [];
  const activePresetInfo = PRESET_OPTIONS.find((p) => p.id === preset) ?? PRESET_OPTIONS[0];
  const resolvedH1Source: H1DataSource | null =
    h1Source ?? secretsStatus?.h1Source ?? null;
  const resolvedH1BarCount = h1BarCount ?? secretsStatus?.h1BarCount ?? 0;
  const resolvedH1CachedAt = h1CachedAt ?? secretsStatus?.h1CachedAt ?? null;
  const h1BadgeLabel =
    resolvedH1Source === 'NATIVE_1H'
      ? 'H1: Native 1h'
      : resolvedH1Source === 'RESAMPLED_FALLBACK'
        ? 'H1: Resampled Fallback'
        : 'H1: Pending';
  const h1BadgeTitle =
    resolvedH1Source === 'NATIVE_1H'
      ? `Native Twelve Data 1h cache active (${resolvedH1BarCount.toLocaleString('en-US')} bars${
          resolvedH1CachedAt ? ` · cached ${formatScanTimeIST(resolvedH1CachedAt)}` : ''
        })`
      : resolvedH1Source === 'RESAMPLED_FALLBACK'
        ? `Using resampled 1h fallback from cached 5m bars (${resolvedH1BarCount.toLocaleString('en-US')} bars)`
        : 'Waiting for first live H1 fetch';

  const resolvedStateBackend: StateBackendType =
    scanResult?.stateBackend ?? secretsStatus?.stateBackend ?? 'EPHEMERAL_TMP';
  const freshGuardMins = Math.round((secretsStatus?.freshAlertWindowSec ?? 360) / 60);

  return (
    <div className="p-3 sm:p-5 max-w-[1600px] mx-auto space-y-5">
      {/* Header */}
      <section className="glass-card-violet rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-slate-100">Settings, Live Feed &amp; Telegram Alerts</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Verify server-side Secrets, run live XAU/USD scans, automate free 5-minute Cloud Run cron alerts, and sync Step 1 inputs.
          </p>
        </div>
        <PWAInstallButton />
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left 6 cols: Connection Health + Live Bot Controls + Live Scanner Log + Free Cron Setup */}
        <div className="xl:col-span-6 space-y-5">
          {/* 1. Connection Health Card (4 Explicit Server Secrets + State Backend) */}
          <section
            aria-label="Connection health card"
            data-testid="connection-health-card"
            className="glass-card rounded-2xl overflow-hidden"
          >
            <div className="px-4 py-3.5 border-b border-indigo-300/14 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-amber-400 shrink-0" />
                <h2 className="text-sm font-semibold text-slate-100">Connection Health</h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  data-testid="state-backend-badge"
                  title={
                    resolvedStateBackend === 'FIRESTORE_CLIENT'
                      ? `Firestore client-synced state active + ${freshGuardMins}m fresh-bar anti-duplicate guard`
                      : `Starter-Tier /tmp warm cache + locked Balanced Step 1 defaults + ${freshGuardMins}m fresh-bar anti-duplicate guard`
                  }
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-[11px] font-mono font-semibold border whitespace-nowrap ${
                    resolvedStateBackend === 'FIRESTORE_CLIENT'
                      ? 'bg-cyan-500/12 border-cyan-400/35 text-cyan-300'
                      : 'bg-indigo-500/12 border-indigo-400/35 text-indigo-200'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      resolvedStateBackend === 'FIRESTORE_CLIENT' ? 'bg-cyan-400' : 'bg-indigo-300'
                    }`}
                  />
                  <span>State: {resolvedStateBackend}</span>
                </span>
                <span
                  data-testid="h1-source-badge"
                  title={h1BadgeTitle}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-[11px] font-mono font-semibold border whitespace-nowrap ${
                    resolvedH1Source === 'NATIVE_1H'
                      ? 'bg-emerald-500/12 border-emerald-400/35 text-emerald-300'
                      : resolvedH1Source === 'RESAMPLED_FALLBACK'
                        ? 'bg-amber-500/12 border-amber-400/35 text-amber-300'
                        : 'bg-slate-500/12 border-slate-400/25 text-slate-300'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      resolvedH1Source === 'NATIVE_1H'
                        ? 'bg-emerald-400'
                        : resolvedH1Source === 'RESAMPLED_FALLBACK'
                          ? 'bg-amber-400'
                          : 'bg-slate-400'
                    }`}
                  />
                  <span>{h1BadgeLabel}</span>
                </span>
                <span className="text-[11px] font-mono text-slate-400 hidden sm:inline">
                  Server-side process.env only
                </span>
              </div>
            </div>

            <div className="divide-y divide-indigo-300/12 px-4 text-xs">
              <SecretHealthRow
                name="TWELVE_DATA_API_KEY"
                configured={Boolean(secretsStatus?.twelveDataConfigured)}
                detail={
                  secretsStatus?.twelveDataConfigured
                    ? resolvedH1Source === 'NATIVE_1H'
                      ? `Live XAU/USD enabled · Native 1h cache: ${resolvedH1BarCount.toLocaleString('en-US')} bars${
                          resolvedH1CachedAt ? ` (${formatScanTimeIST(resolvedH1CachedAt)})` : ''
                        }`
                      : 'Live XAU/USD feed enabled (unified 60m cache shared by Chart, Demo ₹ & Audit)'
                    : 'Required in server Secrets for LIVE XAU/USD candles & quotes'
                }
              />
              <SecretHealthRow
                name="TELEGRAM_BOT_TOKEN"
                configured={Boolean(secretsStatus?.telegramBotTokenConfigured)}
                detail={
                  secretsStatus?.telegramBotTokenConfigured
                    ? 'Bot API token loaded on server'
                    : 'Add @BotFather token in AI Studio Secrets'
                }
              />
              <SecretHealthRow
                name="TELEGRAM_CHAT_IDS"
                configured={Boolean(secretsStatus?.telegramChatIdsConfigured)}
                detail={
                  secretsStatus?.telegramChatIdsConfigured
                    ? `${secretsStatus.telegramChatCount} chat ID${secretsStatus.telegramChatCount === 1 ? '' : 's'} ready for dispatch`
                    : 'Comma-separated personal or group chat IDs'
                }
              />
              <SecretHealthRow
                name="CRON_SECRET"
                configured={Boolean(secretsStatus?.cronSecretConfigured)}
                detail={
                  secretsStatus?.cronSecretConfigured
                    ? 'GET /api/cron/scan & /api/cron/summary protected with timing-safe token check'
                    : 'Set a random string in Secrets before enabling cron-job.org'
                }
              />
              <SecretHealthRow
                name={`SCANNER_STATE (${resolvedStateBackend})`}
                configured={true}
                detail={
                  resolvedStateBackend === 'FIRESTORE_CLIENT'
                    ? `Hydrated from Firestore client sync · Locked Balanced Step 1 fallback + ${freshGuardMins}m fresh-bar anti-duplicate guard`
                    : `Starter-Tier /tmp warm cache · Locked Balanced Step 1 defaults + ${freshGuardMins}m fresh-bar anti-duplicate guard`
                }
              />
            </div>

            {/* Action Buttons: Test Telegram, Run Live Scan, Send Daily Summary */}
            <div className="p-4 border-t border-indigo-300/14 bg-[#080917]/80 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <button
                  type="button"
                  data-testid="send-test-telegram-btn"
                  onClick={handleSendTestTelegram}
                  disabled={tgSending}
                  className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-500 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5 shrink-0" />
                  <span>{tgSending ? 'Sending...' : 'Test Signal Alert'}</span>
                </button>

                <button
                  type="button"
                  data-testid="run-live-scan-btn"
                  onClick={handleRunLiveScan}
                  disabled={scanning}
                  className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-amber-500 text-slate-950 text-xs font-semibold hover:bg-amber-400 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5 shrink-0" />
                  <span>{scanning ? 'Scanning...' : 'Run Live Scan Now'}</span>
                </button>

                <button
                  type="button"
                  data-testid="send-daily-summary-btn"
                  onClick={handleSendDailySummary}
                  disabled={summarySending}
                  className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-500 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5 shrink-0" />
                  <span>{summarySending ? 'Sending...' : 'Send Daily Summary Now'}</span>
                </button>
              </div>

              {secretsStatus?.activeSignal && (
                <div
                  data-testid="active-lifecycle-tracker-banner"
                  className="rounded-lg border border-cyan-500/35 bg-cyan-500/10 p-3 text-xs text-cyan-200 space-y-1"
                >
                  <div className="font-semibold flex items-center justify-between gap-2">
                    <span>
                      Active Lifecycle Tracker: {secretsStatus.activeSignal.direction === 'CALL' ? 'BUY' : 'SELL'} @ $
                      {secretsStatus.activeSignal.entryPrice.toFixed(2)}
                    </span>
                    <span className="font-mono text-[11px] text-cyan-300">
                      {secretsStatus.activeSignal.tp1Hit ? 'TP1 HIT · BE+ LOCKED' : 'MONITORING TP1/SL'}
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-cyan-300/80">
                    SL ${secretsStatus.activeSignal.stopLoss.toFixed(2)} · TP1 $
                    {secretsStatus.activeSignal.tp1Price.toFixed(2)} · TP2 $
                    {secretsStatus.activeSignal.tp2Price.toFixed(2)} · Alerts fired:{' '}
                    {secretsStatus.activeSignal.alertedStages.join(', ')}
                  </div>
                </div>
              )}

              {tgResult && (
                <div
                  data-testid="telegram-test-feedback"
                  className={`rounded-lg border p-3 text-xs space-y-2 ${
                    tgResult.ok
                      ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300'
                      : 'bg-amber-500/10 border-amber-500/35 text-amber-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 font-semibold">
                    <span>{tgResult.message}</span>
                    {typeof tgResult.chatCount === 'number' && (
                      <span className="font-mono text-[11px] opacity-80">
                        Chats: {tgResult.chatCount}
                      </span>
                    )}
                  </div>
                  {tgResult.previewHtml && (
                    <pre className="text-[11px] font-mono bg-[#060711] border border-indigo-300/14 rounded-md p-2.5 text-slate-300 overflow-x-auto whitespace-pre-wrap leading-relaxed">
                      {tgResult.previewHtml.replace(/<\/?b>/g, '')}
                    </pre>
                  )}
                </div>
              )}

              {summaryResult && (
                <div
                  data-testid="daily-summary-feedback"
                  className={`rounded-lg border p-3 text-xs space-y-2 ${
                    summaryResult.ok
                      ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300'
                      : 'bg-amber-500/10 border-amber-500/35 text-amber-200'
                  }`}
                >
                  <div className="font-semibold">{summaryResult.message}</div>
                  {summaryResult.previewHtml && (
                    <pre className="text-[11px] font-mono bg-[#060711] border border-indigo-300/14 rounded-md p-2.5 text-slate-300 overflow-x-auto whitespace-pre-wrap leading-relaxed">
                      {summaryResult.previewHtml.replace(/<\/?(b|i)>/g, '')}
                    </pre>
                  )}
                </div>
              )}

              {scanResult && (
                <div
                  data-testid="manual-scan-feedback"
                  className="rounded-lg border border-blue-500/35 bg-blue-500/10 p-3 text-xs text-blue-200 space-y-1"
                >
                  <div className="font-semibold">{scanResult.message}</div>
                  {scanResult.regime && (
                    <div className="font-mono text-[11px] text-blue-300/80">
                      Source: LIVE
                      {scanResult.h1Source === 'NATIVE_1H' ? ' · H1: Native 1h' : ''}
                      {scanResult.stateBackend ? ` · State: ${scanResult.stateBackend}` : ''} · Regime:{' '}
                      {scanResult.regime} · Signal: {scanResult.signalFound ? 'YES' : 'NONE'} · Alert Sent:{' '}
                      {scanResult.alertSent ? 'YES' : 'NO'}
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* 2. Live Scanner Log (Last 10 Automated & Manual Scans) */}
          <section
            aria-label="Live scanner log"
            data-testid="live-scanner-log"
            className="glass-card rounded-2xl overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-indigo-300/14 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-blue-400 shrink-0" />
                <h2 className="text-sm font-semibold text-slate-100">Live Scanner Log</h2>
              </div>
              <div className="flex items-center gap-2">
                <span
                  data-testid="scanner-h1-source-badge"
                  title={h1BadgeTitle}
                  className={`text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded border whitespace-nowrap ${
                    resolvedH1Source === 'NATIVE_1H'
                      ? 'bg-emerald-500/10 border-emerald-400/30 text-emerald-300'
                      : resolvedH1Source === 'RESAMPLED_FALLBACK'
                        ? 'bg-amber-500/10 border-amber-400/30 text-amber-300'
                        : 'bg-slate-500/10 border-slate-400/25 text-slate-400'
                  }`}
                >
                  {h1BadgeLabel}
                </span>
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  Last {recentLogs.length} / 10 scans
                </span>
              </div>
            </div>

            {recentLogs.length === 0 ? (
              <div className="p-5 text-center text-xs text-slate-400 space-y-1">
                <p className="font-medium text-slate-300">No scans recorded yet in this session.</p>
                <p>Tap &ldquo;Run Live Scan Now&rdquo; above or trigger your cron-job.org endpoint to inspect closed-bar outcomes.</p>
              </div>
            ) : (
              <div className="divide-y divide-indigo-300/12 max-h-[300px] overflow-y-auto">
                {recentLogs.map((log) => (
                  <div
                    key={log.id}
                    className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 text-xs hover:bg-slate-800/25 transition-colors"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
                        <span className="text-slate-200 font-semibold">{formatScanTimeIST(log.scannedAt)}</span>
                        <span className="text-slate-500">·</span>
                        <span className="text-slate-400 uppercase">{log.trigger}</span>
                        <span className="text-slate-500">·</span>
                        <span className={log.source === 'live' ? 'text-emerald-400' : 'text-amber-300'}>
                          {log.source.toUpperCase()}
                        </span>
                        {log.h1Source === 'NATIVE_1H' && (
                          <>
                            <span className="text-slate-500">·</span>
                            <span className="text-emerald-300">H1: Native 1h</span>
                          </>
                        )}
                        <span className="text-slate-500">·</span>
                        <span className="text-blue-300">{log.regime}</span>
                      </div>
                      <div className="text-slate-400 truncate">{log.summary}</div>
                    </div>

                    <span
                      className={`font-mono text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                        log.alertSent
                          ? 'text-emerald-400'
                          : log.signalFound
                            ? 'text-amber-300'
                            : 'text-slate-400'
                      }`}
                    >
                      {log.alertSent
                        ? `ALERT SENT (${log.direction || 'SIG'})`
                        : log.signalFound
                          ? `SIGNAL (${log.direction || 'SIG'})`
                          : log.regime === 'OFF-SESSION'
                            ? 'OFF-SESSION'
                            : 'NO SIGNAL'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 3. Free Cron Setup Card (cron-job.org + India IST Schedule) */}
          <section
            aria-label="Free cron setup card"
            data-testid="cron-setup-card"
            className="glass-card rounded-2xl p-4 space-y-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-amber-400 shrink-0" />
                <h2 className="text-sm font-semibold text-slate-100">Free Cron Setup (cron-job.org)</h2>
              </div>
              <span className="text-[11px] font-mono text-emerald-400">Scale-to-Zero Friendly</span>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              Wakes Cloud Run automatically every 5 minutes for live entry + TP1/TP2/BE+/SL/EOD lifecycle alerts, plus an optional Daily/Weekly INR performance recap.
            </p>

            {/* Copyable Scanner URL Template */}
            <div className="space-y-1.5">
              <label htmlFor="cron-url-input" className="block text-[11px] font-medium text-slate-400">
                1. 5-Minute Live Signal &amp; Trade Lifecycle Scanner (GET)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="cron-url-input"
                  type="text"
                  readOnly
                  value={cronUrlTemplate}
                  className="flex-1 min-w-0 rounded-lg bg-[#060711] border border-indigo-300/14 px-3 py-2 text-[11px] font-mono text-slate-200 focus:outline-none"
                />
                <button
                  type="button"
                  data-testid="copy-cron-url-btn"
                  onClick={handleCopyCron}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                    copiedCron
                      ? 'bg-emerald-500 text-slate-950'
                      : 'bg-[#060711] border border-indigo-300/14 text-slate-200 hover:border-amber-500/45 hover:text-amber-300'
                  }`}
                >
                  {copiedCron ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedCron ? 'Copied' : 'Copy URL'}</span>
                </button>
              </div>
            </div>

            {/* Copyable Daily/Weekly Summary URL Template */}
            <div className="space-y-1.5">
              <label htmlFor="cron-summary-url-input" className="block text-[11px] font-medium text-slate-400">
                2. Daily / Weekly Telegram Performance Summary (GET)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="cron-summary-url-input"
                  type="text"
                  readOnly
                  value={summaryCronUrlTemplate}
                  className="flex-1 min-w-0 rounded-lg bg-[#060711] border border-indigo-300/14 px-3 py-2 text-[11px] font-mono text-slate-200 focus:outline-none"
                />
                <button
                  type="button"
                  data-testid="copy-summary-cron-url-btn"
                  onClick={handleCopySummaryCron}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                    copiedSummaryCron
                      ? 'bg-emerald-500 text-slate-950'
                      : 'bg-[#060711] border border-indigo-300/14 text-slate-200 hover:border-emerald-500/45 hover:text-emerald-300'
                  }`}
                >
                  {copiedSummaryCron ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedSummaryCron ? 'Copied' : 'Copy URL'}</span>
                </button>
              </div>
            </div>

            {/* Recommended India (IST) Schedule */}
            <div className="rounded-lg bg-[#060711] border border-indigo-300/14 p-3 space-y-1.5 text-xs">
              <div className="font-semibold text-amber-300">Recommended India Schedule (IST)</div>
              <div className="font-mono text-[11px] text-slate-200 tabular-nums">
                Scanner: Every 5m · Mon–Fri · 12:30–02:30 IST (covers London, NY &amp; 16:45 NY EOD Auto-Flat)
              </div>
              <div className="font-mono text-[11px] text-emerald-300/90 tabular-nums">
                Summary: Daily at 22:30 IST (Mon–Fri) · Append &amp;period=weekly for Sunday recaps
              </div>
            </div>
          </section>
        </div>

        {/* Right 6 cols: Editable Step 1 Inputs + Synced Strategy Settings */}
        <section className="xl:col-span-6 space-y-4">
          <form
            onSubmit={handleSave}
            aria-label="Editable Step 1 strategy settings"
            data-testid="strategy-settings-form"
            className="glass-card rounded-2xl p-4 sm:p-5 space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-300/14 pb-3.5">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-slate-100">
                  Step 1 Strategy Inputs (Synced)
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Persisted to Firestore <span className="font-mono text-slate-300">config/strategy</span> and active live cron scanner.
                </p>
              </div>
            </div>

            {/* Preset Dropdown + Active Summary */}
            <div className="space-y-2.5">
              <label htmlFor="cfg-preset" className="block text-xs font-medium text-slate-300">
                Accuracy Mode Preset
              </label>
              <select
                id="cfg-preset"
                value={preset}
                onChange={(e) => onSelectPreset(e.target.value as PresetId)}
                className="w-full rounded-lg bg-[#060711] border border-indigo-300/14 px-3 py-2.5 text-xs sm:text-sm font-medium text-amber-300 focus:outline-none focus:border-amber-500 cursor-pointer"
              >
                {PRESET_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id} className="bg-[#060711] text-slate-100">
                    {opt.title}
                  </option>
                ))}
              </select>
              <div className="rounded-lg bg-[#060711] border border-indigo-300/14 px-3 py-2 text-[11px] space-y-0.5">
                <div className="text-slate-300 font-medium">{activePresetInfo.subtitle}</div>
                <div className="font-mono text-slate-400">{activePresetInfo.summary}</div>
              </div>
            </div>

            {/* Session VWAP Weighting (OANDA Tick-Volume Parity) */}
            <div className="space-y-1.5">
              <label htmlFor="cfg-vwap-weighting" className="block text-xs font-medium text-slate-300">
                Session VWAP Weighting (17:00 NY Reset)
              </label>
              <select
                id="cfg-vwap-weighting"
                data-testid="cfg-vwap-weighting"
                value={draft.vwapWeighting || 'range_proxy'}
                onChange={(e) =>
                  setDraft({...draft, vwapWeighting: e.target.value as VwapWeighting})
                }
                className="w-full rounded-lg bg-[#060711] border border-indigo-300/14 px-3 py-2.5 text-xs sm:text-sm font-medium text-slate-100 focus:outline-none focus:border-amber-500 cursor-pointer"
              >
                <option value="range_proxy" className="bg-[#060711] text-slate-100">
                  Range-Proxy (OANDA Match)
                </option>
                <option value="equal" className="bg-[#060711] text-slate-100">
                  Equal-Weight
                </option>
              </select>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Uses true API volume when available; on Twelve Data spot XAU/USD, Range-Proxy weights bars by activity range so London &amp; NY flow drives Session VWAP.
              </p>
            </div>

            {/* Session Windows (London / NY / Auto-Flat) */}
            <div className="space-y-2.5">
              <div className="text-xs font-semibold text-slate-200">London &amp; New York Session Windows</div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <TextField
                  id="cfg-ldn-start"
                  label="London Start"
                  value={draft.londonStart}
                  onChange={(v) => setDraft({...draft, londonStart: v})}
                />
                <TextField
                  id="cfg-ldn-end"
                  label="London End"
                  value={draft.londonEnd}
                  onChange={(v) => setDraft({...draft, londonEnd: v})}
                />
                <TextField
                  id="cfg-ny-start"
                  label="NY Start"
                  value={draft.nyStart}
                  onChange={(v) => setDraft({...draft, nyStart: v})}
                />
                <TextField
                  id="cfg-ny-end"
                  label="NY End"
                  value={draft.nyEnd}
                  onChange={(v) => setDraft({...draft, nyEnd: v})}
                />
                <TextField
                  id="cfg-flat"
                  label="Auto-Flat NY"
                  value={draft.autoFlatNy}
                  onChange={(v) => setDraft({...draft, autoFlatNy: v})}
                />
              </div>
            </div>

            {/* Core Filters: Min SL Floor, ADX, Body Ratio, Max Daily Signals, etc. */}
            <div className="space-y-2.5 pt-1 border-t border-indigo-300/14">
              <div className="text-xs font-semibold text-slate-200">Core Risk &amp; Signal Quality Filters</div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <NumField
                  id="cfg-sl-floor"
                  label="Min SL Floor ($/oz)"
                  value={draft.slMinDollars}
                  step={0.5}
                  min={2}
                  max={50}
                  onChange={(v) => setDraft({...draft, slMinDollars: v})}
                />
                <NumField
                  id="cfg-adx"
                  label="Dual ADX(14) Min"
                  value={draft.minAdx}
                  step={0.5}
                  min={5}
                  max={60}
                  onChange={(v) => setDraft({...draft, minAdx: v})}
                />
                <NumField
                  id="cfg-body"
                  label="Body Ratio Min"
                  value={draft.minReclaimBodyRatio}
                  step={0.02}
                  min={0.1}
                  max={0.9}
                  onChange={(v) => setDraft({...draft, minReclaimBodyRatio: v})}
                />
                <NumField
                  id="cfg-day-max"
                  label="Max Daily Signals"
                  value={draft.maxDailySignals}
                  step={1}
                  min={1}
                  max={12}
                  onChange={(v) => setDraft({...draft, maxDailySignals: v})}
                />
                <NumField
                  id="cfg-ldn-max"
                  label="Max London Signals"
                  value={draft.maxLondonSignals}
                  step={1}
                  min={1}
                  max={10}
                  onChange={(v) => setDraft({...draft, maxLondonSignals: v})}
                />
                <NumField
                  id="cfg-ny-max"
                  label="Max NY Signals"
                  value={draft.maxNySignals}
                  step={1}
                  min={1}
                  max={10}
                  onChange={(v) => setDraft({...draft, maxNySignals: v})}
                />
                <NumField
                  id="cfg-stretch"
                  label="Max EMA20 Stretch (ATR)"
                  value={draft.maxEma20StretchAtr}
                  step={0.05}
                  min={0.25}
                  max={5}
                  onChange={(v) => setDraft({...draft, maxEma20StretchAtr: v})}
                />
                <NumField
                  id="cfg-conv"
                  label="Close Conviction Min"
                  value={draft.minCloseConviction}
                  step={0.02}
                  min={0.2}
                  max={0.95}
                  onChange={(v) => setDraft({...draft, minCloseConviction: v})}
                />
                <NumField
                  id="cfg-breaker"
                  label="Daily Loss Breaker (R)"
                  value={draft.dailyLossBreakerR}
                  step={0.5}
                  min={-10}
                  max={-0.5}
                  onChange={(v) => setDraft({...draft, dailyLossBreakerR: v})}
                />
                <NumField
                  id="cfg-rsi-bull"
                  label="RSI(14) Bull Max"
                  value={draft.rsiBullMax}
                  step={1}
                  min={50}
                  max={95}
                  onChange={(v) => setDraft({...draft, rsiBullMax: v})}
                />
                <NumField
                  id="cfg-rsi-bear"
                  label="RSI(14) Bear Min"
                  value={draft.rsiBearMin}
                  step={1}
                  min={5}
                  max={50}
                  onChange={(v) => setDraft({...draft, rsiBearMin: v})}
                />
                <NumField
                  id="cfg-spike"
                  label="News Spike Guard (ATR)"
                  value={draft.maxSpikeAtr}
                  step={0.1}
                  min={1.5}
                  max={10}
                  onChange={(v) => setDraft({...draft, maxSpikeAtr: v})}
                />
                <NumField
                  id="cfg-vol-activity"
                  label="Min Volatility Activity (ATR / 20-Avg)"
                  value={draft.minVolActivity}
                  step={0.05}
                  min={0.1}
                  max={3.0}
                  onChange={(v) => setDraft({...draft, minVolActivity: v})}
                />
              </div>
            </div>

            {saveNotice && (
              <div
                data-testid="settings-save-notice"
                className="rounded-lg bg-emerald-500/10 border border-emerald-500/35 px-3 py-2 text-xs text-emerald-300"
              >
                {saveNotice}
              </div>
            )}

            {/* Save & Reset Action Row */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="submit"
                data-testid="save-synced-settings-btn"
                disabled={saving}
                className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-amber-500 text-slate-950 text-xs font-semibold hover:bg-amber-400 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Save className="w-4 h-4 shrink-0" />
                <span>{saving ? 'Saving...' : 'Save Synced Settings'}</span>
              </button>

              <button
                type="button"
                data-testid="reset-step1-defaults-btn"
                onClick={handleReset}
                disabled={saving}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-[#060711] border border-indigo-300/14 text-xs font-medium text-slate-300 hover:text-amber-300 hover:border-amber-500/40 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span>Reset to Balanced Step 1 Defaults</span>
              </button>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
};

const SecretHealthRow: React.FC<{name: string; configured: boolean; detail: string}> = ({
  name,
  configured,
  detail,
}) => (
  <div className="py-3 flex items-center justify-between gap-3">
    <div className="min-w-0">
      <div className="font-mono font-semibold text-slate-100 truncate">{name}</div>
      <div className="text-[11px] text-slate-400 mt-0.5">{detail}</div>
    </div>
    <span
      className={`inline-flex items-center gap-1.5 text-[11px] font-mono font-semibold whitespace-nowrap shrink-0 ${
        configured ? 'text-emerald-400' : 'text-amber-400'
      }`}
    >
      {configured ? (
        <>
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>Configured</span>
        </>
      ) : (
        <>
          <AlertTriangle className="w-3.5 h-3.5" />
          <span>Not Set in Secrets</span>
        </>
      )}
    </span>
  </div>
);

const NumField: React.FC<{
  id: string;
  label: string;
  value: number;
  step: number;
  min?: number;
  max?: number;
  onChange: (v: number) => void;
}> = ({id, label, value, step, min, max, onChange}) => (
  <div>
    <label htmlFor={id} className="block text-[11px] leading-snug text-slate-400 mb-1">
      {label}
    </label>
    <input
      id={id}
      type="number"
      step={step}
      min={min}
      max={max}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-full rounded-lg bg-[#060711] border border-indigo-300/14 px-2.5 py-2 text-xs font-mono tabular-nums text-slate-100 focus:outline-none focus:border-amber-500"
    />
  </div>
);

const TextField: React.FC<{
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
}> = ({id, label, value, onChange}) => (
  <div>
    <label htmlFor={id} className="block text-[11px] text-slate-400 mb-1 truncate">
      {label}
    </label>
    <input
      id={id}
      type="text"
      maxLength={5}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full rounded-lg bg-[#060711] border border-indigo-300/14 px-2.5 py-2 text-xs font-mono tabular-nums text-slate-100 focus:outline-none focus:border-amber-500"
    />
  </div>
);
