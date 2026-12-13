import React, {useEffect, useMemo, useState} from 'react';
import {
  AlertTriangle,
  BellOff,
  CalendarClock,
  ChevronRight,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type {MacroEventCategory, MacroNewsEvent} from '../../shared/types';
import {
  buildQuickMacroTemplates,
  evaluateNewsBlackout,
  formatIsoToIstDisplay,
  getIstDateAndTimeParts,
  istDateTimeToIso,
  MACRO_CATEGORIES,
} from '../utils/journalAndNews';

interface NewsBlackoutShieldProps {
  events: MacroNewsEvent[];
  pauseAlertsDuringBlackout: boolean;
  onAddEvent: (input: {
    title: string;
    category: MacroEventCategory;
    scheduledAtIso: string;
  }) => Promise<void>;
  onDeleteEvent: (id: string) => Promise<void>;
  onTogglePauseAlerts: (pause: boolean) => Promise<void>;
  className?: string;
}

export const NewsBlackoutShield: React.FC<NewsBlackoutShieldProps> = ({
  events,
  pauseAlertsDuringBlackout,
  onAddEvent,
  onDeleteEvent,
  onTogglePauseAlerts,
  className = '',
}) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const defaultIst = useMemo(() => getIstDateAndTimeParts(new Date()), []);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<MacroEventCategory>('US CPI');
  const [dateYmd, setDateYmd] = useState(defaultIst.dateYmd);
  const [timeHm, setTimeHm] = useState('19:00');

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!modalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModalOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modalOpen]);

  const status = useMemo(() => evaluateNewsBlackout(events, now), [events, now]);
  const quickTemplates = useMemo(() => buildQuickMacroTemplates(now), [now]);

  const handleQuickAdd = async (tpl: (typeof quickTemplates)[number]) => {
    setSaving(true);
    setFormError(null);
    try {
      await onAddEvent({
        title: tpl.title,
        category: tpl.category,
        scheduledAtIso: tpl.scheduledAtIso,
      });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to add macro event');
    } finally {
      setSaving(false);
    }
  };

  const handleAddCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const cleanTitle = title.trim() || `${category} Release`;
    const iso = istDateTimeToIso(dateYmd, timeHm);
    if (!iso) {
      setFormError('Please select a valid IST date and time.');
      return;
    }
    setSaving(true);
    try {
      await onAddEvent({
        title: cleanTitle,
        category,
        scheduledAtIso: iso,
      });
      setTitle('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to schedule event');
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async () => {
    setToggling(true);
    try {
      await onTogglePauseAlerts(!pauseAlertsDuringBlackout);
    } finally {
      setToggling(false);
    }
  };

  const formatCountdown = (mins: number | null) => {
    if (mins === null) return '';
    if (mins < 60) return `in ${mins}m`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h < 24) return `in ${h}h ${m}m`;
    const d = Math.floor(h / 24);
    return `in ${d}d ${h % 24}h`;
  };

  const sortedEvents = useMemo(
    () => [...events].sort((a, b) => Date.parse(a.scheduledAtIso) - Date.parse(b.scheduledAtIso)),
    [events]
  );

  return (
    <>
      {/* News Flash / Blackout Shield Bar */}
      {status.inBlackout && status.activeEvent ? (
        <div
          role="alert"
          data-testid="news-blackout-active-banner"
          className={`rounded-2xl border border-rose-500/55 bg-gradient-to-r from-[#2D0C18] via-[#210D1B] to-[#0D0E1F] px-3.5 py-2.5 flex items-center justify-between gap-2.5 shadow-lg ${className}`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-rose-500/20 border border-rose-400/45 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-4 h-4 text-rose-400" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-mono font-bold text-rose-200 whitespace-nowrap">
                  NEWS BLACKOUT
                </span>
                {pauseAlertsDuringBlackout && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-mono text-amber-300 whitespace-nowrap">
                    <BellOff className="w-2.5 h-2.5" /> Paused
                  </span>
                )}
              </div>
              <div className="text-xs font-semibold text-white mt-0.5 truncate">
                {status.activeEvent.title}
              </div>
              <div className="text-[10px] text-amber-200/90 mt-0.5 truncate">
                {status.phase === 'PRE_EVENT'
                  ? `Release in ${Math.abs(status.minutesDelta || 0)}m · wait ${status.minutesRemainingInBlackout}m`
                  : `${status.minutesRemainingInBlackout}m left in blackout`}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setModalOpen(true)}
            aria-label="Manage Blackout Shield"
            className="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-xs font-semibold text-rose-100 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
          >
            Manage
          </button>
        </div>
      ) : (
        <button
          type="button"
          data-testid="news-blackout-shield-bar"
          onClick={() => setModalOpen(true)}
          className={`w-full text-left glass-card hover:border-emerald-400/35 rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2.5 transition-all duration-150 cursor-pointer group ${className}`}
        >
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4 text-emerald-300" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white whitespace-nowrap">News Flash</span>
                <span className="text-[10px] font-mono text-emerald-300 whitespace-nowrap">
                  Clear · {events.length} guarded
                </span>
              </div>
              <div className="text-[11px] text-slate-400 truncate mt-0.5">
                {status.nextUpcomingEvent ? (
                  <>
                    <span className="text-slate-200">{status.nextUpcomingEvent.title}</span>{' '}
                    <span className="font-mono text-amber-300/90">
                      ({formatCountdown(status.minutesUntilNext)})
                    </span>
                  </>
                ) : (
                  'Tap to schedule CPI / NFP / FOMC blackout guard'
                )}
              </div>
            </div>
          </div>

          <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-white group-hover:translate-x-0.5 transition-all shrink-0" />
        </button>
      )}

      {/* Expandable News Blackout Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="High-Impact Gold News Blackout Guard"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-3 sm:p-5"
          onClick={() => setModalOpen(false)}
        >
          <div
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-indigo-300/20 bg-[#0A0B18] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="sticky top-0 z-10 bg-[#0A0B18]/95 backdrop-blur-md px-4 sm:px-5 py-3.5 border-b border-indigo-300/12 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-amber-500/15 border border-amber-500/35 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-4 h-4 text-amber-400" />
                </div>
                <div className="min-w-0">
                  <h2 className="font-display font-bold text-sm sm:text-base text-slate-100 truncate">
                    Gold Macro News Blackout Guard (IST)
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    Warns 15 min before through 30 min after Tier-1 Gold catalysts.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close News Blackout Guard modal"
                className="min-h-[44px] min-w-[44px] rounded-lg border border-[#1E293B] bg-[#0F172A] hover:bg-[#1E293B] text-slate-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-5">
              {/* Optional Toggle: Pause Automated Telegram Alerts During News Blackouts */}
              <div className="rounded-xl border border-[#1E293B] bg-[#0F172A] p-3.5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-semibold text-slate-100">
                    Pause Automated Telegram Alerts During News Blackouts
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    When enabled, scheduled cron scans hold Telegram alerts from -15m before to +30m after any saved event.
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={pauseAlertsDuringBlackout}
                  aria-label="Pause Automated Telegram Alerts During News Blackouts"
                  disabled={toggling}
                  onClick={handleToggle}
                  className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                    pauseAlertsDuringBlackout
                      ? 'bg-amber-500 border-amber-400'
                      : 'bg-slate-800 border-slate-600'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                      pauseAlertsDuringBlackout ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {/* Quick-Add Weekly Macro Templates */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-200 uppercase tracking-wider">
                  Quick-Add Recurring Gold Catalysts (IST)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {quickTemplates.map((tpl) => (
                    <button
                      key={tpl.category}
                      type="button"
                      disabled={saving}
                      onClick={() => handleQuickAdd(tpl)}
                      className="min-h-[44px] text-left rounded-lg border border-[#1E293B] bg-[#0F172A] hover:border-amber-500/45 hover:bg-amber-500/5 px-3 py-2 flex items-center justify-between gap-2 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-100 truncate">
                          {tpl.category} · <span className="text-amber-300 font-mono">{tpl.istTimeLabel}</span>
                        </div>
                        <div className="text-[11px] text-slate-400 truncate">
                          Next: {formatIsoToIstDisplay(tpl.scheduledAtIso)}
                        </div>
                      </div>
                      <Plus className="w-4 h-4 text-amber-400 shrink-0" />
                    </button>
                  ))}
                </div>
              </div>

              {/* Custom IST Event Scheduler */}
              <form
                onSubmit={handleAddCustom}
                className="rounded-xl border border-[#1E293B] bg-[#0F172A]/80 p-3.5 space-y-3"
              >
                <div className="text-xs font-semibold text-slate-200 uppercase tracking-wider">
                  Schedule Custom Macro Event (IST)
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="news-category" className="block text-[11px] text-slate-400 mb-1">
                      Catalyst Type
                    </label>
                    <select
                      id="news-category"
                      value={category}
                      onChange={(e) => setCategory(e.target.value as MacroEventCategory)}
                      className="w-full min-h-[44px] rounded-lg bg-[#070B14] border border-[#1E293B] px-3 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                    >
                      {MACRO_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="news-title" className="block text-[11px] text-slate-400 mb-1">
                      Event Label
                    </label>
                    <input
                      id="news-title"
                      type="text"
                      value={title}
                      maxLength={100}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="e.g. US Core CPI YoY"
                      className="w-full min-h-[44px] rounded-lg bg-[#070B14] border border-[#1E293B] px-3 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500"
                    />
                  </div>

                  <div>
                    <label htmlFor="news-date-ist" className="block text-[11px] text-slate-400 mb-1">
                      Date (IST)
                    </label>
                    <input
                      id="news-date-ist"
                      type="date"
                      required
                      value={dateYmd}
                      onChange={(e) => setDateYmd(e.target.value)}
                      className="w-full min-h-[44px] rounded-lg bg-[#070B14] border border-[#1E293B] px-3 text-xs font-mono text-slate-100 focus:outline-none focus:border-amber-500"
                    />
                  </div>

                  <div>
                    <label htmlFor="news-time-ist" className="block text-[11px] text-slate-400 mb-1">
                      Time (IST 24h, e.g. 19:00)
                    </label>
                    <input
                      id="news-time-ist"
                      type="time"
                      required
                      value={timeHm}
                      onChange={(e) => setTimeHm(e.target.value)}
                      className="w-full min-h-[44px] rounded-lg bg-[#070B14] border border-[#1E293B] px-3 text-xs font-mono text-slate-100 focus:outline-none focus:border-amber-500"
                    />
                  </div>
                </div>

                {formError && <div className="text-xs text-red-400">{formError}</div>}

                <button
                  type="submit"
                  disabled={saving}
                  className="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#070B14] text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Plus className="w-4 h-4" />
                  {saving ? 'Adding Event...' : 'Add High-Impact IST Event'}
                </button>
              </form>

              {/* Scheduled Events List */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-200 uppercase tracking-wider">
                  Scheduled Macro Calendar ({sortedEvents.length})
                </div>

                {sortedEvents.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#1E293B] bg-[#070B14]/60 p-6 text-center space-y-2">
                    <svg
                      viewBox="0 0 64 64"
                      className="w-12 h-12 mx-auto text-slate-600"
                      fill="none"
                      aria-hidden="true"
                    >
                      <rect
                        x="10"
                        y="14"
                        width="44"
                        height="38"
                        rx="8"
                        stroke="currentColor"
                        strokeWidth="2.5"
                      />
                      <path d="M10 25H54" stroke="currentColor" strokeWidth="2.5" />
                      <path
                        d="M22 10V18M42 10V18"
                        stroke="#F59E0B"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                      />
                      <circle cx="32" cy="38" r="6" stroke="#10B981" strokeWidth="2.5" />
                      <path
                        d="M29.5 38L31.2 39.8L34.8 36.2"
                        stroke="#10B981"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                    <div className="text-xs font-medium text-slate-300">No macro events scheduled yet</div>
                    <p className="text-[11px] text-slate-500 max-w-sm mx-auto">
                      Use the 1-click 7:00 PM IST templates above at the start of each week so the Blackout Shield protects you around CPI, PPI, NFP, and FOMC spikes.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {sortedEvents.map((ev) => {
                      const evCheck = evaluateNewsBlackout([ev], now);
                      return (
                        <div
                          key={ev.id}
                          className={`rounded-lg border px-3 py-2.5 flex items-center justify-between gap-3 ${
                            evCheck.inBlackout
                              ? 'border-red-500/50 bg-red-500/10'
                              : 'border-[#1E293B] bg-[#0F172A]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                                {ev.category}
                              </span>
                              {evCheck.inBlackout && (
                                <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-red-500/25 text-red-200 border border-red-500/45">
                                  ACTIVE BLACKOUT
                                </span>
                              )}
                              <span className="text-xs font-semibold text-slate-100 truncate">
                                {ev.title}
                              </span>
                            </div>
                            <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                              {formatIsoToIstDisplay(ev.scheduledAtIso)}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => onDeleteEvent(ev.id)}
                            aria-label={`Remove macro event ${ev.title}`}
                            className="min-h-[44px] min-w-[44px] rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-500/10 flex items-center justify-center transition-colors cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
