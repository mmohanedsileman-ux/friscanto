import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { getRedirectResult, onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { DEFAULT_MENU_ITEMS, DEFAULT_STORE_SETTINGS } from './data/defaultMenu';
import { ADMIN_REDIRECT_FLAG_KEY, auth, verifyAdminAccess } from './lib/firebase';
import {
  subscribePublicMenu,
  subscribePublicStoreSettings,
} from './lib/firestoreService';
import type { MenuItem, StoreSettings } from './types';
import { ErrorBoundary } from './components/ErrorBoundary';
import { CustomerMenuView } from './components/CustomerMenuView';
import { OfflineIndicator } from './components/OfflineIndicator';

const AdminAuthGate = lazy(() =>
  import('./components/AdminAuthGate').then((m) => ({ default: m.AdminAuthGate }))
);

const AdminDashboard = lazy(() =>
  import('./components/AdminDashboard').then((m) => ({ default: m.AdminDashboard }))
);

function getModeFromLocation(): 'customer' | 'admin' {
  if (typeof window === 'undefined') return 'customer';
  const path = window.location.pathname.toLowerCase();
  const hash = window.location.hash.toLowerCase();
  if (path.startsWith('/admin') || hash === '#admin') {
    return 'admin';
  }
  try {
    if (window.sessionStorage.getItem(ADMIN_REDIRECT_FLAG_KEY) === '1') {
      return 'admin';
    }
  } catch {
    // Ignore storage access restrictions
  }
  return 'customer';
}

function AdminLoadingFallback() {
  return (
    <div className="min-h-screen bg-[#FAFAF8] text-[#171916] flex items-center justify-center p-6">
      <div className="text-center space-y-2">
        <div className="w-8 h-8 mx-auto rounded-full border-2 border-[#15803D] border-t-transparent animate-spin" />
        <p className="font-display text-sm font-bold text-[#4A5046]">جاري التحميل...</p>
      </div>
    </div>
  );
}

function FirstcantoApp() {
  const [viewMode, setViewMode] = useState<'customer' | 'admin'>(getModeFromLocation);

  // Firebase Auth & Admin verification state
  const [authLoading, setAuthLoading] = useState(true);
  const [redirectAuthError, setRedirectAuthError] = useState<string | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isBootstrappedAdmin, setIsBootstrappedAdmin] = useState(false);

  // Real-time public storefront state from Firestore
  const [publicMenuItems, setPublicMenuItems] = useState<MenuItem[]>([]);
  const [menuLoading, setMenuLoading] = useState(true);
  const [loadedFromFirestore, setLoadedFromFirestore] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [retryCounter, setRetryCounter] = useState(0);

  const [storeSettings, setStoreSettings] = useState<StoreSettings>(DEFAULT_STORE_SETTINGS);

  // Listen to Firebase Authentication changes and complete any pending redirect sign-in
  useEffect(() => {
    let active = true;

    void getRedirectResult(auth)
      .then((result) => {
        if (!active) return;
        try {
          if (window.sessionStorage.getItem(ADMIN_REDIRECT_FLAG_KEY) === '1') {
            window.sessionStorage.removeItem(ADMIN_REDIRECT_FLAG_KEY);
            setViewMode('admin');
            if (window.location.hash.toLowerCase() !== '#admin') {
              window.history.replaceState(null, '', '/#admin');
            }
          }
        } catch {
          // Ignore storage access restrictions
        }
        if (result?.user) {
          setRedirectAuthError(null);
        }
      })
      .catch((err) => {
        if (!active) return;
        try {
          window.sessionStorage.removeItem(ADMIN_REDIRECT_FLAG_KEY);
        } catch {
          // Ignore storage access restrictions
        }
        const code = (err as { code?: string })?.code || '';
        if (code === 'auth/unauthorized-domain') {
          setRedirectAuthError(
            'هذا النطاق غير مضاف في Authorized Domains داخل Firebase Authentication. أضف friscanto.vercel.app من Firebase Console.'
          );
        } else if (code && code !== 'auth/no-auth-event') {
          setRedirectAuthError('تعذر إتمام تسجيل الدخول عبر إعادة التوجيه. حاول مرة أخرى.');
        }
      });

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!active) return;
      setFirebaseUser(user);
      if (!user) {
        setIsAdmin(false);
        setIsBootstrappedAdmin(false);
        setAuthLoading(false);
        return;
      }
      setAuthLoading(true);
      const access = await verifyAdminAccess(user);
      if (!active) return;
      setIsAdmin(access.isAdmin);
      setIsBootstrappedAdmin(access.isBootstrapped);
      setAuthLoading(false);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // Real-time Firestore listeners for public menu and store settings
  useEffect(() => {
    setMenuLoading(true);
    setLoadError(false);

    const unsubMenu = subscribePublicMenu(
      (items) => {
        setPublicMenuItems(items);
        setLoadedFromFirestore(true);
        setMenuLoading(false);
        setLoadError(false);
      },
      () => {
        setMenuLoading(false);
        setLoadError(true);
      }
    );

    const unsubSettings = subscribePublicStoreSettings(
      (nextSettings) => {
        if (nextSettings) {
          setStoreSettings({
            ...DEFAULT_STORE_SETTINGS,
            ...nextSettings,
          });
        } else {
          setStoreSettings(DEFAULT_STORE_SETTINGS);
        }
      },
      () => {
        // Keep default store settings on transient error
      }
    );

    return () => {
      unsubMenu();
      unsubSettings();
    };
  }, [retryCounter]);

  // Sync viewMode with browser Back/Forward and hash navigation
  useEffect(() => {
    const syncFromLocation = () => {
      setViewMode(getModeFromLocation());
    };
    window.addEventListener('popstate', syncFromLocation);
    window.addEventListener('hashchange', syncFromLocation);
    return () => {
      window.removeEventListener('popstate', syncFromLocation);
      window.removeEventListener('hashchange', syncFromLocation);
    };
  }, []);

  // Prevent search engine indexing whenever admin view is active
  useEffect(() => {
    if (typeof document === 'undefined') return;
    let meta = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (viewMode === 'admin') {
      if (!meta) {
        meta = document.createElement('meta');
        meta.name = 'robots';
        document.head.appendChild(meta);
      }
      meta.content = 'noindex, nofollow';
    } else if (meta) {
      meta.remove();
    }
    return () => {
      const existing = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
      if (existing && viewMode === 'admin') {
        existing.remove();
      }
    };
  }, [viewMode]);

  const navigateTo = (mode: 'customer' | 'admin') => {
    setViewMode(mode);
    if (typeof window !== 'undefined') {
      const targetUrl = mode === 'admin' ? '/#admin' : '/#top';
      window.history.pushState(null, '', targetUrl);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleLogout = useCallback(() => {
    void signOut(auth).catch(() => {
      // Ignore network errors on sign out
    });
  }, []);

  const hasFirestoreMenu = loadedFromFirestore && publicMenuItems.length > 0;
  const customerItems: MenuItem[] = hasFirestoreMenu
    ? publicMenuItems
    : DEFAULT_MENU_ITEMS;
  const isFallbackData = loadError && !hasFirestoreMenu;

  if (viewMode === 'admin') {
    if (authLoading || !firebaseUser || !isAdmin) {
      return (
        <Suspense fallback={<AdminLoadingFallback />}>
          <AdminAuthGate
            currentUser={firebaseUser}
            authLoading={authLoading}
            isAuthorized={isAdmin}
            initialAuthError={redirectAuthError}
            onBackToMenu={() => navigateTo('customer')}
          />
        </Suspense>
      );
    }

    return (
      <Suspense fallback={<AdminLoadingFallback />}>
        <AdminDashboard
          adminUser={firebaseUser}
          isBootstrappedAdmin={isBootstrappedAdmin}
          settings={storeSettings}
          onLogout={handleLogout}
          onBackToMenu={() => navigateTo('customer')}
        />
      </Suspense>
    );
  }

  return (
    <CustomerMenuView
      items={customerItems}
      settings={storeSettings}
      loading={menuLoading && !loadedFromFirestore}
      isFallbackData={isFallbackData}
      onRetry={() => setRetryCounter((c) => c + 1)}
      onOpenAdmin={() => navigateTo('admin')}
      isAdminLoggedIn={Boolean(firebaseUser && isAdmin)}
    />
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <FirstcantoApp />
      <OfflineIndicator />
    </ErrorBoundary>
  );
}
