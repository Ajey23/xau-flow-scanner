import React, {useCallback, useEffect, useRef, useState} from 'react';
import type {
  AnalysisResponse,
  DemoHistoryTrade,
  DemoPosition,
  DemoTradingState,
  DemoWallet,
  HistoryWindow,
  LiveQuoteResponse,
  MacroEventCategory,
  MacroNewsEvent,
  NewsGuardConfig,
  PresetId,
  SignalCard,
  StrategyConfig,
  SystemSecretsStatus,
  Timeframe,
  ToastMessage,
} from '../shared/types';
import {AuditCalculatorTab} from './components/AuditCalculatorTab';
import {ChartSignalsTab} from './components/ChartSignalsTab';
import {DemoTradingTab} from './components/DemoTradingTab';
import {NavigationShell, type NavTab} from './components/NavigationShell';
import {OfflineIndicator} from './components/PWAInstallButton';
import {SettingsAlertsTab} from './components/SettingsAlertsTab';
import {ToastContainer} from './components/ToastContainer';
import {TopHeader} from './components/TopHeader';
import {useFirebaseAuth} from './context/FirebaseContext';
import {
  createDemoHistoryFirestore,
  createMacroEventFirestore,
  deleteDemoPositionFirestore,
  deleteMacroEventFirestore,
  loadDemoTradingFirestore,
  loadNewsGuardFirestore,
  loadUserStrategySettings,
  resetDemoTradingFirestore,
  saveDemoPositionFirestore,
  saveDemoWalletFirestore,
  saveNewsGuardToggleFirestore,
  saveScannerStateDoc,
  saveUserStrategySettings,
} from './services/firestoreSync';
import {
  closeDemoPositionManually,
  createDefaultDemoWallet,
  DEFAULT_USD_INR_RATE,
  evaluateDemoPositionTick,
  round2,
} from './utils/demoTrading';
import {formatInr} from './utils/formatters';

