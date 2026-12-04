import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  CATEGORY_ORDER,
  getLocalDateKey,
  getLocalMonthKey,
  type DailyClosing,
  type Expense,
  type ExpenseCategory,
  type MenuCategory,
  type MenuItem,
  type MonthlyClosing,
  type Order,
  type OrderItem,
  type OrderItemAddon,
  type OrderStatus,
  type OrderType,
  type PaymentMethod,
  type PaymentSource,
  type StoreSettings,
} from '../types';
import {
  CATEGORY_DEFAULT_IMAGE,
  DEFAULT_MENU_ITEMS,
  DEFAULT_STORE_SETTINGS,
} from '../data/defaultMenu';
import { auth, db, handleFirestoreError, OperationType } from './firebase';

const VALID_CATEGORIES = new Set<MenuCategory>(CATEGORY_ORDER);
const VALID_ORDER_TYPES = new Set<OrderType>(['dine_in', 'takeaway', 'delivery']);
const VALID_PAYMENT_METHODS = new Set<PaymentMethod>(['cash', 'instapay', 'card']);
const VALID_ORDER_STATUSES = new Set<OrderStatus>(['preparing', 'completed', 'cancelled']);
const VALID_EXPENSE_CATEGORIES = new Set<ExpenseCategory>([
  'fruits',
  'packaging',
  'utilities',
  'salaries',
  'rent',
  'other',
]);
const VALID_PAYMENT_SOURCES = new Set<PaymentSource>(['cash_drawer', 'bank_transfer']);

const DATE_KEY_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const MONTH_KEY_RE = /^[0-9]{4}-[0-9]{2}$/;
const SAFE_DATA_IMAGE_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

function sanitizeId(raw: string, prefix: string): string {
  const cleaned = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  if (cleaned.length >= 1) return cleaned;
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function clampNumber(val: unknown, min: number, max: number, fallback = 0): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Number(Math.min(max, Math.max(min, num)).toFixed(2));
}

function sanitizeString(val: unknown, maxLen: number, fallback = ''): string {
  const str = typeof val === 'string' ? val.trim() : fallback;
  return str.slice(0, maxLen);
}

function requireSignedInAdmin(): { uid: string; email: string } {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('يرجى تسجيل الدخول بحساب الإدارة أولاً.');
  }
  return {
    uid: sanitizeId(user.uid, 'adm'),
    email: sanitizeString(user.email || 'admin@firstcanto.app', 160, 'admin@firstcanto.app'),
  };
}

function getRecordSortMs(
  createdAtIso?: string,
  createdAt?: { toMillis?: () => number } | null,
  dateKey?: string
): number {
  if (createdAtIso) {
    const ms = Date.parse(createdAtIso);
    if (!Number.isNaN(ms)) return ms;
  }
  if (createdAt && typeof createdAt.toMillis === 'function') {
    return createdAt.toMillis();
  }
  if (dateKey && DATE_KEY_RE.test(dateKey)) {
    return Date.parse(`${dateKey}T12:00:00`) || 0;
  }
  return 0;
}

// ============================================================================
// Image Storage & Cache (Firestore /menuImages/{imageId})
// ============================================================================

const imageDataUrlCache = new Map<string, string>();
const imageInFlightCache = new Map<string, Promise<string | null>>();

export function isFirestoreImageRef(src: string): boolean {
  return src.startsWith('fsimg:');
}

export function extractFirestoreImageId(src: string): string {
  return src.slice('fsimg:'.length).trim();
}

export async function resolveFirestoreImage(imageId: string): Promise<string | null> {
  const safeId = imageId.trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(safeId)) return null;

  const cached = imageDataUrlCache.get(safeId);
  if (cached) return cached;

  const existingPromise = imageInFlightCache.get(safeId);
  if (existingPromise) return existingPromise;

  const promise = (async () => {
    try {
      const snap = await getDoc(doc(db, 'menuImages', safeId));
      if (!snap.exists()) return null;
      const data = snap.data() as { dataUrl?: string };
      if (typeof data.dataUrl === 'string' && SAFE_DATA_IMAGE_RE.test(data.dataUrl)) {
        imageDataUrlCache.set(safeId, data.dataUrl);
        return data.dataUrl;
      }
      return null;
    } catch (error) {
      console.error('Failed to resolve Firestore image:', safeId, error);
      return null;
    } finally {
      imageInFlightCache.delete(safeId);
    }
  })();

  imageInFlightCache.set(safeId, promise);
  return promise;
}

