/**
 * Sahife Merkezi Uluslararasılaştırma (i18n) ve Yerel Biçimlendirme Altyapısı.
 * Varsayılan 5 arayüz dili: Türkçe (tr), İngilizce (en), Arapça (ar), Farsça (fa), Urduca (ur).
 * Yeni diller çalışma zamanında `registerUiLocale()` ile çekirdek kod değiştirilmeden eklenebilir.
 */

export type BuiltinUiLocale = 'tr' | 'en' | 'ar' | 'fa' | 'ur';
export type UiLocale = BuiltinUiLocale | (string & {});
export type UiDirection = 'ltr' | 'rtl';

export interface UiLocaleMeta {
  code: UiLocale;
  nativeName: string;
  englishName: string;
  dir: UiDirection;
  bcp47: string;
  fontClass?: string;
}

export const APP_VERSION = '2.4.0';
export const APP_BUILD_CHANNEL = 'stable';
export const UI_LOCALE_STORAGE_KEY = 'sahife_ui_locale';
export const ONBOARDING_STORAGE_KEY = 'sahife_onboarding_done_v1';
export const DEFAULT_UI_LOCALE: BuiltinUiLocale = 'tr';

export interface TranslationDictionary {
  'app.name': string;
  'app.tagline': string;
  'a11y.skipToMain': string;
  'a11y.close': string;
  'nav.home': string;
  'nav.library': string;
  'nav.editor': string;
  'nav.export': string;
  'nav.scan': string;
  'nav.settings': string;
  'action.newScan': string;
  'action.allBooks': string;
  'action.importMedia': string;
  'action.readAll': string;
  'action.allPagesRead': string;
  'action.stop': string;
  'action.retryErrors': string;
  'action.translateTo': string;
  'action.hide': string;
  'action.resume': string;
  'action.dismiss': string;
  'action.cancel': string;
  'action.confirm': string;
  'action.next': string;
  'action.back': string;
  'action.start': string;
  'action.skip': string;
  'action.openBackup': string;
  'action.replayOnboarding': string;
  'action.copyDiagnostics': string;
  'action.checkUpdates': string;
  'status.loadingLibrary': string;
  'status.saving': string;
  'status.savedOnDevice': string;
  'status.pagesCount': string;
  'status.doneCount': string;
  'status.errorCount': string;
  'status.offline': string;
  'status.online': string;
  'ocr.resumeBanner': string;
  'settings.title': string;
  'settings.subtitle': string;
  'settings.tab.general': string;
  'settings.tab.help': string;
  'settings.tab.privacy': string;
  'settings.tab.version': string;
  'settings.languageLabel': string;
  'settings.languageDesc': string;
  'settings.directionBadge': string;
  'settings.formatPreview': string;
  'settings.sampleDateLabel': string;
  'settings.sampleNumberLabel': string;
  'settings.defaultOcrMode': string;
  'settings.ocrStandard': string;
  'settings.ocrManuscript': string;
  'settings.localFirstTitle': string;
  'settings.localFirstDesc': string;
  'settings.onboardingTitle': string;
  'settings.onboardingDesc': string;
  'help.quickGuideTitle': string;
  'help.step1': string;
  'help.step2': string;
  'help.step3': string;
  'help.step4': string;
  'help.shortcutsTitle': string;
  'help.shortcutEsc': string;
  'help.shortcutTab': string;
  'help.shortcutEnter': string;
  'help.troubleshootingTitle': string;
  'help.troubleshootingBody': string;
  'help.diagnosticsCopied': string;
  'privacy.title': string;
  'privacy.localOnly': string;
  'privacy.ocrProcessing': string;
  'privacy.backups': string;
  'privacy.noTracking': string;
  'privacy.exportCta': string;
  'version.title': string;
  'version.current': string;
  'version.channel': string;
  'version.network': string;
  'version.upToDate': string;
  'version.offlineNote': string;
  'version.highlightsTitle': string;
  'version.highlight1': string;
  'version.highlight2': string;
  'version.highlight3': string;
  'onboarding.title': string;
  'onboarding.step1Title': string;
  'onboarding.step1Body': string;
  'onboarding.step2Title': string;
  'onboarding.step2Body': string;
  'onboarding.step3Title': string;
  'onboarding.step3Body': string;
  'error.addPageFirst': string;
  'error.addPageForExport': string;
  'error.storageUnavailable': string;
  'error.generic': string;
}

export type TranslationKey = keyof TranslationDictionary;

