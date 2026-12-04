import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ShoppingBag,
  BookOpenText,
  Calculator,
  CalendarRange,
  TrendingUp,
  UtensilsCrossed,
  Store,
  LogOut,
  Menu,
  X,
  MapPin,
} from 'lucide-react';
import {
  type AdminTab,
  type DailyClosing,
  type Expense,
  type MenuItem,
  type MonthlyClosing,
  type Order,
  type StoreSettings,
} from '../types';
import { DEFAULT_MENU_ITEMS, FRESCANTO_IMAGES } from '../data/defaultMenu';
import { subscribeAdminCollections } from '../lib/firestoreService';
import { SafeImage } from './SafeImage';
import { PosView } from './admin/PosView';
import { AccountingView } from './admin/AccountingView';
import { DailyClosingView } from './admin/DailyClosingView';
import { MonthlyClosingView } from './admin/MonthlyClosingView';
import { AnalyticsView } from './admin/AnalyticsView';
import { MenuManagerView } from './admin/MenuManagerView';
import { StoreSettingsView } from './admin/StoreSettingsView';
import { PWAInstallButton } from './PWAInstallButton';

interface AdminDashboardProps {
  adminUser: User;
  isBootstrappedAdmin: boolean;
  settings: StoreSettings;
  onLogout: () => void;
  onBackToMenu: () => void;
}

const NAV_ITEMS: { id: AdminTab; label: string; icon: typeof ShoppingBag }[] = [
  { id: 'pos', label: 'الكاشير والأوردرات', icon: ShoppingBag },
  { id: 'accounts', label: 'نظام الحسابات والخزينة', icon: BookOpenText },
  { id: 'daily', label: 'تقفيل الحساب اليومي', icon: Calculator },
  { id: 'monthly', label: 'تقفيل الحساب الشهري', icon: CalendarRange },
  { id: 'analytics', label: 'الأصناف الأكثر طلباً', icon: TrendingUp },
  { id: 'menu', label: 'إدارة المنيو والأسعار', icon: UtensilsCrossed },
  { id: 'settings', label: 'بيانات المحل والترحيل', icon: MapPin },
];

