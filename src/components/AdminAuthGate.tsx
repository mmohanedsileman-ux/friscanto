import { useEffect, useState } from 'react';
import {
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  ArrowRight,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  ShieldAlert,
} from 'lucide-react';
import { auth, BOOTSTRAPPED_ADMIN_EMAIL, googleProvider } from '../lib/firebase';
import { FRESCANTO_IMAGES } from '../data/defaultMenu';
import { SafeImage } from './SafeImage';

interface AdminAuthGateProps {
  currentUser: User | null;
  authLoading: boolean;
  isAuthorized: boolean;
  initialAuthError?: string | null;
  onBackToMenu: () => void;
}

export function AdminAuthGate({
  currentUser,
  authLoading,
  isAuthorized,
  initialAuthError = null,
  onBackToMenu,
}: AdminAuthGateProps) {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(initialAuthError);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [showPopupHelp, setShowPopupHelp] = useState(false);

  useEffect(() => {
    if (initialAuthError) {
      setErrorMsg(initialAuthError);
    }
  }, [initialAuthError]);

  const handlePopupError = (err: unknown, fallback: string) => {
    const code = (err as { code?: string })?.code || '';
    setErrorCode(code || null);
    setShowPopupHelp(false);

    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      setErrorMsg('تم إغلاق نافذة تسجيل الدخول قبل إتمامها. حاول مرة أخرى.');
    } else if (code === 'auth/popup-blocked') {
      setShowPopupHelp(true);
      setErrorMsg(
        'المتصفح حظر نافذة تسجيل الدخول. اسمح بالنوافذ المنبثقة لهذا الموقع ثم أعد المحاولة.'
      );
    } else if (code === 'auth/unauthorized-domain') {
      setErrorMsg(
        'هذا النطاق غير مضاف في Authorized Domains داخل Firebase Authentication. أضف friscanto.vercel.app من Firebase Console.'
      );
    } else if (code === 'auth/network-request-failed') {
      setErrorMsg('تعذر الاتصال بخوادم Google. تأكد من اتصال الإنترنت وحاول مرة أخرى.');
    } else {
      setErrorMsg(fallback);
    }
  };

  const handlePasswordSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim() || submitting) return;
    setErrorMsg(null);
    setErrorCode(null);
    setShowPopupHelp(false);
    setSubmitting(true);
    try {
      await signInWithEmailAndPassword(auth, BOOTSTRAPPED_ADMIN_EMAIL, password);
      setPassword('');
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      setErrorCode(code || null);
      if (code === 'auth/operation-not-allowed') {
        setErrorMsg(
          'الدخول بكلمة السر غير مفعّل بعد في Firebase. فعّل Email/Password من Firebase Console ثم عيّن كلمة السر من داخل «الحساب والأمان».'
        );
      } else if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found'
      ) {
        setErrorMsg(
          'كلمة السر غير صحيحة، أو لم يتم تعيين كلمة سر للدخول السريع بعد (ادخل بحساب Google مرة واحدة ثم عيّن كلمة السر من زر «الحساب والأمان»).'
        );
      } else if (code === 'auth/too-many-requests') {
        setErrorMsg('تم إيقاف المحاولات مؤقتاً لكثرة المحاولات الخاطئة. انتظر قليلاً وحاول مرة أخرى.');
      } else {
        setErrorMsg('تعذر تسجيل الدخول بكلمة السر. حاول مرة أخرى.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (submitting) return;
    setErrorMsg(null);
    setErrorCode(null);
    setShowPopupHelp(false);
    setSubmitting(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      handlePopupError(err, 'تعذر تسجيل الدخول بحساب Google. حاول مرة أخرى.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSwitchAccount = async () => {
    if (submitting) return;
    setErrorMsg(null);
    setErrorCode(null);
    setShowPopupHelp(false);
    setSubmitting(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      handlePopupError(err, 'تعذر تبديل الحساب. حاول مرة أخرى.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignOutOnly = async () => {
    if (submitting) return;
    setErrorMsg(null);
    setErrorCode(null);
    setShowPopupHelp(false);
    setSubmitting(true);
    try {
      await signOut(auth);
    } finally {
      setSubmitting(false);
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#FAFAF8] flex items-center justify-center p-6">
        <div className="text-center">
          <div className="w-9 h-9 border-2 border-[#15803D] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm text-[#5C6158]">جاري التحقق من صلاحية الإدارة...</p>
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
                نظام الكاشير والحسابات وإدارة المنيو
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
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 space-y-1.5">
                  <p className="font-semibold">{errorMsg}</p>
                  {errorCode && (
                    <p className="font-mono-num text-[11px] text-red-700/80" dir="ltr">
                      {errorCode}
                    </p>
                  )}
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
              {errorMsg && (
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 space-y-2">
                  <p className="font-semibold leading-relaxed">{errorMsg}</p>
                  {showPopupHelp && (
                    <ol className="list-decimal list-inside space-y-1 text-[11px] text-red-950/90 leading-relaxed">
                      <li>اضغط على أيقونة القفل بجانب رابط الموقع في الأعلى.</li>
                      <li>اختر الأذونات لهذا الموقع (Permissions for this site).</li>
                      <li>غيّر النوافذ المنبثقة (Pop-ups and redirects) إلى سماح (Allow).</li>
                      <li>حدّث الصفحة واضغط على زر تسجيل الدخول مرة أخرى.</li>
                    </ol>
                  )}
                  {errorCode && (
                    <p className="font-mono-num text-[11px] text-red-700/80" dir="ltr">
                      {errorCode}
                    </p>
                  )}
                </div>
              )}

              {/* Classic Admin Password Form */}
              <form onSubmit={handlePasswordSignIn} className="space-y-4">
                <div>
                  <label
                    htmlFor="admin-password-input"
                    className="block text-xs font-bold text-[#171916] mb-1.5"
                  >
                    كلمة سر الإدارة
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-[#848A7F] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="admin-password-input"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="أدخل كلمة سر الإدارة"
                      dir="ltr"
                      className="w-full pr-10 pl-10 py-3 text-sm bg-[#FAFAF8] border border-[#DEDCD3] rounded-xl focus:outline-none focus:border-[#15803D] text-right"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'إخفاء كلمة السر' : 'إظهار كلمة السر'}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-[#7A8075] hover:text-[#171916] cursor-pointer"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting || !password.trim()}
                  className="w-full py-3.5 px-4 rounded-xl bg-[#15803D] text-white text-sm font-bold hover:bg-[#166534] disabled:opacity-60 smooth-settle cursor-pointer"
                >
                  {submitting ? 'جاري الدخول...' : 'دخول إلى لوحة الإدارة'}
                </button>
              </form>

              <div className="relative flex items-center py-1">
                <div className="flex-1 border-t border-[#EFECE4]" />
                <span className="px-3 text-[11px] font-semibold text-[#848A7F]">
                  أو الدخول بحساب Google
                </span>
                <div className="flex-1 border-t border-[#EFECE4]" />
              </div>

              <button
                type="button"
                disabled={submitting}
                onClick={handleGoogleSignIn}
                className="w-full py-3 px-4 rounded-xl border border-[#DEDCD3] bg-[#FAFAF8] text-[#171916] text-xs sm:text-sm font-bold hover:bg-[#F2F1EB] disabled:opacity-60 smooth-settle flex items-center justify-center gap-2.5 cursor-pointer"
              >
                <svg className="w-4 h-4 shrink-0 text-[#15803D]" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="currentColor"
                    d="M21.35 11.1h-9.18v2.92h5.27c-.23 1.48-1.72 4.35-5.27 4.35-3.17 0-5.76-2.62-5.76-5.87s2.59-5.87 5.76-5.87c1.81 0 3.02.77 3.71 1.43l2.53-2.45C16.79 4.1 14.69 3.2 12.17 3.2 7.1 3.2 3 7.3 3 12.5s4.1 9.3 9.17 9.3c5.3 0 8.81-3.72 8.81-8.96 0-.6-.06-1.15-.16-1.74z"
                  />
                </svg>
                <span>تسجيل الدخول بحساب Google</span>
              </button>

              <p className="text-[11px] text-center text-[#7A8075] leading-relaxed">
                يبقى الجهاز مسجلاً للدخول تلقائياً حتى تضغط على زر «خروج».
              </p>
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