const TR_DICT: TranslationDictionary = {
  'app.name': 'Sahife',
  'app.tagline': 'Dijital Belge ve Kitap Tarama Platformu',
  'a11y.skipToMain': 'Ana içeriğe geç',
  'a11y.close': 'Kapat',
  'nav.home': 'Panel',
  'nav.library': 'Kitaplık',
  'nav.editor': 'Düzenle',
  'nav.export': 'Dışa Aktar',
  'nav.scan': 'Tara',
  'nav.settings': 'Ayarlar',
  'action.newScan': 'Yeni Tarama',
  'action.allBooks': 'Tüm Kitaplar ({{count}})',
  'action.importMedia': 'Fotoğraf / PDF Ekle',
  'action.readAll': 'Tümünü Oku ({{count}})',
  'action.allPagesRead': 'Tüm Sayfalar Okundu',
  'action.stop': 'Durdur ({{done}}/{{total}})',
  'action.retryErrors': 'Hatalıları Dene ({{count}})',
  'action.translateTo': '{{lang}} Çevir',
  'action.hide': 'Gizle',
  'action.resume': 'Devam Et',
  'action.dismiss': 'Kapat',
  'action.cancel': 'Vazgeç',
  'action.confirm': 'Onayla',
  'action.next': 'İleri',
  'action.back': 'Geri',
  'action.start': 'Başla',
  'action.skip': 'Atla',
  'action.openBackup': 'Yedekleme ve Dışa Aktarma',
  'action.replayOnboarding': 'İlk Kullanım Rehberini Göster',
  'action.copyDiagnostics': 'Teknik Özeti Kopyala',
  'action.checkUpdates': 'Sürümü Kontrol Et',
  'status.loadingLibrary': 'Kitaplık yükleniyor...',
  'status.saving': 'Kaydediliyor...',
  'status.savedOnDevice': 'Cihazda kaydedildi',
  'status.pagesCount': '{{count}} sayfa',
  'status.doneCount': '{{count}} okundu',
  'status.errorCount': '{{count}} hatalı',
  'status.offline': 'Çevrimdışı (yerel mod aktif)',
  'status.online': 'Çevrimiçi',
  'ocr.resumeBanner': 'Yarıda kalan OCR kuyruğu: {{count}} sayfa bekliyor.',
  'settings.title': 'Ayarlar, Yardım ve Gizlilik',
  'settings.subtitle': 'Dil, erişilebilirlik, yerel veri güvenliği ve sürüm bilgileri',
  'settings.tab.general': 'Ayarlar',
  'settings.tab.help': 'Yardım',
  'settings.tab.privacy': 'Gizlilik',
  'settings.tab.version': 'Sürüm',
  'settings.languageLabel': 'Arayüz Dili',
  'settings.languageDesc': 'Arayüz yönü (LTR/RTL), tarih ve sayı biçimleri otomatik uyarlanır.',
  'settings.directionBadge': 'Yön: {{dir}}',
  'settings.formatPreview': 'Yerel Biçim Önizlemesi',
  'settings.sampleDateLabel': 'Tarih',
  'settings.sampleNumberLabel': 'Sayı',
  'settings.defaultOcrMode': 'Varsayılan Okuma Modu',
  'settings.ocrStandard': 'Standart Matbu',
  'settings.ocrManuscript': 'El Yazması & Haşiye',
  'settings.localFirstTitle': 'Çevrimdışı Öncelikli Çalışma',
  'settings.localFirstDesc': 'Kitaplarınız, görselleriniz ve düzenlemeleriniz cihazınızda yerel olarak saklanır. İnternet olmadan da tarama, düzenleme ve yedekleme yapabilirsiniz.',
  'settings.onboardingTitle': 'Başlangıç Rehberi',
  'settings.onboardingDesc': 'Hızlı başlangıç adımlarını dilediğiniz zaman yeniden görüntüleyin.',
  'help.quickGuideTitle': 'Hızlı Kullanım Adımları',
  'help.step1': '1. Yeni Tarama ile kamera açın veya Fotoğraf/PDF Ekle ile belge yükleyin.',
  'help.step2': '2. Tümünü Oku ile OCR işlemini başlatın; metinler sağ/sol yönü korunarak ayrıştırılır.',
  'help.step3': '3. Düzenle ekranında orijinal sayfa yanında metni ve harekeleri güvenle düzenleyin.',
  'help.step4': '4. Dışa Aktar ile PDF/DOCX/EPUB oluşturun; Tüm Kitaplar ekranından SHA-256 tam yedek alın.',
  'help.shortcutsTitle': 'Klavye ve Erişilebilirlik',
  'help.shortcutEsc': 'Esc — Açık pencere veya diyaloğu kapatır',
  'help.shortcutTab': 'Tab / Shift+Tab — Kontroller arasında odak taşır',
  'help.shortcutEnter': 'Enter / Boşluk — Odaklı düğmeyi etkinleştirir',
  'help.troubleshootingTitle': 'Sorun Giderme',
  'help.troubleshootingBody': 'Android cihazda kamera açılmazsa uygulama ayarlarından kamera iznini kontrol edin. Büyük PDF yüklemelerinde cihaz depolama alanının yeterli olduğundan emin olun.',
  'help.diagnosticsCopied': 'Sürüm ve durum özeti panoya kopyalandı.',
  'privacy.title': 'Gizlilik ve Veri Sahipliği',
  'privacy.localOnly': 'Tüm kitaplar, sayfa görselleri ve OCR düzenlemeleri cihazınızdaki yerel veritabanında (IndexedDB) saklanır. Uygulama buluta bağımlı değildir.',
  'privacy.ocrProcessing': 'Görseller yalnızca OCR veya çeviri düğmesine bastığınızda işlenmek üzere gönderilir; başka bir amaçla saklanmaz.',
  'privacy.backups': 'Yedek dosyalarınız SHA-256 bütünlük özetiyle korunur ve API anahtarları veya gizli bilgiler yedeklere eklenmez.',
  'privacy.noTracking': 'Reklam, üçüncü taraf takip kodu veya davranış profilleme kullanılmaz.',
  'privacy.exportCta': 'Verilerimi Dışa Aktar / Yedekle',
  'version.title': 'Sürüm ve Güncelleme Yönetimi',
  'version.current': 'Etkin Sürüm',
  'version.channel': 'Yayın Kanalı',
  'version.network': 'Bağlantı Durumu',
  'version.upToDate': 'Sahife güncel (v{{version}}). Yerel verileriniz korunuyor.',
  'version.offlineNote': 'Çevrimdışı moddasınız. Tüm yerel kitaplık, düzenleme ve yedekleme özellikleri kullanılabilir.',
  'version.highlightsTitle': 'Bu Sürümdeki Geliştirmeler',
  'version.highlight1': '5 dilli merkezi arayüz (TR, EN, AR, FA, UR) ve canlı RTL/LTR düzen desteği.',
  'version.highlight2': 'SHA-256 bütünlük doğrulamalı tam yedekleme, silme onayı ve atomik veritabanı işlemleri.',
  'version.highlight3': '100/500/1000 sayfa sanal liste, düşük RAM optimizasyonu ve gömülü Unicode PDF motoru.',
  'onboarding.title': 'Sahife’ye Hoş Geldiniz',
  'onboarding.step1Title': 'Hızlı Tarayın veya İçe Aktarın',
  'onboarding.step1Body': 'Telefon kamerası, fotoğraf galerisi veya PDF dosyalarından dakikalar içinde çok sayfalı kitap oluşturun.',
  'onboarding.step2Title': 'Hassas OCR ve RTL/LTR Düzenleme',
  'onboarding.step2Body': 'Türkçe, harekeli Arapça, Farsça, Urduca ve diğer dillerde orijinal görseli koruyarak metin okuyun ve düzenleyin.',
  'onboarding.step3Title': 'Çevrimdışı Güvenli Yedekleme ve PDF',
  'onboarding.step3Body': 'Verileriniz cihazınızda kalır; istediğiniz an gömülü fontlu PDF üretebilir ve SHA-256 doğrulamalı tam yedek alabilirsiniz.',
  'error.addPageFirst': 'Önce bir sayfa tarayın veya içe aktarın.',
  'error.addPageForExport': 'Dışa aktarmak için önce en az bir sayfa ekleyin.',
  'error.storageUnavailable': 'Bu cihazda yerel depolama kullanılamıyor.',
  'error.generic': 'İşlem tamamlanamadı. Lütfen tekrar deneyin.',
};

