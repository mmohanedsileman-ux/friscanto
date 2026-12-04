import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Plus,
  Minus,
  Trash2,
  Printer,
  CheckCircle2,
  XCircle,
  Search,
  Receipt,
  Clock,
  X,
  Sparkles,
  Tag,
} from 'lucide-react';
import {
  CATEGORY_LABELS,
  CATEGORY_ORDER,
  formatCurrency,
  formatOrderTime,
  getLocalDateKey,
  getLocalMonthKey,
  ORDER_STATUS_LABELS,
  ORDER_TYPE_LABELS,
  PAYMENT_METHOD_LABELS,
  type DailyClosing,
  type MenuCategory,
  type MenuItem,
  type Order,
  type OrderItem,
  type OrderItemAddon,
  type OrderStatus,
  type OrderType,
  type PaymentMethod,
  type StoreSettings,
} from '../../types';
import { resolveItemImage } from '../../data/defaultMenu';
import { createOrder, UnauthorizedError, updateOrderStatus } from '../../lib/api';
import { SafeImage } from '../SafeImage';

interface PosViewProps {
  menuItems: MenuItem[];
  orders: Order[];
  dailyClosings: DailyClosing[];
  settings: StoreSettings;
  authToken: string;
  onDataChanged: () => Promise<void>;
  onUnauthorized: () => void;
}

export const RECEIPT_COPIES = 2;

interface CartLine {
  lineKey: string;
  itemId: string;
  name: string;
  category: MenuCategory;
  unitPrice: number;
  quantity: number;
  imageUrl?: string;
  isCustom: boolean;
  addons: OrderItemAddon[];
}

function getAddonsPerUnit(addons?: OrderItemAddon[]): number {
  if (!addons || addons.length === 0) return 0;
  return addons.reduce((sum, a) => sum + (Number(a.price) || 0), 0);
}

function getLineUnitTotal(line: CartLine): number {
  return Number((line.unitPrice + getAddonsPerUnit(line.addons)).toFixed(2));
}

function getLineTotal(line: CartLine): number {
  return Number((getLineUnitTotal(line) * line.quantity).toFixed(2));
}