export default function App() {
  const {user, authReady} = useFirebaseAuth();

  const [activeTab, setActiveTab] = useState<NavTab>('chart');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [timeframe, setTimeframe] = useState<Timeframe>('5m');
  const [historyWindow, setHistoryWindow] = useState<HistoryWindow>('17d');
  const [preset, setPreset] = useState<PresetId>('balanced');
  const [spreadTier, setSpreadTier] = useState<1 | 2 | 3>(1);
  const [customOverrides, setCustomOverrides] = useState<Partial<StrategyConfig>>({});

  const [analysis, setAnalysis] = useState<AnalysisResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [deepHistoryLoading, setDeepHistoryLoading] = useState(false);
  const [refreshingLive, setRefreshingLive] = useState(false);
  const [unloadingDeep, setUnloadingDeep] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [rateLimitMessage, setRateLimitMessage] = useState<string | null>(null);
  const [selectedSignal, setSelectedSignal] = useState<SignalCard | null>(null);
  const [demoPrefillSignal, setDemoPrefillSignal] = useState<SignalCard | null>(null);

  const [secretsStatus, setSecretsStatus] = useState<SystemSecretsStatus | null>(null);

  const [macroEvents, setMacroEvents] = useState<MacroNewsEvent[]>([]);
  const [pauseAlertsDuringBlackout, setPauseAlertsDuringBlackout] = useState(false);

  // ---------- Dedicated INR Live Paper Trading ("Demo ₹") State ----------
  const [demoWallet, setDemoWallet] = useState<DemoWallet>(() => createDefaultDemoWallet());
  const [demoPositions, setDemoPositions] = useState<DemoPosition[]>([]);
  const [demoHistory, setDemoHistory] = useState<DemoHistoryTrade[]>([]);
  const [liveSpotPrice, setLiveSpotPrice] = useState<number | null>(null);
  const [quoteUpdatedAt, setQuoteUpdatedAt] = useState<string | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [usdInrRate, setUsdInrRate] = useState<number>(DEFAULT_USD_INR_RATE);

  const demoWalletRef = useRef<DemoWallet>(demoWallet);
  const demoPositionsRef = useRef<DemoPosition[]>(demoPositions);
  demoWalletRef.current = demoWallet;
  demoPositionsRef.current = demoPositions;

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [dismissedFallback, setDismissedFallback] = useState(false);

  const pushToast = useCallback((toast: Omit<ToastMessage, 'id'>) => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-1), {...toast, id}]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const fetchStatus = useCallback(async (): Promise<SystemSecretsStatus | null> => {
    try {
      const res = await fetch('/api/status');
      if (res.ok) {
        const data = (await res.json()) as SystemSecretsStatus;
        setSecretsStatus(data);
        return data;
      }
    } catch {
      // Keep previous status if offline
    }
    return null;
  }, []);

  const runAnalysis = useCallback(
    async (opts?: {
      tf?: Timeframe;
      pre?: PresetId;
      tier?: 1 | 2 | 3;
      overrides?: Partial<StrategyConfig>;
      window?: HistoryWindow;
      deepHistory?: boolean;
      forceRefresh?: boolean;
    }) => {
      const tf = opts?.tf ?? timeframe;
      const pre = opts?.pre ?? preset;
      const tier = opts?.tier ?? spreadTier;
      const ov = opts?.overrides ?? customOverrides;
      const win = opts?.window ?? historyWindow;
      const deepHistory = win === '60d' || Boolean(opts?.deepHistory);
      const forceRefresh = Boolean(opts?.forceRefresh);

      setLoading(true);
      if (deepHistory) setDeepHistoryLoading(true);
      setErrorMsg(null);
      try {
        const res = await fetch('/api/analyze', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            timeframe: tf,
            preset: pre,
            spreadTier: tier,
            customConfig: ov,
            historyWindow: win,
            deepHistory,
            forceRefresh,
          }),
        });
        if (!res.ok) {
          const errPayload = (await res.json().catch(() => ({}))) as {
            error?: string;
            rateLimited?: boolean;
          };
          if (res.status === 503 && errPayload.rateLimited) {
            setRateLimitMessage(
              errPayload.error || 'Live Feed Busy — Tap Retry to refresh LIVE XAU/USD candles.'
            );
            return null;
          }
          throw new Error(errPayload.error || `Engine request failed (HTTP ${res.status})`);
        }
        const data = (await res.json()) as AnalysisResponse;
        setAnalysis(data);
        if (!liveSpotPrice && data.regime.lastPrice > 0) {
          setLiveSpotPrice(data.regime.lastPrice);
        }
        if (data.rateLimited) {
          setRateLimitMessage(
            data.fallbackNotice ||
              'Live Feed Busy — Serving last cached LIVE candles. Tap Retry to refresh.'
          );
        } else {
          setRateLimitMessage(null);
        }
        if (data.fallbackNotice && !data.rateLimited) setDismissedFallback(false);
        const visibleSignals =
          data.chartSignals && data.chartSignals.length > 0 ? data.chartSignals : data.signals;
        const latest = visibleSignals.length > 0 ? visibleSignals[visibleSignals.length - 1] : null;
        setSelectedSignal(latest);
        return data;
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to run strategy engine');
        return null;
      } finally {
        setLoading(false);
        if (deepHistory) setDeepHistoryLoading(false);
      }
    },
    [timeframe, preset, spreadTier, customOverrides, historyWindow, liveSpotPrice]
  );

  // Initial load of LIVE analysis + server status
  useEffect(() => {
    runAnalysis();
    fetchStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load Firestore-synced settings, News Blackout Guard, and Demo ₹ wallet/positions
  const uid = user?.uid;
  useEffect(() => {
    if (!authReady) return;
    let cancelled = false;

    const loadSyncedData = async () => {
      const [srvNewsRes, srvDemoRes] = await Promise.all([
        fetch('/api/news-guard').catch(() => null),
        fetch('/api/demo/state').catch(() => null),
      ]);
      const srvNews: NewsGuardConfig =
        srvNewsRes && srvNewsRes.ok
          ? ((await srvNewsRes.json()) as NewsGuardConfig)
          : {pauseAlertsDuringBlackout: false, events: []};
      const srvDemo: DemoTradingState | null =
        srvDemoRes && srvDemoRes.ok ? ((await srvDemoRes.json()) as DemoTradingState) : null;

      if (uid) {
        const [savedCfg, fsNews, fsDemo] = await Promise.all([
          loadUserStrategySettings(uid).catch(() => null),
          loadNewsGuardFirestore().catch(() => null),
          loadDemoTradingFirestore().catch(() => null),
        ]);
        if (cancelled) return;

        if (savedCfg && savedCfg.preset) {
          setPreset(savedCfg.preset);
          if (savedCfg.spreadTier) setSpreadTier(savedCfg.spreadTier);
          setCustomOverrides(savedCfg);
          runAnalysis({
            pre: savedCfg.preset,
            tier: savedCfg.spreadTier || 1,
            overrides: savedCfg,
          });
        }

        if (fsNews) {
          setMacroEvents(fsNews.events.length > 0 ? fsNews.events : srvNews.events);
          setPauseAlertsDuringBlackout(
            fsNews.pauseAlertsDuringBlackout || srvNews.pauseAlertsDuringBlackout
          );
        } else {
          setMacroEvents(srvNews.events);
          setPauseAlertsDuringBlackout(srvNews.pauseAlertsDuringBlackout);
        }

        const resolvedDemo = fsDemo || srvDemo;
        if (resolvedDemo) {
          setDemoWallet(resolvedDemo.wallet);
          setDemoPositions(resolvedDemo.positions);
          setDemoHistory(resolvedDemo.history);
          setUsdInrRate(resolvedDemo.wallet.usdInrRate || DEFAULT_USD_INR_RATE);
        }
      } else if (!cancelled) {
        setMacroEvents(srvNews.events);
        setPauseAlertsDuringBlackout(srvNews.pauseAlertsDuringBlackout);
        if (srvDemo) {
          setDemoWallet(srvDemo.wallet);
          setDemoPositions(srvDemo.positions);
          setDemoHistory(srvDemo.history);
          setUsdInrRate(srvDemo.wallet.usdInrRate || DEFAULT_USD_INR_RATE);
        }
      }
    };

    loadSyncedData();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, uid]);

  // ---------- Auto-Evaluate Open Demo ₹ Positions on Every Live Spot Quote ----------
  const evaluateOpenDemoPositionsOnPrice = useCallback(
    async (price: number) => {
      const openList = demoPositionsRef.current;
      if (!openList.length || !Number.isFinite(price) || price <= 0) return;

      let runningBalance = demoWalletRef.current.balanceInr;
      const remainingPositions: DemoPosition[] = [];
      const newlyClosed: DemoHistoryTrade[] = [];
      const updatedPositionsToPersist: DemoPosition[] = [];
      const closedIdsToDelete: string[] = [];
      const toastEvents: Array<{title: string; description: string; variant: 'success' | 'warning' | 'info'}> = [];

      const nowIso = new Date().toISOString();

      for (const pos of openList) {
        const evalRes = evaluateDemoPositionTick(pos, price, nowIso);
        if (evalRes.action === 'NONE') {
          remainingPositions.push(pos);
        } else if (evalRes.action === 'PARTIAL_TP1' && evalRes.updatedPosition) {
          runningBalance = round2(runningBalance + evalRes.realizedDeltaInr);
          remainingPositions.push(evalRes.updatedPosition);
          updatedPositionsToPersist.push(evalRes.updatedPosition);
          toastEvents.push({
            variant: 'success',
            title: `Demo ₹ TP1 Hit (${formatInr(evalRes.realizedDeltaInr, true)})`,
            description: evalRes.eventLabel || '60% booked & SL moved to BE+',
          });
        } else if (evalRes.action === 'CLOSE' && evalRes.closedTrade) {
          runningBalance = round2(runningBalance + evalRes.realizedDeltaInr);
          newlyClosed.push(evalRes.closedTrade);
          closedIdsToDelete.push(pos.id);
          toastEvents.push({
            variant: evalRes.closedTrade.realizedPnlInr >= 0 ? 'success' : 'warning',
            title: `Demo ₹ Auto-Closed: ${evalRes.closedTrade.exitReason}`,
            description: `${formatInr(evalRes.closedTrade.realizedPnlInr, true)} · ${evalRes.eventLabel || ''}`,
          });
        }
      }

      if (updatedPositionsToPersist.length === 0 && newlyClosed.length === 0) return;

      const nextWallet: DemoWallet = {
        ...demoWalletRef.current,
        balanceInr: runningBalance,
        updatedAt: nowIso,
      };
      setDemoWallet(nextWallet);
      setDemoPositions(remainingPositions);
      if (newlyClosed.length > 0) {
        setDemoHistory((prev) => [...newlyClosed, ...prev].slice(0, 200));
      }

      for (const ev of toastEvents) {
        pushToast(ev);
      }

      // Persist updates to server mirror + Firestore
      await Promise.all([
        fetch('/api/demo/wallet', {
          method: 'PUT',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify(nextWallet),
        }).catch(() => {}),
        ...(uid ? [saveDemoWalletFirestore(uid, nextWallet).catch(() => {})] : []),
        ...updatedPositionsToPersist.map((p) =>
          Promise.all([
            fetch(`/api/demo/positions/${encodeURIComponent(p.id)}`, {
              method: 'PUT',
              headers: {'Content-Type': 'application/json'},
              body: JSON.stringify({...p, walletBalanceInr: runningBalance}),
            }).catch(() => {}),
            ...(uid ? [saveDemoPositionFirestore(uid, p).catch(() => {})] : []),
          ])
        ),
        ...newlyClosed.map((tr, i) => {
          const closedPosId = closedIdsToDelete[i];
          return Promise.all([
            fetch(`/api/demo/positions/${encodeURIComponent(closedPosId)}/close`, {
              method: 'POST',
              headers: {'Content-Type': 'application/json'},
              body: JSON.stringify({closedTrade: tr, walletBalanceInr: runningBalance}),
            }).catch(() => {}),
            ...(uid
              ? [
                  deleteDemoPositionFirestore(closedPosId).catch(() => {}),
                  createDemoHistoryFirestore(uid, tr).catch(() => {}),
                ]
              : []),
          ]);
        }),
      ]);
    },
    [pushToast, uid]
  );

  // Lightweight live spot quote poller (every 20s while on Demo ₹ tab or holding open demo trades)
  const fetchLiveQuote = useCallback(async () => {
    setQuoteLoading(true);
    try {
      const res = await fetch('/api/quote');
      if (res.ok) {
        const q = (await res.json()) as LiveQuoteResponse;
        if (Number.isFinite(q.price) && q.price > 0) {
          setLiveSpotPrice(q.price);
          setQuoteUpdatedAt(q.timestamp);
          await evaluateOpenDemoPositionsOnPrice(q.price);
        }
      }
    } catch {
      // Retain last valid live price on transient error
    } finally {
      setQuoteLoading(false);
    }
  }, [evaluateOpenDemoPositionsOnPrice]);

  useEffect(() => {
    const shouldPoll = activeTab === 'demo' || demoPositions.length > 0;
    if (!shouldPoll) return;
    fetchLiveQuote();
    const timer = window.setInterval(() => {
      fetchLiveQuote();
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [activeTab, demoPositions.length, fetchLiveQuote]);

  // ---------- Demo ₹ Action Handlers ----------
  const handleChangeUsdInrRate = useCallback(
    (nextRate: number) => {
      const clamped = Math.max(50, Math.min(200, round2(nextRate)));
      setUsdInrRate(clamped);
      const nextWallet: DemoWallet = {
        ...demoWalletRef.current,
        usdInrRate: clamped,
        updatedAt: new Date().toISOString(),
      };
      setDemoWallet(nextWallet);
      fetch('/api/demo/wallet', {
        method: 'PUT',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(nextWallet),
      }).catch(() => {});
      if (uid) {
        saveDemoWalletFirestore(uid, nextWallet).catch(() => {});
      }
    },
    [uid]
  );

  const handlePlaceDemoOrder = async (position: DemoPosition) => {
    setDemoPositions((prev) => [position, ...prev]);
    await fetch('/api/demo/positions', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(position),
    }).catch(() => {});
    if (uid) {
      await saveDemoPositionFirestore(uid, position).catch(() => {});
      await saveDemoWalletFirestore(uid, demoWalletRef.current).catch(() => {});
    }
    pushToast({
      variant: 'success',
      title: `Placed ${position.direction === 'CALL' ? 'BUY' : 'SELL'} Demo Trade (₹)`,
      description: `${position.initialQtyOz.toFixed(2)} oz @ $${position.entryPrice.toFixed(2)} · Risk ${formatInr(position.riskInr)}`,
    });
  };

  const handleModifyDemoPosition = async (
    id: string,
    updates: {stopLoss: number; tp1Price: number; tp2Price: number}
  ) => {
    const target = demoPositionsRef.current.find((p) => p.id === id);
    if (!target) return;
    const updated: DemoPosition = {
      ...target,
      ...updates,
      updatedAt: new Date().toISOString(),
    };
    setDemoPositions((prev) => prev.map((p) => (p.id === id ? updated : p)));
    await fetch(`/api/demo/positions/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(updated),
    }).catch(() => {});
    if (uid) {
      await saveDemoPositionFirestore(uid, updated).catch(() => {});
    }
    pushToast({
      variant: 'info',
      title: 'Demo Position SL/TP Updated',
      description: `SL $${updated.stopLoss.toFixed(2)} · TP1 $${updated.tp1Price.toFixed(2)}`,
    });
  };

  const handleMoveSlToBePlus = async (pos: DemoPosition) => {
    const updated: DemoPosition = {
      ...pos,
      stopLoss: pos.bePlusPrice,
      updatedAt: new Date().toISOString(),
    };
    setDemoPositions((prev) => prev.map((p) => (p.id === pos.id ? updated : p)));
    await fetch(`/api/demo/positions/${encodeURIComponent(pos.id)}`, {
      method: 'PUT',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(updated),
    }).catch(() => {});
    if (uid) {
      await saveDemoPositionFirestore(uid, updated).catch(() => {});
    }
    pushToast({
      variant: 'success',
      title: 'Stop Loss Moved to BE+',
      description: `Protected stop locked at $${updated.stopLoss.toFixed(2)}`,
    });
  };

  const handleCloseDemoPositionNow = async (pos: DemoPosition) => {
    const exitPrice = liveSpotPrice || analysis?.regime.lastPrice || pos.entryPrice;
    const {closedTrade, realizedDeltaInr} = closeDemoPositionManually(pos, exitPrice);
    const nextBalance = round2(demoWalletRef.current.balanceInr + realizedDeltaInr);
    const nextWallet: DemoWallet = {
      ...demoWalletRef.current,
      balanceInr: nextBalance,
      updatedAt: closedTrade.closedAt,
    };

    setDemoWallet(nextWallet);
    setDemoPositions((prev) => prev.filter((p) => p.id !== pos.id));
    setDemoHistory((prev) => [closedTrade, ...prev].slice(0, 200));

    await Promise.all([
      fetch(`/api/demo/positions/${encodeURIComponent(pos.id)}/close`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({closedTrade, walletBalanceInr: nextBalance}),
      }).catch(() => {}),
      ...(uid
        ? [
            saveDemoWalletFirestore(uid, nextWallet).catch(() => {}),
            deleteDemoPositionFirestore(pos.id).catch(() => {}),
            createDemoHistoryFirestore(uid, closedTrade).catch(() => {}),
          ]
        : []),
    ]);

    pushToast({
      variant: closedTrade.realizedPnlInr >= 0 ? 'success' : 'warning',
      title: `Demo Trade Closed (${formatInr(closedTrade.realizedPnlInr, true)})`,
      description: `${closedTrade.direction === 'CALL' ? 'BUY' : 'SELL'} exited @ $${closedTrade.exitPrice.toFixed(2)}`,
    });
  };

  const handleResetDemoWallet = async (startingCapitalInr: number, clearHistory: boolean) => {
    const posIds = demoPositionsRef.current.map((p) => p.id);
    const histIds = clearHistory ? demoHistory.map((h) => h.id) : [];
    const nextWallet = createDefaultDemoWallet(uid || 'shared-desk', startingCapitalInr, usdInrRate);

    setDemoWallet(nextWallet);
    setDemoPositions([]);
    if (clearHistory) setDemoHistory([]);

    await fetch('/api/demo/reset', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({startingCapitalInr, usdInrRate, clearHistory}),
    }).catch(() => {});
    if (uid) {
      await resetDemoTradingFirestore(uid, nextWallet, posIds, histIds).catch(() => {});
    }
    pushToast({
      variant: 'success',
      title: 'INR Demo Wallet Reset',
      description: `Virtual balance set to ${formatInr(nextWallet.startingCapitalInr)}`,
    });
  };

  // ---------- Chart / Audit / Settings Handlers ----------
  const handleChangeTimeframe = (nextTf: Timeframe) => {
    setTimeframe(nextTf);
    runAnalysis({tf: nextTf});
  };

  const handleRetryLiveFeed = () => {
    runAnalysis({forceRefresh: true});
  };

  const handleChangePreset = async (nextPreset: PresetId) => {
    const preservedOverrides: Partial<StrategyConfig> = {};
    const activeVwapWeighting = customOverrides.vwapWeighting ?? analysis?.config.vwapWeighting;
    if (activeVwapWeighting) {
      preservedOverrides.vwapWeighting = activeVwapWeighting;
    }
    if (customOverrides.londonStart) preservedOverrides.londonStart = customOverrides.londonStart;
    if (customOverrides.londonEnd) preservedOverrides.londonEnd = customOverrides.londonEnd;
    if (customOverrides.nyStart) preservedOverrides.nyStart = customOverrides.nyStart;
    if (customOverrides.nyEnd) preservedOverrides.nyEnd = customOverrides.nyEnd;
    if (customOverrides.autoFlatNy) preservedOverrides.autoFlatNy = customOverrides.autoFlatNy;

    setPreset(nextPreset);
    setCustomOverrides(preservedOverrides);
    await runAnalysis({pre: nextPreset, overrides: preservedOverrides});
    const headers: Record<string, string> = {'Content-Type': 'application/json'};
    if (user) {
      const idToken = await user.getIdToken().catch(() => null);
      if (idToken) headers.Authorization = `Bearer ${idToken}`;
    }
    fetch('/api/settings', {
      method: 'POST',
      headers,
      body: JSON.stringify({preset: nextPreset, spreadTier, ...preservedOverrides}),
    }).catch(() => {});
  };

  const handleChangeSpreadTier = (tier: 1 | 2 | 3) => {
    setSpreadTier(tier);
    runAnalysis({tier});
  };

  const handleChangeHistoryWindow = async (nextWindow: HistoryWindow) => {
    const needsDeepFetch = nextWindow === '60d' && !analysis?.deepHistoryActive;
    const targetTf: Timeframe = needsDeepFetch ? '5m' : timeframe;
    if (needsDeepFetch && timeframe !== '5m') {
      setTimeframe('5m');
    }
    setHistoryWindow(nextWindow);
    if (needsDeepFetch) {
      pushToast({
        variant: 'info',
        title: 'Loading 60D Deep Live History',
        description: 'Fetching up to 3×5,000 Twelve Data batches into the shared 60-minute cache...',
      });
    }
    const result = await runAnalysis({
      tf: targetTf,
      window: nextWindow,
      deepHistory: nextWindow === '60d',
    });
    if (needsDeepFetch && result?.deepHistoryActive) {
      pushToast({
        variant: 'success',
        title: `Loaded ${result.historyWindowLabel || `${result.metrics.loadedDays}D Deep History`}`,
        description: `${(result.totalBarsAnalyzed || result.candles.length).toLocaleString('en-US')} bars stitched & shared across Chart + Audit for 60m.`,
      });
    }
  };

  const handleRefreshLive = async () => {
    setRefreshingLive(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/market/refresh-live', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          timeframe,
          preset,
          spreadTier,
          customConfig: customOverrides,
          historyWindow,
        }),
      });
      if (!res.ok) {
        const errPayload = (await res.json().catch(() => ({}))) as {
          error?: string;
          rateLimited?: boolean;
        };
        if (res.status === 503 && errPayload.rateLimited) {
          setRateLimitMessage(
            errPayload.error || 'Live Feed Busy — Tap Retry to refresh LIVE XAU/USD candles.'
          );
          return;
        }
        throw new Error(errPayload.error || `Live refresh failed (HTTP ${res.status})`);
      }
      const data = (await res.json()) as AnalysisResponse & {
        addedBars?: number;
        refreshed?: boolean;
      };
      setAnalysis(data);
      if (data.regime.lastPrice > 0) {
        setLiveSpotPrice(data.regime.lastPrice);
      }
      const visibleSignals =
        data.chartSignals && data.chartSignals.length > 0 ? data.chartSignals : data.signals;
      const latest = visibleSignals.length > 0 ? visibleSignals[visibleSignals.length - 1] : null;
      setSelectedSignal(latest);
      if (data.rateLimited) {
        setRateLimitMessage(
          data.fallbackNotice || 'Live Feed Busy — Keeping cached LIVE candles intact.'
        );
      } else {
        setRateLimitMessage(null);
        const added = data.addedBars ?? 0;
        pushToast({
          variant: 'success',
          title: 'Live Feed Refreshed',
          description:
            added > 0
              ? `Merged +${added} new closed ${timeframe} ${added === 1 ? 'bar' : 'bars'}${data.deepHistoryActive ? ' (60D cache preserved)' : ''}.`
              : `Latest closed ${timeframe} bar is up to date${data.deepHistoryActive ? ' (60D cache preserved)' : ''}.`,
        });
      }
    } catch (err) {
      pushToast({
        variant: 'warning',
        title: 'Refresh Live Paused',
        description: err instanceof Error ? err.message : 'Unable to refresh recent live candles.',
      });
    } finally {
      setRefreshingLive(false);
    }
  };

  const handleUnloadDeep = async () => {
    const targetWindow: HistoryWindow = historyWindow === '60d' ? '17d' : historyWindow;
    setUnloadingDeep(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/market/unload-deep', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          timeframe,
          preset,
          spreadTier,
          customConfig: customOverrides,
          historyWindow: targetWindow,
        }),
      });
      if (!res.ok) {
        throw new Error(`Unable to unload deep history (HTTP ${res.status})`);
      }
      const data = (await res.json()) as AnalysisResponse;
      setHistoryWindow(targetWindow);
      setAnalysis(data);
      const visibleSignals =
        data.chartSignals && data.chartSignals.length > 0 ? data.chartSignals : data.signals;
      const latest = visibleSignals.length > 0 ? visibleSignals[visibleSignals.length - 1] : null;
      setSelectedSignal(latest);
      pushToast({
        variant: 'info',
        title: 'Deep History Unloaded',
        description: `Switched to lightweight ${data.historyWindowLabel || '17D Live Window'} (0 API calls).`,
      });
    } catch (err) {
      pushToast({
        variant: 'warning',
        title: 'Unload Failed',
        description: err instanceof Error ? err.message : 'Unable to unload deep cache.',
      });
    } finally {
      setUnloadingDeep(false);
    }
  };

  const handleApplyCustomConfig = async (nextDraft: Partial<StrategyConfig>) => {
    const nextPreset = (nextDraft.preset || preset) as PresetId;
    setPreset(nextPreset);
    setCustomOverrides(nextDraft);
    await runAnalysis({pre: nextPreset, overrides: nextDraft});

    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({...nextDraft, preset: nextPreset, spreadTier}),
    });
    const saved = (await res.json()) as {config?: StrategyConfig};

    if (uid && saved.config) {
      await saveUserStrategySettings(uid, saved.config);
    }
  };

  const handleResetDefaults = async () => {
    setPreset('balanced');
    setSpreadTier(1);
    setCustomOverrides({});
    await runAnalysis({pre: 'balanced', tier: 1, overrides: {}});
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({preset: 'balanced', spreadTier: 1}),
    });
    const saved = (await res.json()) as {config?: StrategyConfig};
    if (uid && saved.config) {
      await saveUserStrategySettings(uid, saved.config);
    }
  };

  // ---------- High-Impact Gold News Blackout Guard Handlers ----------
  const handleAddMacroEvent = async (input: {
    title: string;
    category: MacroEventCategory;
    scheduledAtIso: string;
  }) => {
    let created: MacroNewsEvent;
    if (uid) {
      created = await createMacroEventFirestore(uid, input);
      fetch('/api/news-guard/events', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({...created}),
      }).catch(() => {});
    } else {
      const res = await fetch('/api/news-guard/events', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(input),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as {error?: string};
        throw new Error(errData.error || 'Unable to save macro event');
      }
      const data = (await res.json()) as {event: MacroNewsEvent};
      created = data.event;
    }
    setMacroEvents((prev) =>
      [...prev.filter((e) => e.id !== created.id), created].sort(
        (a, b) => Date.parse(a.scheduledAtIso) - Date.parse(b.scheduledAtIso)
      )
    );
    pushToast({
      variant: 'success',
      title: 'News Blackout Event Scheduled',
      description: `${created.title} (-15m to +30m shield active)`,
    });
  };

  const handleDeleteMacroEvent = async (id: string) => {
    if (uid) {
      await deleteMacroEventFirestore(id);
    }
    await fetch(`/api/news-guard/events/${encodeURIComponent(id)}`, {method: 'DELETE'}).catch(() => {});
    setMacroEvents((prev) => prev.filter((e) => e.id !== id));
    pushToast({
      variant: 'info',
      title: 'Macro Event Removed',
    });
  };

  const handleTogglePauseAlerts = async (pause: boolean) => {
    setPauseAlertsDuringBlackout(pause);
    await fetch('/api/news-guard/toggle', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({pauseAlertsDuringBlackout: pause}),
    }).catch(() => {});
    if (uid) {
      await saveNewsGuardToggleFirestore(uid, pause).catch(() => {});
    }
    pushToast({
      variant: pause ? 'warning' : 'info',
      title: pause ? 'News Blackout Auto-Pause Enabled' : 'News Blackout Auto-Pause Disabled',
      description: pause
        ? 'Automated Telegram scans will pause during -15m to +30m news windows.'
        : 'Automated Telegram scans will run normally during news windows.',
    });
  };

  const handleUseSignalInCalculator = (sig: SignalCard) => {
    setSelectedSignal(sig);
    setActiveTab('audit');
  };

  const handleTradeSignalInDemo = (sig: SignalCard) => {
    setSelectedSignal(sig);
    setDemoPrefillSignal(sig);
    setActiveTab('demo');
    pushToast({
      variant: 'info',
      title: 'Signal Pre-loaded in Demo ₹',
      description: `${sig.direction === 'CALL' ? 'BUY' : 'SELL'} · Auto SL $${sig.stopLoss.toFixed(2)} · TP1 $${sig.tp1Price.toFixed(2)}`,
    });
  };

  const displayLivePrice = liveSpotPrice ?? analysis?.regime.lastPrice ?? 0;

  return (
    <div className="min-h-screen bg-[#05050B] text-slate-100 flex flex-col overflow-x-hidden">
      <TopHeader
        lastPrice={displayLivePrice}
        rateLimited={Boolean(rateLimitMessage)}
        onRetryLiveFeed={handleRetryLiveFeed}
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={() => setSidebarCollapsed((c) => !c)}
        chartSession={analysis?.regime.activeSession}
      />

      <NavigationShell
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        collapsed={sidebarCollapsed}
      >
        {rateLimitMessage && (
          <div
            role="status"
            data-testid="live-rate-limit-banner"
            className="mx-3 sm:mx-5 mt-3 rounded-2xl bg-amber-500/12 border border-amber-400/40 px-4 py-3 text-xs text-amber-100 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="min-w-0">
              <span className="font-semibold text-amber-300">Live Feed Busy — Tap Retry</span>
              <span className="text-amber-200/90 ml-2">{rateLimitMessage}</span>
            </div>
            <button
              type="button"
              data-testid="retry-live-feed-btn"
              onClick={handleRetryLiveFeed}
              disabled={loading}
              className="min-h-[36px] px-3.5 py-1.5 rounded-xl btn-gold-glow disabled:opacity-50 text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
            >
              {loading ? 'Retrying...' : 'Tap Retry'}
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="m-4 rounded-2xl bg-rose-500/12 border border-rose-400/35 px-4 py-3 text-sm text-rose-200 flex items-center justify-between gap-4">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => runAnalysis()}
              className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-xs font-semibold cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {analysis?.fallbackNotice && !analysis.rateLimited && !dismissedFallback && (
          <div
            role="status"
            data-testid="live-fallback-banner"
            className="mx-3 sm:mx-5 mt-3 rounded-2xl bg-amber-500/10 border border-amber-400/35 px-4 py-2.5 text-xs text-amber-200 flex items-center justify-between gap-3"
          >
            <span>{analysis.fallbackNotice}</span>
            <button
              type="button"
              onClick={() => setDismissedFallback(true)}
              className="min-h-[36px] px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 font-medium cursor-pointer whitespace-nowrap shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {activeTab === 'demo' ? (
          <DemoTradingTab
            wallet={demoWallet}
            positions={demoPositions}
            history={demoHistory}
            livePrice={displayLivePrice}
            quoteUpdatedAt={quoteUpdatedAt}
            quoteLoading={quoteLoading}
            onRefreshQuote={fetchLiveQuote}
            signals={analysis?.chartSignals ?? analysis?.signals ?? []}
            prefillSignal={demoPrefillSignal}
            activeSession={analysis?.regime.activeSession ?? 'OFF-SESSION'}
            usdInrRate={usdInrRate}
            onChangeUsdInrRate={handleChangeUsdInrRate}
            onPlaceOrder={handlePlaceDemoOrder}
            onModifyPosition={handleModifyDemoPosition}
            onMoveSlToBePlus={handleMoveSlToBePlus}
            onClosePositionNow={handleCloseDemoPositionNow}
            onResetWallet={handleResetDemoWallet}
            ownerId={uid || 'shared-desk'}
          />
        ) : !analysis && loading ? (
          <div className="p-4 sm:p-6 max-w-[1600px] mx-auto space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
              <div className="lg:col-span-5 h-44 rounded-2xl glass-card animate-pulse" />
              <div className="lg:col-span-4 h-44 rounded-2xl glass-card animate-pulse" />
              <div className="lg:col-span-3 h-44 rounded-2xl glass-card animate-pulse" />
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-8 h-[520px] rounded-2xl glass-card animate-pulse" />
              <div className="lg:col-span-4 h-[520px] rounded-2xl glass-card animate-pulse" />
            </div>
          </div>
        ) : !analysis && rateLimitMessage ? (
          <div className="p-6 max-w-xl mx-auto mt-10 rounded-2xl glass-card border-amber-400/40 text-center space-y-4">
            <h2 className="text-base font-bold text-amber-300">Live Feed Busy — Tap Retry</h2>
            <p className="text-xs text-slate-300 leading-relaxed">{rateLimitMessage}</p>
            <button
              type="button"
              onClick={handleRetryLiveFeed}
              className="min-h-[42px] px-5 py-2 rounded-xl btn-gold-glow font-bold text-xs cursor-pointer"
            >
              Retry Live Feed
            </button>
          </div>
        ) : analysis ? (
          <>
            {activeTab === 'chart' && (
              <ChartSignalsTab
                analysis={analysis}
                timeframe={timeframe}
                preset={preset}
                loading={loading}
                selectedSignal={selectedSignal}
                onSelectSignal={setSelectedSignal}
                onChangeTimeframe={handleChangeTimeframe}
                onChangePreset={handleChangePreset}
                onUseSignalInCalculator={handleUseSignalInCalculator}
                onTradeSignalInDemo={handleTradeSignalInDemo}
                onOpenDemoTab={() => setActiveTab('demo')}
                demoWallet={demoWallet}
                demoPositions={demoPositions}
                demoHistory={demoHistory}
                liveSpotPrice={displayLivePrice}
                macroEvents={macroEvents}
                pauseAlertsDuringBlackout={pauseAlertsDuringBlackout}
                onAddMacroEvent={handleAddMacroEvent}
                onDeleteMacroEvent={handleDeleteMacroEvent}
                onTogglePauseAlerts={handleTogglePauseAlerts}
              />
            )}

            {activeTab === 'audit' && (
              <AuditCalculatorTab
                analysis={analysis}
                historyWindow={historyWindow}
                preset={preset}
                spreadTier={spreadTier}
                loading={loading}
                deepHistoryLoading={deepHistoryLoading}
                refreshingLive={refreshingLive}
                unloadingDeep={unloadingDeep}
                onChangePreset={handleChangePreset}
                onChangeSpreadTier={handleChangeSpreadTier}
                onChangeHistoryWindow={handleChangeHistoryWindow}
                onRefreshLive={handleRefreshLive}
                onUnloadDeep={handleUnloadDeep}
                prefillSignal={selectedSignal}
                usdInrRate={usdInrRate}
                onChangeUsdInrRate={handleChangeUsdInrRate}
              />
            )}

            {activeTab === 'settings' && (
              <SettingsAlertsTab
                config={analysis.config}
                preset={preset}
                secretsStatus={secretsStatus}
                h1Source={analysis.h1Source}
                h1BarCount={analysis.h1BarCount}
                h1CachedAt={analysis.h1CachedAt}
                onSelectPreset={handleChangePreset}
                onApplyCustomConfig={handleApplyCustomConfig}
                onResetDefaults={handleResetDefaults}
                onRefreshStatus={fetchStatus}
                onNotify={pushToast}
                onSyncScannerState={
                  uid
                    ? async (st) => {
                        await saveScannerStateDoc(uid, {
                          lastAlertedBarTime: st.lastAlertedBarTime,
                          lastScanAt: st.lastScanAt,
                          lastRegime: st.lastRegime,
                          lastScanResult: st.lastScanResult,
                          recentAlerts: st.recentAlerts,
                          activeSignal: st.activeSignal ?? null,
                        });
                      }
                    : undefined
                }
              />
            )}
          </>
        ) : null}
      </NavigationShell>

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      <OfflineIndicator />
    </div>
  );
}
