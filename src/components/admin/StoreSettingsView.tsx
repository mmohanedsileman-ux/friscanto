import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  CheckCircle2,
  Clock,
  CloudDownload,
  Database,
  Download,
  FileJson,
  Loader2,
  MapPin,
  Phone,
  Save,
  Upload,
} from 'lucide-react';
import type {
  DailyClosing,
  Expense,
  MenuItem,
  MonthlyClosing,
  Order,
  StoreSettings,
} from '../../types';
import { fetchAdminBootstrap, loginAdmin } from '../../lib/api';
import { toFriendlyArabicError } from '../../lib/firebase';
import {
  buildFullBackupJson,
  migrateBackupToFirestore,
  updateFirestoreStoreSettings,
  type FullBackupPayload,
  type MigrationResult,
} from '../../lib/firestoreService';

interface StoreSettingsViewProps {
  settings: StoreSettings;
  allData: {
    menuItems: MenuItem[];
    orders: Order[];
    expenses: Expense[];
    dailyClosings: DailyClosing[];
    monthlyClosings: MonthlyClosing[];
    drawerOpeningCash: number;
    drawerOpenedAtIso?: string;
  };
}

function summarizePayload(payload: FullBackupPayload) {
  return {
    menuItems: Array.isArray(payload.menuItems) ? payload.menuItems.length : 0,
    orders: Array.isArray(payload.orders) ? payload.orders.length : 0,
    expenses: Array.isArray(payload.expenses) ? payload.expenses.length : 0,
    dailyClosings: Array.isArray(payload.dailyClosings) ? payload.dailyClosings.length : 0,
    monthlyClosings: Array.isArray(payload.monthlyClosings)
      ? payload.monthlyClosings.length
      : 0,
    hasSettings: Boolean(payload.storeSettings && typeof payload.storeSettings === 'object'),
    hasDrawer: typeof payload.drawerOpeningCash === 'number',
  };
}