const EN_DICT: TranslationDictionary = {
  'app.name': 'Sahife',
  'app.tagline': 'Digital Document & Book Scanning Platform',
  'a11y.skipToMain': 'Skip to main content',
  'a11y.close': 'Close',
  'nav.home': 'Dashboard',
  'nav.library': 'Library',
  'nav.editor': 'Edit',
  'nav.export': 'Export',
  'nav.scan': 'Scan',
  'nav.settings': 'Settings',
  'action.newScan': 'New Scan',
  'action.allBooks': 'All Books ({{count}})',
  'action.importMedia': 'Add Photo / PDF',
  'action.readAll': 'Read All ({{count}})',
  'action.allPagesRead': 'All Pages Read',
  'action.stop': 'Stop ({{done}}/{{total}})',
  'action.retryErrors': 'Retry Failed ({{count}})',
  'action.translateTo': 'Translate to {{lang}}',
  'action.hide': 'Hide',
  'action.resume': 'Resume',
  'action.dismiss': 'Dismiss',
  'action.cancel': 'Cancel',
  'action.confirm': 'Confirm',
  'action.next': 'Next',
  'action.back': 'Back',
  'action.start': 'Get Started',
  'action.skip': 'Skip',
  'action.openBackup': 'Backup & Export',
  'action.replayOnboarding': 'Replay Quick Start Guide',
  'action.copyDiagnostics': 'Copy Diagnostic Summary',
  'action.checkUpdates': 'Check Version Status',
  'status.loadingLibrary': 'Loading library...',
  'status.saving': 'Saving...',
  'status.savedOnDevice': 'Saved on device',
  'status.pagesCount': '{{count}} pages',
  'status.doneCount': '{{count}} read',
  'status.errorCount': '{{count}} failed',
  'status.offline': 'Offline (local mode active)',
  'status.online': 'Online',
  'ocr.resumeBanner': 'Unfinished OCR queue: {{count}} pages remaining.',
  'settings.title': 'Settings, Help & Privacy',
  'settings.subtitle': 'Language, accessibility, local data protection, and version info',
  'settings.tab.general': 'Settings',
  'settings.tab.help': 'Help',
  'settings.tab.privacy': 'Privacy',
  'settings.tab.version': 'Version',
  'settings.languageLabel': 'Interface Language',
  'settings.languageDesc': 'Text direction (LTR/RTL), date, and number formats adapt automatically.',
  'settings.directionBadge': 'Direction: {{dir}}',
  'settings.formatPreview': 'Locale Format Preview',
  'settings.sampleDateLabel': 'Date',
  'settings.sampleNumberLabel': 'Number',
  'settings.defaultOcrMode': 'Default Reading Mode',
  'settings.ocrStandard': 'Standard Print',
  'settings.ocrManuscript': 'Manuscript & Gloss',
  'settings.localFirstTitle': 'Offline-First Operation',
  'settings.localFirstDesc': 'Your books, images, and edits remain locally on your device. Scanning, editing, and backups work without an internet connection.',
  'settings.onboardingTitle': 'Quick Start Guide',
  'settings.onboardingDesc': 'Revisit the core workflow steps whenever you need them.',
  'help.quickGuideTitle': 'Quick Start Steps',
  'help.step1': '1. Tap New Scan for camera capture or Add Photo/PDF to import existing documents.',
  'help.step2': '2. Run Read All to extract structured text while preserving RTL/LTR direction.',
  'help.step3': '3. Use Edit to inspect the original page beside the OCR text and diacritics.',
  'help.step4': '4. Export as PDF/DOCX/EPUB and create SHA-256 verified backups in All Books.',
  'help.shortcutsTitle': 'Keyboard & Accessibility',
  'help.shortcutEsc': 'Esc — Closes the active modal or dialog',
  'help.shortcutTab': 'Tab / Shift+Tab — Moves focus across controls',
  'help.shortcutEnter': 'Enter / Space — Activates the focused control',
  'help.troubleshootingTitle': 'Troubleshooting',
  'help.troubleshootingBody': 'If the camera does not open on Android, check camera permission in app settings. Ensure sufficient free storage when importing large PDF files.',
  'help.diagnosticsCopied': 'Version and status summary copied to clipboard.',
  'privacy.title': 'Privacy & Data Ownership',
  'privacy.localOnly': 'All books, images, and OCR edits stay inside your device database (IndexedDB). The app never requires a cloud account.',
  'privacy.ocrProcessing': 'Images are transmitted only when you explicitly start OCR or translation, and are never retained for other purposes.',
  'privacy.backups': 'Backup files are protected with SHA-256 integrity hashes and never include API keys or secrets.',
  'privacy.noTracking': 'No advertising, third-party trackers, or behavioral profiling are used.',
  'privacy.exportCta': 'Export / Back Up My Data',
  'version.title': 'Version & Updates',
  'version.current': 'Active Version',
  'version.channel': 'Release Channel',
  'version.network': 'Connection Status',
  'version.upToDate': 'Sahife is up to date (v{{version}}). Your local data is preserved.',
  'version.offlineNote': 'You are offline. All local library, editing, and backup features remain available.',
  'version.highlightsTitle': 'Highlights in This Release',
  'version.highlight1': '5-language centralized UI (TR, EN, AR, FA, UR) with live RTL/LTR mirroring.',
  'version.highlight2': 'SHA-256 verified full backup, delete confirmations, and atomic database operations.',
  'version.highlight3': 'Virtualized 100/500/1000-page lists, low-RAM optimization, and embedded Unicode PDF export.',
  'onboarding.title': 'Welcome to Sahife',
  'onboarding.step1Title': 'Scan or Import Quickly',
  'onboarding.step1Body': 'Build multi-page books from your camera, photo gallery, or PDF documents in minutes.',
  'onboarding.step2Title': 'Faithful OCR & RTL/LTR Editing',
  'onboarding.step2Body': 'Read and edit Turkish, vocalized Arabic, Persian, Urdu, and more beside the original scan.',
  'onboarding.step3Title': 'Offline Backups & Searchable PDF',
  'onboarding.step3Body': 'Keep everything on your device, export Unicode PDFs, and back up safely with SHA-256 verification.',
  'error.addPageFirst': 'Scan or import a page first.',
  'error.addPageForExport': 'Add at least one page before exporting.',
  'error.storageUnavailable': 'Local storage is unavailable on this device.',
  'error.generic': 'Action could not be completed. Please try again.',
};