export function AdminDashboard({
  adminUser,
  isBootstrappedAdmin,
  settings,
  onLogout,
  onBackToMenu,
}: AdminDashboardProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('pos');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [serverMenu, setServerMenu] = useState<MenuItem[]>([]);
  const [menuLoaded, setMenuLoaded] = useState(false);
  const [orders, setOrders] = useState<Order[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [dailyClosings, setDailyClosings] = useState<DailyClosing[]>([]);
  const [monthlyClosings, setMonthlyClosings] = useState<MonthlyClosing[]>([]);
  const [adminSettings, setAdminSettings] = useState<StoreSettings>(settings);
  const [drawerOpenedAtIso, setDrawerOpenedAtIso] = useState<string | undefined>(undefined);
  const [drawerOpeningCash, setDrawerOpeningCash] = useState<number>(0);
  const [loadingError, setLoadingError] = useState<string | null>(null);

  // Real-time Firestore onSnapshot listeners for all admin collections
  useEffect(() => {
    setLoadingError(null);
    const unsubscribe = subscribeAdminCollections(
      adminUser.uid,
      isBootstrappedAdmin,
      {
        onMenuItems: (items) => {
          setServerMenu(items);
          setMenuLoaded(true);
        },
        onOrders: setOrders,
        onExpenses: setExpenses,
        onDailyClosings: setDailyClosings,
        onMonthlyClosings: setMonthlyClosings,
        onStoreSettings: setAdminSettings,
        onCashDrawer: ({ drawerOpeningCash: cash, drawerOpenedAtIso: openedAt }) => {
          setDrawerOpeningCash(cash);
          setDrawerOpenedAtIso(openedAt);
        },
        onError: (msg) => {
          setLoadingError(msg);
        },
      }
    );

    return () => {
      unsubscribe();
    };
  }, [adminUser.uid, isBootstrappedAdmin]);

  const isUsingFallbackMenu = menuLoaded && serverMenu.length === 0;
  const effectiveMenu: MenuItem[] =
    serverMenu.length > 0 ? serverMenu : DEFAULT_MENU_ITEMS;

  const currentTabLabel =
    NAV_ITEMS.find((n) => n.id === activeTab)?.label || 'لوحة الإدارة';

  const handleSelectTab = (tab: AdminTab) => {
    setActiveTab(tab);
    setMobileNavOpen(false);
  };

  return (
    <div className="min-h-screen bg-[#F6F5F0] text-[#171916] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex flex-col w-64 bg-white border-l border-[#E5E3DC] shrink-0 sticky top-0 h-screen no-print">
        <div className="p-5 border-b border-[#EFECE4] flex items-center gap-3">
          <div className="w-11 h-11 rounded-full overflow-hidden border border-[#E5B84B] shrink-0">
            <SafeImage
              src={FRESCANTO_IMAGES.logo}
              alt="فريستكانتو"
              className="w-full h-full object-cover"
            />
          </div>
          <div className="min-w-0">
            <p className="font-display text-lg font-extrabold text-[#14532D] truncate">
              {adminSettings.storeName || 'فريستكانتو'}
            </p>
            <p className="text-xs text-[#676D62]">لوحة الإدارة والحسابات</p>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectTab(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-bold smooth-settle cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#15803D] text-white'
                    : 'text-[#4A5046] hover:bg-[#F3F2EC] hover:text-[#171916]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#EFECE4] space-y-2">
          <PWAInstallButton variant="sidebar" />
          <button
            type="button"
            onClick={onBackToMenu}
            className="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl border border-[#DEDCD3] text-xs font-bold text-[#171916] hover:bg-[#F4F3EE] cursor-pointer"
          >
            <Store className="w-4 h-4 text-[#15803D]" />
            <span>عرض منيو العملاء</span>
          </button>

          <button
            type="button"
            onClick={onLogout}
            className="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-[#171916] text-white text-xs font-bold hover:bg-red-700 smooth-settle cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>تسجيل الخروج</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/45 lg:hidden no-print"
          onClick={() => setMobileNavOpen(false)}
        >
          <div
            className="w-72 max-w-[85vw] h-full bg-white p-5 flex flex-col justify-between"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <div className="flex items-center justify-between pb-4 border-b border-[#EFECE4] mb-4">
                <span className="font-display text-lg font-extrabold text-[#14532D]">
                  {adminSettings.storeName || 'فريستكانتو'}
                </span>
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(false)}
                  className="p-1.5 text-[#52584D] cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="space-y-1">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectTab(item.id)}
                      className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-bold cursor-pointer ${
                        active
                          ? 'bg-[#15803D] text-white'
                          : 'text-[#4A5046] hover:bg-[#F3F2EC]'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>

            <div className="space-y-2 pt-4 border-t border-[#EFECE4]">
              <PWAInstallButton variant="sidebar" />
              <button
                type="button"
                onClick={onBackToMenu}
                className="w-full py-2.5 px-3 rounded-xl border border-[#DEDCD3] text-xs font-bold text-[#171916] flex items-center justify-center gap-2 cursor-pointer"
              >
                <Store className="w-4 h-4 text-[#15803D]" />
                <span>عرض منيو العملاء</span>
              </button>
              <button
                type="button"
                onClick={onLogout}
                className="w-full py-2.5 px-3 rounded-xl bg-red-50 text-red-700 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>تسجيل الخروج</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Workspace Viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Contextual Top Bar */}
        <header className="h-16 bg-white border-b border-[#E5E3DC] px-4 sm:px-8 flex items-center justify-between gap-4 sticky top-0 z-20 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="فتح القائمة"
              className="lg:hidden p-2 rounded-lg text-[#171916] hover:bg-[#F3F2EC] cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="text-[#7A8075] hidden sm:inline">
                {adminSettings.storeName || 'فريستكانتو'}
              </span>
              <span className="text-[#C7C4BA] hidden sm:inline">/</span>
              <span className="font-display font-bold text-[#171916] truncate">
                {currentTabLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onBackToMenu}
              className="px-3 py-2 rounded-lg border border-[#DEDCD3] text-xs font-bold text-[#171916] hover:bg-[#F4F3EE] whitespace-nowrap cursor-pointer"
            >
              معاينة المنيو
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#171916] text-white text-xs font-bold hover:bg-red-700 smooth-settle whitespace-nowrap cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>خروج</span>
            </button>
          </div>
        </header>

        {/* Active View Content */}
        <main className="flex-1 p-4 sm:p-8 max-w-7xl w-full mx-auto">
          {loadingError && (
            <div className="mb-6 px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-900 flex items-center justify-between gap-3">
              <span>{loadingError}</span>
              <button
                type="button"
                onClick={() => setLoadingError(null)}
                className="text-xs font-bold underline cursor-pointer shrink-0"
              >
                إغلاق
              </button>
            </div>
          )}

          {activeTab === 'pos' && (
            <PosView
              menuItems={effectiveMenu}
              orders={orders}
              dailyClosings={dailyClosings}
              settings={adminSettings}
            />
          )}

          {activeTab === 'accounts' && (
            <AccountingView
              orders={orders}
              expenses={expenses}
              settings={adminSettings}
            />
          )}

          {activeTab === 'daily' && (
            <DailyClosingView
              orders={orders}
              expenses={expenses}
              dailyClosings={dailyClosings}
              drawerOpenedAtIso={drawerOpenedAtIso}
              drawerOpeningCash={drawerOpeningCash}
              onDrawerOpeningCashChange={setDrawerOpeningCash}
              settings={adminSettings}
            />
          )}

          {activeTab === 'monthly' && (
            <MonthlyClosingView
              orders={orders}
              expenses={expenses}
              dailyClosings={dailyClosings}
              monthlyClosings={monthlyClosings}
              settings={adminSettings}
            />
          )}

          {activeTab === 'analytics' && (
            <AnalyticsView
              orders={orders}
              menuItems={effectiveMenu}
              settings={adminSettings}
            />
          )}

          {activeTab === 'menu' && (
            <MenuManagerView
              menuItems={effectiveMenu}
              serverMenuIds={serverMenu.map((m) => m.id)}
              isUsingFallbackMenu={isUsingFallbackMenu}
              settings={adminSettings}
            />
          )}

          {activeTab === 'settings' && (
            <StoreSettingsView
              settings={adminSettings}
              allData={{
                menuItems: serverMenu,
                orders,
                expenses,
                dailyClosings,
                monthlyClosings,
                drawerOpeningCash,
                drawerOpenedAtIso,
              }}
            />
          )}
        </main>
      </div>
    </div>
  );
}
