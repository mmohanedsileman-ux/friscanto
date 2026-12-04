import { useEffect, useState } from 'react';
import {
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import {
  ArrowRight,
  ExternalLink,
  LogOut,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { ADMIN_REDIRECT_FLAG_KEY, auth, googleProvider } from '../lib/firebase';
import { FRESCANTO_IMAGES } from '../data/defaultMenu';
import { SafeImage } from './SafeImage';

interface AdminAuthGateProps {
  currentUser: User | null;
  authLoading: boolean;
  isAuthorized: boolean;
  initialAuthError?: string | null;
  onBackToMenu: () => void;
}

function isInsideIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function AdminAuthGate({
  currentUser,
  authLoading,
  isAuthorized,
  initialAuthError = null,
  onBackToMenu,
}: AdminAuthGateProps) {
  const [submitting, setSubmitting] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(initialAuthError);
  const embedded = isInsideIframe();

  useEffect(() => {
    if (initialAuthError) {
      setErrorMsg(initialAuthError);
    }
  }, [initialAuthError]);

  const startRedirectSignIn = async () => {
    setErrorMsg(null);
    setRedirecting(true);
    setSubmitting(true);
    try {
      try {
        window.sessionStorage.setItem(ADMIN_REDIRECT_FLAG_KEY, '1');
      } catch {
        // Ignore storage errors
      }
      await signInWithRedirect(auth, googleProvider);
    } catch (err) {
      try {
        window.sessionStorage.removeItem(ADMIN_REDIRECT_FLAG_KEY);
      } catch {
        // Ignore storage errors
      }
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/unauthorized-domain') {
        setErrorMsg(
          'هذا النطاق غير مضاف في Authorized Domains داخل Firebase Authentication. أضف نطاق Vercel من Firebase Console.'
        );
      } else {
        setErrorMsg('تعذر تحويلك لصفحة تسجيل الدخول بحساب Google. حاول مرة أخرى.');
      }
      setRedirecting(false);
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (submitting) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (
        (code === 'auth/popup-blocked' ||
          code === 'auth/operation-not-supported-in-this-environment') &&
        !embedded
      ) {
        // Automatically fall back to same-page redirect when browser blocks popups outside an iframe
        await startRedirectSignIn();
        return;
      }
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setErrorMsg('تم إغلاق نافذة تسجيل الدخول قبل إتمامها.');
      } else if (code === 'auth/popup-blocked') {
        setErrorMsg('المتصفح حظر نافذة تسجيل الدخول. اسمح بالنوافذ المنبثقة وحاول مرة أخرى.');
      } else if (code === 'auth/unauthorized-domain') {
        setErrorMsg(
          'هذا النطاق غير مضاف في Authorized Domains داخل Firebase Authentication. أضف نطاق Vercel من Firebase Console.'
        );
      } else {
        setErrorMsg('تعذر تسجيل الدخول بحساب Google. حاول مرة أخرى.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSwitchAccount = async () => {
    if (submitting) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      // Do not await signOut() before signInWithPopup so the browser preserves the user click gesture
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (
        (code === 'auth/popup-blocked' ||
          code === 'auth/operation-not-supported-in-this-environment') &&
        !embedded
      ) {
        await startRedirectSignIn();
        return;
      }
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setErrorMsg('تم إغلاق نافذة تبديل الحساب قبل إتمامها.');
      } else {
        setErrorMsg('تعذر تبديل الحساب. حاول مرة أخرى.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignOutOnly = async () => {
    if (submitting) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await signOut(auth);
    } finally {
      setSubmitting(false);
    }
  };

  if (authLoading || redirecting) {
    return (
      <div className="min-h-screen bg-[#FAFAF8] flex items-center justify-center p-6">
        <div className="text-center">
          <div className="w-9 h-9 border-2 border-[#15803D] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm text-[#5C6158]">
            {redirecting
              ? 'جاري تحويلك إلى صفحة تسجيل الدخول بحساب Google...'
              : 'جاري التحقق من صلاحية الإدارة...'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FAFAF8] flex flex-col justify-between p-6">
      <div className="max-w-md w-full mx-auto pt-4">
        <button
          type="button"
          onClick={onBackToMenu}
          className="inline-flex items-center gap-2 text-sm font-semibold text-[#4A5046] hover:text-[#14532D] smooth-settle cursor-pointer"
        >
          <ArrowRight className="w-4 h-4" />
          <span>العودة إلى منيو العملاء</span>
        </button>
      </div>

      <div className="max-w-md w-full mx-auto my-auto py-8">
        <div className="bg-white border border-[#E7E5DE] rounded-2xl p-7 sm:p-8">
          <div className="flex items-center gap-3.5 mb-6 pb-5 border-b border-[#F0EFE9]">
            <div className="w-12 h-12 rounded-full overflow-hidden border border-[#E5B84B] shrink-0">
              <SafeImage
                src={FRESCANTO_IMAGES.logo}
                alt="فريستكانتو"
                className="w-full h-full object-cover"
              />
            </div>
            <div>
              <h1 className="font-display text-2xl font-extrabold text-[#14532D] leading-tight">
                لوحة إدارة فريستكانتو
              </h1>
              <p className="text-xs text-[#676D62]">
                تسجيل الدخول بحساب Google المعتمد عبر Firebase
              </p>
            </div>
          </div>

          {currentUser && !isAuthorized ? (
            <div className="space-y-4">
              <div className="flex items-start gap-2.5 p-4 rounded-xl bg-amber-50 border border-amber-200">
                <ShieldAlert className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                <div className="text-xs text-amber-950 leading-relaxed space-y-1">
                  <p className="font-bold">الحساب الحالي غير مصرح له بفتح لوحة الإدارة</p>
                  <p>
                    أنت مسجل الدخول بحساب{' '}
                    <span className="font-mono-num font-bold" dir="ltr">
                      {currentUser.email}
                    </span>
                    . يرجى تسجيل الدخول بحساب الإدارة المعتمد.
                  </p>
                </div>
              </div>

              {errorMsg && (
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 font-semibold">
                  {errorMsg}
                </div>
              )}

              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleSwitchAccount}
                  className="w-full py-3.5 px-4 rounded-xl bg-[#15803D] text-white text-sm font-bold hover:bg-[#166534] disabled:opacity-60 smooth-settle flex items-center justify-center gap-2 cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  <span>
                    {submitting ? 'جاري التبديل...' : 'تسجيل الدخول بحساب Google آخر'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleSignOutOnly}
                  className="w-full py-2.5 px-4 rounded-xl border border-[#E7E5DE] bg-[#FAFAF8] text-[#4A5046] text-xs font-bold hover:bg-[#F2F1EB] disabled:opacity-60 smooth-settle cursor-pointer"
                >
                  تسجيل الخروج من الحساب الحالي
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[#F5F4EE]">
                <ShieldCheck className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                <p className="text-xs text-[#4A5046] leading-relaxed">
                  لوحة التحكم والكاشير والحسابات مربوطة مباشرة بـ Cloud Firestore مع دعم
                  المزامنة المحلية والعمل عند انقطاع الإنترنت.
                </p>
              </div>

              {errorMsg && (
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 font-semibold">
                  {errorMsg}
                </div>
              )}

              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleGoogleSignIn}
                  className="w-full py-3.5 px-4 rounded-xl bg-[#15803D] text-white text-sm font-bold hover:bg-[#166534] disabled:opacity-60 smooth-settle flex items-center justify-center gap-2.5 cursor-pointer"
                >
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="currentColor"
                      d="M21.35 11.1h-9.18v2.92h5.27c-.23 1.48-1.72 4.35-5.27 4.35-3.17 0-5.76-2.62-5.76-5.87s2.59-5.87 5.76-5.87c1.81 0 3.02.77 3.71 1.43l2.53-2.45C16.79 4.1 14.69 3.2 12.17 3.2 7.1 3.2 3 7.3 3 12.5s4.1 9.3 9.17 9.3c5.3 0 8.81-3.72 8.81-8.96 0-.6-.06-1.15-.16-1.74z"
                    />
                  </svg>
                  <span>
                    {submitting
                      ? 'جاري تسجيل الدخول...'
                      : 'تسجيل الدخول بحساب Google للإدارة'}
                  </span>
                </button>

                {!embedded && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={startRedirectSignIn}
                    className="w-full py-2.5 px-4 rounded-xl border border-[#E7E5DE] bg-[#FAFAF8] text-[#4A5046] text-xs font-bold hover:bg-[#F2F1EB] hover:text-[#14532D] disabled:opacity-60 smooth-settle flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>الدخول في نفس الصفحة (بدون نافذة منبثقة)</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="text-center text-xs text-[#848A7F]">
        فريستكانتو · بوابة الإدارة المحمية عبر Firebase
      </div>
    </div>
  );
}