const AR_DICT: TranslationDictionary = {
  'app.name': 'صحيفة',
  'app.tagline': 'منصة رقمية لمسح الوثائق والكتب',
  'a11y.skipToMain': 'الانتقال إلى المحتوى الرئيسي',
  'a11y.close': 'إغلاق',
  'nav.home': 'الرئيسية',
  'nav.library': 'المكتبة',
  'nav.editor': 'تحرير',
  'nav.export': 'تصدير',
  'nav.scan': 'مسح',
  'nav.settings': 'الإعدادات',
  'action.newScan': 'مسح جديد',
  'action.allBooks': 'كل الكتب ({{count}})',
  'action.importMedia': 'إضافة صورة / PDF',
  'action.readAll': 'قراءة الكل ({{count}})',
  'action.allPagesRead': 'تمت قراءة جميع الصفحات',
  'action.stop': 'إيقاف ({{done}}/{{total}})',
  'action.retryErrors': 'إعادة المحاولة ({{count}})',
  'action.translateTo': 'ترجمة إلى {{lang}}',
  'action.hide': 'إخفاء',
  'action.resume': 'متابعة',
  'action.dismiss': 'إغلاق',
  'action.cancel': 'إلغاء',
  'action.confirm': 'تأكيد',
  'action.next': 'التالي',
  'action.back': 'السابق',
  'action.start': 'ابدأ',
  'action.skip': 'تخطي',
  'action.openBackup': 'النسخ الاحتياطي والتصدير',
  'action.replayOnboarding': 'عرض دليل البدء السريع',
  'action.copyDiagnostics': 'نسخ ملخص الحالة',
  'action.checkUpdates': 'التحقق من الإصدار',
  'status.loadingLibrary': 'جارٍ تحميل المكتبة...',
  'status.saving': 'جارٍ الحفظ...',
  'status.savedOnDevice': 'تم الحفظ على الجهاز',
  'status.pagesCount': '{{count}} صفحة',
  'status.doneCount': '{{count}} مقروءة',
  'status.errorCount': '{{count}} أخطاء',
  'status.offline': 'غير متصل (الوضع المحلي نشط)',
  'status.online': 'متصل',
  'ocr.resumeBanner': 'قائمة OCR غير مكتملة: {{count}} صفحة متبقية.',
  'settings.title': 'الإعدادات والمساعدة والخصوصية',
  'settings.subtitle': 'اللغة وإمكانية الوصول وأمان البيانات المحلية ومعلومات الإصدار',
  'settings.tab.general': 'الإعدادات',
  'settings.tab.help': 'المساعدة',
  'settings.tab.privacy': 'الخصوصية',
  'settings.tab.version': 'الإصدار',
  'settings.languageLabel': 'لغة الواجهة',
  'settings.languageDesc': 'يتكيف اتجاه الواجهة وتنسيق التاريخ والأرقام تلقائياً.',
  'settings.directionBadge': 'الاتجاه: {{dir}}',
  'settings.formatPreview': 'معاينة التنسيق المحلي',
  'settings.sampleDateLabel': 'التاريخ',
  'settings.sampleNumberLabel': 'الرقم',
  'settings.defaultOcrMode': 'وضع القراءة الافتراضي',
  'settings.ocrStandard': 'مطبوع قياسي',
  'settings.ocrManuscript': 'مخطوطات وحواشٍ',
  'settings.localFirstTitle': 'عمل محلي دون إنترنت',
  'settings.localFirstDesc': 'تبقى كتبك وصورك وتعديلاتك محفوظة محلياً على جهازك دون اعتماد إلزامي على السحابة.',
  'settings.onboardingTitle': 'دليل البدء السريع',
  'settings.onboardingDesc': 'يمكنك إعادة عرض خطوات الاستخدام في أي وقت.',
  'help.quickGuideTitle': 'خطوات الاستخدام السريع',
  'help.step1': '1. اضغط على مسح جديد أو أضف صوراً وملفات PDF.',
  'help.step2': '2. شغّل قراءة الكل لاستخراج النص مع الحفاظ على التشكيل والاتجاه.',
  'help.step3': '3. راجع الصفحة الأصلية بجانب النص في شاشة التحرير.',
  'help.step4': '4. صدّر بصيغة PDF أو DOCX أو EPUB وأنشئ نسخة احتياطية موثقة بـ SHA-256.',
  'help.shortcutsTitle': 'لوحة المفاتيح وإمكانية الوصول',
  'help.shortcutEsc': 'Esc — إغلاق النافذة الحالية',
  'help.shortcutTab': 'Tab / Shift+Tab — التنقل بين العناصر',
  'help.shortcutEnter': 'Enter / Space — تفعيل العنصر المحدد',
  'help.troubleshootingTitle': 'استكشاف الأخطاء',
  'help.troubleshootingBody': 'إذا لم تفتح الكاميرا على أندرويد فتحقق من صلاحية الكاميرا. تأكد من توفر مساحة تخزين كافية عند استيراد ملفات PDF كبيرة.',
  'help.diagnosticsCopied': 'تم نسخ ملخص الإصدار والحالة.',
  'privacy.title': 'الخصوصية وملكية البيانات',
  'privacy.localOnly': 'جميع الكتب والصور وتعديلات OCR مخزنة محلياً في قاعدة بيانات جهازك (IndexedDB).',
  'privacy.ocrProcessing': 'تُرسل الصور فقط عند بدء OCR أو الترجمة يدوياً ولا تُستخدم لأي غرض آخر.',
  'privacy.backups': 'ملفات النسخ الاحتياطي محمية ببصمة SHA-256 ولا تحتوي على مفاتيح API.',
  'privacy.noTracking': 'لا توجد إعلانات أو أدوات تتبع خارجية.',
  'privacy.exportCta': 'تصدير / نسخ بياناتي احتياطياً',
  'version.title': 'الإصدار والتحديثات',
  'version.current': 'الإصدار الحالي',
  'version.channel': 'قناة الإصدار',
  'version.network': 'حالة الاتصال',
  'version.upToDate': 'التطبيق محدث (v{{version}}). بياناتك المحلية محفوظة.',
  'version.offlineNote': 'أنت غير متصل. جميع ميزات المكتبة والتحرير والنسخ الاحتياطي المحلية متاحة.',
  'version.highlightsTitle': 'أبرز مزايا هذا الإصدار',
  'version.highlight1': 'واجهة مركزية بـ 5 لغات (TR، EN، AR، FA، UR) مع دعم RTL/LTR.',
  'version.highlight2': 'نسخ احتياطي كامل موثق بـ SHA-256 وتأكيد الحذف وعمليات ذرية آمنة.',
  'version.highlight3': 'قوائم افتراضية لكتب 100/500/1000 صفحة وتحسين الذاكرة وتصدير PDF موثوق.',
  'onboarding.title': 'مرحباً بك في صحيفة',
  'onboarding.step1Title': 'امسح أو استورد بسرعة',
  'onboarding.step1Body': 'أنشئ كتباً متعددة الصفحات من الكاميرا أو الصور أو ملفات PDF بسهولة.',
  'onboarding.step2Title': 'قراءة دقيقة وتحرير RTL/LTR',
  'onboarding.step2Body': 'حافظ على التشكيل العربي والأحرف التركية والفارسية والأردية بجانب الصورة الأصلية.',
  'onboarding.step3Title': 'نسخ احتياطي آمن وتصدير PDF',
  'onboarding.step3Body': 'بياناتك تبقى على جهازك مع تصدير PDF بخطوط مضمّنة ونسخ احتياطي موثق.',
  'error.addPageFirst': 'امسح أو استورد صفحة أولاً.',
  'error.addPageForExport': 'أضف صفحة واحدة على الأقل قبل التصدير.',
  'error.storageUnavailable': 'التخزين المحلي غير متاح على هذا الجهاز.',
  'error.generic': 'تعذر إتمام العملية. يرجى المحاولة مرة أخرى.',
};