export function StoreSettingsView({ settings, allData }: StoreSettingsViewProps) {
  const [storeName, setStoreName] = useState(settings.storeName);
  const [tagline, setTagline] = useState(settings.tagline);
  const [phone, setPhone] = useState(settings.phone);
  const [whatsapp, setWhatsapp] = useState(settings.whatsapp || '');
  const [address, setAddress] = useState(settings.address);
  const [workingHours, setWorkingHours] = useState(settings.workingHours);

  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Data Migration & Import Tool State
  const [legacyPassword, setLegacyPassword] = useState('');
  const [pullingLegacy, setPullingLegacy] = useState(false);
  const [jsonPasteText, setJsonPasteText] = useState('');
  const [stagedBackup, setStagedBackup] = useState<FullBackupPayload | null>(null);
  const [stagedSourceLabel, setStagedSourceLabel] = useState<string>('');
  const [migrating, setMigrating] = useState(false);
  const [migrationProgress, setMigrationProgress] = useState<string | null>(null);
  const [migrationResult, setMigrationResult] = useState<MigrationResult | null>(null);
  const [migrationError, setMigrationError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setStoreName(settings.storeName);
    setTagline(settings.tagline);
    setPhone(settings.phone);
    setWhatsapp(settings.whatsapp || '');
    setAddress(settings.address);
    setWorkingHours(settings.workingHours);
  }, [settings]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!storeName.trim() || saving) return;

    setSaving(true);
    setSavedMsg(null);
    setErrorMsg(null);

    try {
      await updateFirestoreStoreSettings({
        storeName: storeName.trim().slice(0, 80),
        tagline: tagline.trim().slice(0, 160),
        phone: phone.trim().slice(0, 32),
        whatsapp: whatsapp.trim().slice(0, 32),
        address: address.trim().slice(0, 200),
        workingHours: workingHours.trim().slice(0, 100),
        currency: settings.currency || 'ج.م',
      });
      setSavedMsg('تم حفظ بيانات المحل وتحديثها لحظياً في واجهة العملاء بنجاح.');
    } catch (error) {
      setErrorMsg(
        toFriendlyArabicError(error, 'تعذر حفظ بيانات المحل. يرجى المحاولة مجدداً.')
      );
    } finally {
      setSaving(false);
    }
  };

  // Export complete Firestore database as JSON backup
  const handleExportFullBackup = () => {
    const today = new Date().toISOString().slice(0, 10);
    const payload = buildFullBackupJson({
      ...allData,
      storeSettings: settings,
    });
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `firstcanto-full-backup-${today}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setSavedMsg('تم تحميل النسخة الاحتياطية الكاملة لجميع البيانات (JSON) بنجاح.');
  };

  // Method A: One-time pull from Legacy Upstash Redis / Express backend
  const handlePullFromLegacyUpstash = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!legacyPassword.trim() || pullingLegacy) return;

    setPullingLegacy(true);
    setMigrationError(null);
    setMigrationResult(null);

    try {
      const authRes = await loginAdmin(legacyPassword);
      const legacyData = await fetchAdminBootstrap(authRes.token);
      setStagedBackup({
        source: 'upstash-redis-legacy',
        menuItems: legacyData.menuItems,
        orders: legacyData.orders,
        expenses: legacyData.expenses,
        dailyClosings: legacyData.dailyClosings,
        monthlyClosings: legacyData.monthlyClosings,
        storeSettings: legacyData.storeSettings,
        drawerOpeningCash: legacyData.drawerOpeningCash,
        drawerOpenedAtIso: legacyData.drawerOpenedAtIso,
      });
      setStagedSourceLabel('قاعدة بيانات Upstash Redis السابقة');
      setLegacyPassword('');
    } catch (err) {
      setMigrationError(
        err instanceof Error
          ? err.message
          : 'تعذر قراءة البيانات من Upstash Redis. تأكد من كلمة السر السابقة أو استخدم رفع ملف JSON.'
      );
    } finally {
      setPullingLegacy(false);
    }
  };

  // Method B: Upload JSON Backup File
  const handleJsonFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setMigrationError(null);
    setMigrationResult(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as FullBackupPayload;
      if (!parsed || typeof parsed !== 'object') {
        throw new Error('ملف JSON غير صالح.');
      }
      setStagedBackup(parsed);
      setStagedSourceLabel(`ملف: ${file.name}`);
    } catch {
      setMigrationError('تعذر قراءة ملف JSON. تأكد من اختيار ملف نسخة احتياطية صالح.');
    }
  };

  // Method C: Parse Pasted JSON Backup
  const handleParsePastedJson = () => {
    setMigrationError(null);
    setMigrationResult(null);
    const trimmed = jsonPasteText.trim();
    if (!trimmed) {
      setMigrationError('الصق محتوى النسخة الاحتياطية JSON أولاً.');
      return;
    }
    try {
      const parsed = JSON.parse(trimmed) as FullBackupPayload;
      if (!parsed || typeof parsed !== 'object') {
        throw new Error('JSON غير صالح');
      }
      setStagedBackup(parsed);
      setStagedSourceLabel('نص JSON ملصوق يدوياً');
    } catch {
      setMigrationError('تنسيق JSON الملصوق غير صحيح. تأكد من نسخ النص بالكامل.');
    }
  };

  // Execute idempotent Firestore import
  const handleRunMigration = async () => {
    if (!stagedBackup || migrating) return;
    setMigrating(true);
    setMigrationError(null);
    setMigrationResult(null);
    setMigrationProgress('بدء الترحيل إلى Cloud Firestore...');

    try {
      const res = await migrateBackupToFirestore(stagedBackup, (msg) => {
        setMigrationProgress(msg);
      });
      setMigrationResult(res);
      setStagedBackup(null);
      setJsonPasteText('');
      setMigrationProgress(null);
    } catch (err) {
      setMigrationError(
        toFriendlyArabicError(
          err,
          'تعذر إتمام نقل البيانات إلى Firestore. تأكد من الاتصال والصلاحيات.'
        )
      );
      setMigrationProgress(null);
    } finally {
      setMigrating(false);
    }
  };

  const stagedSummary = stagedBackup ? summarizePayload(stagedBackup) : null;

  return (
    <div className="space-y-8">
      <div className="pb-5 border-b border-[#E5E3DC]">
        <h2 className="font-display text-xl font-bold text-[#171916]">
          بيانات المحل والترحيل السحابي
        </h2>
        <p className="text-xs text-[#676D62] mt-1">
          عدّل بيانات التواصل لتظهر فوراً للعملاء، أو قم بنقل واستعادة بياناتك الاحتياطية إلى
          Cloud Firestore دون تكرار أو فقدان.
        </p>
      </div>

      {savedMsg && (
        <div className="flex items-center gap-2 px-4 py-3 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-900 font-medium">
          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>{savedMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-900 font-medium">
          {errorMsg}
        </div>
      )}

      {/* Store Settings Form + Live Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-7 bg-white border border-[#E5E3DC] rounded-2xl p-6 space-y-5"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="store-name-input"
                className="block text-xs font-bold text-[#171916] mb-1.5"
              >
                اسم المحل *
              </label>
              <input
                id="store-name-input"
                type="text"
                required
                maxLength={80}
                value={storeName}
                onChange={(e) => setStoreName(e.target.value)}
                placeholder="فريستكانتو"
                className="w-full px-3.5 py-2.5 text-sm bg-[#FAFAF8] border border-[#DEDCD3] rounded-xl focus:outline-none focus:border-[#15803D]"
              />
            </div>

            <div>
              <label
                htmlFor="store-phone-input"
                className="block text-xs font-bold text-[#171916] mb-1.5"
              >
                رقم الهاتف
              </label>
              <input
                id="store-phone-input"
                type="tel"
                maxLength={32}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="0100 000 0000"
                dir="ltr"
                className="w-full px-3.5 py-2.5 text-sm font-mono-num bg-[#FAFAF8] border border-[#DEDCD3] rounded-xl focus:outline-none focus:border-[#15803D]"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="store-whatsapp-input"
              className="block text-xs font-bold text-[#171916] mb-1.5"
            >
              رقم واتساب للطلبات (اختياري — إذا تُرك فارغاً يُستخدم رقم الهاتف)
            </label>
            <input
              id="store-whatsapp-input"
              type="tel"
              maxLength={32}
              value={whatsapp}
              onChange={(e) => setWhatsapp(e.target.value)}
              placeholder="0100 000 0000"
              dir="ltr"
              className="w-full px-3.5 py-2.5 text-sm font-mono-num bg-[#FAFAF8] border border-[#DEDCD3] rounded-xl focus:outline-none focus:border-[#15803D]"
            />
          </div>

          <div>
            <label
              htmlFor="store-address-input"
              className="block text-xs font-bold text-[#171916] mb-1.5"
            >
              العنوان التفصيلي
            </label>
            <input
              id="store-address-input"
              type="text"
              maxLength={200}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="مثال: شارع الجمهورية - بجوار ..."
              className="w-full px-3.5 py-2.5 text-sm bg-[#FAFAF8] border border-[#DEDCD3] rounded-xl focus:outline-none focus:border-[#15803D]"
            />
          </div>

          <div>
            <label
              htmlFor="store-hours-input"
              className="block text-xs font-bold text-[#171916] mb-1.5"
            >
              مواعيد العمل
            </label>
            <input
              id="store-hours-input"
              type="text"
              maxLength={100}
              value={workingHours}
              onChange={(e) => setWorkingHours(e.target.value)}
              placeholder="يومياً من 10 صباحاً حتى 2 بعد منتصف الليل"
              className="w-full px-3.5 py-2.5 text-sm bg-[#FAFAF8] border border-[#DEDCD3] rounded-xl focus:outline-none focus:border-[#15803D]"
            />
          </div>

          <div>
            <label
              htmlFor="store-tagline-input"
              className="block text-xs font-bold text-[#171916] mb-1.5"
            >
              الوصف التعريفي (اختياري)
            </label>
            <input
              id="store-tagline-input"
              type="text"
              maxLength={160}
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
              placeholder="طازة · فريش · منعش"
              className="w-full px-3.5 py-2.5 text-sm bg-[#FAFAF8] border border-[#DEDCD3] rounded-xl focus:outline-none focus:border-[#15803D]"
            />
          </div>

          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[#15803D] text-white text-sm font-bold hover:bg-[#166534] disabled:opacity-60 smooth-settle cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'جاري الحفظ...' : 'حفظ بيانات المحل'}</span>
            </button>
          </div>
        </form>

        {/* Live Preview of Customer Contact Card */}
        <div className="lg:col-span-5 space-y-3">
          <p className="text-xs font-bold text-[#52584D] px-1">
            معاينة مباشرة كما ستظهر للعملاء
          </p>
          <div className="bg-white border border-[#E7E5DE] rounded-2xl divide-y divide-[#EFECE4]">
            <div className="p-5 flex items-start gap-3.5">
              <Clock className="w-5 h-5 text-[#15803D] shrink-0 mt-0.5" />
              <div>
                <p className="font-display text-sm font-bold text-[#171916]">مواعيد العمل</p>
                <p className="text-xs sm:text-sm text-[#5C6158] mt-1">
                  {workingHours || 'لم يتم تحديد مواعيد العمل بعد'}
                </p>
              </div>
            </div>
            <div className="p-5 flex items-start gap-3.5">
              <MapPin className="w-5 h-5 text-[#15803D] shrink-0 mt-0.5" />
              <div>
                <p className="font-display text-sm font-bold text-[#171916]">العنوان</p>
                <p className="text-xs sm:text-sm text-[#5C6158] mt-1">
                  {address || 'لم يتم إضافة العنوان بعد'}
                </p>
              </div>
            </div>
            <div className="p-5 flex items-start gap-3.5">
              <Phone className="w-5 h-5 text-[#15803D] shrink-0 mt-0.5" />
              <div>
                <p className="font-display text-sm font-bold text-[#171916]">
                  للاستفسار والتواصل
                </p>
                <p className="text-xs sm:text-sm text-[#5C6158] font-mono-num mt-1" dir="ltr">
                  {phone || '—'}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Data Migration & Backup Tool (Upstash Redis / JSON -> Cloud Firestore) */}
      <div className="bg-white border border-[#E5E3DC] rounded-2xl p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#EFECE4]">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#F3F8F4] border border-[#CBE2D1] text-[#15803D] flex items-center justify-center shrink-0">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-display text-base font-bold text-[#171916]">
                أداة نقل واستعادة البيانات إلى Cloud Firestore
              </h3>
              <p className="text-xs text-[#676D62] mt-0.5 leading-relaxed">
                انقل جميع الأصناف والأوردرات والمصروفات وتقفيلات الدرج من Upstash Redis أو من
                ملف نسخة احتياطية JSON بنفس المعرّفات والتواريخ دون تكرار أو فقدان.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleExportFullBackup}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-[#DEDCD3] bg-[#FAFAF8] text-xs font-bold text-[#171916] hover:bg-[#F3F2EC] cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4 text-[#15803D]" />
            <span>تصدير نسخة احتياطية كاملة (JSON)</span>
          </button>
        </div>

        {/* Current Firestore Counts */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-center">
          <div className="p-3 rounded-xl bg-[#F7F6F1] border border-[#EAE8DF]">
            <p className="text-[11px] text-[#676D62]">الأصناف</p>
            <p className="font-mono-num text-lg font-extrabold text-[#14532D] mt-0.5">
              {allData.menuItems.length}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-[#F7F6F1] border border-[#EAE8DF]">
            <p className="text-[11px] text-[#676D62]">الأوردرات</p>
            <p className="font-mono-num text-lg font-extrabold text-[#14532D] mt-0.5">
              {allData.orders.length}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-[#F7F6F1] border border-[#EAE8DF]">
            <p className="text-[11px] text-[#676D62]">المصروفات</p>
            <p className="font-mono-num text-lg font-extrabold text-[#14532D] mt-0.5">
              {allData.expenses.length}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-[#F7F6F1] border border-[#EAE8DF]">
            <p className="text-[11px] text-[#676D62]">تقفيلات الدرج</p>
            <p className="font-mono-num text-lg font-extrabold text-[#14532D] mt-0.5">
              {allData.dailyClosings.length}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-[#F7F6F1] border border-[#EAE8DF] col-span-2 sm:col-span-1">
            <p className="text-[11px] text-[#676D62]">التقفيلات الشهرية</p>
            <p className="font-mono-num text-lg font-extrabold text-[#14532D] mt-0.5">
              {allData.monthlyClosings.length}
            </p>
          </div>
        </div>

        {migrationError && (
          <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 font-semibold">
            {migrationError}
          </div>
        )}

        {migrationResult && (
          <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-950 space-y-2">
            <div className="flex items-center gap-2 font-bold text-sm text-emerald-900">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>اكتمل نقل البيانات إلى Cloud Firestore بنجاح</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono-num pt-1">
              <span>
                الأصناف: +{migrationResult.menuAdded} (تخطي {migrationResult.menuSkipped})
              </span>
              <span>
                الأوردرات: +{migrationResult.ordersAdded} (تخطي {migrationResult.ordersSkipped})
              </span>
              <span>
                المصروفات: +{migrationResult.expensesAdded} (تخطي{' '}
                {migrationResult.expensesSkipped})
              </span>
              <span>
                تقفيلات الدرج: +{migrationResult.dailyClosingsAdded} (تخطي{' '}
                {migrationResult.dailyClosingsSkipped})
              </span>
              <span>
                التقفيل الشهري: +{migrationResult.monthlyClosingsAdded} (تخطي{' '}
                {migrationResult.monthlyClosingsSkipped})
              </span>
            </div>
          </div>
        )}

        {/* Option 1 & Option 2 Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Option 1: One-Time Read From Upstash Redis */}
          <form
            onSubmit={handlePullFromLegacyUpstash}
            className="p-4 rounded-xl bg-[#FAFAF8] border border-[#E5E3DC] space-y-3"
          >
            <div className="flex items-center gap-2">
              <CloudDownload className="w-4 h-4 text-[#15803D]" />
              <h4 className="font-display text-sm font-bold text-[#171916]">
                1) سحب لمرة واحدة من Upstash Redis السابق
              </h4>
            </div>
            <p className="text-xs text-[#676D62] leading-relaxed">
              إذا كانت بياناتك القديمة ما زالت موجودة على Upstash Redis، أدخل كلمة سر الإدارة
              القديمة لقراءتها ومعاينتها قبل حفظها في Firestore.
            </p>
            <div className="flex gap-2">
              <input
                type="password"
                value={legacyPassword}
                onChange={(e) => setLegacyPassword(e.target.value)}
                placeholder="كلمة سر الإدارة السابقة"
                dir="ltr"
                className="flex-1 px-3 py-2 text-xs bg-white border border-[#DEDCD3] rounded-xl focus:outline-none focus:border-[#15803D]"
              />
              <button
                type="submit"
                disabled={pullingLegacy || !legacyPassword.trim()}
                className="px-4 py-2 rounded-xl bg-[#171916] text-white text-xs font-bold hover:bg-[#14532D] disabled:opacity-50 whitespace-nowrap cursor-pointer inline-flex items-center gap-1.5"
              >
                {pullingLegacy ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>جاري السحب...</span>
                  </>
                ) : (
                  <span>سحب البيانات</span>
                )}
              </button>
            </div>
          </form>

          {/* Option 2: Upload / Paste JSON Backup */}
          <div className="p-4 rounded-xl bg-[#FAFAF8] border border-[#E5E3DC] space-y-3">
            <div className="flex items-center gap-2">
              <FileJson className="w-4 h-4 text-[#15803D]" />
              <h4 className="font-display text-sm font-bold text-[#171916]">
                2) استيراد من ملف أو نص JSON احتياطي
              </h4>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#15803D] text-[#14532D] text-xs font-bold hover:bg-emerald-50 cursor-pointer">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json,.json"
                  onChange={handleJsonFileSelected}
                  className="sr-only"
                />
                <Upload className="w-3.5 h-3.5" />
                <span>اختيار ملف JSON</span>
              </label>
              <span className="text-[11px] text-[#676D62]">أو الصق محتوى JSON بالأسفل:</span>
            </div>
            <div className="flex gap-2">
              <textarea
                rows={2}
                value={jsonPasteText}
                onChange={(e) => setJsonPasteText(e.target.value)}
                placeholder='{"menuItems": [...], "orders": [...]}'
                dir="ltr"
                className="flex-1 px-3 py-2 text-xs font-mono-num bg-white border border-[#DEDCD3] rounded-xl focus:outline-none focus:border-[#15803D]"
              />
              <button
                type="button"
                onClick={handleParsePastedJson}
                className="px-3.5 py-2 rounded-xl border border-[#DEDCD3] bg-white text-xs font-bold text-[#171916] hover:bg-[#F3F2EC] whitespace-nowrap cursor-pointer self-end"
              >
                معاينة JSON
              </button>
            </div>
          </div>
        </div>

        {/* Staged Preview & Confirm Migration Button */}
        {stagedSummary && (
          <div className="p-4 rounded-xl bg-[#F3F8F4] border border-[#CBE2D1] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-display text-sm font-bold text-[#14532D]">
                  جاهز للنقل إلى Cloud Firestore ({stagedSourceLabel})
                </p>
                <p className="text-xs text-[#3C5A46] mt-0.5">
                  سيتم حفظ السجلات الجديدة بنفس المعرّفات والتواريخ وتخطي أي سجل موجود مسبقاً
                  تلقائياً.
                </p>
              </div>
              <button
                type="button"
                disabled={migrating}
                onClick={() => setStagedBackup(null)}
                className="text-xs font-semibold text-[#52584D] hover:text-red-700 cursor-pointer"
              >
                إلغاء
              </button>
            </div>

            <div className="flex flex-wrap gap-3 text-xs font-mono-num text-[#171916]">
              <span>الأصناف: {stagedSummary.menuItems}</span>
              <span>·</span>
              <span>الأوردرات: {stagedSummary.orders}</span>
              <span>·</span>
              <span>المصروفات: {stagedSummary.expenses}</span>
              <span>·</span>
              <span>تقفيلات الدرج: {stagedSummary.dailyClosings}</span>
              <span>·</span>
              <span>التقفيل الشهري: {stagedSummary.monthlyClosings}</span>
            </div>

            {migrationProgress && (
              <p className="text-xs font-semibold text-[#14532D] flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>{migrationProgress}</span>
              </p>
            )}

            <button
              type="button"
              disabled={migrating}
              onClick={handleRunMigration}
              className="w-full sm:w-auto px-6 py-3 rounded-xl bg-[#15803D] text-white text-xs sm:text-sm font-bold hover:bg-[#166534] disabled:opacity-60 inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              {migrating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>جاري الترحيل إلى Firestore...</span>
                </>
              ) : (
                <>
                  <Database className="w-4 h-4" />
                  <span>تأكيد نقل البيانات الآن إلى Cloud Firestore</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
