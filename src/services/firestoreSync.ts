import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import type {JournalNote, PresetId, ScannerLogEntry, StrategyConfig} from '../../shared/types';
import {db, handleFirestoreError, OperationType} from '../firebase';

const HM_REGEX = /^[0-2][0-9]:[0-5][0-9]$/;
const safeHm = (val: string, fallback: string) => (HM_REGEX.test(val) ? val : fallback);

function parseStrategyDoc(d: Record<string, unknown>): Partial<StrategyConfig> {
  return {
    preset: (d.preset === 'sniper' || d.preset === 'ultra' ? d.preset : 'balanced') as PresetId,
    minAdx: Number(d.minAdx),
    maxEma20StretchAtr: Number(d.maxEma20StretchAtr),
    rsiBullMax: Number(d.rsiBullMax),
    rsiBearMin: Number(d.rsiBearMin),
    minCloseConviction: Number(d.minCloseConviction),
    minReclaimBodyRatio: Number(d.minReclaimBodyRatio),
    minVolActivity: Number(d.minVolActivity),
    maxSpikeAtr: Number(d.maxSpikeAtr),
    slMinDollars: Number.isFinite(Number(d.slMinDollars)) ? Number(d.slMinDollars) : undefined,
    maxLondonSignals: Number(d.maxLondonSignals),
    maxNySignals: Number(d.maxNySignals),
    maxDailySignals: Number(d.maxDailySignals),
    dailyLossBreakerR: Number(d.dailyLossBreakerR),
    spreadTier: d.spreadTier === 2 ? 2 : d.spreadTier === 3 ? 3 : 1,
    londonStart: String(d.londonStart || '07:00'),
    londonEnd: String(d.londonEnd || '12:00'),
    nyStart: String(d.nyStart || '08:00'),
    nyEnd: String(d.nyEnd || '13:30'),
    autoFlatNy: String(d.autoFlatNy || '16:45'),
    vwapWeighting: d.vwapWeighting === 'equal' ? 'equal' : 'range_proxy',
  };
}

function buildStrategyMutableFields(cfg: StrategyConfig) {
  return {
    preset: cfg.preset,
    minAdx: Math.max(5, Math.min(60, Number(cfg.minAdx))),
    maxEma20StretchAtr: Math.max(0.25, Math.min(5.0, Number(cfg.maxEma20StretchAtr))),
    rsiBullMax: Math.max(50, Math.min(95, Number(cfg.rsiBullMax))),
    rsiBearMin: Math.max(5, Math.min(50, Number(cfg.rsiBearMin))),
    minCloseConviction: Math.max(0.2, Math.min(0.95, Number(cfg.minCloseConviction))),
    minReclaimBodyRatio: Math.max(0.1, Math.min(0.9, Number(cfg.minReclaimBodyRatio))),
    minVolActivity: Math.max(0.1, Math.min(3.0, Number(cfg.minVolActivity))),
    maxSpikeAtr: Math.max(1.5, Math.min(10.0, Number(cfg.maxSpikeAtr))),
    slMinDollars: Math.max(2.0, Math.min(50.0, Number(cfg.slMinDollars))),
    maxLondonSignals: Math.max(1, Math.min(10, Math.round(Number(cfg.maxLondonSignals)))),
    maxNySignals: Math.max(1, Math.min(10, Math.round(Number(cfg.maxNySignals)))),
    maxDailySignals: Math.max(1, Math.min(12, Math.round(Number(cfg.maxDailySignals)))),
    dailyLossBreakerR: Math.max(-10, Math.min(-0.5, Number(cfg.dailyLossBreakerR))),
    spreadTier: cfg.spreadTier === 2 ? 2 : cfg.spreadTier === 3 ? 3 : 1,
    londonStart: safeHm(cfg.londonStart, '07:00'),
    londonEnd: safeHm(cfg.londonEnd, '12:00'),
    nyStart: safeHm(cfg.nyStart, '08:00'),
    nyEnd: safeHm(cfg.nyEnd, '13:30'),
    autoFlatNy: safeHm(cfg.autoFlatNy, '16:45'),
    vwapWeighting: cfg.vwapWeighting === 'equal' ? 'equal' : 'range_proxy',
    updatedAt: serverTimestamp(),
  };
}

/**
 * Loads synced strategy settings from `config/strategy` first, falling back to `strategySettings/{uid}`.
 */