const FA_DICT: TranslationDictionary = {
  'app.name': 'صحیفه',
  'app.tagline': 'پلتفرم دیجیتال اسکن اسناد و کتاب',
  'a11y.skipToMain': 'رفتن به محتوای اصلی',
  'a11y.close': 'بستن',
  'nav.home': 'پیشخوان',
  'nav.library': 'کتابخانه',
  'nav.editor': 'ویرایش',
  'nav.export': 'خروجی',
  'nav.scan': 'اسکن',
  'nav.settings': 'تنظیمات',
  'action.newScan': 'اسکن جدید',
  'action.allBooks': 'همه کتاب‌ها ({{count}})',
  'action.importMedia': 'افزودن عکس / PDF',
  'action.readAll': 'خواندن همه ({{count}})',
  'action.allPagesRead': 'همه صفحات خوانده شدند',
  'action.stop': 'توقف ({{done}}/{{total}})',
  'action.retryErrors': 'تلاش مجدد ({{count}})',
  'action.translateTo': 'ترجمه به {{lang}}',
  'action.hide': 'پنهان',
  'action.resume': 'ادامه',
  'action.dismiss': 'بستن',
  'action.cancel': 'انصراف',
  'action.confirm': 'تأیید',
  'action.next': 'بعدی',
  'action.back': 'قبلی',
  'action.start': 'شروع',
  'action.skip': 'رد شدن',
  'action.openBackup': 'پشتیبان‌گیری و خروجی',
  'action.replayOnboarding': 'نمایش راهنمای شروع سریع',
  'action.copyDiagnostics': 'کپی خلاصه وضعیت',
  'action.checkUpdates': 'بررسی نسخه',
  'status.loadingLibrary': 'در حال بارگذاری کتابخانه...',
  'status.saving': 'در حال ذخیره...',
  'status.savedOnDevice': 'در دستگاه ذخیره شد',
  'status.pagesCount': '{{count}} صفحه',
  'status.doneCount': '{{count}} خوانده‌شده',
  'status.errorCount': '{{count}} خطا',
  'status.offline': 'آفلاین (حالت محلی فعال)',
  'status.online': 'آنلاین',
  'ocr.resumeBanner': 'صف OCR ناتمام: {{count}} صفحه باقی مانده است.',
  'settings.title': 'تنظیمات، راهنما و حریم خصوصی',
  'settings.subtitle': 'زبان، دسترس‌پذیری، امنیت داده‌های محلی و اطلاعات نسخه',
  'settings.tab.general': 'تنظیمات',
  'settings.tab.help': 'راهنما',
  'settings.tab.privacy': 'حریم خصوصی',
  'settings.tab.version': 'نسخه',
  'settings.languageLabel': 'زبان رابط کاربری',
  'settings.languageDesc': 'جهت نوشتار (RTL/LTR)، قالب تاریخ و اعداد به‌صورت خودکار تنظیم می‌شود.',
  'settings.directionBadge': 'جهت: {{dir}}',
  'settings.formatPreview': 'پیش‌نمایش قالب محلی',
  'settings.sampleDateLabel': 'تاریخ',
  'settings.sampleNumberLabel': 'عدد',
  'settings.defaultOcrMode': 'حالت پیش‌فرض خواندن',
  'settings.ocrStandard': 'چاپی استاندارد',
  'settings.ocrManuscript': 'دست‌نویس و حاشیه',
  'settings.localFirstTitle': 'کارکرد آفلاین‌محور',
  'settings.localFirstDesc': 'کتاب‌ها، تصاویر و ویرایش‌های شما به‌صورت محلی در دستگاه ذخیره می‌شوند و نیازی به فضای ابری ندارند.',
  'settings.onboardingTitle': 'راهنمای شروع سریع',
  'settings.onboardingDesc': 'هر زمان خواستید مراحل کار را دوباره مرور کنید.',
  'help.quickGuideTitle': 'مراحل استفاده سریع',
  'help.step1': '1. با اسکن جدید یا افزودن عکس/PDF اسناد خود را وارد کنید.',
  'help.step2': '2. با خواندن همه متن را با حفظ جهت و اعراب استخراج کنید.',
  'help.step3': '3. در بخش ویرایش متن را کنار تصویر اصلی بررسی و اصلاح کنید.',
  'help.step4': '4. خروجی PDF/DOCX/EPUB بگیرید و نسخه پشتیبان SHA-256 ذخیره کنید.',
  'help.shortcutsTitle': 'صفحه‌کلید و دسترس‌پذیری',
  'help.shortcutEsc': 'Esc — بستن پنجره فعال',
  'help.shortcutTab': 'Tab / Shift+Tab — جابه‌جایی تمرکز',
  'help.shortcutEnter': 'Enter / Space — اجرای دکمه انتخاب‌شده',
  'help.troubleshootingTitle': 'عیب‌یابی',
  'help.troubleshootingBody': 'اگر دوربین در اندروید باز نمی‌شود مجوز دوربین را بررسی کنید. برای PDFهای حجیم فضای کافی روی دستگاه داشته باشید.',
  'help.diagnosticsCopied': 'خلاصه نسخه و وضعیت کپی شد.',
  'privacy.title': 'حریم خصوصی و مالکیت داده',
  'privacy.localOnly': 'تمام کتاب‌ها، تصاویر و ویرایش‌ها در پایگاه‌داده محلی دستگاه (IndexedDB) می‌مانند.',
  'privacy.ocrProcessing': 'تصاویر فقط هنگام کلیک روی OCR یا ترجمه ارسال می‌شوند و برای هدف دیگری نگهداری نمی‌شوند.',
  'privacy.backups': 'فایل‌های پشتیبان با هش SHA-256 محافظت می‌شوند و شامل کلید API نیستند.',
  'privacy.noTracking': 'هیچ تبلیغات یا ردیاب شخص ثالثی استفاده نمی‌شود.',
  'privacy.exportCta': 'خروجی و پشتیبان‌گیری داده‌ها',
  'version.title': 'نسخه و به‌روزرسانی',
  'version.current': 'نسخه فعال',
  'version.channel': 'کانال انتشار',
  'version.network': 'وضعیت اتصال',
  'version.upToDate': 'صحیفه به‌روز است (v{{version}}). داده‌های محلی شما محفوظ است.',
  'version.offlineNote': 'شما آفلاین هستید. تمام امکانات محلی کتابخانه و پشتیبان‌گیری فعال است.',
  'version.highlightsTitle': 'ویژگی‌های این نسخه',
  'version.highlight1': 'رابط کاربری ۵ زبانه (TR، EN، AR، FA، UR) با پشتیبانی کامل RTL/LTR.',
  'version.highlight2': 'پشتیبان‌گیری کامل SHA-256، تأیید حذف و تراکنش‌های اتمی.',
  'version.highlight3': 'فهرست مجازی برای کتاب‌های ۱۰۰۰ صفحه‌ای و موتور PDF با فونت Unicode.',
  'onboarding.title': 'به صحیفه خوش آمدید',
  'onboarding.step1Title': 'سریع اسکن یا وارد کنید',
  'onboarding.step1Body': 'از دوربین، گالری یا فایل‌های PDF کتاب چندصفحه‌ای بسازید.',
  'onboarding.step2Title': 'OCR دقیق و ویرایش دوجهته',
  'onboarding.step2Body': 'متون فارسی، عربی با اعراب، ترکی و اردو را کنار تصویر اصلی ویرایش کنید.',
  'onboarding.step3Title': 'پشتیبان‌گیری آفلاین و خروجی PDF',
  'onboarding.step3Body': 'داده‌ها روی دستگاه می‌مانند؛ خروجی PDF و نسخه پشتیبان امن تهیه کنید.',
  'error.addPageFirst': 'ابتدا صفحه‌ای اسکن یا وارد کنید.',
  'error.addPageForExport': 'قبل از خروجی حداقل یک صفحه اضافه کنید.',
  'error.storageUnavailable': 'فضای ذخیره‌سازی محلی در دسترس نیست.',
  'error.generic': 'عملیات انجام نشد. دوباره تلاش کنید.',
};

