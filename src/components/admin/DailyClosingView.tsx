import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Trash2,
  Printer,
  CheckCircle2,
  Calendar,
  AlertCircle,
  Unlock,
  History,
  Clock,
  Wallet,
} from 'lucide-react';
import {
  EXPENSE_CATEGORY_LABELS,
  formatArabicDate,
  formatCurrency,
  getLocalDateKey,
  PAYMENT_SOURCE_LABELS,
  type DailyClosing,
  type Expense,
  type ExpenseCategory,
  type Order,
  type PaymentSource,
  type StoreSettings,
} from '../../types';
import {
  closeDrawerManually,
  createExpense,
  deleteExpense,
  saveDrawerOpeningCash,
  UnauthorizedError,
} from '../../lib/api';

interface DailyClosingViewProps {
  orders: Order[];
  expenses: Expense[];
  dailyClosings: DailyClosing[];
  drawerOpenedAtIso?: string;
  drawerOpeningCash: number;
  onDrawerOpeningCashChange: (next: number) => void;
  settings: StoreSettings;
  authToken: string;
  onDataChanged: () => Promise<void>;
  onUnauthorized: () => void;
}

function formatDateTimeArabic(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('ar-EG', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getClosingSortTimestamp(c: DailyClosing): number {
  if (c.periodEndIso) {
    const ms = Date.parse(c.periodEndIso);
    if (!Number.isNaN(ms)) return ms;
  }
  if (c.createdAtIso) {
    const ms = Date.parse(c.createdAtIso);
    if (!Number.isNaN(ms)) return ms;
  }
  return Date.parse(`${c.dateKey}T23:59:59`) || 0;
}

export function DailyClosingView({
  orders,
  expenses,
  dailyClosings,
  drawerOpenedAtIso,
  drawerOpeningCash,
  onDrawerOpeningCashChange,
  settings,
  authToken,
  onDataChanged,
  onUnauthorized,
}: DailyClosingViewProps) {
  const todayKey = getLocalDateKey();

  const [viewMode, setViewMode] = useState<'open_drawer' | 'history_lookup'>('open_drawer');
  const [closingDateKey, setClosingDateKey] = useState(todayKey);
  const [lookupDate, setLookupDate] = useState(todayKey);
  const [selectedClosingId, setSelectedClosingId] = useState<string | null>(null);

  const [openingCashInput, setOpeningCashInput] = useState(() =>
    String(drawerOpeningCash ?? 0)
  );
  const [openingCashStatus, setOpeningCashStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const lastSavedOpeningRef = useRef<number>(drawerOpeningCash ?? 0);
  const pendingOpeningRef = useRef<number | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const [actualCashInput, setActualCashInput] = useState('');
  const [shiftLabelInput, setShiftLabelInput] = useState('');
  const [closingNotes, setClosingNotes] = useState('');
  const [savingClosing, setSavingClosing] = useState(false);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Sync local input when server-loaded drawerOpeningCash changes (e.g. initial load or after drawer close)
  useEffect(() => {
    const serverVal = Number.isFinite(drawerOpeningCash) ? drawerOpeningCash : 0;
    if (pendingOpeningRef.current === null && serverVal !== lastSavedOpeningRef.current) {
      lastSavedOpeningRef.current = serverVal;
      setOpeningCashInput(String(serverVal));
    }
  }, [drawerOpeningCash]);

  const persistOpeningCash = useCallback(
    async (amount: number) => {
      const safe = Number(Math.max(0, Math.min(10000000, amount)).toFixed(2));
      if (safe === lastSavedOpeningRef.current) {
        pendingOpeningRef.current = null;
        return;
      }
      setOpeningCashStatus('saving');
      try {
        const res = await saveDrawerOpeningCash(authToken, safe);
        lastSavedOpeningRef.current = res.drawerOpeningCash;
        pendingOpeningRef.current = null;
        onDrawerOpeningCashChange(res.drawerOpeningCash);
        setOpeningCashStatus('saved');
      } catch (error) {
        if (error instanceof UnauthorizedError) {
          onUnauthorized();
          return;
        }
        setOpeningCashStatus('idle');
        setErrorMsg(
          error instanceof Error ? error.message : 'تعذر حفظ رصيد بداية الدرج.'
        );
      }
    },
    [authToken, onDrawerOpeningCashChange, onUnauthorized]
  );

  // Flush any pending unsaved opening cash if user navigates away before debounce fires
  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (pendingOpeningRef.current !== null && pendingOpeningRef.current !== lastSavedOpeningRef.current) {
        const amountToFlush = pendingOpeningRef.current;
        pendingOpeningRef.current = null;
        void saveDrawerOpeningCash(authToken, amountToFlush).catch(() => undefined);
      }
    };
  }, [authToken]);

  const handleOpeningCashChange = (raw: string) => {
    setOpeningCashInput(raw);
    const parsed = raw.trim() === '' ? 0 : Number(raw);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 10000000) return;
    const safe = Number(parsed.toFixed(2));
    pendingOpeningRef.current = safe;
    onDrawerOpeningCashChange(safe);
    setOpeningCashStatus('saving');
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void persistOpeningCash(safe);
    }, 450);
  };

  const handleOpeningCashBlur = () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const parsed = openingCashInput.trim() === '' ? 0 : Number(openingCashInput);
    const safe =
      Number.isFinite(parsed) && parsed >= 0 && parsed <= 10000000
        ? Number(parsed.toFixed(2))
        : lastSavedOpeningRef.current;
    setOpeningCashInput(String(safe));
    onDrawerOpeningCashChange(safe);
    void persistOpeningCash(safe);
  };

  // New Expense Form State (added directly into the currently open drawer)
  const [expTitle, setExpTitle] = useState('');
  const [expCategory, setExpCategory] = useState<ExpenseCategory>('fruits');
  const [expAmount, setExpAmount] = useState('');
  const [expSource, setExpSource] = useState<PaymentSource>('cash_drawer');
  const [expNotes, setExpNotes] = useState('');
  const [addingExpense, setAddingExpense] = useState(false);

  const legacyClosedDates = useMemo(
    () =>
      new Set(
        dailyClosings
          .filter((c) => c.closingMode !== 'manual_drawer')
          .map((c) => c.dateKey)
      ),
    [dailyClosings]
  );

  // Current Open Drawer: ALL unclosed orders & expenses regardless of 24-hour / midnight boundaries
  const openOrders = useMemo(
    () => orders.filter((o) => !o.closingId && !legacyClosedDates.has(o.dateKey)),
    [orders, legacyClosedDates]
  );

  const openExpenses = useMemo(
    () => expenses.filter((e) => !e.closingId && !legacyClosedDates.has(e.dateKey)),
    [expenses, legacyClosedDates]
  );

  const openSinceIso = useMemo(() => {
    const timestamps: number[] = [];
    for (const o of openOrders) {
      if (o.createdAtIso) {
        const ms = Date.parse(o.createdAtIso);
        if (!Number.isNaN(ms)) timestamps.push(ms);
      }
    }
    for (const e of openExpenses) {
      if (e.createdAtIso) {
        const ms = Date.parse(e.createdAtIso);
        if (!Number.isNaN(ms)) timestamps.push(ms);
      }
    }
    if (drawerOpenedAtIso) {
      const ms = Date.parse(drawerOpenedAtIso);
      if (!Number.isNaN(ms)) timestamps.push(ms);
    }
    if (timestamps.length === 0) return drawerOpenedAtIso;
    return new Date(Math.min(...timestamps)).toISOString();
  }, [openOrders, openExpenses, drawerOpenedAtIso]);

  const openStats = useMemo(() => {
    const active = openOrders.filter((o) => o.status !== 'cancelled');
    const cancelled = openOrders.filter((o) => o.status === 'cancelled');

    const grossSales = active.reduce((s, o) => s + o.subtotal, 0);
    const totalDiscounts = active.reduce((s, o) => s + o.discount, 0);
    const netSales = active.reduce((s, o) => s + o.total, 0);

    const cashOrders = active.filter((o) => o.paymentMethod === 'cash');
    const instapayOrders = active.filter((o) => o.paymentMethod === 'instapay');
    const cardOrders = active.filter((o) => o.paymentMethod === 'card');

    const cashSales = cashOrders.reduce((s, o) => s + o.total, 0);
    const instapaySales = instapayOrders.reduce((s, o) => s + o.total, 0);
    const cardSales = cardOrders.reduce((s, o) => s + o.total, 0);

    const totalExpenses = openExpenses.reduce((s, e) => s + e.amount, 0);
    const cashExpenses = openExpenses
      .filter((e) => e.paymentSource === 'cash_drawer')
      .reduce((s, e) => s + e.amount, 0);

    const openingCash = Math.max(0, Number(openingCashInput) || 0);
    const expectedCash = openingCash + cashSales - cashExpenses;
    const actualCash =
      actualCashInput === '' ? expectedCash : Math.max(0, Number(actualCashInput) || 0);
    const cashVariance = actualCash - expectedCash;
    const netProfit = netSales - totalExpenses;

    return {
      ordersCount: active.length,
      cancelledCount: cancelled.length,
      cashCount: cashOrders.length,
      instapayCount: instapayOrders.length,
      cardCount: cardOrders.length,
      grossSales,
      totalDiscounts,
      netSales,
      cashSales,
      instapaySales,
      cardSales,
      totalExpenses,
      cashExpenses,
      openingCash,
      expectedCash,
      actualCash,
      cashVariance,
      netProfit,
    };
  }, [openOrders, openExpenses, openingCashInput, actualCashInput]);

  const sortedClosings = useMemo(
    () =>
      [...dailyClosings].sort(
        (a, b) => getClosingSortTimestamp(b) - getClosingSortTimestamp(a)
      ),
    [dailyClosings]
  );

  // Closings matching the chosen date in the History Lookup tab
  const closingsForLookupDate = useMemo(
    () => sortedClosings.filter((c) => c.dateKey === lookupDate),
    [sortedClosings, lookupDate]
  );

  // Aggregate totals for the selected lookup date (handles 1 or multiple shifts closed on that date)
  const lookupDateTotals = useMemo(() => {
    return closingsForLookupDate.reduce(
      (acc, c) => ({
        actualCash: acc.actualCash + c.actualCash,
        expectedCash: acc.expectedCash + c.expectedCash,
        cashVariance: acc.cashVariance + c.cashVariance,
        netSales: acc.netSales + c.netSales,
        cashSales: acc.cashSales + c.cashSales,
        instapaySales: acc.instapaySales + c.instapaySales,
        cardSales: acc.cardSales + c.cardSales,
        totalExpenses: acc.totalExpenses + c.totalExpenses,
        cashExpenses: acc.cashExpenses + c.cashExpenses,
        netProfit: acc.netProfit + c.netProfit,
        ordersCount: acc.ordersCount + c.ordersCount,
      }),
      {
        actualCash: 0,
        expectedCash: 0,
        cashVariance: 0,
        netSales: 0,
        cashSales: 0,
        instapaySales: 0,
        cardSales: 0,
        totalExpenses: 0,
        cashExpenses: 0,
        netProfit: 0,
        ordersCount: 0,
      }
    );
  }, [closingsForLookupDate]);

  // Live fallback summary for a date that has orders/expenses but wasn't closed yet
  const liveFallbackForLookupDate = useMemo(() => {
    const dayOrds = orders.filter((o) => o.dateKey === lookupDate && o.status !== 'cancelled');
    const dayExps = expenses.filter((e) => e.dateKey === lookupDate);
    const netSales = dayOrds.reduce((s, o) => s + o.total, 0);
    const totalExpenses = dayExps.reduce((s, e) => s + e.amount, 0);
    return {
      ordersCount: dayOrds.length,
      netSales,
      totalExpenses,
      netProfit: netSales - totalExpenses,
    };
  }, [orders, expenses, lookupDate]);

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountNum = Number(expAmount);
    if (!expTitle.trim() || !Number.isFinite(amountNum) || amountNum <= 0 || addingExpense) {
      return;
    }

    setAddingExpense(true);
    setErrorMsg(null);
    const nowKey = getLocalDateKey();
    const monthKey = nowKey.slice(0, 7);

    try {
      await createExpense(authToken, {
        dateKey: nowKey,
        monthKey,
        title: expTitle.trim().slice(0, 120),
        category: expCategory,
        amount: Number(amountNum.toFixed(2)),
        paymentSource: expSource,
        notes: expNotes.trim().slice(0, 300),
      });
      setExpTitle('');
      setExpAmount('');
      setExpNotes('');
      await onDataChanged();
    } catch (error) {
      if (error instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setErrorMsg(error instanceof Error ? error.message : 'تعذر تسجيل المصروف.');
    } finally {
      setAddingExpense(false);
    }
  };

  const handleDeleteExpense = async (expenseId: string) => {
    setErrorMsg(null);
    try {
      await deleteExpense(authToken, expenseId);
      await onDataChanged();
    } catch (error) {
      if (error instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setErrorMsg(error instanceof Error ? error.message : 'تعذر حذف المصروف.');
    }
  };

  const handleCloseDrawerNow = async () => {
    if (savingClosing) return;
    setSavingClosing(true);
    setSavedMessage(null);
    setErrorMsg(null);

    const parsedOpening = Math.max(0, Number(openingCashInput) || 0);
    const parsedActual =
      actualCashInput.trim() === '' ? null : Math.max(0, Number(actualCashInput) || 0);

    try {
      const { dailyClosing } = await closeDrawerManually(authToken, {
        dateKey: closingDateKey || todayKey,
        openingCash: Number(parsedOpening.toFixed(2)),
        actualCash: parsedActual !== null ? Number(parsedActual.toFixed(2)) : null,
        shiftLabel: shiftLabelInput.trim().slice(0, 80),
        notes: closingNotes.trim().slice(0, 400),
      });

      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      pendingOpeningRef.current = null;
      lastSavedOpeningRef.current = 0;
      onDrawerOpeningCashChange(0);
      setOpeningCashInput('0');
      setOpeningCashStatus('idle');
      setActualCashInput('');
      setShiftLabelInput('');
      setClosingNotes('');
      setLookupDate(dailyClosing.dateKey);
      setSelectedClosingId(dailyClosing.id);
      setSavedMessage(
        `تم تقفيل الدرج وحفظ المبلغ (${formatCurrency(
          dailyClosing.actualCash,
          settings.currency
        )}) بتاريخ ${dailyClosing.dateKey} بنجاح. بدأ درج مفتوح جديد الآن.`
      );
      await onDataChanged();
    } catch (error) {
      if (error instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setErrorMsg(error instanceof Error ? error.message : 'تعذر تقفيل الدرج.');
    } finally {
      setSavingClosing(false);
    }
  };

  const openSavedClosingInLookup = (closing: DailyClosing) => {
    setLookupDate(closing.dateKey);
    setSelectedClosingId(closing.id);
    setViewMode('history_lookup');
  };

  const setYesterdayLookup = () => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    setLookupDate(getLocalDateKey(d));
    setSelectedClosingId(null);
  };

  return (
    <div className="space-y-7">
      {/* Header & Mode Switcher */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-[#E5E3DC]">
        <div>
          <h2 className="font-display text-xl font-bold text-[#171916]">
            تقفيل الدرج والحسابات (اختياري)
          </h2>
          <p className="text-xs text-[#676D62] mt-1">
            الدرج يظل مفتوحاً تلقائياً دون تصفير بعد 24 ساعة حتى تقرر تقفيله بنفسك، وكل مبلغ تقفيل يُحفظ باليوم والتاريخ.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 no-print">
          <div className="flex items-center gap-1 p-1 bg-[#EFECE4] rounded-xl">
            <button
              type="button"
              onClick={() => setViewMode('open_drawer')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-bold whitespace-nowrap smooth-settle cursor-pointer ${
                viewMode === 'open_drawer'
                  ? 'bg-white text-[#14532D]'
                  : 'text-[#52584D] hover:text-[#171916]'
              }`}
            >
              <Unlock className="w-4 h-4" />
              <span>الدرج المفتوح الآن</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('history_lookup')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-bold whitespace-nowrap smooth-settle cursor-pointer ${
                viewMode === 'history_lookup'
                  ? 'bg-white text-[#14532D]'
                  : 'text-[#52584D] hover:text-[#171916]'
              }`}
            >
              <History className="w-4 h-4" />
              <span>سجل التقفيلات بالتاريخ ({sortedClosings.length})</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[#DEDCD3] bg-white text-xs sm:text-sm font-semibold text-[#171916] hover:bg-[#F4F3EE] cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-4 h-4" />
            <span>طباعة التقرير</span>
          </button>
        </div>
      </div>

      {savedMessage && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-900 font-medium">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{savedMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setViewMode('history_lookup')}
            className="text-xs font-bold text-[#14532D] underline cursor-pointer whitespace-nowrap"
          >
            عرض التقفيل المحفوظ
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="flex items-center gap-2.5 px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-900 font-medium">
          <AlertCircle className="w-4 h-4 text-red-700 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {viewMode === 'open_drawer' ? (
        <>
          {/* Open Drawer Status Banner */}
          <div className="bg-[#F3F8F4] border border-[#CBE2D1] rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#15803D] text-white flex items-center justify-center shrink-0">
                <Unlock className="w-5 h-5" />
              </div>
              <div>
                <p className="font-display text-base font-bold text-[#14532D]">
                  الدرج مفتوح حالياً (تقفيل اختياري بالكامل)
                </p>
                <p className="text-xs text-[#3C5A46] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5" />
                    <span>مفتوح منذ: {formatDateTimeArabic(openSinceIso)}</span>
                  </span>
                  <span>·</span>
                  <span>
                    لا يتصفّر تلقائياً بعد 24 ساعة — استمر في العمل وقفّل الدرج وقتما تشاء.
                  </span>
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setViewMode('history_lookup')}
              className="px-3.5 py-2 rounded-xl bg-white border border-[#CBE2D1] text-xs font-bold text-[#14532D] hover:bg-[#EAF4EC] cursor-pointer whitespace-nowrap no-print"
            >
              بحث في تقفيلات سابقة بالتاريخ
            </button>
          </div>

          {/* 4-Column Financial Summary Strip (Open Drawer) */}
          <div className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-[#E5E3DC] rounded-2xl divide-y lg:divide-y-0 lg:divide-x lg:divide-x-reverse divide-[#EFECE4]">
            <div className="p-5">
              <p className="text-xs text-[#676D62]">صافي مبيعات الدرج المفتوح</p>
              <p className="font-mono-num text-2xl font-bold text-[#14532D] mt-1.5">
                {formatCurrency(openStats.netSales, settings.currency)}
              </p>
              <p className="text-xs text-[#7A8075] mt-1 tabular-nums">
                خصومات: {formatCurrency(openStats.totalDiscounts, settings.currency)}
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs text-[#676D62]">مصروفات الدرج المفتوح</p>
              <p className="font-mono-num text-2xl font-bold text-amber-800 mt-1.5">
                {formatCurrency(openStats.totalExpenses, settings.currency)}
              </p>
              <p className="text-xs text-[#7A8075] mt-1 tabular-nums">
                من الدرج: {formatCurrency(openStats.cashExpenses, settings.currency)}
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs text-[#676D62]">صافي الربح الحالي</p>
              <p
                className={`font-mono-num text-2xl font-bold mt-1.5 ${
                  openStats.netProfit >= 0 ? 'text-[#15803D]' : 'text-red-700'
                }`}
              >
                {formatCurrency(openStats.netProfit, settings.currency)}
              </p>
              <p className="text-xs text-[#7A8075] mt-1">
                المبيعات مطروحاً منها المصروفات
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs text-[#676D62]">أوردرات الدرج المفتوح</p>
              <p className="font-mono-num text-2xl font-bold text-[#171916] mt-1.5">
                {openStats.ordersCount}
              </p>
              <p className="text-xs text-[#7A8075] mt-1 tabular-nums">
                ملغاة: {openStats.cancelledCount}
              </p>
            </div>
          </div>

          {/* Main Grid: Payment Breakdown + Open Drawer Expenses vs Manual Close Drawer Form */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Right Column: Payment Methods & Open Drawer Expenses */}
            <div className="lg:col-span-7 space-y-6">
              {/* Payment Methods Table */}
              <div className="bg-white border border-[#E5E3DC] rounded-2xl overflow-hidden">
                <div className="px-5 py-4 border-b border-[#EFECE4]">
                  <h3 className="font-display text-base font-bold text-[#171916]">
                    تفصيل التحصيل للدرج المفتوح حسب طريقة الدفع
                  </h3>
                </div>
                <table className="w-full text-sm">
                  <thead className="bg-[#F7F6F1] text-xs text-[#676D62]">
                    <tr>
                      <th className="text-right py-3 px-5 font-semibold">طريقة الدفع</th>
                      <th className="text-left py-3 px-5 font-semibold">عدد الأوردرات</th>
                      <th className="text-left py-3 px-5 font-semibold">الإجمالي</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0EFE9]">
                    <tr>
                      <td className="py-3.5 px-5 font-semibold text-[#171916]">كاش (نقدي)</td>
                      <td className="py-3.5 px-5 text-left font-mono-num">{openStats.cashCount}</td>
                      <td className="py-3.5 px-5 text-left font-mono-num font-bold text-[#14532D]">
                        {formatCurrency(openStats.cashSales, settings.currency)}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-3.5 px-5 font-semibold text-[#171916]">إنستاباي</td>
                      <td className="py-3.5 px-5 text-left font-mono-num">
                        {openStats.instapayCount}
                      </td>
                      <td className="py-3.5 px-5 text-left font-mono-num font-bold text-[#14532D]">
                        {formatCurrency(openStats.instapaySales, settings.currency)}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-3.5 px-5 font-semibold text-[#171916]">فيزا / كارت</td>
                      <td className="py-3.5 px-5 text-left font-mono-num">{openStats.cardCount}</td>
                      <td className="py-3.5 px-5 text-left font-mono-num font-bold text-[#14532D]">
                        {formatCurrency(openStats.cardSales, settings.currency)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Open Drawer Expenses Tracker */}
              <div className="bg-white border border-[#E5E3DC] rounded-2xl p-5 sm:p-6">
                <h3 className="font-display text-base font-bold text-[#171916] mb-1">
                  مصروفات الدرج المفتوح ({openExpenses.length})
                </h3>
                <p className="text-xs text-[#676D62] mb-4">
                  سجل مشتريات الفاكهة، الأكواب، الثلج أو أي مصروفات لتُخصم تلقائياً من الدرج الحالي حتى تقفيله.
                </p>

                <form
                  onSubmit={handleAddExpense}
                  className="grid grid-cols-1 sm:grid-cols-12 gap-3 pb-5 border-b border-[#EFECE4] no-print"
                >
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={expTitle}
                    onChange={(e) => setExpTitle(e.target.value)}
                    placeholder="بيان المصروف (مثال: شراء مانجو ورمان)"
                    className="sm:col-span-5 px-3 py-2 text-xs bg-[#FAFAF8] border border-[#DEDCD3] rounded-lg focus:outline-none focus:border-[#15803D]"
                  />
                  <select
                    value={expCategory}
                    onChange={(e) => setExpCategory(e.target.value as ExpenseCategory)}
                    className="sm:col-span-3 px-3 py-2 text-xs bg-[#FAFAF8] border border-[#DEDCD3] rounded-lg focus:outline-none focus:border-[#15803D]"
                  >
                    {(Object.keys(EXPENSE_CATEGORY_LABELS) as ExpenseCategory[]).map((k) => (
                      <option key={k} value={k}>
                        {EXPENSE_CATEGORY_LABELS[k]}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    required
                    min={0.01}
                    step="any"
                    value={expAmount}
                    onChange={(e) => setExpAmount(e.target.value)}
                    placeholder={`المبلغ (${settings.currency})`}
                    className="sm:col-span-2 px-3 py-2 text-xs font-mono-num bg-[#FAFAF8] border border-[#DEDCD3] rounded-lg focus:outline-none focus:border-[#15803D]"
                  />
                  <button
                    type="submit"
                    disabled={addingExpense}
                    className="sm:col-span-2 py-2 px-3 rounded-lg bg-[#171916] text-white text-xs font-bold hover:bg-[#14532D] inline-flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>إضافة</span>
                  </button>

                  <div className="sm:col-span-6">
                    <select
                      value={expSource}
                      onChange={(e) => setExpSource(e.target.value as PaymentSource)}
                      className="w-full px-3 py-2 text-xs bg-[#FAFAF8] border border-[#DEDCD3] rounded-lg focus:outline-none focus:border-[#15803D]"
                    >
                      {(Object.keys(PAYMENT_SOURCE_LABELS) as PaymentSource[]).map((s) => (
                        <option key={s} value={s}>
                          {PAYMENT_SOURCE_LABELS[s]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-6">
                    <input
                      type="text"
                      maxLength={300}
                      value={expNotes}
                      onChange={(e) => setExpNotes(e.target.value)}
                      placeholder="ملاحظة إضافية (اختياري)"
                      className="w-full px-3 py-2 text-xs bg-[#FAFAF8] border border-[#DEDCD3] rounded-lg focus:outline-none focus:border-[#15803D]"
                    />
                  </div>
                </form>

                {openExpenses.length === 0 ? (
                  <p className="text-xs text-[#7A8075] py-6 text-center">
                    لا توجد مصروفات مسجلة في الدرج المفتوح حالياً.
                  </p>
                ) : (
                  <div className="divide-y divide-[#F0EFE9] mt-2">
                    {openExpenses.map((exp) => (
                      <div
                        key={exp.id}
                        className="py-3 flex items-center justify-between gap-3 text-sm"
                      >
                        <div>
                          <p className="font-semibold text-[#171916]">{exp.title}</p>
                          <p className="text-xs text-[#676D62]">
                            {exp.dateKey} · {EXPENSE_CATEGORY_LABELS[exp.category]} ·{' '}
                            {PAYMENT_SOURCE_LABELS[exp.paymentSource]}
                          </p>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <span className="font-mono-num font-bold text-amber-800">
                            {formatCurrency(exp.amount, settings.currency)}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleDeleteExpense(exp.id)}
                            aria-label="حذف المصروف"
                            className="text-[#8B9186] hover:text-red-700 cursor-pointer no-print"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Left Column: Optional Manual Cash Drawer Closing */}
            <div className="lg:col-span-5 bg-white border border-[#E5E3DC] rounded-2xl p-5 sm:p-6 space-y-5">
              <div>
                <h3 className="font-display text-base font-bold text-[#171916]">
                  جرد الدرج والتقفيل الاختياري
                </h3>
                <p className="text-xs text-[#676D62] mt-1">
                  قفّل الدرج في أي وقت يناسبك — يُحفظ مبلغ التقفيل وتفاصيله بالتاريخ الذي تختاره لسهولة الرجوع إليه لاحقاً.
                </p>
              </div>

              <div className="space-y-3 text-sm">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#52584D] mb-1">
                      تاريخ تسجيل التقفيل
                    </label>
                    <input
                      type="date"
                      value={closingDateKey}
                      onChange={(e) => setClosingDateKey(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono-num bg-[#FAFAF8] border border-[#DEDCD3] rounded-xl focus:outline-none focus:border-[#15803D]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#52584D] mb-1">
                      اسم الوردية (اختياري)
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      value={shiftLabelInput}
                      onChange={(e) => setShiftLabelInput(e.target.value)}
                      placeholder="مثال: وردية اليوم / مسائية"
                      className="w-full px-3 py-2 text-xs bg-[#FAFAF8] border border-[#DEDCD3] rounded-xl focus:outline-none focus:border-[#15803D]"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-[#52584D]">
                      رصيد بداية الدرج (العهدة)
                    </label>
                    {openingCashStatus === 'saving' && (
                      <span className="text-[11px] font-semibold text-amber-700">
                        جاري الحفظ...
                      </span>
                    )}
                    {openingCashStatus === 'saved' && (
                      <span className="text-[11px] font-semibold text-[#15803D]">
                        تم الحفظ تلقائياً ✓
                      </span>
                    )}
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={10000000}
                    step="any"
                    value={openingCashInput}
                    onChange={(e) => handleOpeningCashChange(e.target.value)}
                    onBlur={handleOpeningCashBlur}
                    className="w-full px-3.5 py-2.5 text-sm font-mono-num bg-[#FAFAF8] border border-[#DEDCD3] rounded-xl focus:outline-none focus:border-[#15803D]"
                  />
                </div>

                <div className="p-4 rounded-xl bg-[#F5F4EE] space-y-2 text-xs">
                  <div className="flex justify-between text-[#52584D]">
                    <span>+ مبيعات الكاش بالدرج المفتوح</span>
                    <span className="font-mono-num font-semibold">
                      {formatCurrency(openStats.cashSales, settings.currency)}
                    </span>
                  </div>
                  <div className="flex justify-between text-[#52584D]">
                    <span>- مصروفات من الدرج</span>
                    <span className="font-mono-num font-semibold">
                      {formatCurrency(openStats.cashExpenses, settings.currency)}
                    </span>
                  </div>
                  <div className="flex justify-between pt-2 border-t border-[#E3E0D6] text-sm font-bold text-[#171916]">
                    <span>النقدية المتوقعة بالدرج</span>
                    <span className="font-mono-num">
                      {formatCurrency(openStats.expectedCash, settings.currency)}
                    </span>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#52584D] mb-1">
                    المبلغ الفعلي بالدرج بعد الجرد (اتركه فارغاً للمطابقة التلقائية)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={actualCashInput}
                    onChange={(e) => setActualCashInput(e.target.value)}
                    placeholder={String(openStats.expectedCash)}
                    className="w-full px-3.5 py-2.5 text-sm font-mono-num bg-[#FAFAF8] border border-[#DEDCD3] rounded-xl focus:outline-none focus:border-[#15803D]"
                  />
                </div>

                <div
                  className={`p-3.5 rounded-xl border text-xs flex items-center justify-between ${
                    openStats.cashVariance === 0
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : openStats.cashVariance > 0
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-red-50 border-red-200 text-red-900'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold">
                    {openStats.cashVariance === 0 ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0" />
                    )}
                    <span>
                      {openStats.cashVariance === 0
                        ? 'الدرج مطابق تماماً'
                        : openStats.cashVariance > 0
                        ? 'يوجد زيادة بالدرج'
                        : 'يوجد عجز بالدرج'}
                    </span>
                  </div>
                  <span className="font-mono-num font-bold">
                    {openStats.cashVariance > 0 ? '+' : ''}
                    {formatCurrency(openStats.cashVariance, settings.currency)}
                  </span>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#52584D] mb-1">
                    ملاحظات التقفيل (اختياري)
                  </label>
                  <textarea
                    rows={2}
                    maxLength={400}
                    value={closingNotes}
                    onChange={(e) => setClosingNotes(e.target.value)}
                    placeholder="أي ملاحظات حول الوردية أو الجرد..."
                    className="w-full px-3.5 py-2 text-xs bg-[#FAFAF8] border border-[#DEDCD3] rounded-xl focus:outline-none focus:border-[#15803D]"
                  />
                </div>

                <button
                  type="button"
                  disabled={savingClosing}
                  onClick={handleCloseDrawerNow}
                  className="w-full py-3.5 px-5 rounded-xl bg-[#15803D] text-white font-display text-sm font-bold hover:bg-[#166534] disabled:opacity-60 smooth-settle cursor-pointer no-print"
                >
                  {savingClosing
                    ? 'جاري تقفيل الدرج وحفظ المبلغ...'
                    : `تقفيل الدرج الآن وحفظ المبلغ (${formatCurrency(
                        openStats.actualCash,
                        settings.currency
                      )})`}
                </button>
              </div>
            </div>
          </div>
        </>
      ) : (
        /* History Lookup by Day & Date */
        <div className="space-y-6">
          {/* Date Selector Card */}
          <div className="bg-white border border-[#E5E3DC] rounded-2xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 no-print">
            <div>
              <h3 className="font-display text-base font-bold text-[#171916]">
                استعلام عن مبلغ التقفيل وحسابات أي يوم
              </h3>
              <p className="text-xs text-[#676D62] mt-0.5">
                اختر اليوم والتاريخ ليظهر لك المبلغ المُقفّل بالدرج وتفاصيل المبيعات والمصروفات المحفوظة فوراً.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative">
                <Calendar className="w-4 h-4 text-[#676D62] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="date"
                  value={lookupDate}
                  onChange={(e) => {
                    setLookupDate(e.target.value);
                    setSelectedClosingId(null);
                  }}
                  className="pr-9 pl-3 py-2 text-sm font-mono-num bg-[#FAFAF8] border border-[#DEDCD3] rounded-xl focus:outline-none focus:border-[#15803D]"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  setLookupDate(todayKey);
                  setSelectedClosingId(null);
                }}
                className="px-3 py-2 rounded-xl border border-[#DEDCD3] text-xs font-bold text-[#171916] hover:bg-[#F4F3EE] cursor-pointer"
              >
                اليوم
              </button>
              <button
                type="button"
                onClick={setYesterdayLookup}
                className="px-3 py-2 rounded-xl border border-[#DEDCD3] text-xs font-bold text-[#171916] hover:bg-[#F4F3EE] cursor-pointer"
              >
                أمس
              </button>
              {sortedClosings[0] && (
                <button
                  type="button"
                  onClick={() => openSavedClosingInLookup(sortedClosings[0])}
                  className="px-3 py-2 rounded-xl bg-[#F3F8F4] border border-[#CBE2D1] text-xs font-bold text-[#14532D] hover:bg-[#E7F2EA] cursor-pointer"
                >
                  أحدث تقفيل
                </button>
              )}
            </div>
          </div>

          {/* Selected Date Saved Closing Result */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-lg font-bold text-[#171916]">
                  حسابات يوم {formatArabicDate(lookupDate)}
                </h3>
                <p className="text-xs text-[#676D62] font-mono-num mt-0.5">{lookupDate}</p>
              </div>
              {closingsForLookupDate.length > 0 && (
                <span className="px-3 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-900">
                  {closingsForLookupDate.length} تقفيل محفوظ
                </span>
              )}
            </div>

            {closingsForLookupDate.length === 0 ? (
              <div className="bg-white border border-[#E5E3DC] rounded-2xl p-6 text-center space-y-3">
                <Wallet className="w-8 h-8 text-[#B5B9AF] mx-auto" />
                <div>
                  <p className="font-display font-bold text-[#171916]">
                    لا يوجد تقفيل درج محفوظ بتاريخ {lookupDate}
                  </p>
                  <p className="text-xs text-[#676D62] mt-1">
                    اختر تاريخاً آخر من الأرشيف بالأسفل أو قم بتقفيل الدرج المفتوح لحفظ مبلغ التقفيل.
                  </p>
                </div>
                {(liveFallbackForLookupDate.ordersCount > 0 ||
                  liveFallbackForLookupDate.totalExpenses > 0) && (
                  <div className="max-w-lg mx-auto mt-3 p-4 rounded-xl bg-[#F7F6F1] border border-[#E5E3DC] text-xs text-right space-y-1.5">
                    <p className="font-bold text-[#171916]">
                      حركات مسجلة في هذا التاريخ (غير مقفّلة ضمن هذا اليوم بعد):
                    </p>
                    <div className="flex justify-between">
                      <span>عدد الأوردرات:</span>
                      <span className="font-mono-num font-bold">
                        {liveFallbackForLookupDate.ordersCount}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>إجمالي المبيعات:</span>
                      <span className="font-mono-num font-bold text-[#14532D]">
                        {formatCurrency(liveFallbackForLookupDate.netSales, settings.currency)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>المصروفات:</span>
                      <span className="font-mono-num font-bold text-amber-800">
                        {formatCurrency(liveFallbackForLookupDate.totalExpenses, settings.currency)}
                      </span>
                    </div>
                    <div className="flex justify-between pt-1.5 border-t border-[#E3E0D6]">
                      <span>الصافي:</span>
                      <span className="font-mono-num font-bold text-[#15803D]">
                        {formatCurrency(liveFallbackForLookupDate.netProfit, settings.currency)}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <>
                {/* Selected Date Summary KPIs */}
                <div className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-[#E5E3DC] rounded-2xl divide-y lg:divide-y-0 lg:divide-x lg:divide-x-reverse divide-[#EFECE4]">
                  <div className="p-5 bg-[#F3F8F4]/60">
                    <p className="text-xs font-semibold text-[#14532D]">
                      المبلغ المُقفّل بالدرج (الفعلي)
                    </p>
                    <p className="font-mono-num text-2xl font-extrabold text-[#14532D] mt-1.5">
                      {formatCurrency(lookupDateTotals.actualCash, settings.currency)}
                    </p>
                    <p className="text-xs text-[#52584D] mt-1 font-mono-num">
                      المتوقع: {formatCurrency(lookupDateTotals.expectedCash, settings.currency)}
                    </p>
                  </div>
                  <div className="p-5">
                    <p className="text-xs text-[#676D62]">صافي المبيعات</p>
                    <p className="font-mono-num text-2xl font-bold text-[#171916] mt-1.5">
                      {formatCurrency(lookupDateTotals.netSales, settings.currency)}
                    </p>
                    <p className="text-xs text-[#7A8075] mt-1 tabular-nums">
                      {lookupDateTotals.ordersCount} أوردر مكتمل
                    </p>
                  </div>
                  <div className="p-5">
                    <p className="text-xs text-[#676D62]">إجمالي المصروفات</p>
                    <p className="font-mono-num text-2xl font-bold text-amber-800 mt-1.5">
                      {formatCurrency(lookupDateTotals.totalExpenses, settings.currency)}
                    </p>
                    <p className="text-xs text-[#7A8075] mt-1 tabular-nums">
                      من الدرج: {formatCurrency(lookupDateTotals.cashExpenses, settings.currency)}
                    </p>
                  </div>
                  <div className="p-5">
                    <p className="text-xs text-[#676D62]">صافي الربح</p>
                    <p
                      className={`font-mono-num text-2xl font-bold mt-1.5 ${
                        lookupDateTotals.netProfit >= 0 ? 'text-[#15803D]' : 'text-red-700'
                      }`}
                    >
                      {formatCurrency(lookupDateTotals.netProfit, settings.currency)}
                    </p>
                    <p className="text-xs text-[#7A8075] mt-1 font-mono-num">
                      فرق الدرج:{' '}
                      {lookupDateTotals.cashVariance === 0
                        ? 'مطابق'
                        : `${lookupDateTotals.cashVariance > 0 ? '+' : ''}${formatCurrency(
                            lookupDateTotals.cashVariance,
                            settings.currency
                          )}`}
                    </p>
                  </div>
                </div>

                {/* Detailed Cards for Each Saved Closing on Selected Date */}
                <div className="space-y-4">
                  {closingsForLookupDate.map((closing, idx) => (
                    <div
                      key={closing.id}
                      className={`bg-white border rounded-2xl p-5 sm:p-6 space-y-4 ${
                        selectedClosingId === closing.id
                          ? 'border-[#15803D] ring-1 ring-[#15803D]/25'
                          : 'border-[#E5E3DC]'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#EFECE4]">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h4 className="font-display text-base font-bold text-[#171916]">
                              {closing.shiftLabel || `تقفيل درج #${closingsForLookupDate.length - idx}`}
                            </h4>
                            <span className="px-2 py-0.5 rounded bg-[#F3F8F4] text-[11px] font-bold text-[#14532D]">
                              محفوظ بتاريخ {closing.dateKey}
                            </span>
                          </div>
                          {closing.periodStartIso && closing.periodEndIso && (
                            <p className="text-xs text-[#676D62] mt-1">
                              الفترة: من {formatDateTimeArabic(closing.periodStartIso)} إلى{' '}
                              {formatDateTimeArabic(closing.periodEndIso)}
                            </p>
                          )}
                        </div>
                        <div className="text-left">
                          <p className="text-xs text-[#676D62]">المبلغ الفعلي المُقفّل</p>
                          <p className="font-mono-num text-xl font-extrabold text-[#14532D]">
                            {formatCurrency(closing.actualCash, settings.currency)}
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                        <div className="p-3 rounded-xl bg-[#FAFAF8] border border-[#EFECE4]">
                          <span className="text-[#676D62] block">كاش (نقدي)</span>
                          <span className="font-mono-num text-sm font-bold text-[#171916] mt-1 block">
                            {formatCurrency(closing.cashSales, settings.currency)}
                          </span>
                        </div>
                        <div className="p-3 rounded-xl bg-[#FAFAF8] border border-[#EFECE4]">
                          <span className="text-[#676D62] block">إنستاباي</span>
                          <span className="font-mono-num text-sm font-bold text-[#171916] mt-1 block">
                            {formatCurrency(closing.instapaySales, settings.currency)}
                          </span>
                        </div>
                        <div className="p-3 rounded-xl bg-[#FAFAF8] border border-[#EFECE4]">
                          <span className="text-[#676D62] block">فيزا / كارت</span>
                          <span className="font-mono-num text-sm font-bold text-[#171916] mt-1 block">
                            {formatCurrency(closing.cardSales, settings.currency)}
                          </span>
                        </div>
                        <div className="p-3 rounded-xl bg-[#FAFAF8] border border-[#EFECE4]">
                          <span className="text-[#676D62] block">عهدة بداية الدرج</span>
                          <span className="font-mono-num text-sm font-bold text-[#171916] mt-1 block">
                            {formatCurrency(closing.openingCash, settings.currency)}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-2 border-t border-[#F2F1EC]">
                        <div className="flex flex-wrap items-center gap-4 text-[#52584D]">
                          <span>
                            الأوردرات:{' '}
                            <strong className="font-mono-num text-[#171916]">
                              {closing.ordersCount}
                            </strong>
                          </span>
                          <span>
                            المصروفات:{' '}
                            <strong className="font-mono-num text-amber-800">
                              {formatCurrency(closing.totalExpenses, settings.currency)}
                            </strong>
                          </span>
                          <span>
                            صافي الربح:{' '}
                            <strong className="font-mono-num text-[#15803D]">
                              {formatCurrency(closing.netProfit, settings.currency)}
                            </strong>
                          </span>
                        </div>
                        <span
                          className={`font-mono-num font-bold ${
                            closing.cashVariance === 0
                              ? 'text-[#15803D]'
                              : closing.cashVariance > 0
                              ? 'text-amber-700'
                              : 'text-red-700'
                          }`}
                        >
                          فرق الدرج:{' '}
                          {closing.cashVariance === 0
                            ? 'مطابق تماماً'
                            : `${closing.cashVariance > 0 ? '+' : ''}${formatCurrency(
                                closing.cashVariance,
                                settings.currency
                              )}`}
                        </span>
                      </div>

                      {closing.notes && (
                        <p className="text-xs text-[#52584D] bg-[#F7F6F1] px-3.5 py-2.5 rounded-xl">
                          ملاحظات: {closing.notes}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Archive Table of All Saved Closings (Always Accessible from Both Modes) */}
      <div className="bg-white border border-[#E5E3DC] rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#EFECE4] flex items-center justify-between">
          <div>
            <h3 className="font-display text-base font-bold text-[#171916]">
              أرشيف تقفيلات الدرج المحفوظة
            </h3>
            <p className="text-xs text-[#676D62] mt-0.5">
              اضغط «عرض التفاصيل» على أي تاريخ لاستعراض مبلغ التقفيل وكشف حسابه الكامل.
            </p>
          </div>
          <span className="text-xs text-[#676D62] tabular-nums">
            {sortedClosings.length} تقفيل
          </span>
        </div>

        {sortedClosings.length === 0 ? (
          <p className="text-xs text-[#7A8075] py-10 text-center">
            لم يتم تقفيل الدرج بعد. عندما تقرر تقفيل الدرج سيُحفظ المبلغ والتفاصيل هنا تلقائياً باليوم والتاريخ.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-[#F7F6F1] text-xs text-[#676D62]">
                <tr>
                  <th className="text-right py-3 px-4 font-semibold">اليوم والتاريخ</th>
                  <th className="text-right py-3 px-4 font-semibold">الوردية / الوقت</th>
                  <th className="text-left py-3 px-4 font-semibold">الأوردرات</th>
                  <th className="text-left py-3 px-4 font-semibold">مبلغ التقفيل (الدرج)</th>
                  <th className="text-left py-3 px-4 font-semibold">المبيعات</th>
                  <th className="text-left py-3 px-4 font-semibold">صافي الربح</th>
                  <th className="text-left py-3 px-4 font-semibold">فرق الدرج</th>
                  <th className="text-center py-3 px-4 font-semibold no-print">عرض</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0EFE9]">
                {sortedClosings.map((closing) => (
                  <tr
                    key={closing.id}
                    className={`hover:bg-[#FAF9F5] ${
                      viewMode === 'history_lookup' && closing.dateKey === lookupDate
                        ? 'bg-[#F3F6F0]'
                        : ''
                    }`}
                  >
                    <td className="py-3 px-4 font-mono-num font-semibold text-[#171916] whitespace-nowrap">
                      {closing.dateKey}
                    </td>
                    <td className="py-3 px-4 text-xs text-[#52584D]">
                      <span className="font-semibold text-[#171916] block">
                        {closing.shiftLabel || 'تقفيل درج'}
                      </span>
                      {closing.periodEndIso && (
                        <span className="text-[11px] text-[#7A8075]">
                          {formatDateTimeArabic(closing.periodEndIso)}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-left font-mono-num">{closing.ordersCount}</td>
                    <td className="py-3 px-4 text-left font-mono-num font-extrabold text-[#14532D] whitespace-nowrap">
                      {formatCurrency(closing.actualCash, settings.currency)}
                    </td>
                    <td className="py-3 px-4 text-left font-mono-num font-semibold text-[#171916] whitespace-nowrap">
                      {formatCurrency(closing.netSales, settings.currency)}
                    </td>
                    <td className="py-3 px-4 text-left font-mono-num font-bold text-[#15803D] whitespace-nowrap">
                      {formatCurrency(closing.netProfit, settings.currency)}
                    </td>
                    <td
                      className={`py-3 px-4 text-left font-mono-num font-semibold whitespace-nowrap ${
                        closing.cashVariance === 0
                          ? 'text-[#15803D]'
                          : closing.cashVariance > 0
                          ? 'text-amber-700'
                          : 'text-red-700'
                      }`}
                    >
                      {closing.cashVariance === 0
                        ? 'مطابق'
                        : `${closing.cashVariance > 0 ? '+' : ''}${formatCurrency(
                            closing.cashVariance,
                            settings.currency
                          )}`}
                    </td>
                    <td className="py-3 px-4 text-center no-print">
                      <button
                        type="button"
                        onClick={() => openSavedClosingInLookup(closing)}
                        className="text-xs font-bold text-[#15803D] hover:underline cursor-pointer whitespace-nowrap"
                      >
                        عرض التفاصيل
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