export async function uploadMenuImageToFirestore(
  dataUrl: string
): Promise<{ imageUrl: string }> {
  const { uid } = requireSignedInAdmin();
  const trimmed = dataUrl.trim();
  const match = /^data:(image\/(?:jpeg|png|webp));base64,[A-Za-z0-9+/=]+$/.exec(trimmed);
  if (!match) {
    throw new Error('صيغة الصورة غير مدعومة. يرجى اختيار صورة بصيغة JPG أو PNG أو WebP.');
  }
  if (trimmed.length > 700_000) {
    throw new Error('حجم الصورة بعد الضغط ما زال كبيراً جداً. يرجى اختيار صورة أصغر.');
  }

  const imageId = sanitizeId(
    `img_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    'img'
  );
  const path = `menuImages/${imageId}`;
  try {
    await setDoc(doc(db, 'menuImages', imageId), {
      dataUrl: trimmed,
      mimeType: match[1],
      isPublic: true,
      createdBy: uid,
      createdAt: serverTimestamp(),
    });
    imageDataUrlCache.set(imageId, trimmed);
    return { imageUrl: `fsimg:${imageId}` };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// ============================================================================
// Public Real-Time Subscriptions (Customer Menu & Store Settings)
// ============================================================================

export function subscribePublicMenu(
  onData: (items: MenuItem[]) => void,
  onError?: (error: unknown) => void
): Unsubscribe {
  const path = 'menuItems';
  const q = query(collection(db, path), where('isAvailable', '==', true));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: MenuItem[] = snapshot.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<MenuItem, 'id'>),
        }))
        .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));
      onData(items);
    },
    (error) => {
      if (onError) onError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch {
        // Structured error already logged via handleFirestoreError
      }
    }
  );
}

export function subscribePublicStoreSettings(
  onData: (settings: StoreSettings | null) => void,
  onError?: (error: unknown) => void
): Unsubscribe {
  const path = 'storeSettings/main';
  return onSnapshot(
    doc(db, 'storeSettings', 'main'),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(snap.data() as StoreSettings);
    },
    (error) => {
      if (onError) onError(error);
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch {
        // Structured error already logged via handleFirestoreError
      }
    }
  );
}

// ============================================================================
// Admin Real-Time Subscriptions
// ============================================================================

export interface AdminRealtimeCallbacks {
  onMenuItems: (items: MenuItem[]) => void;
  onOrders: (orders: Order[]) => void;
  onExpenses: (expenses: Expense[]) => void;
  onDailyClosings: (closings: DailyClosing[]) => void;
  onMonthlyClosings: (closings: MonthlyClosing[]) => void;
  onStoreSettings: (settings: StoreSettings) => void;
  onCashDrawer: (state: { drawerOpeningCash: number; drawerOpenedAtIso?: string }) => void;
  onError: (message: string) => void;
}

export function subscribeAdminCollections(
  uid: string,
  isBootstrapped: boolean,
  callbacks: AdminRealtimeCallbacks
): Unsubscribe {
  const unsubscribers: Unsubscribe[] = [];

  const wrapErr = (op: OperationType, path: string) => (error: unknown) => {
    callbacks.onError('حدث خطأ أثناء مزامنة بيانات Firestore. تأكد من الصلاحيات والاتصال.');
    try {
      handleFirestoreError(error, op, path);
    } catch {
      // Structured error already logged via handleFirestoreError
    }
  };

  // 1. menuItems
  const menuQuery = isBootstrapped
    ? collection(db, 'menuItems')
    : query(collection(db, 'menuItems'), where('createdBy', '==', uid));
  unsubscribers.push(
    onSnapshot(
      menuQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<MenuItem, 'id'>) }))
          .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));
        callbacks.onMenuItems(list);
      },
      wrapErr(OperationType.LIST, 'menuItems')
    )
  );

  // 2. orders
  const ordersQuery = isBootstrapped
    ? collection(db, 'orders')
    : query(collection(db, 'orders'), where('createdBy', '==', uid));
  unsubscribers.push(
    onSnapshot(
      ordersQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Order, 'id'>) }))
          .sort(
            (a, b) =>
              getRecordSortMs(b.createdAtIso, b.createdAt, b.dateKey) -
              getRecordSortMs(a.createdAtIso, a.createdAt, a.dateKey)
          );
        callbacks.onOrders(list);
      },
      wrapErr(OperationType.LIST, 'orders')
    )
  );

  // 3. expenses
  const expensesQuery = isBootstrapped
    ? collection(db, 'expenses')
    : query(collection(db, 'expenses'), where('createdBy', '==', uid));
  unsubscribers.push(
    onSnapshot(
      expensesQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Expense, 'id'>) }))
          .sort(
            (a, b) =>
              getRecordSortMs(b.createdAtIso, b.createdAt, b.dateKey) -
              getRecordSortMs(a.createdAtIso, a.createdAt, a.dateKey)
          );
        callbacks.onExpenses(list);
      },
      wrapErr(OperationType.LIST, 'expenses')
    )
  );

  // 4. dailyClosings
  const dailyQuery = isBootstrapped
    ? collection(db, 'dailyClosings')
    : query(collection(db, 'dailyClosings'), where('closedBy', '==', uid));
  unsubscribers.push(
    onSnapshot(
      dailyQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<DailyClosing, 'id'>) }))
          .sort(
            (a, b) =>
              getRecordSortMs(b.periodEndIso || b.createdAtIso, b.createdAt, b.dateKey) -
              getRecordSortMs(a.periodEndIso || a.createdAtIso, a.createdAt, a.dateKey)
          );
        callbacks.onDailyClosings(list);
      },
      wrapErr(OperationType.LIST, 'dailyClosings')
    )
  );

  // 5. monthlyClosings
  const monthlyQuery = isBootstrapped
    ? collection(db, 'monthlyClosings')
    : query(collection(db, 'monthlyClosings'), where('closedBy', '==', uid));
  unsubscribers.push(
    onSnapshot(
      monthlyQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<MonthlyClosing, 'id'>) }))
          .sort((a, b) => b.monthKey.localeCompare(a.monthKey));
        callbacks.onMonthlyClosings(list);
      },
      wrapErr(OperationType.LIST, 'monthlyClosings')
    )
  );

  // 6. storeSettings/main
  unsubscribers.push(
    onSnapshot(
      doc(db, 'storeSettings', 'main'),
      (snap) => {
        if (snap.exists()) {
          callbacks.onStoreSettings({
            ...DEFAULT_STORE_SETTINGS,
            ...(snap.data() as StoreSettings),
          });
        } else {
          callbacks.onStoreSettings(DEFAULT_STORE_SETTINGS);
        }
      },
      wrapErr(OperationType.GET, 'storeSettings/main')
    )
  );

  // 7. cashDrawer/current
  unsubscribers.push(
    onSnapshot(
      doc(db, 'cashDrawer', 'current'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as {
            drawerOpeningCash?: number;
            drawerOpenedAtIso?: string;
          };
          callbacks.onCashDrawer({
            drawerOpeningCash: clampNumber(data.drawerOpeningCash, 0, 10_000_000, 0),
            drawerOpenedAtIso:
              typeof data.drawerOpenedAtIso === 'string'
                ? data.drawerOpenedAtIso
                : undefined,
          });
        } else {
          callbacks.onCashDrawer({ drawerOpeningCash: 0, drawerOpenedAtIso: undefined });
        }
      },
      wrapErr(OperationType.GET, 'cashDrawer/current')
    )
  );

  return () => {
    for (const unsub of unsubscribers) {
      unsub();
    }
  };
}

// ============================================================================
// POS Orders Mutations
// ============================================================================

export interface CreateFirestoreOrderInput {
  dateKey: string;
  monthKey: string;
  orderType: OrderType;
  paymentMethod: PaymentMethod;
  items: OrderItem[];
  discount: number;
  customerName: string;
  notes: string;
}

function sanitizeOrderItems(rawItems: OrderItem[]): OrderItem[] {
  return rawItems.slice(0, 30).map((item, idx) => {
    const unitPrice = clampNumber(item.unitPrice, 0, 100_000, 0);
    const quantity = Math.min(200, Math.max(1, Math.floor(Number(item.quantity) || 1)));
    const addons: OrderItemAddon[] = Array.isArray(item.addons)
      ? item.addons
          .slice(0, 15)
          .filter((a) => a && typeof a.name === 'string' && a.name.trim().length > 0)
          .map((a) => ({
            name: sanitizeString(a.name, 80, 'إضافة'),
            price: clampNumber(a.price, 0, 100_000, 0),
          }))
      : [];
    const addonsPerUnit = addons.reduce((s, a) => s + a.price, 0);
    const lineTotal = clampNumber((unitPrice + addonsPerUnit) * quantity, 0, 1_000_000, 0);
    const category: MenuCategory = VALID_CATEGORIES.has(item.category)
      ? item.category
      : 'fruit_salad';

    const cleanItem: OrderItem = {
      itemId: sanitizeId(item.itemId || `item_${idx + 1}`, 'item'),
      name: sanitizeString(item.name, 100, 'صنف'),
      category,
      unitPrice,
      quantity,
      lineTotal,
      isCustom: Boolean(item.isCustom),
      addons,
    };
    return cleanItem;
  });
}

export async function createFirestoreOrder(
  input: CreateFirestoreOrderInput,
  existingOrders: Order[]
): Promise<{ order: Order }> {
  const { uid } = requireSignedInAdmin();
  const now = new Date();
  const nowIso = now.toISOString();
  const dateKey = DATE_KEY_RE.test(input.dateKey) ? input.dateKey : getLocalDateKey(now);
  const monthKey = MONTH_KEY_RE.test(input.monthKey)
    ? input.monthKey
    : dateKey.slice(0, 7);

  const items = sanitizeOrderItems(input.items);
  if (items.length === 0) {
    throw new Error('يجب اختيار صنف واحد على الأقل لتسجيل الأوردر.');
  }

  const itemCount = Math.min(
    500,
    Math.max(
      1,
      items.reduce((sum, i) => sum + i.quantity, 0)
    )
  );
  const subtotal = clampNumber(
    items.reduce((sum, i) => sum + i.lineTotal, 0),
    0,
    1_000_000,
    0
  );
  const discount = clampNumber(input.discount, 0, subtotal, 0);
  const total = clampNumber(subtotal - discount, 0, 1_000_000, 0);

  const todayCount = existingOrders.filter((o) => o.dateKey === dateKey).length;
  const compactDate = dateKey.replace(/-/g, '').slice(2);
  const orderNumber = `FR-${compactDate}-${String(todayCount + 1).padStart(3, '0')}`;
  const orderId = sanitizeId(
    `ord_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    'ord'
  );

  const orderPayload = {
    orderNumber,
    dateKey,
    monthKey,
    orderType: VALID_ORDER_TYPES.has(input.orderType) ? input.orderType : 'takeaway',
    paymentMethod: VALID_PAYMENT_METHODS.has(input.paymentMethod)
      ? input.paymentMethod
      : 'cash',
    status: 'completed' as OrderStatus,
    items,
    itemCount,
    subtotal,
    discount,
    total,
    customerName: sanitizeString(input.customerName, 100),
    notes: sanitizeString(input.notes, 300),
    closingId: null,
    createdAtIso: nowIso,
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const path = `orders/${orderId}`;
  try {
    await setDoc(doc(db, 'orders', orderId), orderPayload);
    return {
      order: {
        id: orderId,
        ...orderPayload,
        createdAt: null,
        updatedAt: null,
      },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateFirestoreOrderStatus(
  orderId: string,
  status: OrderStatus
): Promise<void> {
  requireSignedInAdmin();
  if (!VALID_ORDER_STATUSES.has(status)) {
    throw new Error('حالة الأوردر غير صالحة.');
  }
  const path = `orders/${orderId}`;
  try {
    await updateDoc(doc(db, 'orders', orderId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ============================================================================
// Expenses Mutations
// ============================================================================

export interface CreateFirestoreExpenseInput {
  dateKey: string;
  monthKey: string;
  title: string;
  category: ExpenseCategory;
  amount: number;
  paymentSource: PaymentSource;
  notes: string;
}

export async function createFirestoreExpense(
  input: CreateFirestoreExpenseInput
): Promise<{ expense: Expense }> {
  const { uid } = requireSignedInAdmin();
  const now = new Date();
  const nowIso = now.toISOString();
  const dateKey = DATE_KEY_RE.test(input.dateKey) ? input.dateKey : getLocalDateKey(now);
  const monthKey = MONTH_KEY_RE.test(input.monthKey)
    ? input.monthKey
    : dateKey.slice(0, 7);

  const title = sanitizeString(input.title, 120);
  if (!title) {
    throw new Error('يرجى إدخال بيان المصروف.');
  }
  const amount = clampNumber(input.amount, 0.01, 1_000_000, 0);
  if (amount <= 0) {
    throw new Error('يرجى إدخال مبلغ صحيح أكبر من صفر.');
  }

  const expenseId = sanitizeId(
    `exp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    'exp'
  );

  const payload = {
    dateKey,
    monthKey,
    title,
    category: VALID_EXPENSE_CATEGORIES.has(input.category) ? input.category : 'other',
    amount,
    paymentSource: VALID_PAYMENT_SOURCES.has(input.paymentSource)
      ? input.paymentSource
      : 'cash_drawer',
    notes: sanitizeString(input.notes, 300),
    closingId: null,
    createdAtIso: nowIso,
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const path = `expenses/${expenseId}`;
  try {
    await setDoc(doc(db, 'expenses', expenseId), payload);
    return {
      expense: {
        id: expenseId,
        ...payload,
        createdAt: null,
        updatedAt: null,
      },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteFirestoreExpense(expenseId: string): Promise<void> {
  requireSignedInAdmin();
  const path = `expenses/${expenseId}`;
  try {
    await deleteDoc(doc(db, 'expenses', expenseId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// Cash Drawer & Optional Manual Closing
// ============================================================================

export async function saveFirestoreDrawerOpeningCash(
  openingCash: number,
  currentOpenedAtIso?: string
): Promise<{ drawerOpeningCash: number }> {
  const { uid } = requireSignedInAdmin();
  const safeCash = clampNumber(openingCash, 0, 10_000_000, 0);
  const openedAtIso =
    currentOpenedAtIso && currentOpenedAtIso.length <= 40
      ? currentOpenedAtIso
      : new Date().toISOString();

  const path = 'cashDrawer/current';
  try {
    await setDoc(doc(db, 'cashDrawer', 'current'), {
      drawerOpeningCash: safeCash,
      drawerOpenedAtIso: openedAtIso,
      updatedBy: uid,
      updatedAt: serverTimestamp(),
    });
    return { drawerOpeningCash: safeCash };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface CloseFirestoreDrawerInput {
  dateKey: string;
  openingCash: number;
  actualCash: number | null;
  shiftLabel: string;
  notes: string;
}

export async function closeFirestoreDrawerManually(
  input: CloseFirestoreDrawerInput,
  allOrders: Order[],
  allExpenses: Expense[],
  allClosings: DailyClosing[],
  drawerOpenedAtIso?: string
): Promise<{ dailyClosing: DailyClosing; drawerOpenedAtIso: string }> {
  const { uid, email } = requireSignedInAdmin();
  const now = new Date();
  const nowIso = now.toISOString();
  const dateKey = DATE_KEY_RE.test(input.dateKey) ? input.dateKey : getLocalDateKey(now);
  const monthKey = dateKey.slice(0, 7);

  const legacyClosedDates = new Set(
    allClosings
      .filter((c) => c.closingMode !== 'manual_drawer')
      .map((c) => c.dateKey)
  );

  const openOrders = allOrders.filter(
    (o) => !o.closingId && !legacyClosedDates.has(o.dateKey)
  );
  const openExpenses = allExpenses.filter(
    (e) => !e.closingId && !legacyClosedDates.has(e.dateKey)
  );

  const active = openOrders.filter((o) => o.status !== 'cancelled');
  const cancelled = openOrders.filter((o) => o.status === 'cancelled');

  const grossSales = clampNumber(
    active.reduce((s, o) => s + o.subtotal, 0),
    0,
    10_000_000,
    0
  );
  const totalDiscounts = clampNumber(
    active.reduce((s, o) => s + o.discount, 0),
    0,
    10_000_000,
    0
  );
  const netSales = clampNumber(
    active.reduce((s, o) => s + o.total, 0),
    0,
    10_000_000,
    0
  );
  const cashSales = clampNumber(
    active.filter((o) => o.paymentMethod === 'cash').reduce((s, o) => s + o.total, 0),
    0,
    10_000_000,
    0
  );
  const instapaySales = clampNumber(
    active.filter((o) => o.paymentMethod === 'instapay').reduce((s, o) => s + o.total, 0),
    0,
    10_000_000,
    0
  );
  const cardSales = clampNumber(
    active.filter((o) => o.paymentMethod === 'card').reduce((s, o) => s + o.total, 0),
    0,
    10_000_000,
    0
  );

  const totalExpenses = clampNumber(
    openExpenses.reduce((s, e) => s + e.amount, 0),
    0,
    10_000_000,
    0
  );
  const cashExpenses = clampNumber(
    openExpenses
      .filter((e) => e.paymentSource === 'cash_drawer')
      .reduce((s, e) => s + e.amount, 0),
    0,
    10_000_000,
    0
  );

  const openingCash = clampNumber(input.openingCash, 0, 10_000_000, 0);
  const expectedCash = clampNumber(
    openingCash + cashSales - cashExpenses,
    -10_000_000,
    10_000_000,
    0
  );
  const actualCash =
    input.actualCash === null
      ? Math.max(0, expectedCash)
      : clampNumber(input.actualCash, 0, 10_000_000, 0);
  const cashVariance = clampNumber(actualCash - expectedCash, -10_000_000, 10_000_000, 0);
  const netProfit = clampNumber(netSales - totalExpenses, -10_000_000, 10_000_000, 0);

  // Earliest timestamp of open drawer
  const candidateTimes: number[] = [];
  if (drawerOpenedAtIso) {
    const ms = Date.parse(drawerOpenedAtIso);
    if (!Number.isNaN(ms)) candidateTimes.push(ms);
  }
  for (const o of openOrders) {
    const ms = getRecordSortMs(o.createdAtIso, o.createdAt, o.dateKey);
    if (ms > 0) candidateTimes.push(ms);
  }
  for (const e of openExpenses) {
    const ms = getRecordSortMs(e.createdAtIso, e.createdAt, e.dateKey);
    if (ms > 0) candidateTimes.push(ms);
  }
  const periodStartIso =
    candidateTimes.length > 0 ? new Date(Math.min(...candidateTimes)).toISOString() : nowIso;

  const closingId = sanitizeId(
    `cls_${dateKey}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
    'cls'
  );

  const closingPayload = {
    dateKey,
    monthKey,
    periodStartIso: periodStartIso.slice(0, 40),
    periodEndIso: nowIso.slice(0, 40),
    shiftLabel: sanitizeString(input.shiftLabel, 80),
    closingMode: 'manual_drawer' as const,
    ordersCount: Math.min(100_000, active.length),
    cancelledCount: Math.min(100_000, cancelled.length),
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
    notes: sanitizeString(input.notes, 400),
    status: 'closed' as const,
    closedBy: uid,
    closedByEmail: email,
    createdAtIso: nowIso.slice(0, 40),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  // Atomic commit: Batch 1 creates dailyClosings/{closingId}, resets cashDrawer/current, and stamps first chunk of open records
  const stampTargets: { col: 'orders' | 'expenses'; id: string }[] = [
    ...openOrders.map((o) => ({ col: 'orders' as const, id: o.id })),
    ...openExpenses.map((e) => ({ col: 'expenses' as const, id: e.id })),
  ];

  const path = `dailyClosings/${closingId}`;
  try {
    const firstChunk = stampTargets.slice(0, 380);
    const batch1 = writeBatch(db);
    batch1.set(doc(db, 'dailyClosings', closingId), closingPayload);
    batch1.set(doc(db, 'cashDrawer', 'current'), {
      drawerOpeningCash: 0,
      drawerOpenedAtIso: nowIso.slice(0, 40),
      updatedBy: uid,
      updatedAt: serverTimestamp(),
    });
    for (const target of firstChunk) {
      batch1.update(doc(db, target.col, target.id), {
        closingId,
        updatedAt: serverTimestamp(),
      });
    }
    await batch1.commit();

    // Commit any remaining orders/expenses in chunks of 400
    for (let i = 380; i < stampTargets.length; i += 400) {
      const chunk = stampTargets.slice(i, i + 400);
      const nextBatch = writeBatch(db);
      for (const target of chunk) {
        nextBatch.update(doc(db, target.col, target.id), {
          closingId,
          updatedAt: serverTimestamp(),
        });
      }
      await nextBatch.commit();
    }

    return {
      dailyClosing: {
        id: closingId,
        ...closingPayload,
        createdAt: null,
        updatedAt: null,
      },
      drawerOpenedAtIso: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ============================================================================
// Monthly Closings
// ============================================================================

export type SaveFirestoreMonthlyClosingInput = Omit<
  MonthlyClosing,
  'id' | 'monthKey' | 'status' | 'closedBy' | 'closedByEmail' | 'createdAt' | 'updatedAt'
>;

export async function saveFirestoreMonthlyClosing(
  monthKey: string,
  input: SaveFirestoreMonthlyClosingInput,
  existsAlready: boolean
): Promise<void> {
  const { uid, email } = requireSignedInAdmin();
  if (!MONTH_KEY_RE.test(monthKey)) {
    throw new Error('صيغة الشهر غير صحيحة.');
  }

  const sharedFields = {
    daysClosedCount: Math.min(200, Math.max(0, Math.floor(Number(input.daysClosedCount) || 0))),
    ordersCount: Math.min(1_000_000, Math.max(0, Math.floor(Number(input.ordersCount) || 0))),
    netSales: clampNumber(input.netSales, 0, 100_000_000, 0),
    cashSales: clampNumber(input.cashSales, 0, 100_000_000, 0),
    instapaySales: clampNumber(input.instapaySales, 0, 100_000_000, 0),
    cardSales: clampNumber(input.cardSales, 0, 100_000_000, 0),
    totalExpenses: clampNumber(input.totalExpenses, 0, 100_000_000, 0),
    fixedExpenses: clampNumber(input.fixedExpenses, 0, 100_000_000, 0),
    netProfit: clampNumber(input.netProfit, -100_000_000, 100_000_000, 0),
    topProductName: sanitizeString(input.topProductName, 120, 'لا يوجد'),
    topProductQty: Math.min(1_000_000, Math.max(0, Math.floor(Number(input.topProductQty) || 0))),
    notes: sanitizeString(input.notes, 500),
    updatedAt: serverTimestamp(),
  };

  const path = `monthlyClosings/${monthKey}`;
  try {
    if (existsAlready) {
      await updateDoc(doc(db, 'monthlyClosings', monthKey), sharedFields);
    } else {
      await setDoc(doc(db, 'monthlyClosings', monthKey), {
        monthKey,
        ...sharedFields,
        status: 'closed',
        closedBy: uid,
        closedByEmail: email,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(
      error,
      existsAlready ? OperationType.UPDATE : OperationType.CREATE,
      path
    );
  }
}

// ============================================================================
// Menu Items CRUD & Seeding
// ============================================================================

export interface MenuItemPayload {
  name: string;
  nameEn?: string;
  category: MenuCategory;
  description: string;
  price: number;
  size: string;
  imageUrl: string;
  isAvailable: boolean;
  isFeatured: boolean;
  sortOrder: number;
}

export async function seedDefaultMenuToFirestore(existingIds: Set<string>): Promise<void> {
  const { uid } = requireSignedInAdmin();
  const path = 'menuItems';
  try {
    const batch = writeBatch(db);
    let count = 0;
    for (const item of DEFAULT_MENU_ITEMS) {
      const id = sanitizeId(item.id, 'menu');
      if (existingIds.has(id)) continue;
      batch.set(doc(db, 'menuItems', id), {
        name: sanitizeString(item.name, 100),
        nameEn: sanitizeString(item.nameEn || '', 100),
        category: item.category,
        description: sanitizeString(item.description, 500),
        price: clampNumber(item.price, 0, 100_000, 0),
        size: sanitizeString(item.size, 40),
        imageUrl: sanitizeString(item.imageUrl, 500),
        isAvailable: Boolean(item.isAvailable),
        isFeatured: Boolean(item.isFeatured),
        sortOrder: Math.min(10_000, Math.max(0, Math.round(item.sortOrder ?? 10))),
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      count += 1;
    }
    if (count > 0) {
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function createFirestoreMenuItem(input: MenuItemPayload): Promise<string> {
  const { uid } = requireSignedInAdmin();
  const itemId = sanitizeId(
    `item_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    'item'
  );
  const category: MenuCategory = VALID_CATEGORIES.has(input.category)
    ? input.category
    : 'cut_cups';

  const path = `menuItems/${itemId}`;
  try {
    await setDoc(doc(db, 'menuItems', itemId), {
      name: sanitizeString(input.name, 100, 'صنف جديد'),
      nameEn: sanitizeString(input.nameEn || '', 100),
      category,
      description: sanitizeString(input.description, 500),
      price: clampNumber(input.price, 0, 100_000, 0),
      size: sanitizeString(input.size, 40),
      imageUrl: sanitizeString(input.imageUrl || CATEGORY_DEFAULT_IMAGE[category], 500),
      isAvailable: Boolean(input.isAvailable),
      isFeatured: Boolean(input.isFeatured),
      sortOrder: Math.min(10_000, Math.max(0, Math.round(Number(input.sortOrder) || 10))),
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return itemId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateFirestoreMenuItem(
  itemId: string,
  input: Partial<MenuItemPayload>
): Promise<void> {
  requireSignedInAdmin();
  const updates: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (input.name !== undefined) updates.name = sanitizeString(input.name, 100, 'صنف');
  if (input.nameEn !== undefined) updates.nameEn = sanitizeString(input.nameEn, 100);
  if (input.category !== undefined && VALID_CATEGORIES.has(input.category)) {
    updates.category = input.category;
  }
  if (input.description !== undefined) updates.description = sanitizeString(input.description, 500);
  if (input.price !== undefined) updates.price = clampNumber(input.price, 0, 100_000, 0);
  if (input.size !== undefined) updates.size = sanitizeString(input.size, 40);
  if (input.imageUrl !== undefined) updates.imageUrl = sanitizeString(input.imageUrl, 500);
  if (input.isAvailable !== undefined) updates.isAvailable = Boolean(input.isAvailable);
  if (input.isFeatured !== undefined) updates.isFeatured = Boolean(input.isFeatured);
  if (input.sortOrder !== undefined) {
    updates.sortOrder = Math.min(10_000, Math.max(0, Math.round(Number(input.sortOrder) || 10)));
  }

  const path = `menuItems/${itemId}`;
  try {
    await updateDoc(doc(db, 'menuItems', itemId), updates);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteFirestoreMenuItem(itemId: string): Promise<void> {
  requireSignedInAdmin();
  const path = `menuItems/${itemId}`;
  try {
    await deleteDoc(doc(db, 'menuItems', itemId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// Store Settings
// ============================================================================

export async function updateFirestoreStoreSettings(
  input: Omit<StoreSettings, 'isPublic' | 'updatedAt'>
): Promise<void> {
  requireSignedInAdmin();
  const path = 'storeSettings/main';
  try {
    await setDoc(doc(db, 'storeSettings', 'main'), {
      storeName: sanitizeString(input.storeName, 80, 'فريستكانتو'),
      tagline: sanitizeString(input.tagline, 160),
      phone: sanitizeString(input.phone, 32),
      whatsapp: sanitizeString(input.whatsapp || '', 32),
      address: sanitizeString(input.address, 200),
      workingHours: sanitizeString(input.workingHours, 100),
      currency: sanitizeString(input.currency || 'ج.م', 12, 'ج.م'),
      isPublic: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ============================================================================
// Test Data Reset (Deletes orders, expenses, closings; preserves menu & settings)
// ============================================================================

export async function resetFirestoreTestData(): Promise<void> {
  const { uid } = requireSignedInAdmin();
  const collectionsToClear = ['orders', 'expenses', 'dailyClosings', 'monthlyClosings'] as const;

  for (const colName of collectionsToClear) {
    try {
      const snap = await getDocs(collection(db, colName));
      const docs = snap.docs;
      for (let i = 0; i < docs.length; i += 400) {
        const batch = writeBatch(db);
        for (const d of docs.slice(i, i + 400)) {
          batch.delete(d.ref);
        }
        await batch.commit();
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, colName);
    }
  }

  try {
    await setDoc(doc(db, 'cashDrawer', 'current'), {
      drawerOpeningCash: 0,
      drawerOpenedAtIso: new Date().toISOString().slice(0, 40),
      updatedBy: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'cashDrawer/current');
  }
}

// ============================================================================
// Full Backup Export & Legacy Data Migration / Import Tool
// ============================================================================

export interface FullBackupPayload {
  exportedAt?: string;
  source?: string;
  menuItems?: Partial<MenuItem>[];
  orders?: Partial<Order>[];
  expenses?: Partial<Expense>[];
  dailyClosings?: Partial<DailyClosing>[];
  monthlyClosings?: Partial<MonthlyClosing>[];
  storeSettings?: Partial<StoreSettings>;
  drawerOpeningCash?: number;
  drawerOpenedAtIso?: string;
}

export interface MigrationResult {
  menuAdded: number;
  menuSkipped: number;
  ordersAdded: number;
  ordersSkipped: number;
  expensesAdded: number;
  expensesSkipped: number;
  dailyClosingsAdded: number;
  dailyClosingsSkipped: number;
  monthlyClosingsAdded: number;
  monthlyClosingsSkipped: number;
  settingsUpdated: boolean;
  drawerUpdated: boolean;
}

export function buildFullBackupJson(data: {
  menuItems: MenuItem[];
  orders: Order[];
  expenses: Expense[];
  dailyClosings: DailyClosing[];
  monthlyClosings: MonthlyClosing[];
  storeSettings: StoreSettings;
  drawerOpeningCash: number;
  drawerOpenedAtIso?: string;
}): FullBackupPayload {
  return {
    exportedAt: new Date().toISOString(),
    source: 'firstcanto-firestore',
    storeSettings: {
      storeName: data.storeSettings.storeName,
      tagline: data.storeSettings.tagline,
      phone: data.storeSettings.phone,
      whatsapp: data.storeSettings.whatsapp || '',
      address: data.storeSettings.address,
      workingHours: data.storeSettings.workingHours,
      currency: data.storeSettings.currency,
      isPublic: true,
    },
    drawerOpeningCash: data.drawerOpeningCash,
    drawerOpenedAtIso: data.drawerOpenedAtIso,
    menuItems: data.menuItems.map(({ createdAt: _c, updatedAt: _u, ...rest }) => rest),
    orders: data.orders.map(({ createdAt: _c, updatedAt: _u, ...rest }) => rest),
    expenses: data.expenses.map(({ createdAt: _c, updatedAt: _u, ...rest }) => rest),
    dailyClosings: data.dailyClosings.map(({ createdAt: _c, updatedAt: _u, ...rest }) => rest),
    monthlyClosings: data.monthlyClosings.map(
      ({ createdAt: _c, updatedAt: _u, ...rest }) => rest
    ),
  };
}

export async function migrateBackupToFirestore(
  rawBackup: FullBackupPayload,
  onProgress?: (statusText: string) => void
): Promise<MigrationResult> {
  const { uid, email } = requireSignedInAdmin();

  const result: MigrationResult = {
    menuAdded: 0,
    menuSkipped: 0,
    ordersAdded: 0,
    ordersSkipped: 0,
    expensesAdded: 0,
    expensesSkipped: 0,
    dailyClosingsAdded: 0,
    dailyClosingsSkipped: 0,
    monthlyClosingsAdded: 0,
    monthlyClosingsSkipped: 0,
    settingsUpdated: false,
    drawerUpdated: false,
  };

  onProgress?.('جاري فحص السجلات الموجودة في Firestore لتجنب التكرار...');

  // Fetch existing IDs per collection so migration is 100% idempotent
  const [menuSnap, ordersSnap, expensesSnap, dailySnap, monthlySnap] = await Promise.all([
    getDocs(collection(db, 'menuItems')),
    getDocs(collection(db, 'orders')),
    getDocs(collection(db, 'expenses')),
    getDocs(collection(db, 'dailyClosings')),
    getDocs(collection(db, 'monthlyClosings')),
  ]);

  const existingMenuIds = new Set(menuSnap.docs.map((d) => d.id));
  const existingOrderIds = new Set(ordersSnap.docs.map((d) => d.id));
  const existingExpenseIds = new Set(expensesSnap.docs.map((d) => d.id));
  const existingDailyIds = new Set(dailySnap.docs.map((d) => d.id));
  const existingMonthlyIds = new Set(monthlySnap.docs.map((d) => d.id));

  type PendingWrite = {
    col: string;
    id: string;
    data: Record<string, unknown>;
  };

  const pendingWrites: PendingWrite[] = [];

  // 1. Menu Items
  if (Array.isArray(rawBackup.menuItems)) {
    onProgress?.(`تجهيز ${rawBackup.menuItems.length} صنف منيو...`);
    for (let i = 0; i < rawBackup.menuItems.length; i += 1) {
      const item = rawBackup.menuItems[i];
      if (!item || typeof item !== 'object') continue;
      const id = sanitizeId(item.id || `migrated_item_${i + 1}`, 'item');
      if (existingMenuIds.has(id)) {
        result.menuSkipped += 1;
        continue;
      }

      const category: MenuCategory =
        item.category && VALID_CATEGORIES.has(item.category) ? item.category : 'cut_cups';

      let imageUrl = typeof item.imageUrl === 'string' ? item.imageUrl.trim() : '';
      if (imageUrl && SAFE_DATA_IMAGE_RE.test(imageUrl) && imageUrl.length <= 700_000) {
        const uploaded = await uploadMenuImageToFirestore(imageUrl);
        imageUrl = uploaded.imageUrl;
      }
      if (!imageUrl || imageUrl.length > 500) {
        imageUrl = CATEGORY_DEFAULT_IMAGE[category];
      }

      pendingWrites.push({
        col: 'menuItems',
        id,
        data: {
          name: sanitizeString(item.name, 100, `صنف ${i + 1}`),
          nameEn: sanitizeString(item.nameEn || '', 100),
          category,
          description: sanitizeString(item.description || '', 500),
          price: clampNumber(item.price, 0, 100_000, 0),
          size: sanitizeString(item.size || '', 40),
          imageUrl,
          isAvailable: item.isAvailable !== false,
          isFeatured: Boolean(item.isFeatured),
          sortOrder: Math.min(10_000, Math.max(0, Math.round(Number(item.sortOrder) || i + 1))),
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
      existingMenuIds.add(id);
      result.menuAdded += 1;
    }
  }

  // 2. Daily Closings (import BEFORE orders/expenses to keep references consistent)
  if (Array.isArray(rawBackup.dailyClosings)) {
    onProgress?.(`تجهيز ${rawBackup.dailyClosings.length} سجل تقفيل درج...`);
    for (let i = 0; i < rawBackup.dailyClosings.length; i += 1) {
      const c = rawBackup.dailyClosings[i];
      if (!c || typeof c !== 'object') continue;
      const dateKey =
        typeof c.dateKey === 'string' && DATE_KEY_RE.test(c.dateKey)
          ? c.dateKey
          : getLocalDateKey();
      const monthKey =
        typeof c.monthKey === 'string' && MONTH_KEY_RE.test(c.monthKey)
          ? c.monthKey
          : dateKey.slice(0, 7);
      const id = sanitizeId(c.id || `cls_${dateKey}_${i + 1}`, 'cls');
      if (existingDailyIds.has(id)) {
        result.dailyClosingsSkipped += 1;
        continue;
      }

      const closingData: Record<string, unknown> = {
        dateKey,
        monthKey,
        ordersCount: Math.min(100_000, Math.max(0, Math.floor(Number(c.ordersCount) || 0))),
        cancelledCount: Math.min(100_000, Math.max(0, Math.floor(Number(c.cancelledCount) || 0))),
        grossSales: clampNumber(c.grossSales, 0, 10_000_000, 0),
        totalDiscounts: clampNumber(c.totalDiscounts, 0, 10_000_000, 0),
        netSales: clampNumber(c.netSales, 0, 10_000_000, 0),
        cashSales: clampNumber(c.cashSales, 0, 10_000_000, 0),
        instapaySales: clampNumber(c.instapaySales, 0, 10_000_000, 0),
        cardSales: clampNumber(c.cardSales, 0, 10_000_000, 0),
        totalExpenses: clampNumber(c.totalExpenses, 0, 10_000_000, 0),
        cashExpenses: clampNumber(c.cashExpenses, 0, 10_000_000, 0),
        openingCash: clampNumber(c.openingCash, 0, 10_000_000, 0),
        expectedCash: clampNumber(c.expectedCash, -10_000_000, 10_000_000, 0),
        actualCash: clampNumber(c.actualCash, 0, 10_000_000, 0),
        cashVariance: clampNumber(c.cashVariance, -10_000_000, 10_000_000, 0),
        netProfit: clampNumber(c.netProfit, -10_000_000, 10_000_000, 0),
        notes: sanitizeString(c.notes || '', 400),
        status: 'closed',
        closedBy: uid,
        closedByEmail: sanitizeString(c.closedByEmail || email, 160, email),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (typeof c.periodStartIso === 'string' && c.periodStartIso) {
        closingData.periodStartIso = c.periodStartIso.slice(0, 40);
      }
      if (typeof c.periodEndIso === 'string' && c.periodEndIso) {
        closingData.periodEndIso = c.periodEndIso.slice(0, 40);
      }
      if (typeof c.shiftLabel === 'string' && c.shiftLabel) {
        closingData.shiftLabel = c.shiftLabel.slice(0, 80);
      }
      if (c.closingMode === 'manual_drawer' || c.closingMode === 'daily_date') {
        closingData.closingMode = c.closingMode;
      }
      if (typeof c.createdAtIso === 'string' && c.createdAtIso) {
        closingData.createdAtIso = c.createdAtIso.slice(0, 40);
      }

      pendingWrites.push({ col: 'dailyClosings', id, data: closingData });
      existingDailyIds.add(id);
      result.dailyClosingsAdded += 1;
    }
  }

  // 3. Orders
  if (Array.isArray(rawBackup.orders)) {
    onProgress?.(`تجهيز ${rawBackup.orders.length} أوردر...`);
    for (let i = 0; i < rawBackup.orders.length; i += 1) {
      const o = rawBackup.orders[i];
      if (!o || typeof o !== 'object') continue;
      const id = sanitizeId(o.id || `ord_mig_${Date.now()}_${i}`, 'ord');
      if (existingOrderIds.has(id)) {
        result.ordersSkipped += 1;
        continue;
      }

      const items = Array.isArray(o.items) ? sanitizeOrderItems(o.items) : [];
      if (items.length === 0) continue;

      const dateKey =
        typeof o.dateKey === 'string' && DATE_KEY_RE.test(o.dateKey)
          ? o.dateKey
          : getLocalDateKey();
      const monthKey =
        typeof o.monthKey === 'string' && MONTH_KEY_RE.test(o.monthKey)
          ? o.monthKey
          : dateKey.slice(0, 7);

      const rawOrderNum = String(o.orderNumber || `FR-MIG-${i + 1}`)
        .toUpperCase()
        .replace(/[^A-Z0-9-]/g, '-')
        .slice(0, 32);

      const subtotal = clampNumber(
        o.subtotal ?? items.reduce((s, it) => s + it.lineTotal, 0),
        0,
        1_000_000,
        0
      );
      const discount = clampNumber(o.discount, 0, subtotal, 0);
      const total = clampNumber(o.total ?? subtotal - discount, 0, 1_000_000, 0);
      const itemCount = Math.min(
        500,
        Math.max(1, Math.floor(Number(o.itemCount) || items.reduce((s, it) => s + it.quantity, 0)))
      );

      const orderData: Record<string, unknown> = {
        orderNumber: rawOrderNum || `FR-MIG-${i + 1}`,
        dateKey,
        monthKey,
        orderType: o.orderType && VALID_ORDER_TYPES.has(o.orderType) ? o.orderType : 'takeaway',
        paymentMethod:
          o.paymentMethod && VALID_PAYMENT_METHODS.has(o.paymentMethod)
            ? o.paymentMethod
            : 'cash',
        status: o.status && VALID_ORDER_STATUSES.has(o.status) ? o.status : 'completed',
        items,
        itemCount,
        subtotal,
        discount,
        total,
        customerName: sanitizeString(o.customerName || '', 100),
        notes: sanitizeString(o.notes || '', 300),
        closingId:
          typeof o.closingId === 'string' && o.closingId.trim()
            ? sanitizeId(o.closingId, 'cls')
            : null,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (typeof o.createdAtIso === 'string' && o.createdAtIso) {
        orderData.createdAtIso = o.createdAtIso.slice(0, 40);
      }

      pendingWrites.push({ col: 'orders', id, data: orderData });
      existingOrderIds.add(id);
      result.ordersAdded += 1;
    }
  }

  // 4. Expenses
  if (Array.isArray(rawBackup.expenses)) {
    onProgress?.(`تجهيز ${rawBackup.expenses.length} مصروف...`);
    for (let i = 0; i < rawBackup.expenses.length; i += 1) {
      const e = rawBackup.expenses[i];
      if (!e || typeof e !== 'object') continue;
      const id = sanitizeId(e.id || `exp_mig_${Date.now()}_${i}`, 'exp');
      if (existingExpenseIds.has(id)) {
        result.expensesSkipped += 1;
        continue;
      }

      const amount = clampNumber(e.amount, 0.01, 1_000_000, 0);
      if (amount <= 0) continue;

      const dateKey =
        typeof e.dateKey === 'string' && DATE_KEY_RE.test(e.dateKey)
          ? e.dateKey
          : getLocalDateKey();
      const monthKey =
        typeof e.monthKey === 'string' && MONTH_KEY_RE.test(e.monthKey)
          ? e.monthKey
          : dateKey.slice(0, 7);

      const expenseData: Record<string, unknown> = {
        dateKey,
        monthKey,
        title: sanitizeString(e.title, 120, 'مصروف'),
        category:
          e.category && VALID_EXPENSE_CATEGORIES.has(e.category) ? e.category : 'other',
        amount,
        paymentSource:
          e.paymentSource && VALID_PAYMENT_SOURCES.has(e.paymentSource)
            ? e.paymentSource
            : 'cash_drawer',
        notes: sanitizeString(e.notes || '', 300),
        closingId:
          typeof e.closingId === 'string' && e.closingId.trim()
            ? sanitizeId(e.closingId, 'cls')
            : null,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (typeof e.createdAtIso === 'string' && e.createdAtIso) {
        expenseData.createdAtIso = e.createdAtIso.slice(0, 40);
      }

      pendingWrites.push({ col: 'expenses', id, data: expenseData });
      existingExpenseIds.add(id);
      result.expensesAdded += 1;
    }
  }

  // 5. Monthly Closings
  if (Array.isArray(rawBackup.monthlyClosings)) {
    onProgress?.(`تجهيز ${rawBackup.monthlyClosings.length} تقفيل شهري...`);
    for (const m of rawBackup.monthlyClosings) {
      if (!m || typeof m !== 'object') continue;
      const monthKey =
        typeof m.monthKey === 'string' && MONTH_KEY_RE.test(m.monthKey)
          ? m.monthKey
          : getLocalMonthKey();
      if (existingMonthlyIds.has(monthKey)) {
        result.monthlyClosingsSkipped += 1;
        continue;
      }

      pendingWrites.push({
        col: 'monthlyClosings',
        id: monthKey,
        data: {
          monthKey,
          daysClosedCount: Math.min(200, Math.max(0, Math.floor(Number(m.daysClosedCount) || 0))),
          ordersCount: Math.min(1_000_000, Math.max(0, Math.floor(Number(m.ordersCount) || 0))),
          netSales: clampNumber(m.netSales, 0, 100_000_000, 0),
          cashSales: clampNumber(m.cashSales, 0, 100_000_000, 0),
          instapaySales: clampNumber(m.instapaySales, 0, 100_000_000, 0),
          cardSales: clampNumber(m.cardSales, 0, 100_000_000, 0),
          totalExpenses: clampNumber(m.totalExpenses, 0, 100_000_000, 0),
          fixedExpenses: clampNumber(m.fixedExpenses, 0, 100_000_000, 0),
          netProfit: clampNumber(m.netProfit, -100_000_000, 100_000_000, 0),
          topProductName: sanitizeString(m.topProductName || 'لا يوجد', 120, 'لا يوجد'),
          topProductQty: Math.min(
            1_000_000,
            Math.max(0, Math.floor(Number(m.topProductQty) || 0))
          ),
          notes: sanitizeString(m.notes || '', 500),
          status: 'closed',
          closedBy: uid,
          closedByEmail: sanitizeString(m.closedByEmail || email, 160, email),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
      existingMonthlyIds.add(monthKey);
      result.monthlyClosingsAdded += 1;
    }
  }

  // Commit all document creates in batches of 350
  const totalBatches = Math.ceil(pendingWrites.length / 350);
  for (let i = 0; i < pendingWrites.length; i += 350) {
    const batchIndex = Math.floor(i / 350) + 1;
    onProgress?.(`حفظ الدفعة ${batchIndex} من ${totalBatches} في Firestore...`);
    const chunk = pendingWrites.slice(i, i + 350);
    const batch = writeBatch(db);
    for (const w of chunk) {
      batch.set(doc(db, w.col, w.id), w.data);
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `migration_batch_${batchIndex}`);
    }
  }

  // 6. Store Settings
  if (rawBackup.storeSettings && typeof rawBackup.storeSettings === 'object') {
    onProgress?.('تحديث بيانات المحل...');
    await updateFirestoreStoreSettings({
      storeName: rawBackup.storeSettings.storeName || DEFAULT_STORE_SETTINGS.storeName,
      tagline: rawBackup.storeSettings.tagline ?? DEFAULT_STORE_SETTINGS.tagline,
      phone: rawBackup.storeSettings.phone ?? DEFAULT_STORE_SETTINGS.phone,
      whatsapp: rawBackup.storeSettings.whatsapp ?? DEFAULT_STORE_SETTINGS.whatsapp ?? '',
      address: rawBackup.storeSettings.address ?? DEFAULT_STORE_SETTINGS.address,
      workingHours:
        rawBackup.storeSettings.workingHours ?? DEFAULT_STORE_SETTINGS.workingHours,
      currency: rawBackup.storeSettings.currency || DEFAULT_STORE_SETTINGS.currency,
    });
    result.settingsUpdated = true;
  }

  // 7. Cash Drawer State
  if (
    typeof rawBackup.drawerOpeningCash === 'number' ||
    typeof rawBackup.drawerOpenedAtIso === 'string'
  ) {
    onProgress?.('تحديث رصيد بداية الدرج...');
    await saveFirestoreDrawerOpeningCash(
      rawBackup.drawerOpeningCash ?? 0,
      rawBackup.drawerOpenedAtIso
    );
    result.drawerUpdated = true;
  }

  return result;
}