const UR_DICT: TranslationDictionary = {
  'app.name': 'صحیفہ',
  'app.tagline': 'ڈیجیٹل دستاویز اور کتاب اسکیننگ پلیٹ فارم',
  'a11y.skipToMain': 'مرکزی مواد پر جائیں',
  'a11y.close': 'بند کریں',
  'nav.home': 'ڈیش بورڈ',
  'nav.library': 'کتب خانہ',
  'nav.editor': 'ترمیم',
  'nav.export': 'برآمد کریں',
  'nav.scan': 'اسکین',
  'nav.settings': 'ترتیبات',
  'action.newScan': 'نیا اسکین',
  'action.allBooks': 'تمام کتابیں ({{count}})',
  'action.importMedia': 'تصویر / PDF شامل کریں',
  'action.readAll': 'سب پڑھیں ({{count}})',
  'action.allPagesRead': 'تمام صفحات پڑھے گئے',
  'action.stop': 'روکیں ({{done}}/{{total}})',
  'action.retryErrors': 'دوبارہ کوشش ({{count}})',
  'action.translateTo': '{{lang}} میں ترجمہ',
  'action.hide': 'چھپائیں',
  'action.resume': 'جاری رکھیں',
  'action.dismiss': 'بند کریں',
  'action.cancel': 'منسوخ',
  'action.confirm': 'تصدیق کریں',
  'action.next': 'اگلا',
  'action.back': 'پچھلا',
  'action.start': 'شروع کریں',
  'action.skip': 'چھوڑیں',
  'action.openBackup': 'بیک اپ اور برآمدگی',
  'action.replayOnboarding': 'ابتدائی رہنمائی دوبارہ دیکھیں',
  'action.copyDiagnostics': 'حالت کا خلاصہ کاپی کریں',
  'action.checkUpdates': 'ورژن چیک کریں',
  'status.loadingLibrary': 'کتب خانہ لوڈ ہو رہا ہے...',
  'status.saving': 'محفوظ ہو رہا ہے...',
  'status.savedOnDevice': 'ڈیوائس پر محفوظ ہوگیا',
  'status.pagesCount': '{{count}} صفحات',
  'status.doneCount': '{{count}} مکمل',
  'status.errorCount': '{{count}} غلطیاں',
  'status.offline': 'آف لائن (مقامی موڈ فعال)',
  'status.online': 'آن لائن',
  'ocr.resumeBanner': 'نامکمل OCR قطار: {{count}} صفحات باقی ہیں۔',
  'settings.title': 'ترتیبات، مدد اور رازداری',
  'settings.subtitle': 'زبان، رسائی، مقامی ڈیٹا کا تحفظ اور ورژن کی معلومات',
  'settings.tab.general': 'ترتیبات',
  'settings.tab.help': 'مدد',
  'settings.tab.privacy': 'رازداری',
  'settings.tab.version': 'ورژن',
  'settings.languageLabel': 'انٹرفیس کی زبان',
  'settings.languageDesc': 'متن کی سمت (RTL/LTR)، تاریخ اور اعداد خودکار طور پر ڈھل جاتے ہیں۔',
  'settings.directionBadge': 'سمت: {{dir}}',
  'settings.formatPreview': 'مقامی فارمیٹ کا پیش نظارہ',
  'settings.sampleDateLabel': 'تاریخ',
  'settings.sampleNumberLabel': 'نمبر',
  'settings.defaultOcrMode': 'طے شدہ پڑھنے کا موڈ',
  'settings.ocrStandard': 'معیاری مطبوعہ',
  'settings.ocrManuscript': 'مخطوطات اور حاشیے',
  'settings.localFirstTitle': 'آف لائن ترجیحی نظام',
  'settings.localFirstDesc': 'آپ کی کتابیں، تصاویر اور ترامیم آپ کے آلے پر محفوظ رہتی ہیں اور کلاؤڈ پر انحصار ضروری نہیں۔',
  'settings.onboardingTitle': 'ابتدائی رہنمائی',
  'settings.onboardingDesc': 'جب چاہیں استعمال کے بنیادی مراحل دوبارہ دیکھیں۔',
  'help.quickGuideTitle': 'فوری استعمال کے مراحل',
  'help.step1': '1. نیا اسکین یا تصویر/PDF شامل کریں سے دستاویزات شامل کریں۔',
  'help.step2': '2. سب پڑھیں سے اعراب اور سمت محفوظ رکھتے ہوئے OCR چلائیں۔',
  'help.step3': '3. ترمیم اسکرین پر اصل صفحے کے ساتھ متن درست کریں۔',
  'help.step4': '4. PDF/DOCX/EPUB برآمد کریں اور SHA-256 تصدیق شدہ بیک اپ محفوظ کریں۔',
  'help.shortcutsTitle': 'کی بورڈ اور رسائی',
  'help.shortcutEsc': 'Esc — کھلی ہوئی ونڈو بند کرتا ہے',
  'help.shortcutTab': 'Tab / Shift+Tab — کنٹرولز میں فوکس منتقل کرتا ہے',
  'help.shortcutEnter': 'Enter / Space — منتخب بٹن چلاتا ہے',
  'help.troubleshootingTitle': 'مسائل کا حل',
  'help.troubleshootingBody': 'اگر اینڈرائیڈ پر کیمرہ نہ کھلے تو ایپ کی اجازتیں چیک کریں۔ بڑی PDF فائلوں کے لیے کافی اسٹوریج رکھیں۔',
  'help.diagnosticsCopied': 'ورژن اور حالت کا خلاصہ کاپی ہوگیا۔',
  'privacy.title': 'رازداری اور ڈیٹا کی ملکیت',
  'privacy.localOnly': 'تمام کتابیں، تصاویر اور ترامیم آپ کے آلے کے مقامی ڈیٹا بیس (IndexedDB) میں محفوظ رہتی ہیں۔',
  'privacy.ocrProcessing': 'تصاویر صرف OCR یا ترجمہ شروع کرنے پر بھیجی جاتی ہیں اور کسی اور مقصد کے لیے نہیں رکھی جاتیں۔',
  'privacy.backups': 'بیک اپ فائلیں SHA-256 سے محفوظ ہیں اور ان میں API کلیدیں شامل نہیں ہوتیں۔',
  'privacy.noTracking': 'کوئی اشتہارات یا فریق ثالث ٹریکنگ استعمال نہیں ہوتی۔',
  'privacy.exportCta': 'میرا ڈیٹا برآمد / بیک اپ کریں',
  'version.title': 'ورژن اور اپ ڈیٹس',
  'version.current': 'موجودہ ورژن',
  'version.channel': 'ریلیز چینل',
  'version.network': 'کنکشن کی حالت',
  'version.upToDate': 'صحیفہ اپ ڈیٹ ہے (v{{version}})۔ آپ کا مقامی ڈیٹا محفوظ ہے۔',
  'version.offlineNote': 'آپ آف لائن ہیں۔ تمام مقامی کتب خانہ، ترمیم اور بیک اپ خصوصیات دستیاب ہیں۔',
  'version.highlightsTitle': 'اس ورژن کی نمایاں خصوصیات',
  'version.highlight1': '۵ زبانوں کا مرکزی انٹرفیس (TR، EN، AR، FA، UR) اور مکمل RTL/LTR سپورٹ۔',
  'version.highlight2': 'SHA-256 تصدیق شدہ مکمل بیک اپ، حذف کی تصدیق اور محفوظ ڈیٹا بیس ٹرانزیکشنز۔',
  'version.highlight3': '۱۰۰۰ صفحات کی ورچوئل لسٹ، کم RAM اصلاح اور Unicode PDF انجن۔',
  'onboarding.title': 'صحیفہ میں خوش آمدید',
  'onboarding.step1Title': 'تیزی سے اسکین یا شامل کریں',
  'onboarding.step1Body': 'کیمرے، گیلری یا PDF فائلوں سے چند منٹ میں کتاب تیار کریں۔',
  'onboarding.step2Title': 'درست OCR اور دو سمتی ترمیم',
  'onboarding.step2Body': 'اردو، اعراب والی عربی، فارسی اور ترکی متن کو اصل صفحے کے ساتھ درست کریں۔',
  'onboarding.step3Title': 'آف لائن بیک اپ اور PDF برآمدگی',
  'onboarding.step3Body': 'اپنا ڈیٹا ڈیوائس پر محفوظ رکھیں اور Unicode PDF یا محفوظ بیک اپ بنائیں۔',
  'error.addPageFirst': 'پہلے کوئی صفحہ اسکین یا شامل کریں۔',
  'error.addPageForExport': 'برآمد کرنے سے پہلے کم از کم ایک صفحہ شامل کریں۔',
  'error.storageUnavailable': 'اس آلے پر مقامی اسٹوریج دستیاب نہیں ہے۔',
  'error.generic': 'عمل مکمل نہیں ہو سکا۔ دوبارہ کوشش کریں۔',
};