export async function loadUserStrategySettings(uid: string): Promise<Partial<StrategyConfig> | null> {
  try {
    const globalSnap = await getDoc(doc(db, 'config', 'strategy'));
    if (globalSnap.exists()) {
      return parseStrategyDoc(globalSnap.data());
    }
  } catch {
    // Non-admin or uninitialized global doc — fall through to per-user settings
  }

  const path = `strategySettings/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'strategySettings', uid));
    if (!snap.exists()) return null;
    return parseStrategyDoc(snap.data());
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

/**
 * Persists strategy settings to `strategySettings/{uid}` and also updates global `config/strategy` when permitted.
 */
export async function saveUserStrategySettings(uid: string, cfg: StrategyConfig): Promise<void> {
  const path = `strategySettings/${uid}`;
  const ref = doc(db, 'strategySettings', uid);
  const mutableFields = buildStrategyMutableFields(cfg);

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, mutableFields);
    } else {
      await setDoc(ref, {
        ownerId: uid,
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  // Also sync global config/strategy doc (admin-protected in firestore.rules)
  try {
    const globalRef = doc(db, 'config', 'strategy');
    const globalSnap = await getDoc(globalRef);
    if (globalSnap.exists()) {
      await updateDoc(globalRef, mutableFields);
    } else {
      await setDoc(globalRef, {
        ownerId: uid,
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
    }
  } catch {
    // Non-admin users keep personal strategySettings/{uid} without raising errors
  }
}

/**
 * Persists latest scanner state (`lastAlertedBarTime`, `lastScanAt`, `lastRegime`, `recentAlerts`) to `scanner/state`.
 */
export async function saveScannerStateDoc(
  uid: string,
  state: {
    lastAlertedBarTime: number | null;
    lastScanAt: string | null;
    lastRegime: string | null;
    lastScanResult: string | null;
    recentAlerts: ScannerLogEntry[];
    activeSignal?: import('../../shared/types').ActiveTrackedSignal | null;
  }
): Promise<void> {
  try {
    const ref = doc(db, 'scanner', 'state');
    const sanitizedAlerts = state.recentAlerts.slice(0, 10).map((a) => ({
      id: String(a.id).slice(0, 64),
      scannedAt: String(a.scannedAt).slice(0, 64),
      trigger: a.trigger === 'cron' ? 'cron' : 'manual',
      source: 'live',
      regime: String(a.regime || 'UNKNOWN').slice(0, 40),
      signalFound: Boolean(a.signalFound),
      alertSent: Boolean(a.alertSent),
      summary: String(a.summary || '').slice(0, 240),
    }));

    const mutableFields: Record<string, unknown> = {
      lastAlertedBarTime: Math.max(0, Number(state.lastAlertedBarTime) || 0),
      lastScanAt: String(state.lastScanAt || new Date().toISOString()).slice(0, 64),
      lastRegime: String(state.lastRegime || 'UNKNOWN').slice(0, 40),
      lastScanResult: String(state.lastScanResult || '').slice(0, 300),
      recentAlerts: sanitizedAlerts,
      activeSignal: state.activeSignal ?? null,
      updatedAt: serverTimestamp(),
    };

    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, mutableFields);
    } else {
      await setDoc(ref, {
        ownerId: uid,
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
    }
  } catch {
    // Non-admin users do not fail manual scans if scanner/state is admin-only
  }
}

export async function loadUserJournalEntries(uid: string): Promise<JournalNote[]> {
  const path = 'journalEntries';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      const createdIso =
        data.createdAt instanceof Timestamp ? data.createdAt.toDate().toISOString() : new Date().toISOString();
      const updatedIso =
        data.updatedAt instanceof Timestamp ? data.updatedAt.toDate().toISOString() : createdIso;
      return {
        id: d.id,
        ownerId: String(data.ownerId || uid),
        tradeId: data.tradeId ? String(data.tradeId) : undefined,
        direction: data.direction === 'PUT' ? 'PUT' : 'CALL',
        session: data.session === 'LONDON' ? 'LONDON' : 'NY AM',
        entryPrice: Number(data.entryPrice || 0),
        outcomeR: Number(data.outcomeR || 0),
        title: String(data.title || ''),
        note: String(data.note || ''),
        createdAt: createdIso,
        updatedAt: updatedIso,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createUserJournalEntry(
  uid: string,
  input: {
    tradeId?: string;
    direction: 'CALL' | 'PUT';
    session: 'LONDON' | 'NY AM';
    entryPrice: number;
    outcomeR: number;
    title: string;
    note: string;
  }
): Promise<JournalNote> {
  const id = `jn_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const path = `journalEntries/${id}`;
  const cleanTitle = input.title.trim().slice(0, 120);
  const cleanNote = input.note.trim().slice(0, 1500);

  const payload: Record<string, unknown> = {
    ownerId: uid,
    direction: input.direction === 'PUT' ? 'PUT' : 'CALL',
    session: input.session === 'LONDON' ? 'LONDON' : 'NY AM',
    entryPrice: Math.max(0, Math.min(100000, Number(input.entryPrice) || 0)),
    outcomeR: Math.max(-20, Math.min(50, Number(input.outcomeR) || 0)),
    title: cleanTitle,
    note: cleanNote,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.tradeId && input.tradeId.trim().length > 0) {
    payload.tradeId = input.tradeId.trim().slice(0, 80);
  }

  try {
    await setDoc(doc(db, 'journalEntries', id), payload);
    const nowIso = new Date().toISOString();
    return {
      id,
      ownerId: uid,
      tradeId: input.tradeId?.trim().slice(0, 80),
      direction: input.direction,
      session: input.session,
      entryPrice: Number(input.entryPrice) || 0,
      outcomeR: Number(input.outcomeR) || 0,
      title: cleanTitle,
      note: cleanNote,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteUserJournalEntry(entryId: string): Promise<void> {
  const path = `journalEntries/${entryId}`;
  try {
    await deleteDoc(doc(db, 'journalEntries', entryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------- Shared Live Trade Journal (`journal_trades`) ----------
export async function loadSharedJournalTrades(): Promise<import('../../shared/types').JournalTrade[]> {
  const path = 'journal_trades';
  try {
    const q = query(
      collection(db, path),
      where('workspaceId', '==', 'shared-xau-desk'),
      orderBy('createdAt', 'desc'),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      const createdIso =
        data.createdAt instanceof Timestamp ? data.createdAt.toDate().toISOString() : new Date().toISOString();
      const updatedIso =
        data.updatedAt instanceof Timestamp ? data.updatedAt.toDate().toISOString() : createdIso;
      return {
        id: d.id,
        workspaceId: 'shared-xau-desk',
        ownerId: String(data.ownerId || ''),
        traderName: String(data.traderName || 'Trader'),
        signalId: data.signalId ? String(data.signalId) : undefined,
        direction: data.direction === 'PUT' ? 'PUT' : 'CALL',
        engine: data.engine === 'Volatility Squeeze' ? 'Volatility Squeeze' : 'EMA/VWAP Pullback',
        session: data.session === 'LONDON' ? 'LONDON' : 'NY AM',
        signalTimeIst: String(data.signalTimeIst || ''),
        plannedEntry: Number(data.plannedEntry || 0),
        actualFillPrice: Number(data.actualFillPrice || 0),
        stopLoss: Number(data.stopLoss || 0),
        tp1Price: Number(data.tp1Price || 0),
        tp2Price: Number(data.tp2Price || 0),
        outcome: data.outcome as import('../../shared/types').JournalOutcome,
        realizedPnlUsd: Number(data.realizedPnlUsd || 0),
        realizedR: Number(data.realizedR || 0),
        followedRules: Boolean(data.followedRules),
        notes: String(data.notes || ''),
        createdAt: createdIso,
        updatedAt: updatedIso,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createSharedJournalTrade(
  uid: string,
  input: Omit<import('../../shared/types').JournalTrade, 'id' | 'workspaceId' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<import('../../shared/types').JournalTrade> {
  const id = `jt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const path = `journal_trades/${id}`;
  const cleanTrader = input.traderName.trim().slice(0, 40) || 'Trader';
  const cleanTime = input.signalTimeIst.trim().slice(0, 64) || new Date().toISOString();
  const cleanNotes = input.notes.trim().slice(0, 1000);
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, Number(v) || 0));

  const payload: Record<string, unknown> = {
    workspaceId: 'shared-xau-desk',
    ownerId: uid,
    traderName: cleanTrader,
    direction: input.direction === 'PUT' ? 'PUT' : 'CALL',
    engine: input.engine === 'Volatility Squeeze' ? 'Volatility Squeeze' : 'EMA/VWAP Pullback',
    session: input.session === 'LONDON' ? 'LONDON' : 'NY AM',
    signalTimeIst: cleanTime,
    plannedEntry: clamp(input.plannedEntry, 0, 100000),
    actualFillPrice: clamp(input.actualFillPrice, 0, 100000),
    stopLoss: clamp(input.stopLoss, 0, 100000),
    tp1Price: clamp(input.tp1Price, 0, 100000),
    tp2Price: clamp(input.tp2Price, 0, 100000),
    outcome: input.outcome,
    realizedPnlUsd: clamp(input.realizedPnlUsd, -1000000, 1000000),
    realizedR: clamp(input.realizedR, -50, 100),
    followedRules: Boolean(input.followedRules),
    notes: cleanNotes,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.signalId && input.signalId.trim()) {
    payload.signalId = input.signalId.trim().slice(0, 80);
  }

  try {
    await setDoc(doc(db, 'journal_trades', id), payload);
    const nowIso = new Date().toISOString();
    return {
      id,
      workspaceId: 'shared-xau-desk',
      ownerId: uid,
      traderName: cleanTrader,
      signalId: input.signalId?.trim().slice(0, 80),
      direction: input.direction,
      engine: input.engine,
      session: input.session,
      signalTimeIst: cleanTime,
      plannedEntry: Number(payload.plannedEntry),
      actualFillPrice: Number(payload.actualFillPrice),
      stopLoss: Number(payload.stopLoss),
      tp1Price: Number(payload.tp1Price),
      tp2Price: Number(payload.tp2Price),
      outcome: input.outcome,
      realizedPnlUsd: Number(payload.realizedPnlUsd),
      realizedR: Number(payload.realizedR),
      followedRules: Boolean(input.followedRules),
      notes: cleanNotes,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateSharedJournalTrade(
  id: string,
  input: Omit<import('../../shared/types').JournalTrade, 'id' | 'workspaceId' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const path = `journal_trades/${id}`;
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, Number(v) || 0));
  const mutable: Record<string, unknown> = {
    traderName: input.traderName.trim().slice(0, 40) || 'Trader',
    direction: input.direction === 'PUT' ? 'PUT' : 'CALL',
    engine: input.engine === 'Volatility Squeeze' ? 'Volatility Squeeze' : 'EMA/VWAP Pullback',
    session: input.session === 'LONDON' ? 'LONDON' : 'NY AM',
    signalTimeIst: input.signalTimeIst.trim().slice(0, 64),
    plannedEntry: clamp(input.plannedEntry, 0, 100000),
    actualFillPrice: clamp(input.actualFillPrice, 0, 100000),
    stopLoss: clamp(input.stopLoss, 0, 100000),
    tp1Price: clamp(input.tp1Price, 0, 100000),
    tp2Price: clamp(input.tp2Price, 0, 100000),
    outcome: input.outcome,
    realizedPnlUsd: clamp(input.realizedPnlUsd, -1000000, 1000000),
    realizedR: clamp(input.realizedR, -50, 100),
    followedRules: Boolean(input.followedRules),
    notes: input.notes.trim().slice(0, 1000),
    updatedAt: serverTimestamp(),
  };
  if (input.signalId && input.signalId.trim()) {
    mutable.signalId = input.signalId.trim().slice(0, 80);
  }
  try {
    await updateDoc(doc(db, 'journal_trades', id), mutable);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteSharedJournalTrade(id: string): Promise<void> {
  const path = `journal_trades/${id}`;
  try {
    await deleteDoc(doc(db, 'journal_trades', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------- High-Impact Gold News Blackout Guard (`macro_events` + `config/news_guard`) ----------
export async function loadNewsGuardFirestore(): Promise<import('../../shared/types').NewsGuardConfig> {
  let pauseAlertsDuringBlackout = false;
  try {
    const cfgSnap = await getDoc(doc(db, 'config', 'news_guard'));
    if (cfgSnap.exists()) {
      pauseAlertsDuringBlackout = Boolean(cfgSnap.data().pauseAlertsDuringBlackout);
    }
  } catch {
    // Uninitialized or not yet created
  }

  const eventsPath = 'macro_events';
  try {
    const q = query(
      collection(db, eventsPath),
      where('workspaceId', '==', 'shared-xau-desk'),
      orderBy('scheduledAtIso', 'asc'),
      limit(50)
    );
    const snap = await getDocs(q);
    const events: import('../../shared/types').MacroNewsEvent[] = snap.docs.map((d) => {
      const data = d.data();
      const createdIso =
        data.createdAt instanceof Timestamp ? data.createdAt.toDate().toISOString() : new Date().toISOString();
      const updatedIso =
        data.updatedAt instanceof Timestamp ? data.updatedAt.toDate().toISOString() : createdIso;
      return {
        id: d.id,
        workspaceId: 'shared-xau-desk',
        ownerId: String(data.ownerId || ''),
        title: String(data.title || ''),
        category: (data.category || 'Custom') as import('../../shared/types').MacroEventCategory,
        scheduledAtIso: String(data.scheduledAtIso || ''),
        impact: 'HIGH',
        createdAt: createdIso,
        updatedAt: updatedIso,
      };
    });
    return {pauseAlertsDuringBlackout, events};
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, eventsPath);
  }
}

export async function createMacroEventFirestore(
  uid: string,
  input: {
    title: string;
    category: import('../../shared/types').MacroEventCategory;
    scheduledAtIso: string;
  }
): Promise<import('../../shared/types').MacroNewsEvent> {
  const id = `me_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const path = `macro_events/${id}`;
  const cleanTitle = input.title.trim().slice(0, 100);
  const cleanIso = input.scheduledAtIso.trim().slice(0, 40);
  try {
    await setDoc(doc(db, 'macro_events', id), {
      workspaceId: 'shared-xau-desk',
      ownerId: uid,
      title: cleanTitle,
      category: input.category,
      scheduledAtIso: cleanIso,
      impact: 'HIGH',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const nowIso = new Date().toISOString();
    return {
      id,
      workspaceId: 'shared-xau-desk',
      ownerId: uid,
      title: cleanTitle,
      category: input.category,
      scheduledAtIso: cleanIso,
      impact: 'HIGH',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteMacroEventFirestore(eventId: string): Promise<void> {
  const path = `macro_events/${eventId}`;
  try {
    await deleteDoc(doc(db, 'macro_events', eventId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveNewsGuardToggleFirestore(uid: string, pauseAlertsDuringBlackout: boolean): Promise<void> {
  const path = 'config/news_guard';
  const ref = doc(db, 'config', 'news_guard');
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        pauseAlertsDuringBlackout: Boolean(pauseAlertsDuringBlackout),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        workspaceId: 'shared-xau-desk',
        ownerId: uid,
        pauseAlertsDuringBlackout: Boolean(pauseAlertsDuringBlackout),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ---------- INR Paper/Demo Trading (`demo_wallet`, `demo_positions`, `demo_history`) ----------
export async function loadDemoTradingFirestore(): Promise<import('../../shared/types').DemoTradingState | null> {
  try {
    const walletSnap = await getDoc(doc(db, 'demo_wallet', 'shared-xau-desk'));
    let wallet: import('../../shared/types').DemoWallet | null = null;
    if (walletSnap.exists()) {
      const d = walletSnap.data();
      const updatedIso =
        d.updatedAt instanceof Timestamp ? d.updatedAt.toDate().toISOString() : new Date().toISOString();
      wallet = {
        workspaceId: 'shared-xau-desk',
        ownerId: String(d.ownerId || ''),
        startingCapitalInr: Number(d.startingCapitalInr || 100000),
        balanceInr: Number(d.balanceInr ?? d.startingCapitalInr ?? 100000),
        usdInrRate: Number(d.usdInrRate || 92.4),
        updatedAt: updatedIso,
      };
    }

    const posQuery = query(
      collection(db, 'demo_positions'),
      where('workspaceId', '==', 'shared-xau-desk'),
      orderBy('createdAt', 'desc'),
      limit(50)
    );
    const posSnap = await getDocs(posQuery);
    const positions: import('../../shared/types').DemoPosition[] = posSnap.docs.map((docSnap) => {
      const d = docSnap.data();
      const updatedIso =
        d.updatedAt instanceof Timestamp ? d.updatedAt.toDate().toISOString() : new Date().toISOString();
      return {
        id: docSnap.id,
        workspaceId: 'shared-xau-desk',
        ownerId: String(d.ownerId || ''),
        signalId: d.signalId ? String(d.signalId) : undefined,
        direction: d.direction === 'PUT' ? 'PUT' : 'CALL',
        engine: d.engine as import('../../shared/types').DemoEngineLabel,
        session: d.session as import('../../shared/types').SessionName,
        entryPrice: Number(d.entryPrice || 0),
        stopLoss: Number(d.stopLoss || 0),
        originalStopLoss: Number(d.originalStopLoss || d.stopLoss || 0),
        tp1Price: Number(d.tp1Price || 0),
        tp2Price: Number(d.tp2Price || 0),
        bePlusPrice: Number(d.bePlusPrice || 0),
        useTp2: Boolean(d.useTp2),
        tp1Hit: Boolean(d.tp1Hit),
        status: d.status === 'TP1_BE_ACTIVE' ? 'TP1_BE_ACTIVE' : 'OPEN',
        initialQtyOz: Number(d.initialQtyOz || 0),
        remainingQtyOz: Number(d.remainingQtyOz || 0),
        riskInr: Number(d.riskInr || 0),
        marginUsedInr: Number(d.marginUsedInr || 0),
        usdInrRate: Number(d.usdInrRate || 92.4),
        partialRealizedPnlInr: Number(d.partialRealizedPnlInr || 0),
        openedAt: String(d.openedAt || updatedIso),
        updatedAt: updatedIso,
      };
    });

    const histQuery = query(
      collection(db, 'demo_history'),
      where('workspaceId', '==', 'shared-xau-desk'),
      orderBy('createdAt', 'desc'),
      limit(100)
    );
    const histSnap = await getDocs(histQuery);
    const history: import('../../shared/types').DemoHistoryTrade[] = histSnap.docs.map((docSnap) => {
      const d = docSnap.data();
      const closedIso = String(d.closedAt || new Date().toISOString());
      return {
        id: docSnap.id,
        workspaceId: 'shared-xau-desk',
        ownerId: String(d.ownerId || ''),
        signalId: d.signalId ? String(d.signalId) : undefined,
        direction: d.direction === 'PUT' ? 'PUT' : 'CALL',
        engine: d.engine as import('../../shared/types').DemoEngineLabel,
        session: d.session as import('../../shared/types').SessionName,
        entryPrice: Number(d.entryPrice || 0),
        exitPrice: Number(d.exitPrice || 0),
        stopLoss: Number(d.stopLoss || 0),
        tp1Price: Number(d.tp1Price || 0),
        tp2Price: Number(d.tp2Price || 0),
        useTp2: Boolean(d.useTp2),
        tp1Hit: Boolean(d.tp1Hit),
        qtyOz: Number(d.qtyOz || 0),
        riskInr: Number(d.riskInr || 0),
        realizedPnlInr: Number(d.realizedPnlInr || 0),
        realizedR: Number(d.realizedR || 0),
        usdInrRate: Number(d.usdInrRate || 92.4),
        exitReason: d.exitReason as import('../../shared/types').DemoExitReason,
        openedAt: String(d.openedAt || closedIso),
        closedAt: closedIso,
      };
    });

    if (!wallet) return null;
    return {wallet, positions, history};
  } catch {
    return null;
  }
}

export async function saveDemoWalletFirestore(
  uid: string,
  wallet: import('../../shared/types').DemoWallet
): Promise<void> {
  const path = 'demo_wallet/shared-xau-desk';
  const ref = doc(db, 'demo_wallet', 'shared-xau-desk');
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, Number(v) || 0));
  const mutable = {
    startingCapitalInr: clamp(wallet.startingCapitalInr, 1000, 100000000),
    balanceInr: clamp(wallet.balanceInr, -100000000, 1000000000),
    usdInrRate: clamp(wallet.usdInrRate, 50, 200),
    updatedAt: serverTimestamp(),
  };
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, mutable);
    } else {
      await setDoc(ref, {
        workspaceId: 'shared-xau-desk',
        ownerId: uid,
        ...mutable,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveDemoPositionFirestore(
  uid: string,
  pos: import('../../shared/types').DemoPosition
): Promise<void> {
  const path = `demo_positions/${pos.id}`;
  const ref = doc(db, 'demo_positions', pos.id);
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, Number(v) || 0));
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        stopLoss: clamp(pos.stopLoss, 0.01, 100000),
        tp1Price: clamp(pos.tp1Price, 0.01, 100000),
        tp2Price: clamp(pos.tp2Price, 0.01, 100000),
        bePlusPrice: clamp(pos.bePlusPrice, 0.01, 100000),
        useTp2: Boolean(pos.useTp2),
        tp1Hit: Boolean(pos.tp1Hit),
        status: pos.status === 'TP1_BE_ACTIVE' ? 'TP1_BE_ACTIVE' : 'OPEN',
        remainingQtyOz: clamp(pos.remainingQtyOz, 0, 10000),
        marginUsedInr: clamp(pos.marginUsedInr, 0, 100000000),
        partialRealizedPnlInr: clamp(pos.partialRealizedPnlInr, -100000000, 100000000),
        updatedAt: serverTimestamp(),
      });
    } else {
      const payload: Record<string, unknown> = {
        workspaceId: 'shared-xau-desk',
        ownerId: uid,
        direction: pos.direction === 'PUT' ? 'PUT' : 'CALL',
        engine: pos.engine,
        session: pos.session,
        entryPrice: clamp(pos.entryPrice, 0.01, 100000),
        stopLoss: clamp(pos.stopLoss, 0.01, 100000),
        originalStopLoss: clamp(pos.originalStopLoss, 0.01, 100000),
        tp1Price: clamp(pos.tp1Price, 0.01, 100000),
        tp2Price: clamp(pos.tp2Price, 0.01, 100000),
        bePlusPrice: clamp(pos.bePlusPrice, 0.01, 100000),
        useTp2: Boolean(pos.useTp2),
        tp1Hit: Boolean(pos.tp1Hit),
        status: pos.status === 'TP1_BE_ACTIVE' ? 'TP1_BE_ACTIVE' : 'OPEN',
        initialQtyOz: clamp(pos.initialQtyOz, 0.0001, 10000),
        remainingQtyOz: clamp(pos.remainingQtyOz, 0, 10000),
        riskInr: clamp(pos.riskInr, 0, 100000000),
        marginUsedInr: clamp(pos.marginUsedInr, 0, 100000000),
        usdInrRate: clamp(pos.usdInrRate, 50, 200),
        partialRealizedPnlInr: clamp(pos.partialRealizedPnlInr, -100000000, 100000000),
        openedAt: pos.openedAt.slice(0, 40),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (pos.signalId && pos.signalId.trim()) {
        payload.signalId = pos.signalId.trim().slice(0, 80);
      }
      await setDoc(ref, payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteDemoPositionFirestore(positionId: string): Promise<void> {
  const path = `demo_positions/${positionId}`;
  try {
    await deleteDoc(doc(db, 'demo_positions', positionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createDemoHistoryFirestore(
  uid: string,
  trade: import('../../shared/types').DemoHistoryTrade
): Promise<void> {
  const path = `demo_history/${trade.id}`;
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, Number(v) || 0));
  const payload: Record<string, unknown> = {
    workspaceId: 'shared-xau-desk',
    ownerId: uid,
    direction: trade.direction === 'PUT' ? 'PUT' : 'CALL',
    engine: trade.engine,
    session: trade.session,
    entryPrice: clamp(trade.entryPrice, 0.01, 100000),
    exitPrice: clamp(trade.exitPrice, 0.01, 100000),
    stopLoss: clamp(trade.stopLoss, 0.01, 100000),
    tp1Price: clamp(trade.tp1Price, 0.01, 100000),
    tp2Price: clamp(trade.tp2Price, 0.01, 100000),
    useTp2: Boolean(trade.useTp2),
    tp1Hit: Boolean(trade.tp1Hit),
    qtyOz: clamp(trade.qtyOz, 0.0001, 10000),
    riskInr: clamp(trade.riskInr, 0, 100000000),
    realizedPnlInr: clamp(trade.realizedPnlInr, -100000000, 100000000),
    realizedR: clamp(trade.realizedR, -100, 200),
    usdInrRate: clamp(trade.usdInrRate, 50, 200),
    exitReason: trade.exitReason,
    openedAt: trade.openedAt.slice(0, 40),
    closedAt: trade.closedAt.slice(0, 40),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (trade.signalId && trade.signalId.trim()) {
    payload.signalId = trade.signalId.trim().slice(0, 80);
  }
  try {
    await setDoc(doc(db, 'demo_history', trade.id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function resetDemoTradingFirestore(
  uid: string,
  wallet: import('../../shared/types').DemoWallet,
  positionIds: string[],
  historyIds: string[]
): Promise<void> {
  await saveDemoWalletFirestore(uid, wallet);
  await Promise.all([
    ...positionIds.map((id) => deleteDoc(doc(db, 'demo_positions', id)).catch(() => undefined)),
    ...historyIds.map((id) => deleteDoc(doc(db, 'demo_history', id)).catch(() => undefined)),
  ]);
}