export function PosView({
  menuItems,
  orders,
  dailyClosings,
  settings,
  authToken,
  onDataChanged,
  onUnauthorized,
}: PosViewProps) {
  const [subView, setSubView] = useState<'new_order' | 'today_orders'>('new_order');
  const [ordersScope, setOrdersScope] = useState<'open_drawer' | 'today' | 'all'>('open_drawer');
  const [categoryFilter, setCategoryFilter] = useState<'all' | MenuCategory>('all');
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [orderType, setOrderType] = useState<OrderType>('takeaway');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [customerName, setCustomerName] = useState('');
  const [discountInput, setDiscountInput] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [receiptOrder, setReceiptOrder] = useState<Order | null>(null);
  const [isPrinting, setIsPrinting] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | OrderStatus>('all');
  const isPrintingRef = useRef(false);
  const printCleanupRef = useRef<(() => void) | null>(null);

  // Special / Custom Order & Free Add-on Composer State
  const [customPanelOpen, setCustomPanelOpen] = useState(false);
  const [customMode, setCustomMode] = useState<'special_order' | 'standalone_addon'>('special_order');
  const [customName, setCustomName] = useState('');
  const [customPrice, setCustomPrice] = useState('');
  const [customQty, setCustomQty] = useState('1');
  const [draftAddonName, setDraftAddonName] = useState('');
  const [draftAddonPrice, setDraftAddonPrice] = useState('');
  const [draftCustomAddons, setDraftCustomAddons] = useState<OrderItemAddon[]>([]);
  const [customError, setCustomError] = useState<string | null>(null);

  // Inline Per-Cart-Line Add-on Editor State
  const [activeAddonLineKey, setActiveAddonLineKey] = useState<string | null>(null);
  const [inlineAddonName, setInlineAddonName] = useState('');
  const [inlineAddonPrice, setInlineAddonPrice] = useState('');

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (receiptOrder) {
      document.documentElement.classList.add('receipt-print-active');
      document.body.classList.add('receipt-print-active');
    } else {
      document.documentElement.classList.remove('receipt-print-active');
      document.body.classList.remove('receipt-print-active');
    }
    return () => {
      document.documentElement.classList.remove('receipt-print-active');
      document.body.classList.remove('receipt-print-active');
    };
  }, [receiptOrder]);

  useEffect(() => {
    return () => {
      printCleanupRef.current?.();
      printCleanupRef.current = null;
      isPrintingRef.current = false;
    };
  }, []);

  const handlePrintReceipt = () => {
    if (!receiptOrder || isPrintingRef.current) return;
    isPrintingRef.current = true;
    setIsPrinting(true);
    document.documentElement.classList.add('receipt-print-active');
    document.body.classList.add('receipt-print-active');

    let done = false;
    let fallbackTimer: number | null = null;

    const cleanup = () => {
      if (done) return;
      done = true;
      isPrintingRef.current = false;
      setIsPrinting(false);
      window.removeEventListener('afterprint', cleanup);
      if (fallbackTimer !== null) {
        window.clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      printCleanupRef.current = null;
    };

    printCleanupRef.current = cleanup;
    window.addEventListener('afterprint', cleanup, { once: true });
    // Safety fallback for mobile browsers that do not reliably fire afterprint
    fallbackTimer = window.setTimeout(cleanup, 4000);

    window.print();
  };

  const todayKey = getLocalDateKey();

  const legacyClosedDates = useMemo(
    () =>
      new Set(
        dailyClosings
          .filter((c) => c.closingMode !== 'manual_drawer')
          .map((c) => c.dateKey)
      ),
    [dailyClosings]
  );

  const openDrawerOrders = useMemo(
    () =>
      orders.filter(
        (o) => !o.closingId && !legacyClosedDates.has(o.dateKey)
      ),
    [orders, legacyClosedDates]
  );

  const todayOrders = useMemo(
    () => orders.filter((o) => o.dateKey === todayKey),
    [orders, todayKey]
  );

  const scopedOrdersList = useMemo(() => {
    if (ordersScope === 'open_drawer') return openDrawerOrders;
    if (ordersScope === 'today') return todayOrders;
    return orders;
  }, [ordersScope, openDrawerOrders, todayOrders, orders]);

  const filteredOrdersList = useMemo(() => {
    if (statusFilter === 'all') return scopedOrdersList;
    return scopedOrdersList.filter((o) => o.status === statusFilter);
  }, [scopedOrdersList, statusFilter]);

  const openDrawerActiveSales = useMemo(
    () =>
      openDrawerOrders
        .filter((o) => o.status !== 'cancelled')
        .reduce((sum, o) => sum + o.total, 0),
    [openDrawerOrders]
  );

  const itemImageLookup = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of menuItems) {
      map.set(m.id, m.imageUrl);
    }
    return map;
  }, [menuItems]);

  const availableMenu = useMemo(
    () =>
      menuItems
        .filter((i) => i.isAvailable)
        .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999)),
    [menuItems]
  );

  const presentCategories = useMemo(() => {
    const set = new Set(availableMenu.map((m) => m.category));
    return CATEGORY_ORDER.filter((c) => set.has(c));
  }, [availableMenu]);

  const filteredMenu = useMemo(() => {
    const q = search.trim().toLowerCase();
    return availableMenu.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        CATEGORY_LABELS[item.category].toLowerCase().includes(q)
      );
    });
  }, [availableMenu, categoryFilter, search]);

  const subtotal = useMemo(
    () => Number(cart.reduce((sum, line) => sum + getLineTotal(line), 0).toFixed(2)),
    [cart]
  );

  const rawDiscount = Math.max(0, Number(discountInput) || 0);
  const discount = Math.min(rawDiscount, subtotal);
  const total = Math.max(0, Number((subtotal - discount).toFixed(2)));
  const totalItemCount = useMemo(
    () => cart.reduce((sum, line) => sum + line.quantity, 0),
    [cart]
  );

  const addToCart = (item: MenuItem) => {
    setCart((prev) => {
      const existing = prev.find(
        (l) => !l.isCustom && l.itemId === item.id && l.addons.length === 0
      );
      if (existing) {
        return prev.map((l) =>
          l.lineKey === existing.lineKey
            ? { ...l, quantity: Math.min(200, l.quantity + 1) }
            : l
        );
      }
      if (prev.length >= 30) return prev;
      return [
        ...prev,
        {
          lineKey: `menu_${item.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          itemId: item.id,
          name: item.name,
          category: item.category,
          unitPrice: item.price,
          quantity: 1,
          imageUrl: item.imageUrl,
          isCustom: false,
          addons: [],
        },
      ];
    });
  };

  const handleAddDraftAddon = () => {
    setCustomError(null);
    const trimmedName = draftAddonName.trim();
    const parsedPrice = draftAddonPrice.trim() === '' ? 0 : Number(draftAddonPrice);
    if (!trimmedName) {
      setCustomError('اكتب نوع الإضافة أولاً.');
      return;
    }
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0 || parsedPrice > 100000) {
      setCustomError('أدخل سعراً صحيحاً للإضافة (0 أو أكثر).');
      return;
    }
    if (draftCustomAddons.length >= 15) {
      setCustomError('الحد الأقصى هو 15 إضافة للصنف الواحد.');
      return;
    }
    setDraftCustomAddons((prev) => [
      ...prev,
      { name: trimmedName.slice(0, 80), price: Number(parsedPrice.toFixed(2)) },
    ]);
    setDraftAddonName('');
    setDraftAddonPrice('');
  };

  const handleAddCustomLineToCart = (e: React.FormEvent) => {
    e.preventDefault();
    setCustomError(null);

    if (cart.length >= 30) {
      setCustomError('وصلت السلة للحد الأقصى (30 صنفاً).');
      return;
    }

    const trimmedName = customName.trim();
    const parsedPrice = Number(customPrice);
    const parsedQty = Math.max(1, Math.min(200, Math.floor(Number(customQty) || 1)));

    if (!trimmedName) {
      setCustomError(
        customMode === 'special_order'
          ? 'اكتب اسم أو وصف الأوردر الخاص.'
          : 'اكتب نوع الإضافة أولاً.'
      );
      return;
    }

    if (customPrice.trim() === '' || !Number.isFinite(parsedPrice) || parsedPrice < 0 || parsedPrice > 100000) {
      setCustomError('أدخل سعراً صحيحاً (رقم يساوي 0 أو أكثر).');
      return;
    }

    // If cashier typed a pending draft add-on without clicking "+", include it cleanly if valid
    const finalAddons = [...draftCustomAddons];
    if (customMode === 'special_order' && draftAddonName.trim()) {
      const pendingAddonPrice = draftAddonPrice.trim() === '' ? 0 : Number(draftAddonPrice);
      if (Number.isFinite(pendingAddonPrice) && pendingAddonPrice >= 0 && pendingAddonPrice <= 100000 && finalAddons.length < 15) {
        finalAddons.push({
          name: draftAddonName.trim().slice(0, 80),
          price: Number(pendingAddonPrice.toFixed(2)),
        });
      }
    }

    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const newLine: CartLine = {
      lineKey: `custom_${suffix}`,
      itemId: `custom_${suffix}`,
      name:
        customMode === 'standalone_addon'
          ? `إضافة: ${trimmedName}`.slice(0, 100)
          : trimmedName.slice(0, 100),
      category: customMode === 'standalone_addon' ? 'addons' : 'fruit_salad',
      unitPrice: Number(parsedPrice.toFixed(2)),
      quantity: parsedQty,
      isCustom: true,
      addons: customMode === 'special_order' ? finalAddons : [],
    };

    setCart((prev) => [...prev, newLine]);
    setCustomName('');
    setCustomPrice('');
    setCustomQty('1');
    setDraftAddonName('');
    setDraftAddonPrice('');
    setDraftCustomAddons([]);
    setCustomError(null);
    setFeedback(
      customMode === 'special_order'
        ? `تمت إضافة الأوردر الخاص «${newLine.name}» للفاتورة`
        : `تمت إضافة «${newLine.name}» للفاتورة`
    );
  };

  const handleAttachInlineAddon = (lineKey: string) => {
    const trimmedName = inlineAddonName.trim();
    const parsedPrice = inlineAddonPrice.trim() === '' ? 0 : Number(inlineAddonPrice);
    if (!trimmedName) {
      setErrorMsg('اكتب نوع الإضافة قبل الحفظ.');
      return;
    }
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0 || parsedPrice > 100000) {
      setErrorMsg('أدخل سعراً صحيحاً للإضافة (0 أو أكثر).');
      return;
    }
    setErrorMsg(null);
    setCart((prev) =>
      prev.map((line) => {
        if (line.lineKey !== lineKey) return line;
        if (line.addons.length >= 15) return line;
        return {
          ...line,
          addons: [
            ...line.addons,
            { name: trimmedName.slice(0, 80), price: Number(parsedPrice.toFixed(2)) },
          ],
        };
      })
    );
    setInlineAddonName('');
    setInlineAddonPrice('');
  };

  const handleRemoveAddonFromLine = (lineKey: string, addonIndex: number) => {
    setCart((prev) =>
      prev.map((line) =>
        line.lineKey === lineKey
          ? { ...line, addons: line.addons.filter((_, idx) => idx !== addonIndex) }
          : line
      )
    );
  };

  const handleUpdateCustomLinePrice = (lineKey: string, nextRawPrice: string) => {
    const parsed = Number(nextRawPrice);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100000) return;
    setCart((prev) =>
      prev.map((line) =>
        line.lineKey === lineKey && line.isCustom
          ? { ...line, unitPrice: Number(parsed.toFixed(2)) }
          : line
      )
    );
  };

  const updateQty = (lineKey: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((l) =>
          l.lineKey === lineKey ? { ...l, quantity: l.quantity + delta } : l
        )
        .filter((l) => l.quantity > 0)
    );
  };

  const clearCart = () => {
    setCart([]);
    setCustomerName('');
    setDiscountInput('');
    setNotes('');
    setActiveAddonLineKey(null);
    setInlineAddonName('');
    setInlineAddonPrice('');
  };

  const handleSubmitOrder = async () => {
    if (cart.length === 0 || submitting) return;
    setSubmitting(true);
    setFeedback(null);
    setErrorMsg(null);

    const now = new Date();
    const dateKey = getLocalDateKey(now);
    const monthKey = getLocalMonthKey(now);

    const orderItems: OrderItem[] = cart.slice(0, 30).map((line) => ({
      itemId: line.itemId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128),
      name: line.name.slice(0, 100),
      category: line.category,
      unitPrice: Number(line.unitPrice.toFixed(2)),
      quantity: Math.min(200, Math.max(1, line.quantity)),
      lineTotal: getLineTotal(line),
      isCustom: line.isCustom,
      addons: line.addons.map((a) => ({
        name: a.name.slice(0, 80),
        price: Number(a.price.toFixed(2)),
      })),
    }));

    try {
      const { order } = await createOrder(authToken, {
        dateKey,
        monthKey,
        orderType,
        paymentMethod,
        items: orderItems,
        discount: Number(discount.toFixed(2)),
        customerName: customerName.trim().slice(0, 100),
        notes: notes.trim().slice(0, 300),
      });
      setReceiptOrder(order);
      clearCart();
      setFeedback(`تم تسجيل الأوردر ${order.orderNumber} بنجاح`);
      await onDataChanged();
    } catch (error) {
      if (error instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setErrorMsg(error instanceof Error ? error.message : 'تعذر تسجيل الأوردر.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateOrderStatus = async (order: Order, nextStatus: OrderStatus) => {
    setErrorMsg(null);
    try {
      await updateOrderStatus(authToken, order.id, nextStatus);
      await onDataChanged();
    } catch (error) {
      if (error instanceof UnauthorizedError) {
        onUnauthorized();
        return;
      }
      setErrorMsg(error instanceof Error ? error.message : 'تعذر تحديث حالة الأوردر.');
    }
  };

  const draftPreviewTotal = useMemo(() => {
    const base = Math.max(0, Number(customPrice) || 0);
    const qty = Math.max(1, Math.floor(Number(customQty) || 1));
    const addonsSum =
      customMode === 'special_order'
        ? draftCustomAddons.reduce((s, a) => s + a.price, 0)
        : 0;
    return Number(((base + addonsSum) * qty).toFixed(2));
  }, [customPrice, customQty, customMode, draftCustomAddons]);

  return (
    <div className="space-y-6">
      {/* Sub-navigation & Live Open Drawer Summary */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#E5E3DC]">
        <div className="flex items-center gap-1 p-1 bg-[#EFECE4] rounded-xl w-fit">
          <button
            type="button"
            onClick={() => setSubView('new_order')}
            className={`px-4 py-2 rounded-lg text-sm font-bold whitespace-nowrap smooth-settle cursor-pointer ${
              subView === 'new_order'
                ? 'bg-white text-[#14532D]'
                : 'text-[#52584D] hover:text-[#171916]'
            }`}
          >
            تسجيل أوردر جديد
          </button>
          <button
            type="button"
            onClick={() => setSubView('today_orders')}
            className={`px-4 py-2 rounded-lg text-sm font-bold whitespace-nowrap smooth-settle cursor-pointer ${
              subView === 'today_orders'
                ? 'bg-white text-[#14532D]'
                : 'text-[#52584D] hover:text-[#171916]'
            }`}
          >
            أوردرات الدرج المفتوح ({openDrawerOrders.length})
          </button>
        </div>

        <div className="flex items-center gap-6 text-sm">
          <div>
            <span className="text-[#676D62] ml-2">مبيعات الدرج المفتوح:</span>
            <span className="font-mono-num font-bold text-[#14532D]">
              {formatCurrency(openDrawerActiveSales, settings.currency)}
            </span>
          </div>
          <div className="hidden sm:block text-[#DEDCD3]">|</div>
          <div>
            <span className="text-[#676D62] ml-2">أوردرات مفتوحة:</span>
            <span className="font-mono-num font-bold text-[#171916]">
              {openDrawerOrders.filter((o) => o.status !== 'cancelled').length}
            </span>
          </div>
        </div>
      </div>

      {feedback && (
        <div className="flex items-center justify-between px-4 py-3 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-900">
          <div className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 text-emerald-700" />
            <span>{feedback}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="flex items-center justify-between px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-900">
          <span className="font-medium">{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-red-700 hover:text-red-950 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {subView === 'new_order' ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Product Picker Grid + Special Order & Free Add-on Composer */}
          <div className="xl:col-span-7 space-y-4">
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#6B7166] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="بحث سريع في الأصناف..."
                  className="w-full pr-10 pl-4 py-2.5 text-sm bg-white border border-[#DEDCD3] rounded-xl focus:outline-none focus:border-[#15803D]"
                />
              </div>

              <button
                type="button"
                onClick={() => {
                  setCustomPanelOpen((v) => !v);
                  setCustomError(null);
                }}
                className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold whitespace-nowrap smooth-settle cursor-pointer border ${
                  customPanelOpen
                    ? 'bg-[#171916] text-white border-[#171916]'
                    : 'bg-[#FEF9E7] text-[#7A4D00] border-[#E8CF8A] hover:bg-[#FDF2CE]'
                }`}
              >
                <Sparkles className="w-4 h-4" />
                <span>أوردر خاص + إضافات</span>
              </button>
            </div>

            {/* Special Order & Free-Text Add-on Builder Card */}
            {customPanelOpen && (
              <div className="bg-white border-2 border-[#15803D]/30 rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#EFECE4]">
                  <div>
                    <h3 className="font-display text-base font-bold text-[#14532D]">
                      أوردر خاص وإضافات حرة (تحديد السعر حسب اختيارك)
                    </h3>
                    <p className="text-xs text-[#676D62] mt-0.5">
                      اكتب اسم الطلب الخاص أو نوع الإضافة بحرية من غير التقيد بالمنيو، وحدد السعر المناسب.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCustomPanelOpen(false)}
                    className="p-1.5 rounded-lg text-[#676D62] hover:bg-[#F3F2EC] cursor-pointer"
                    aria-label="إغلاق"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-center gap-1.5 p-1 bg-[#F3F2EC] rounded-xl w-fit">
                  <button
                    type="button"
                    onClick={() => {
                      setCustomMode('special_order');
                      setCustomError(null);
                    }}
                    className={`px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer smooth-settle ${
                      customMode === 'special_order'
                        ? 'bg-white text-[#14532D]'
                        : 'text-[#52584D] hover:text-[#171916]'
                    }`}
                  >
                    أوردر خاص بسعر مخصص
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCustomMode('standalone_addon');
                      setCustomError(null);
                    }}
                    className={`px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer smooth-settle ${
                      customMode === 'standalone_addon'
                        ? 'bg-white text-[#14532D]'
                        : 'text-[#52584D] hover:text-[#171916]'
                    }`}
                  >
                    إضافة حرة مستقلة
                  </button>
                </div>

                {customError && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 font-semibold">
                    {customError}
                  </div>
                )}

                <form onSubmit={handleAddCustomLineToCart} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                    <div className="sm:col-span-6">
                      <label className="block text-xs font-semibold text-[#52584D] mb-1">
                        {customMode === 'special_order'
                          ? 'اسم / وصف الأوردر الخاص *'
                          : 'نوع الإضافة (اكتب أي إضافة) *'}
                      </label>
                      <input
                        type="text"
                        maxLength={100}
                        value={customName}
                        onChange={(e) => setCustomName(e.target.value)}
                        placeholder={
                          customMode === 'special_order'
                            ? 'مثال: بوكس فواكه مخصص، طبق سبيشال كبير...'
                            : 'مثال: صوص لوتس، مكسرات فستق، عسل زيادة...'
                        }
                        className="w-full px-3.5 py-2.5 text-sm bg-[#FAFAF8] border border-[#DEDCD3] rounded-xl focus:outline-none focus:border-[#15803D]"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label className="block text-xs font-semibold text-[#52584D] mb-1">
                        السعر ({settings.currency}) *
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100000}
                        step="any"
                        value={customPrice}
                        onChange={(e) => setCustomPrice(e.target.value)}
                        placeholder="0"
                        className="w-full px-3.5 py-2.5 text-sm font-mono-num bg-[#FAFAF8] border border-[#DEDCD3] rounded-xl focus:outline-none focus:border-[#15803D]"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-[#52584D] mb-1">
                        الكمية
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={200}
                        value={customQty}
                        onChange={(e) => setCustomQty(e.target.value)}
                        className="w-full px-3 py-2.5 text-sm font-mono-num bg-[#FAFAF8] border border-[#DEDCD3] rounded-xl focus:outline-none focus:border-[#15803D]"
                      />
                    </div>
                  </div>

                  {/* Custom Add-ons section attached to the Special Order */}
                  {customMode === 'special_order' && (
                    <div className="p-3.5 rounded-xl bg-[#F7F6F1] border border-[#E7E4DA] space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-[#171916] inline-flex items-center gap-1.5">
                          <Tag className="w-3.5 h-3.5 text-[#15803D]" />
                          <span>إضافات على الأوردر الخاص (اختياري — اكتب النوع والسعر)</span>
                        </span>
                        {draftCustomAddons.length > 0 && (
                          <span className="text-[11px] text-[#676D62] font-mono-num">
                            {draftCustomAddons.length} إضافات
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                        <input
                          type="text"
                          maxLength={80}
                          value={draftAddonName}
                          onChange={(e) => setDraftAddonName(e.target.value)}
                          placeholder="نوع الإضافة (مثال: آيس كريم، مكسرات، نوتيلا...)"
                          className="sm:col-span-6 px-3 py-2 text-xs bg-white border border-[#DEDCD3] rounded-lg focus:outline-none focus:border-[#15803D]"
                        />
                        <input
                          type="number"
                          min={0}
                          max={100000}
                          step="any"
                          value={draftAddonPrice}
                          onChange={(e) => setDraftAddonPrice(e.target.value)}
                          placeholder={`سعر الإضافة (${settings.currency})`}
                          className="sm:col-span-3 px-3 py-2 text-xs font-mono-num bg-white border border-[#DEDCD3] rounded-lg focus:outline-none focus:border-[#15803D]"
                        />
                        <button
                          type="button"
                          onClick={handleAddDraftAddon}
                          className="sm:col-span-3 py-2 px-3 rounded-lg bg-[#171916] text-white text-xs font-bold hover:bg-[#14532D] inline-flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>أضف الإضافة</span>
                        </button>
                      </div>

                      {draftCustomAddons.length > 0 && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {draftCustomAddons.map((addon, idx) => (
                            <span
                              key={`${addon.name}_${idx}`}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-[#DEDCD3] text-xs font-semibold text-[#171916]"
                            >
                              <span>+ {addon.name}</span>
                              <span className="font-mono-num text-[#14532D]">
                                ({formatCurrency(addon.price, settings.currency)})
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setDraftCustomAddons((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="text-[#8B9186] hover:text-red-700 cursor-pointer"
                                aria-label="حذف الإضافة"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                    <div className="text-xs text-[#52584D]">
                      إجمالي البند:{' '}
                      <span className="font-mono-num text-sm font-extrabold text-[#14532D]">
                        {formatCurrency(draftPreviewTotal, settings.currency)}
                      </span>
                    </div>
                    <button
                      type="submit"
                      className="px-5 py-2.5 rounded-xl bg-[#15803D] text-white text-sm font-bold hover:bg-[#166534] inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      <span>
                        {customMode === 'special_order'
                          ? 'إضافة الأوردر الخاص للفاتورة'
                          : 'إضافة الإضافة الحرة للفاتورة'}
                      </span>
                    </button>
                  </div>
                </form>
              </div>
            )}

            {presentCategories.length > 1 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => setCategoryFilter('all')}
                  className={`px-3 py-2 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer ${
                    categoryFilter === 'all'
                      ? 'bg-[#15803D] text-white'
                      : 'bg-white border border-[#E5E3DC] text-[#52584D] hover:text-[#171916]'
                  }`}
                >
                  الكل
                </button>
                {presentCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    className={`px-3 py-2 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer ${
                      categoryFilter === cat
                        ? 'bg-[#15803D] text-white'
                        : 'bg-white border border-[#E5E3DC] text-[#52584D] hover:text-[#171916]'
                    }`}
                  >
                    {CATEGORY_LABELS[cat]}
                  </button>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredMenu.map((item) => {
                const qtyInCart = cart
                  .filter((c) => !c.isCustom && c.itemId === item.id)
                  .reduce((s, c) => s + c.quantity, 0);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => addToCart(item)}
                    className={`text-right bg-white rounded-xl overflow-hidden border smooth-settle flex flex-col cursor-pointer hover:-translate-y-0.5 ${
                      qtyInCart > 0
                        ? 'border-[#15803D] ring-1 ring-[#15803D]/20'
                        : 'border-[#E5E3DC] hover:border-[#C2CCBC]'
                    }`}
                  >
                    <div className="relative aspect-[4/3] w-full bg-[#F3F2EC]">
                      <SafeImage
                        src={resolveItemImage(item.id, item.name, item.category, item.imageUrl)}
                        alt={item.name}
                        fallbackLabel={item.name}
                        className="w-full h-full object-cover"
                      />
                      {qtyInCart > 0 && (
                        <span className="absolute top-2.5 left-2.5 min-w-7 h-7 px-2 rounded-lg bg-[#15803D] text-white font-mono-num text-xs font-bold flex items-center justify-center">
                          ×{qtyInCart}
                        </span>
                      )}
                    </div>
                    <div className="p-3.5 flex-1 flex flex-col justify-between">
                      <div>
                        <p className="font-display text-sm font-bold text-[#171916] leading-snug">
                          {item.name}
                        </p>
                        <p className="text-xs text-[#676D62] mt-0.5">{item.size}</p>
                      </div>
                      <div className="mt-3 pt-2.5 border-t border-[#F2F1EC] flex items-center justify-between">
                        <span className="font-mono-num text-sm font-bold text-[#14532D]">
                          {formatCurrency(item.price, settings.currency)}
                        </span>
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#15803D]">
                          <Plus className="w-3.5 h-3.5" />
                          <span>إضافة</span>
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Active Cashier Order Panel */}
          <div className="xl:col-span-5 bg-white border border-[#E5E3DC] rounded-2xl p-5 sm:p-6 sticky top-20">
            <div className="flex items-center justify-between pb-4 border-b border-[#EFECE4]">
              <div>
                <h3 className="font-display text-lg font-bold text-[#171916]">
                  فاتورة الأوردر الحالي
                </h3>
                <p className="text-xs text-[#676D62] mt-0.5 tabular-nums">
                  {totalItemCount} قطعة · {cart.length} أصناف
                </p>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setCustomMode('special_order');
                    setCustomPanelOpen(true);
                  }}
                  className="text-xs font-bold text-[#15803D] hover:underline cursor-pointer"
                >
                  + أوردر خاص
                </button>
                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={clearCart}
                    className="text-xs font-semibold text-red-700 hover:text-red-900 cursor-pointer"
                  >
                    تفريغ السلة
                  </button>
                )}
              </div>
            </div>

            {/* Cart Items With Inline Free Add-ons & Custom Price Control */}
            <div className="py-4 max-h-[380px] overflow-y-auto divide-y divide-[#F2F1EC]">
              {cart.length === 0 ? (
                <div className="py-10 text-center">
                  <Receipt className="w-8 h-8 text-[#B5B9AF] mx-auto mb-2" />
                  <p className="text-sm font-semibold text-[#4A5046]">
                    اختر الأصناف من القائمة أو أضف أوردر خاص
                  </p>
                  <p className="text-xs text-[#7A8075] mt-1">
                    يمكنك إضافة إضافات حرة بسعر مخصص على أي صنف داخل الفاتورة
                  </p>
                </div>
              ) : (
                cart.map((line) => {
                  const isAddonEditorOpen = activeAddonLineKey === line.lineKey;
                  const lineUnitTotal = getLineUnitTotal(line);
                  return (
                    <div key={line.lineKey} className="py-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-11 h-11 rounded-xl overflow-hidden bg-[#F3F2EC] border border-[#E7E5DE] shrink-0 flex items-center justify-center">
                            {line.isCustom ? (
                              <Sparkles className="w-5 h-5 text-[#15803D]" />
                            ) : (
                              <SafeImage
                                src={resolveItemImage(
                                  line.itemId,
                                  line.name,
                                  line.category,
                                  line.imageUrl
                                )}
                                alt={line.name}
                                className="w-full h-full object-cover"
                              />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <p className="text-sm font-bold text-[#171916] truncate">
                                {line.name}
                              </p>
                              {line.isCustom && (
                                <span className="px-1.5 py-0.5 rounded bg-[#FEF9E7] border border-[#E8CF8A] text-[10px] font-bold text-[#7A4D00] shrink-0">
                                  خاص
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2 mt-0.5">
                              {line.isCustom ? (
                                <label className="inline-flex items-center gap-1 text-[11px] text-[#52584D]">
                                  <span>السعر:</span>
                                  <input
                                    type="number"
                                    min={0}
                                    max={100000}
                                    step="any"
                                    value={line.unitPrice}
                                    onChange={(e) =>
                                      handleUpdateCustomLinePrice(line.lineKey, e.target.value)
                                    }
                                    className="w-16 px-1.5 py-0.5 text-xs font-mono-num font-bold bg-[#FAFAF8] border border-[#DEDCD3] rounded focus:outline-none focus:border-[#15803D]"
                                  />
                                  <span>{settings.currency}</span>
                                </label>
                              ) : (
                                <p className="text-xs text-[#676D62] font-mono-num">
                                  {formatCurrency(lineUnitTotal, settings.currency)} × {line.quantity}
                                </p>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <div className="flex items-center border border-[#DEDCD3] rounded-lg overflow-hidden">
                            <button
                              type="button"
                              onClick={() => updateQty(line.lineKey, 1)}
                              aria-label="زيادة الكمية"
                              className="w-7 h-7 flex items-center justify-center hover:bg-[#F3F2EC] cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                            <span className="w-7 text-center text-xs font-mono-num font-bold">
                              {line.quantity}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateQty(line.lineKey, -1)}
                              aria-label="إنقاص الكمية"
                              className="w-7 h-7 flex items-center justify-center hover:bg-[#F3F2EC] cursor-pointer"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <span className="font-mono-num text-sm font-bold text-[#14532D] min-w-[62px] text-left">
                            {formatCurrency(getLineTotal(line), settings.currency)}
                          </span>
                          <button
                            type="button"
                            onClick={() => updateQty(line.lineKey, -line.quantity)}
                            aria-label="حذف الصنف"
                            className="text-[#8B9186] hover:text-red-700 cursor-pointer p-1"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* Attached Custom Add-ons & Toggle Button */}
                      <div className="pr-12 space-y-1.5">
                        {line.addons.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {line.addons.map((addon, idx) => (
                              <span
                                key={`${line.lineKey}_addon_${idx}`}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#F3F6F0] border border-[#DCE5D5] text-[11px] font-semibold text-[#14532D]"
                              >
                                <span>+ {addon.name}</span>
                                <span className="font-mono-num">
                                  ({formatCurrency(addon.price, settings.currency)})
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveAddonFromLine(line.lineKey, idx)}
                                  className="text-[#676D62] hover:text-red-700 cursor-pointer"
                                  aria-label="إزالة الإضافة"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </span>
                            ))}
                          </div>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            if (isAddonEditorOpen) {
                              setActiveAddonLineKey(null);
                            } else {
                              setActiveAddonLineKey(line.lineKey);
                              setInlineAddonName('');
                              setInlineAddonPrice('');
                            }
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-[#15803D] hover:underline cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          <span>
                            {isAddonEditorOpen
                              ? 'إغلاق الإضافات'
                              : 'إضافة مخصصة على هذا الصنف (نوع وسعر حر)'}
                          </span>
                        </button>

                        {isAddonEditorOpen && (
                          <div className="p-2.5 rounded-xl bg-[#F7F6F1] border border-[#E5E3DC] flex flex-col sm:flex-row gap-2">
                            <input
                              type="text"
                              maxLength={80}
                              value={inlineAddonName}
                              onChange={(e) => setInlineAddonName(e.target.value)}
                              placeholder="نوع الإضافة (مثال: مكسرات، نوتيلا...)"
                              className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-[#DEDCD3] rounded-lg focus:outline-none focus:border-[#15803D]"
                            />
                            <input
                              type="number"
                              min={0}
                              max={100000}
                              step="any"
                              value={inlineAddonPrice}
                              onChange={(e) => setInlineAddonPrice(e.target.value)}
                              placeholder="السعر"
                              className="sm:w-20 px-2.5 py-1.5 text-xs font-mono-num bg-white border border-[#DEDCD3] rounded-lg focus:outline-none focus:border-[#15803D]"
                            />
                            <button
                              type="button"
                              onClick={() => handleAttachInlineAddon(line.lineKey)}
                              className="px-3 py-1.5 rounded-lg bg-[#15803D] text-white text-xs font-bold hover:bg-[#166534] cursor-pointer whitespace-nowrap"
                            >
                              إضافة
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Order Metadata Controls */}
            <div className="pt-4 border-t border-[#EFECE4] space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#52584D] mb-1.5">
                  نوع الطلب
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(['takeaway', 'dine_in', 'delivery'] as OrderType[]).map((type) => (
                    <button
                      key={type}
                      type="button"
                      onClick={() => setOrderType(type)}
                      className={`py-2 px-2 rounded-lg text-xs font-bold border smooth-settle cursor-pointer ${
                        orderType === type
                          ? 'bg-[#171916] text-white border-[#171916]'
                          : 'bg-[#FAFAF8] text-[#4A5046] border-[#DEDCD3] hover:border-[#B8BDB2]'
                      }`}
                    >
                      {ORDER_TYPE_LABELS[type]}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#52584D] mb-1.5">
                  طريقة الدفع
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(['cash', 'instapay', 'card'] as PaymentMethod[]).map((method) => (
                    <button
                      key={method}
                      type="button"
                      onClick={() => setPaymentMethod(method)}
                      className={`py-2 px-2 rounded-lg text-xs font-bold border smooth-settle cursor-pointer ${
                        paymentMethod === method
                          ? 'bg-[#15803D] text-white border-[#15803D]'
                          : 'bg-[#FAFAF8] text-[#4A5046] border-[#DEDCD3] hover:border-[#B8BDB2]'
                      }`}
                    >
                      {PAYMENT_METHOD_LABELS[method]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#52584D] mb-1">
                    اسم العميل (اختياري)
                  </label>
                  <input
                    type="text"
                    maxLength={100}
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="عميل كاشير"
                    className="w-full px-3 py-2 text-xs bg-[#FAFAF8] border border-[#DEDCD3] rounded-lg focus:outline-none focus:border-[#15803D]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#52584D] mb-1">
                    خصم ({settings.currency})
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={subtotal}
                    value={discountInput}
                    onChange={(e) => setDiscountInput(e.target.value)}
                    placeholder="0"
                    className="w-full px-3 py-2 text-xs font-mono-num bg-[#FAFAF8] border border-[#DEDCD3] rounded-lg focus:outline-none focus:border-[#15803D]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#52584D] mb-1">
                  ملاحظات (اختياري)
                </label>
                <input
                  type="text"
                  maxLength={300}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="مثال: بدون كريمة، زيادة رمان..."
                  className="w-full px-3 py-2 text-xs bg-[#FAFAF8] border border-[#DEDCD3] rounded-lg focus:outline-none focus:border-[#15803D]"
                />
              </div>

              {/* Totals Breakdown */}
              <div className="p-4 rounded-xl bg-[#F5F4EE] space-y-2 text-sm">
                <div className="flex justify-between text-[#52584D]">
                  <span>المجموع الفرعي</span>
                  <span className="font-mono-num">{formatCurrency(subtotal, settings.currency)}</span>
                </div>
                {discount > 0 && (
                  <div className="flex justify-between text-amber-800">
                    <span>الخصم</span>
                    <span className="font-mono-num">-{formatCurrency(discount, settings.currency)}</span>
                  </div>
                )}
                <div className="flex justify-between pt-2 border-t border-[#E3E0D6] font-display text-base font-extrabold text-[#14532D]">
                  <span>الإجمالي المستحق</span>
                  <span className="font-mono-num">{formatCurrency(total, settings.currency)}</span>
                </div>
              </div>

              <button
                type="button"
                disabled={cart.length === 0 || submitting}
                onClick={handleSubmitOrder}
                className="w-full py-3.5 px-5 rounded-xl bg-[#15803D] text-white font-display text-base font-bold hover:bg-[#166534] disabled:opacity-50 smooth-settle cursor-pointer"
              >
                {submitting
                  ? 'جاري تسجيل الأوردر...'
                  : `تأكيد وتسجيل الأوردر · ${formatCurrency(total, settings.currency)}`}
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* Open Drawer / Today / All Orders List */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 bg-[#EFECE4] rounded-xl">
                {(
                  [
                    ['open_drawer', `الدرج المفتوح (${openDrawerOrders.length})`],
                    ['today', `اليوم (${todayOrders.length})`],
                    ['all', `الكل (${orders.length})`],
                  ] as const
                ).map(([scopeKey, label]) => (
                  <button
                    key={scopeKey}
                    type="button"
                    onClick={() => setOrdersScope(scopeKey)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                      ordersScope === scopeKey
                        ? 'bg-white text-[#14532D]'
                        : 'text-[#52584D] hover:text-[#171916]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                {(['all', 'completed', 'preparing', 'cancelled'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                      statusFilter === st
                        ? 'bg-[#171916] text-white'
                        : 'bg-white border border-[#E5E3DC] text-[#52584D] hover:text-[#171916]'
                    }`}
                  >
                    {st === 'all' ? 'الكل' : ORDER_STATUS_LABELS[st]}
                  </button>
                ))}
              </div>
            </div>
            <p className="text-xs text-[#676D62] tabular-nums">
              عرض {filteredOrdersList.length} من أصل {scopedOrdersList.length} أوردر
            </p>
          </div>

          {filteredOrdersList.length === 0 ? (
            <div className="bg-white border border-[#E5E3DC] rounded-2xl py-16 text-center">
              <p className="font-display font-bold text-[#171916] mb-1">
                {ordersScope === 'open_drawer'
                  ? 'لا توجد أوردرات في الدرج المفتوح حالياً'
                  : 'لا توجد أوردرات مطابقة'}
              </p>
              <p className="text-xs text-[#676D62] mb-5">
                ابدأ بتسجيل أوردر من شاشة الكاشير ليظهر هنا فوراً ويفضل محفوظاً حتى تقفّل الدرج.
              </p>
              <button
                type="button"
                onClick={() => setSubView('new_order')}
                className="px-4 py-2 rounded-lg bg-[#15803D] text-white text-xs font-bold hover:bg-[#166534] cursor-pointer"
              >
                تسجيل أوردر جديد
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {filteredOrdersList.map((order) => (
                <div
                  key={order.id}
                  className="bg-white border border-[#E5E3DC] rounded-2xl p-5 flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#F0EFE9]">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono-num text-sm font-bold text-[#171916]">
                            {order.orderNumber}
                          </span>
                          <span className="text-xs text-[#676D62]">·</span>
                          <span className="text-xs text-[#52584D]">
                            {ORDER_TYPE_LABELS[order.orderType]}
                          </span>
                          <span className="text-xs text-[#676D62]">·</span>
                          <span className="text-xs text-[#52584D]">
                            {PAYMENT_METHOD_LABELS[order.paymentMethod]}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-xs text-[#7A8075] mt-1">
                          <Clock className="w-3.5 h-3.5" />
                          <span>
                            {order.dateKey} · {formatOrderTime(order.createdAt, order.createdAtIso)}
                          </span>
                          {order.customerName && (
                            <>
                              <span>·</span>
                              <span>{order.customerName}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="text-left">
                        <p className="font-mono-num text-base font-bold text-[#14532D]">
                          {formatCurrency(order.total, settings.currency)}
                        </p>
                        <p
                          className={`text-xs font-bold mt-0.5 ${
                            order.status === 'completed'
                              ? 'text-[#15803D]'
                              : order.status === 'cancelled'
                              ? 'text-red-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {ORDER_STATUS_LABELS[order.status]}
                        </p>
                      </div>
                    </div>

                    {/* Itemized Order Rows With Add-ons */}
                    <div className="mt-3 space-y-2.5">
                      {order.items.map((item, idx) => (
                        <div key={`${order.id}_${idx}`} className="space-y-1">
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className="w-10 h-10 rounded-lg overflow-hidden bg-[#F3F2EC] border border-[#E7E5DE] shrink-0 flex items-center justify-center">
                                {item.isCustom ? (
                                  <Sparkles className="w-4 h-4 text-[#15803D]" />
                                ) : (
                                  <SafeImage
                                    src={resolveItemImage(
                                      item.itemId,
                                      item.name,
                                      item.category,
                                      itemImageLookup.get(item.itemId)
                                    )}
                                    alt={item.name}
                                    className="w-full h-full object-cover"
                                  />
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <p className="text-sm font-semibold text-[#171916] truncate">
                                    {item.name}
                                  </p>
                                  {item.isCustom && (
                                    <span className="px-1.5 py-0.5 rounded bg-[#FEF9E7] border border-[#E8CF8A] text-[10px] font-bold text-[#7A4D00] shrink-0">
                                      خاص
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-[#676D62] font-mono-num">
                                  الكمية: {item.quantity} ×{' '}
                                  {formatCurrency(
                                    item.unitPrice + getAddonsPerUnit(item.addons),
                                    settings.currency
                                  )}
                                </p>
                              </div>
                            </div>
                            <span className="font-mono-num text-xs font-bold text-[#171916] shrink-0">
                              {formatCurrency(item.lineTotal, settings.currency)}
                            </span>
                          </div>
                          {item.addons && item.addons.length > 0 && (
                            <div className="pr-12 flex flex-wrap gap-1.5">
                              {item.addons.map((addon, aIdx) => (
                                <span
                                  key={`${order.id}_${idx}_a_${aIdx}`}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#F5F4EE] text-[11px] text-[#4A5046]"
                                >
                                  <span>+ {addon.name}</span>
                                  <span className="font-mono-num font-semibold text-[#14532D]">
                                    ({formatCurrency(addon.price, settings.currency)})
                                  </span>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    {order.notes && (
                      <p className="mt-3 text-xs text-[#5C6158] bg-[#F7F6F1] px-3 py-2 rounded-lg">
                        ملاحظة: {order.notes}
                      </p>
                    )}
                  </div>

                  <div className="pt-3 border-t border-[#F0EFE9] flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setReceiptOrder(order)}
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-[#171916] hover:text-[#15803D] cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>عرض / طباعة الإيصال</span>
                    </button>

                    <div className="flex items-center gap-2">
                      {order.status !== 'completed' && (
                        <button
                          type="button"
                          onClick={() => void handleUpdateOrderStatus(order, 'completed')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-800 text-xs font-bold hover:bg-emerald-100 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>اكتمال</span>
                        </button>
                      )}
                      {order.status !== 'cancelled' && (
                        <button
                          type="button"
                          onClick={() => void handleUpdateOrderStatus(order, 'cancelled')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-50 text-red-700 text-xs font-bold hover:bg-red-100 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>إلغاء</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Printable Order Receipt Modal (Screen Preview Only — Print Uses Portal Below) */}
      {receiptOrder && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4 no-print"
          onClick={() => setReceiptOrder(null)}
        >
          <div
            className="bg-white rounded-2xl border border-[#E5E3DC] max-w-md w-full max-h-[90vh] overflow-y-auto p-6"
            onClick={(e) => e.stopPropagation()}
          >
            {renderReceiptContent(receiptOrder, true)}

            <div className="mt-4 flex items-center gap-3 no-print">
              <button
                type="button"
                disabled={isPrinting}
                onClick={handlePrintReceipt}
                className="flex-1 py-2.5 px-4 rounded-xl bg-[#15803D] text-white text-sm font-bold hover:bg-[#166534] disabled:opacity-60 inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                <span>{isPrinting ? 'جاري فتح الطباعة...' : 'طباعة الإيصال'}</span>
              </button>
              <button
                type="button"
                onClick={() => setReceiptOrder(null)}
                className="py-2.5 px-4 rounded-xl border border-[#DEDCD3] text-sm font-semibold text-[#171916] hover:bg-[#F4F3EE] cursor-pointer"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dedicated Print-Only Receipt Portal (Exactly RECEIPT_COPIES Copies, Isolated from Page UI) */}
      {receiptOrder &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="receipt-print-sheet" dir="rtl" aria-hidden="true">
            <style>{'@media print { @page { size: 80mm auto; margin: 0; } }'}</style>
            {Array.from({ length: RECEIPT_COPIES }, (_, copyIndex) => (
              <div
                key={copyIndex}
                className={
                  copyIndex < RECEIPT_COPIES - 1
                    ? 'receipt-copy receipt-copy-break'
                    : 'receipt-copy receipt-copy-last'
                }
              >
                {renderReceiptContent(receiptOrder, false)}
              </div>
            ))}
          </div>,
          document.body
        )}
    </div>
  );

  function renderReceiptContent(order: Order, includeThumbnails: boolean) {
    return (
      <>
        <div className="text-center pb-4 border-b border-dashed border-[#D6D3C9]">
          <h3 className="font-display text-xl font-extrabold text-[#14532D]">
            {settings.storeName || 'فريستكانتو'}
          </h3>
          <p className="text-xs text-[#676D62] mt-0.5">طازة · فريش · منعش</p>
          <p className="font-mono-num text-sm font-bold text-[#171916] mt-2">
            إيصال رقم: {order.orderNumber}
          </p>
          <p className="text-xs text-[#676D62] mt-0.5">
            {order.dateKey} · {ORDER_TYPE_LABELS[order.orderType]} ·{' '}
            {PAYMENT_METHOD_LABELS[order.paymentMethod]}
          </p>
        </div>

        <div className="py-4 space-y-2.5 border-b border-dashed border-[#D6D3C9]">
          {order.items.map((item, i) => (
            <div key={i} className="space-y-1 text-sm">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {includeThumbnails && (
                    <div className="w-8 h-8 rounded-md overflow-hidden bg-[#F3F2EC] shrink-0 no-print flex items-center justify-center">
                      {item.isCustom ? (
                        <Sparkles className="w-4 h-4 text-[#15803D]" />
                      ) : (
                        <SafeImage
                          src={resolveItemImage(
                            item.itemId,
                            item.name,
                            item.category,
                            itemImageLookup.get(item.itemId)
                          )}
                          alt={item.name}
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>
                  )}
                  <span className="truncate font-medium text-[#171916]">
                    {item.name}
                    {item.isCustom ? ' (خاص)' : ''} × {item.quantity}
                  </span>
                </div>
                <span className="font-mono-num font-bold text-[#171916] shrink-0">
                  {formatCurrency(item.lineTotal, settings.currency)}
                </span>
              </div>
              {item.addons && item.addons.length > 0 && (
                <div className="pr-3 space-y-0.5 text-xs text-[#52584D]">
                  {item.addons.map((addon, aIdx) => (
                    <div key={aIdx} className="flex items-center justify-between gap-2">
                      <span>+ {addon.name}</span>
                      <span className="font-mono-num">
                        +{formatCurrency(addon.price, settings.currency)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="py-4 space-y-1.5 text-sm">
          <div className="flex justify-between text-[#52584D]">
            <span>المجموع الفرعي</span>
            <span className="font-mono-num">
              {formatCurrency(order.subtotal, settings.currency)}
            </span>
          </div>
          {order.discount > 0 && (
            <div className="flex justify-between text-amber-800">
              <span>خصم</span>
              <span className="font-mono-num">
                -{formatCurrency(order.discount, settings.currency)}
              </span>
            </div>
          )}
          <div className="flex justify-between pt-2 border-t border-[#EFECE4] font-display text-base font-extrabold text-[#14532D]">
            <span>الإجمالي المدفوع</span>
            <span className="font-mono-num">
              {formatCurrency(order.total, settings.currency)}
            </span>
          </div>
        </div>
      </>
    );
  }
}