const localeRegistry = new Map<UiLocale, UiLocaleMeta>([
  ['tr', { code: 'tr', nativeName: 'Türkçe', englishName: 'Turkish', dir: 'ltr', bcp47: 'tr-TR' }],
  ['en', { code: 'en', nativeName: 'English', englishName: 'English', dir: 'ltr', bcp47: 'en-US' }],
  ['ar', { code: 'ar', nativeName: 'العربية', englishName: 'Arabic', dir: 'rtl', bcp47: 'ar-SA', fontClass: 'font-arabic' }],
  ['fa', { code: 'fa', nativeName: 'فارسی', englishName: 'Persian', dir: 'rtl', bcp47: 'fa-IR', fontClass: 'font-arabic' }],
  ['ur', { code: 'ur', nativeName: 'اردو', englishName: 'Urdu', dir: 'rtl', bcp47: 'ur-PK', fontClass: 'font-arabic' }],
]);

const dictionaryRegistry = new Map<UiLocale, Partial<TranslationDictionary>>([
  ['tr', TR_DICT],
  ['en', EN_DICT],
  ['ar', AR_DICT],
  ['fa', FA_DICT],
  ['ur', UR_DICT],
]);

/**
 * Çekirdek koda dokunmadan yeni bir arayüz dili kaydetmeyi sağlar.
 * Eksik anahtarlar otomatik olarak Türkçe (`tr`) yedek sözlüğe düşer.
 */
