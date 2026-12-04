import { useEffect, useState } from 'react';
import {
  signInWithEmailAndPassword,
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
import { auth, BOOTSTRAPPED_ADMIN_EMAIL } from '../lib/firebase';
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

  useEffect(() => {
    if (initialAuthError) {
      setErrorMsg(initialAuthError);
    }
  }, [initialAuthError]);

  const handlePasswordSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim() || submitting) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await signInWithEmailAndPassword(auth, BOOTSTRAPPED_ADMIN_EMAIL, password);
      setPassword('');
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found'
      ) {
        setErrorMsg('كلمة السر غير صحيحة. يرجى المحاولة مرة أخرى.');
      } else if (code === 'auth/too-many-requests') {
        setErrorMsg('تم إيقاف المحاولات مؤقتاً لكثرة المحاولات الخاطئة. انتظر قليلاً وحاول مرة أخرى.');
      } else if (code === 'auth/network-request-failed') {
        setErrorMsg('تعذر الاتصال بالإنترنت. تحقق من الشبكة وحاول مرة أخرى.');
      } else {
        setErrorMsg('تعذر تسجيل الدخول بكلمة السر. حاول مرة أخرى.');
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
                  <p>يرجى تسجيل الخروج ثم الدخول بكلمة سر الإدارة المعتمدة.</p>
                </div>
              </div>

              <button
                type="button"
                disabled={submitting}
                onClick={handleSignOutOnly}
                className="w-full py-3.5 px-4 rounded-xl bg-[#15803D] text-white text-sm font-bold hover:bg-[#166534] disabled:opacity-60 smooth-settle flex items-center justify-center gap-2 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>تسجيل الخروج والدخول بكلمة السر</span>
              </button>
            </div>
          ) : (
            <div className="space-y-5">
              {errorMsg && (
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 font-semibold leading-relaxed">
                  {errorMsg}
                </div>
              )}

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

              <p className="text-[11px] text-center text-[#7A8075] leading-relaxed">
                يبقى الجهاز مسجلاً للدخول تلقائياً حتى تضغط على زر «خروج».
              </p>
            </div>
          )}
        </div>
      </div>

      <div className="text-center text-xs text-[#848A7F]">
        فريستكانتو · بوابة الإدارة المحمية
      </div>
    </div>
  );
}