export function registerUiLocale(
  meta: UiLocaleMeta,
  messages: Partial<TranslationDictionary>,
): void {
  const code = meta.code.trim().toLowerCase();
  if (!code) return;
  localeRegistry.set(code, { ...meta, code });
  dictionaryRegistry.set(code, { ...messages });
}

export function listUiLocales(): UiLocaleMeta[] {
  return Array.from(localeRegistry.values());
}

export function getUiLocaleMeta(locale: UiLocale): UiLocaleMeta {
  return localeRegistry.get(locale) ?? localeRegistry.get(DEFAULT_UI_LOCALE)!;
}

export function getUiDirection(locale: UiLocale): UiDirection {
  return getUiLocaleMeta(locale).dir;
}

export function isRegisteredUiLocale(value: unknown): value is UiLocale {
  return typeof value === 'string' && localeRegistry.has(value.trim().toLowerCase());
}

export function detectPreferredUiLocale(preferred?: string | null): UiLocale {
  const candidate = (preferred ?? '').trim().toLowerCase();
  if (!candidate) return DEFAULT_UI_LOCALE;
  if (localeRegistry.has(candidate)) return candidate;
  const base = candidate.split(/[-_]/)[0];
  if (base && localeRegistry.has(base)) return base;
  return DEFAULT_UI_LOCALE;
}

export function loadSavedUiLocale(): UiLocale {
  try {
    const saved = localStorage.getItem(UI_LOCALE_STORAGE_KEY);
    if (saved && isRegisteredUiLocale(saved)) return saved.trim().toLowerCase();
    if (typeof navigator !== 'undefined' && navigator.language) {
      return detectPreferredUiLocale(navigator.language);
    }
  } catch {
    // Gizli sekme veya kota kısıtı durumunda varsayılan dil kullanılır
  }
  return DEFAULT_UI_LOCALE;
}

export function saveUiLocale(locale: UiLocale): void {
  try {
    localStorage.setItem(UI_LOCALE_STORAGE_KEY, locale);
  } catch {
    // Sessizce atla
  }
}

export function hasCompletedOnboarding(): boolean {
  try {
    return localStorage.getItem(ONBOARDING_STORAGE_KEY) === '1';
  } catch {
    return true;
  }
}

export function setOnboardingCompleted(done = true): void {
  try {
    if (done) localStorage.setItem(ONBOARDING_STORAGE_KEY, '1');
    else localStorage.removeItem(ONBOARDING_STORAGE_KEY);
  } catch {
    // Sessizce atla
  }
}

export function translateText(
  locale: UiLocale,
  key: TranslationKey,
  params?: Record<string, string | number>,
): string {
  const dict = dictionaryRegistry.get(locale);
  const template = dict?.[key] ?? TR_DICT[key] ?? key;
  if (!params) return template;
  return template.replace(/\{\{(\w+)\}\}/g, (_match, token: string) =>
    token in params ? String(params[token]) : `{{${token}}}`,
  );
}

export function formatLocalizedDate(
  value: number | Date | string,
  locale: UiLocale,
  options: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'short', day: 'numeric' },
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const bcp47 = getUiLocaleMeta(locale).bcp47;
  try {
    return new Intl.DateTimeFormat(bcp47, options).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function formatLocalizedNumber(
  value: number,
  locale: UiLocale,
  options?: Intl.NumberFormatOptions,
): string {
  if (!Number.isFinite(value)) return '0';
  const bcp47 = getUiLocaleMeta(locale).bcp47;
  try {
    return new Intl.NumberFormat(bcp47, options).format(value);
  } catch {
    return String(value);
  }
}

export function formatLocalizedBytes(bytes: number, locale: UiLocale): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${formatLocalizedNumber(bytes, locale)} B`;
  if (bytes < 1024 * 1024) {
    return `${formatLocalizedNumber(bytes / 1024, locale, { maximumFractionDigits: 1 })} KB`;
  }
  return `${formatLocalizedNumber(bytes / (1024 * 1024), locale, { maximumFractionDigits: 1 })} MB`;
}

export function getAllRequiredTranslationKeys(): TranslationKey[] {
  return Object.keys(TR_DICT) as TranslationKey[];
}

export function getLocaleCoverage(locale: UiLocale): {
  total: number;
  translated: number;
  missingKeys: TranslationKey[];
} {
  const keys = getAllRequiredTranslationKeys();
  const dict = dictionaryRegistry.get(locale);
  const missingKeys = keys.filter((k) => !dict?.[k] || dict[k]!.trim().length === 0);
  return {
    total: keys.length,
    translated: keys.length - missingKeys.length,
    missingKeys,
  };
}
