import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  sanitizeBlocks,
  validateOcrRequestBody,
  validateTranslateRequestBody,
} from '../server-model-guard.ts';
import { analyzeAlternatingExport, buildAlternatingPages } from '../src/lib/bilingualPages.ts';
import {
  buildFullBackupFromRecords,
  deserializeAndVerifyBlobAsset,
  validateFullBackup,
} from '../src/lib/backupEngine.ts';
import { resolveExportUnits } from '../src/lib/exporters.ts';
import {
  getLanguageDirection,
  normalizeTextForLanguage,
  SUPPORTED_LANGUAGE_CODES,
} from '../src/lib/languages.ts';
import {
  APP_VERSION,
  detectPreferredUiLocale,
  formatLocalizedDate,
  formatLocalizedNumber,
  getLocaleCoverage,
  getUiDirection,
  listUiLocales,
  registerUiLocale,
  translateText,
} from '../src/lib/i18n.ts';
import {
  buildExportPrecheckSummary,
  buildLibraryJson,
  deriveBookId,
  stripBookFileExtension,
} from '../src/lib/libraryExport.ts';
import {
  convertToAdabKitaplik,
  parseSahifeLibraryJson,
  SahifeSchemaError,
} from '../src/lib/adabKitaplikAdapter.ts';
import {
  classifyImportFile,
  convertAdabBookToBookPages,
  detectImportFileKindFromHeader,
  formatImportErrorMessage,
  resolveImportedProjectId,
  resolveImportFileKind,
} from '../src/lib/importUtils.ts';
import {
  CLASSIC_ILIMLER,
  createDraftQaCardForBlock,
  inspectOcrQualityRisk,
} from '../src/lib/medrese.ts';
import {
  abortableSleep,
  getAdaptiveConcurrency,
  getManuscriptCropConcurrency,
  parseRetryAfterMs,
} from '../src/lib/ocrQueue.ts';
import {
  analyzeBlockOcrQuality,
  analyzePageOcrQuality,
  compareOcrAgainstReference,
  detectMixedScriptLines,
} from '../src/lib/ocrQualityAnalyzer.ts';
import { analyzeGrayscaleBuffer } from '../src/lib/imagePreprocessMetrics.ts';
import {
  generateVectorUnicodePdfBytes,
  getImageQualityProfile,
  getMarginMm,
  getPdfPageDimensionsMm,
  parsePageRangeSelection,
  validatePdfExportInput,
  verifyPdfStructure,
} from '../src/lib/pdfEngine.ts';
import * as pdfjsLegacy from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  BlobUrlLruCache,
  clearOcrCheckpoint,
  computeVirtualWindow,
  getDevicePerformanceProfile,
  loadOcrCheckpoint,
  saveOcrCheckpoint,
  summarizePagesFast,
} from '../src/lib/perfUtils.ts';
import { rotateBookPageAllLayers } from '../src/lib/pageRotationSync.ts';
import { isAbortError, SahifeError, toSahifeError } from '../src/lib/errors.ts';
import {
  getActiveOcrProvider,
  getActivePdfProvider,
  registerOcrProvider,
  registerPdfProvider,
  resetProviderRegistries,
} from '../src/lib/providers.ts';
import {
  computeSnapshotChecksum,
  verifySnapshotIntegrity,
} from '../src/lib/storage.ts';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

// 1. Core contracts: OcrMode, BookPage, ocrImageBlob, rotateBookPageAllLayers, 35mb body limit
const typesSrc = read('src/types.ts');
assert.match(typesSrc, /export type OcrMode = 'standard' \| 'manuscript';/);
assert.match(typesSrc, /ocrImageBlob\?: Blob;/);
assert.equal(typeof rotateBookPageAllLayers, 'function');

const serverSrc = read('server.ts');
assert.match(serverSrc, /app\.post\('\/api\/ocr'/);
assert.match(serverSrc, /app\.post\('\/api\/translate'/);
assert.match(serverSrc, /JSON_BODY_LIMIT\s*=\s*process\.env\.JSON_BODY_LIMIT\s*\|\|\s*'35mb'/);
assert.match(serverSrc, /createRateLimiter\('ocr'/);
assert.match(serverSrc, /createRateLimiter\(\s*'translate'/);
assert.match(serverSrc, /withTimeout\(/);
console.log('PASS 1: Çekirdek kontratlar, rota bazlı hız sınırı, timeout ve 35MB sınır');

// 2. Server schema validators
assert.equal(validateOcrRequestBody({ imageBase64: 'data:image/jpeg;base64,abc' }).ok, false);
assert.equal(validateOcrRequestBody({ imageBase64: 'YWJj', ocrMode: 'invalid' }).ok, false);
assert.equal(validateOcrRequestBody({ imageBase64: 'YWJj', region: 'center' }).ok, false);
assert.equal(
  validateOcrRequestBody({
    imageBase64: 'YWJj',
    mimeType: 'image/jpeg',
    ocrMode: 'manuscript',
    region: 'right_margin',
  }).ok,
  true,
);
assert.equal(validateTranslateRequestBody({ blocks: [] }).ok, false);
assert.equal(
  validateTranslateRequestBody({
    blocks: [{ id: 'b1', type: 'hasiye', dir: 'rtl', text: 'حَاشِيَةٌ [?كلمة]' }],
  }).ok,
  true,
);
const sanitized = sanitizeBlocks([{ type: 'bad', location: 'bad', text: 'سَلَامٌ' }], 'left_margin');
assert.equal(sanitized[0].type, 'paragraph');
assert.equal(sanitized[0].location, 'left_margin');
assert.equal(sanitized[0].dir, 'rtl');
console.log('PASS 2: server-model-guard şema doğrulayıcıları');

// 3. Retry-After parser & AbortController-aware sleep
assert.equal(parseRetryAfterMs('3'), 3000);
assert.equal(parseRetryAfterMs('0'), 500);
assert.equal(parseRetryAfterMs('999'), 15000);
assert.equal(parseRetryAfterMs('invalid'), undefined);
const ac = new AbortController();
ac.abort();
await assert.rejects(() => abortableSleep(5000, ac.signal), { name: 'AbortError' });
console.log('PASS 3: Retry-After ve abortableSleep (AbortController)');

// 4. PDF abort/cleanup, Dewarp ocrImageBlob protection, BlobImage URL revocation (structural guards)
const pdfSrc = read('src/lib/pdfImport.ts');
assert.match(pdfSrc, /signal\?\.aborted/);
assert.match(pdfSrc, /pdf\.cleanup\(\)/);
assert.match(pdfSrc, /loadingTask\.destroy\(\)/);
assert.match(pdfSrc, /canvas\.width\s*=\s*0;\s*canvas\.height\s*=\s*0;/);

const dewarpPanelSrc = read('src/components/DewarpPanel.tsx');
assert.match(dewarpPanelSrc, /useState\(false\)/);
const appSrc = read('src/App.tsx');
assert.match(
  appSrc,
  /ocrImageBlob:\s*result\.applyToOcr\s*\?\s*processed\.imageBlob\s*:\s*\(target\.ocrImageBlob\s*\?\?\s*target\.imageBlob\)/,
);
const blobImgSrc = read('src/components/BlobImage.tsx');
assert.match(blobImgSrc, /URL\.revokeObjectURL\(objUrl\)/);
const dewarpStripSrc = read('src/lib/dewarpStrip.ts');
assert.match(dewarpStripSrc, /bitmap\.close\(\)/);
assert.match(dewarpStripSrc, /outCanvas\.width\s*=\s*0;\s*outCanvas\.height\s*=\s*0;/);
assert.match(pdfSrc, /renderTask\?\.cancel\(\)/);
assert.match(pdfSrc, /skipCollect/);
assert.match(blobImgSrc, /IntersectionObserver/);
assert.match(read('src/lib/storage.ts'), /openCursor\(/);
assert.match(read('src/App.tsx'), /getProjectSummaryFromDb/);
assert.match(read('src/components/SideBySideEditor.tsx'), /THUMB_WINDOW_RADIUS/);
assert.equal(getAdaptiveConcurrency('standard', 10, { deviceMemory: 2, hardwareConcurrency: 4, viewportWidth: 390 }), 1);
assert.equal(getAdaptiveConcurrency('standard', 10, { deviceMemory: 4, hardwareConcurrency: 6, viewportWidth: 1024 }), 2);
assert.equal(getAdaptiveConcurrency('standard', 10, { deviceMemory: 8, hardwareConcurrency: 8, viewportWidth: 1280 }), 4);
assert.equal(getAdaptiveConcurrency('manuscript', 10, { deviceMemory: 8, hardwareConcurrency: 8, viewportWidth: 1280 }), 1);
assert.equal(getManuscriptCropConcurrency(4, { deviceMemory: 2, viewportWidth: 390 }), 1);
assert.equal(getManuscriptCropConcurrency(4, { deviceMemory: 4, viewportWidth: 1024 }), 2);
assert.match(pdfSrc, /export function getAdaptivePdfRasterBudget/);
assert.match(pdfSrc, /maxDim:\s*1400,\s*maxScale:\s*1\.8,\s*minScale:\s*1\.2/);
assert.match(pdfSrc, /maxDim:\s*1800,\s*maxScale:\s*2\.4,\s*minScale:\s*1\.4/);
console.log('PASS 4: PDF iptal/temizlik, Dewarp ocrImageBlob koruması, adaptif mobil bütçe ve Blob/Bitmap/URL yaşam döngüsü');

// 5. AR -> TR alternating export & sahife-library-v1 integrity
const samplePages = [
  {
    id: 'p1',
    projectId: 'b1',
    order: 0,
    imageBlob: new Blob(['a']),
    thumbnailBlob: new Blob(['t']),
    width: 720,
    height: 1000,
    status: 'done',
    retries: 0,
    detectedLanguage: 'ar',
    blocks: [
      {
        id: 'h1',
        type: 'heading',
        location: 'main',
        dir: 'rtl',
        text: 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ',
        translation: "Rahmân ve Rahîm olan Allah'ın adıyla",
      },
      {
        id: 'p1b',
        type: 'paragraph',
        location: 'right_margin',
        dir: 'rtl',
        footnoteMarker: '1',
        text: 'نَصٌّ [?كلمة] وَ [okunamadı]',
      },
    ],
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'p2_empty',
    projectId: 'b1',
    order: 1,
    imageBlob: new Blob(['b']),
    thumbnailBlob: new Blob(['t']),
    width: 1200,
    height: 1600,
    status: 'done',
    retries: 0,
    blocks: [],
    createdAt: 1,
    updatedAt: 1,
  },
];

const analysis = analyzeAlternatingExport(samplePages);
assert.equal(analysis.missingBlocks, 1);
const specs = buildAlternatingPages(samplePages, {
  bookTitle: 'Örnek Kitap',
  includeFallbackForMissing: true,
  skipEmptyPages: true,
});
assert.equal(specs.length, 2); // empty page skipped
const units = resolveExportUnits(samplePages, 'alternating', 'alternating-ar-tr', 'Örnek Kitap');
assert.equal(units[0].pageDir, 'rtl');
assert.equal(units[0].items[0].text, 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ');
assert.equal(units[1].pageDir, 'ltr');
assert.equal(units[1].referenceLabel, "Asıl sayfa 1'in Türkçe tercümesi");
assert.equal(units[1].items[1].isMissingFallback, true);
assert.ok(units[1].items[1].text.includes('[?كلمة]'));
assert.ok(units[1].items[1].text.includes('[okunamadı]'));

const lib = buildLibraryJson('Örnek Kitap', samplePages);
assert.equal(lib.schema, 'sahife-library-v1');
assert.deepEqual(lib.pages[0].pageQuality, ['low_res']);
assert.equal(lib.pages[0].blocks[1].footnoteMarker, '1');
assert.equal(lib.pages[0].blocks[1].text, 'نَصٌّ [?كلمة] وَ [okunamadı]');
assert.equal(lib.pages[0].blocks[1].normalizedText, 'نص [?كلمه] و [okunamadı]');
const precheck = buildExportPrecheckSummary(samplePages);
assert.equal(precheck.totalPages, 2);
assert.equal(precheck.unreadableCount, 1);
assert.equal(precheck.uncertainCount, 1);
assert.equal(precheck.untranslatedBlocks, 1);
assert.deepEqual(precheck.pageQualityCounts, { low_res: 1, empty_or_unreadable: 1 });
assert.equal(precheck.flaggedPages, 2);
assert.equal(precheck.hasWarnings, true);
console.log('PASS 5: AR -> TR ardışık çıktı, referanslar, OCR işaretleri, ön kontrol özeti ve sahife-library-v1');

// 6. Capacitor / CI readiness & no secret files
const capCfg = JSON.parse(read('capacitor.config.json'));
assert.equal(capCfg.webDir, 'dist');
assert.equal(fs.existsSync(path.join(root, '.github/workflows/android-apk.yml')), true);
console.log('PASS 6: Capacitor yapılandırması ve Android APK CI iş akışı hazır');

// 7. 7-language catalog, allowlist, isolated normalization, OTA transcription, Kaynak -> Hedef export
assert.deepEqual([...SUPPORTED_LANGUAGE_CODES], ['ar', 'ota', 'fa', 'tr', 'en', 'de', 'bs']);
assert.equal(getLanguageDirection('ar'), 'rtl');
assert.equal(getLanguageDirection('ota'), 'rtl');
assert.equal(getLanguageDirection('fa'), 'rtl');
assert.equal(getLanguageDirection('tr'), 'ltr');
assert.equal(getLanguageDirection('en'), 'ltr');
assert.equal(getLanguageDirection('de'), 'ltr');
assert.equal(getLanguageDirection('bs'), 'ltr');

assert.equal(
  validateOcrRequestBody({ imageBase64: 'YWJj', mimeType: 'image/jpeg', sourceLang: 'fr' }).ok,
  false,
);
assert.equal(
  validateTranslateRequestBody({
    sourceLang: 'ar',
    targetLang: 'es',
    blocks: [{ id: 'b1', type: 'paragraph', dir: 'rtl', text: 'سَلَامٌ' }],
  }).ok,
  false,
);
const otaOcr = validateOcrRequestBody({
  imageBase64: 'YWJj',
  mimeType: 'image/jpeg',
  sourceLang: 'ota',
  targetLang: 'tr',
});
assert.equal(otaOcr.ok, true);
if (otaOcr.ok) {
  assert.equal(otaOcr.data.otaTranscription, true);
}
const otaTr = validateTranslateRequestBody({
  sourceLang: 'ota',
  targetLang: 'tr',
  blocks: [{ id: 'b1', type: 'paragraph', dir: 'rtl', text: 'مکتوب [?kelime]' }],
});
assert.equal(otaTr.ok, true);
if (otaTr.ok) {
  assert.equal(otaTr.otaTranscription, true);
}

// Isolated normalization & character preservation
assert.equal(normalizeTextForLanguage('كَلِمَةٌ [?كلمة] [okunamadı]', 'ar'), 'كلمه [?كلمه] [okunamadı]');
assert.equal(normalizeTextForLanguage('کتاب گچپژ ی و کلمهة [?کلمہ] [okunamadı]', 'fa'), 'کتاب گچپژ ی و کلمهة [?کلمہ] [okunamadı]');
assert.equal(normalizeTextForLanguage('Mektûb-ı âlî [?kelime] [okunamadı]', 'ota'), 'Mektûb-ı âlî [?kelime] [okunamadı]');
assert.equal(normalizeTextForLanguage('Größe, äöüß čćdžđšž ğşıİ', 'bs'), 'Größe, äöüß čćdžđšž ğşıİ');
assert.equal(normalizeTextForLanguage('Größe äöüß', 'de'), 'Größe äöüß');
assert.equal(normalizeTextForLanguage('Türkçe ğşıİöüç', 'tr'), 'Türkçe ğşıİöüç');

// Generalized Kaynak -> Hedef alternating export
const deToArUnits = resolveExportUnits(samplePages, 'alternating', 'alternating-ar-tr', 'Test', {
  sourceLang: 'de',
  targetLang: 'ar',
});
assert.equal(deToArUnits[0].pageDir, 'ltr');
assert.equal(deToArUnits[0].label, 'Sayfa 1 · Asıl (DE)');
assert.equal(deToArUnits[1].pageDir, 'rtl');
assert.equal(deToArUnits[1].label, 'Sayfa 1 · Çeviri (AR)');
const otaToTrUnits = resolveExportUnits(samplePages, 'alternating', 'alternating-ar-tr', 'Test', {
  sourceLang: 'ota',
  targetLang: 'tr',
});
assert.equal(otaToTrUnits[0].pageDir, 'rtl');
assert.equal(otaToTrUnits[0].label, 'Sayfa 1 · Asıl (OTA)');
assert.equal(otaToTrUnits[1].pageDir, 'ltr');
assert.equal(otaToTrUnits[1].referenceLabel, "Asıl sayfa 1'in Türkçe tercümesi");
console.log('PASS 7: 7 dilli katalog, izin listesi, OTA transkripsiyon, izole normalizasyon ve Kaynak -> Hedef dışa aktarma');

// 8. Classic Medrese study layer, quality lock, backwards-compatible sahife-library-v1 & Adab Kitaplik adapter
assert.equal(CLASSIC_ILIMLER.length, 12);
assert.equal(inspectOcrQualityRisk('بِسْمِ اللَّهِ [okunamadı]').hasRisk, true);
assert.equal(inspectOcrQualityRisk('بِسْمِ اللَّهِ [?كلمة]').hasRisk, true);
assert.equal(inspectOcrQualityRisk('بِسْمِ اللَّهِ الرَّحْمَٰنِ').hasRisk, false);

const lockedDraft = createDraftQaCardForBlock({
  id: 'blk_risk',
  text: 'نَصٌّ [?كلمة] وَ [okunamadı]',
  translation: 'Belirsiz metin',
});
assert.equal(lockedDraft.allowed, false);

const cleanDraft = createDraftQaCardForBlock({
  id: 'blk_clean',
  text: 'الْعِلْمُ نُورٌ',
  topluMana: 'İlim nurdur.',
  ilimEtiketi: 'akaid_kelam',
});
assert.equal(cleanDraft.allowed, true);

// Old sahife-library-v1 JSON without Medrese fields stays valid
const oldPayload = buildLibraryJson('Eski Kitap', samplePages);
const oldBook = parseSahifeLibraryJson(JSON.stringify(oldPayload));
assert.equal(oldBook.reviewDeck.length, 0);
assert.equal(oldBook.stats.qaCardCount, 0);

// New sahife-library-v1 JSON with all 5 Medrese fields roundtrips intact
const medresePages = [
  {
    ...samplePages[0],
    ilimEtiketi: 'nahiv',
    soruCevapKartlari: [
      { id: 'pqa1', soru: 'Sayfanın konusu?', cevap: 'Mübtedâ-haber', ilimEtiketi: 'nahiv' },
    ],
    blocks: [
      {
        ...samplePages[0].blocks[0],
        ilimEtiketi: 'nahiv',
        kirikMana: [{ id: 'km1', source: 'بِسْمِ', meaning: 'adıyla' }],
        terkipNotu: 'Car-mecrur müteallak.',
        topluMana: 'Allah adıyla başlarım.',
        soruCevapKartlari: [
          { id: 'bqa1', soru: 'Bâ harfi ne ifade eder?', cevap: 'İstiâne', ilimEtiketi: 'nahiv' },
        ],
      },
      {
        ...samplePages[0].blocks[1],
        soruCevapKartlari: [
          { id: 'bqa2', soru: 'Riskli blok sorusu', cevap: 'Kontrol edilmeli' },
        ],
      },
    ],
  },
];
const medresePayload = buildLibraryJson('Medrese Kitabı', medresePages, 'ar');
const medreseBook = convertToAdabKitaplik(medresePayload);
assert.equal(medreseBook.pages[0].ilimEtiketi, 'nahiv');
assert.equal(medreseBook.pages[0].blocks[0].kirikMana?.[0].meaning, 'adıyla');
assert.equal(medreseBook.pages[0].blocks[0].terkipNotu, 'Car-mecrur müteallak.');
assert.equal(medreseBook.pages[0].blocks[0].topluMana, 'Allah adıyla başlarım.');
assert.equal(medreseBook.reviewDeck.length, 3);
assert.equal(medreseBook.stats.qaCardCount, 3);
const flaggedCard = medreseBook.reviewDeck.find((c) => c.id === 'bqa2');
assert.equal(flaggedCard?.needsTextReview, true);
console.log('PASS 8: Medrese çalışma katmanı (12 ilim, kırık mâna, terkip, toplu mâna, kalite kilidi ve Âdâb Kitaplık aktarımı)');

// 9. File import classification, Turkish error messages, .sahife.json -> BookPage[] translation readiness, and App.tsx guards
assert.equal(classifyImportFile({ name: 'sayfa_01.JPG', type: '' }), 'image');
assert.equal(classifyImportFile({ name: 'tarama.webp', type: '' }), 'image');
assert.equal(classifyImportFile({ name: 'kitap.heic', type: '' }), 'image');
assert.equal(classifyImportFile({ name: 'resim', type: 'image/png' }), 'image');
assert.equal(classifyImportFile({ name: 'kitap.PDF', type: '' }), 'pdf');
assert.equal(classifyImportFile({ name: 'ders.sahife.json', type: '' }), 'json');
assert.equal(classifyImportFile({ name: 'paket.json', type: 'application/json' }), 'json');
assert.equal(classifyImportFile({ name: 'belge.docx', type: '' }), 'unsupported');
assert.equal(classifyImportFile({ name: 'notlar.txt', type: 'text/plain' }), 'unsupported');

assert.equal(
  formatImportErrorMessage(
    new SahifeSchemaError('pages[0]', 'Şema uyumsuzluğu.\nAyrıntı'),
    'bozuk.sahife.json',
  ),
  'bozuk.sahife.json: Şema hatası (pages[0]): Şema uyumsuzluğu. Ayrıntı',
);
assert.equal(
  formatImportErrorMessage({ name: 'PasswordException', message: 'No password given' }, 'kilitli.pdf'),
  'kilitli.pdf: Şifre korumalı PDF açılamıyor.',
);
assert.equal(
  formatImportErrorMessage({ name: 'InvalidPDFException', message: 'Invalid PDF structure' }, 'bozuk.pdf'),
  'bozuk.pdf: Geçersiz veya bozuk PDF dosyası.',
);
assert.equal(
  formatImportErrorMessage(new DOMException('aborted', 'AbortError'), 'buyuk.pdf'),
  'buyuk.pdf: İçe aktarma iptal edildi.',
);

const importedPages = convertAdabBookToBookPages(medreseBook, 'proj_imp', 0);
assert.equal(importedPages.length, 1);
assert.equal(importedPages[0].status, 'done');
assert.equal(importedPages[0].detectedLanguage, 'ar');
assert.equal(importedPages[0].ilimEtiketi, 'nahiv');
assert.equal(importedPages[0].soruCevapKartlari?.[0].id, 'pqa1');
assert.equal(importedPages[0].blocks[0].text, 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ');
assert.equal(importedPages[0].blocks[0].translation, "Rahmân ve Rahîm olan Allah'ın adıyla");
assert.equal(importedPages[0].blocks[0].kirikMana?.[0].meaning, 'adıyla');
assert.equal(importedPages[0].blocks[0].terkipNotu, 'Car-mecrur müteallak.');
assert.equal(importedPages[0].blocks[0].topluMana, 'Allah adıyla başlarım.');
assert.equal(importedPages[0].blocks[1].footnoteMarker, '1');
assert.equal(importedPages[0].blocks[1].soruCevapKartlari?.[0].id, 'bqa2');
// Verify compatibility with App.tsx handleTranslateAllPages / runParallelTranslationQueue filter
const translatable = importedPages.filter((p) => p.status === 'done' && p.blocks.length > 0);
assert.equal(translatable.length, 1);

// Verify empty-page JSON becomes idle (not falsely queued)
const emptyBook = parseSahifeLibraryJson(JSON.stringify(buildLibraryJson('Boş', [samplePages[1]])));
const emptyImported = convertAdabBookToBookPages(emptyBook, 'proj_empty', 0);
assert.equal(emptyImported[0].status, 'idle');

// Verify App.tsx structural guards for İçe Aktar
assert.match(appSrc, /finally\s*\{[\s\S]*?inputEl\.value\s*=\s*'';/);
assert.match(appSrc, /globalError\s*&&\s*nav\s*===\s*'home'/);
assert.match(appSrc, /importStatus\s*&&\s*nav\s*===\s*'home'/);
assert.match(appSrc, /accept="[^"]*\.sahife\.json[^"]*"/);
assert.match(appSrc, /const ensureActiveProject\s*=/);
assert.match(appSrc, /parseSahifeLibraryJson\(/);
assert.match(pdfSrc, /totalPages\s*===\s*0/);
console.log('PASS 9: İçe Aktar dosya sınıflandırma, Türkçe hata mesajları, .sahife.json -> çeviri kuyruğu ve App.tsx korumaları');

// 10. Android SAF magic-byte detection, large scanned PDF fault isolation & auto-OCR before translation
assert.equal(classifyImportFile({ name: 'kitap', type: 'application/x-pdf' }), 'pdf');
assert.equal(classifyImportFile({ name: 'MEDRESE.PDF?download=1', type: '' }), 'pdf');
assert.equal(classifyImportFile({ name: 'DERS.SAHIFE.JSON', type: '' }), 'json');

assert.equal(
  detectImportFileKindFromHeader(new Uint8Array([0x00, 0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37])),
  'pdf',
);
assert.equal(
  detectImportFileKindFromHeader(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])),
  'image',
);
assert.equal(
  detectImportFileKindFromHeader(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])),
  'image',
);
assert.equal(
  detectImportFileKindFromHeader(new TextEncoder().encode('RIFF\x00\x00\x00\x00WEBP')),
  'image',
);
assert.equal(
  detectImportFileKindFromHeader(new TextEncoder().encode('\x00\x00\x00\x18ftypheic')),
  'image',
);
assert.equal(
  detectImportFileKindFromHeader(new Uint8Array([0xef, 0xbb, 0xbf, 0x20, 0x7b, 0x22, 0x61])),
  'json',
);
assert.equal(
  detectImportFileKindFromHeader(new Uint8Array([0x50, 0x4b, 0x03, 0x04])),
  null,
);

const safPdf = new File([new TextEncoder().encode('%PDF-1.5\n%test')], 'document', {
  type: 'application/octet-stream',
});
assert.equal(await resolveImportFileKind(safPdf), 'pdf');
const emptySaf = new File([], 'BOS.PDF', { type: '' });
assert.equal(await resolveImportFileKind(emptySaf), 'pdf'); // metadata matches; App.tsx rejects size === 0 explicitly
const emptyUnknown = new File([], 'document', { type: 'application/octet-stream' });
assert.equal(await resolveImportFileKind(emptyUnknown), 'unsupported');

assert.equal(
  formatImportErrorMessage({ name: 'NotReadableError', message: 'could not be read' }, 'saf.pdf'),
  'saf.pdf: Dosya okunamadı; Android seçiciden dosyayı yerel indirip yeniden seçin.',
);
assert.equal(
  formatImportErrorMessage(new Error('Out of memory'), 'buyuk.pdf'),
  'buyuk.pdf: Dosya çok büyük olduğu için cihaz belleği yetersiz kaldı.',
);
assert.equal(
  formatImportErrorMessage(new Error('PDF dosyası boş (0 bayt).'), 'bos.pdf'),
  'bos.pdf: PDF dosyası boş (0 bayt).',
);

assert.match(pdfSrc, /function hasPdfHeader/);
assert.match(pdfSrc, /stopAtErrors:\s*false/);
assert.match(pdfSrc, /onPageError\?\./);
assert.match(pdfSrc, /maxDim:\s*1200,\s*maxScale:\s*1\.6,\s*minScale:\s*1\.0/);
assert.match(pdfSrc, /file\.size === 0/);
assert.match(appSrc, /resolveImportFileKind\(/);
assert.match(appSrc, /file\.size === 0/);
assert.match(appSrc, /application\/x-pdf/);
assert.match(appSrc, /\.PDF/);
assert.match(appSrc, /onPageError:/);
assert.match(appSrc, /ocrTargets/);
const editorSrc = read('src/components/SideBySideEditor.tsx');
assert.match(editorSrc, /disabled=\{page\.translating \|\| page\.status === 'processing'\}/);
console.log('PASS 10: Android SAF başlık baytı tespiti, büyük PDF kısmi hata yalıtımı ve çeviri öncesi otomatik OCR');

// 11. Deterministic bookId + pageNumber identity, Adab reviewDeck 1-to-1 mapping, conflict warnings & multi-file isolation
assert.equal(stripBookFileExtension('El-Mektûbât.sahife.json'), 'El-Mektûbât');
const idA = deriveBookId('El-Mektûbât.sahife.json');
const idB = deriveBookId('El-Mektûbât');
assert.equal(idA, idB);
assert.match(idA, /^book_el-mektubat_[0-9a-f]{8}$/);
const arId1 = deriveBookId('المقدمة الآجرومية');
const arId2 = deriveBookId('الرسالة القشيرية');
assert.notEqual(arId1, arId2);
assert.match(arId1, /^book_[0-9a-f]{8}$/);

const idPayload = buildLibraryJson('Medrese Kitabı', medresePages, 'ar');
assert.equal(idPayload.bookId, deriveBookId('Medrese Kitabı'));
assert.equal(idPayload.pages[0].bookId, idPayload.bookId);
assert.equal(idPayload.pages[0].blocks[0].bookId, idPayload.bookId);
assert.equal(idPayload.pages[0].blocks[0].pageNumber, 1);

const customIdPayload = buildLibraryJson('Medrese Kitabı', medresePages, 'ar', 'book_ozel_42');
assert.equal(customIdPayload.bookId, 'book_ozel_42');
assert.equal(customIdPayload.pages[0].bookId, 'book_ozel_42');
assert.equal(customIdPayload.pages[0].blocks[0].bookId, 'book_ozel_42');

// Old JSON missing bookId / block.bookId / block.pageNumber remains valid with Turkish backfill warning
const legacyPayload = structuredClone(idPayload);
delete legacyPayload.bookId;
delete legacyPayload.pages[0].bookId;
delete legacyPayload.pages[0].blocks[0].bookId;
delete legacyPayload.pages[0].blocks[0].pageNumber;
const legacyBook = convertToAdabKitaplik(legacyPayload);
assert.equal(legacyBook.bookId, idPayload.bookId);
assert.equal(legacyBook.pages[0].bookId, idPayload.bookId);
assert.equal(legacyBook.pages[0].blocks[0].bookId, idPayload.bookId);
assert.equal(legacyBook.pages[0].blocks[0].pageNumber, 1);
assert.ok(legacyBook.warnings.some((w) => w.includes('bookId') && w.includes('eksikti')));

// reviewDeck carries bookId, pageNumber, pageQuality, footnoteMarker, kirikMana, terkipNotu, topluMana, ilimEtiketi, soruCevapKartlari
const richBook = convertToAdabKitaplik(idPayload);
const blockCard = richBook.reviewDeck.find((c) => c.id === 'bqa1');
assert.ok(blockCard);
assert.equal(blockCard.bookId, idPayload.bookId);
assert.equal(blockCard.pageNumber, 1);
assert.equal(blockCard.blockId, 'h1');
assert.deepEqual(blockCard.pageQuality, ['low_res']);
assert.equal(blockCard.kirikMana?.[0].meaning, 'adıyla');
assert.equal(blockCard.terkipNotu, 'Car-mecrur müteallak.');
assert.equal(blockCard.topluMana, 'Allah adıyla başlarım.');
assert.equal(blockCard.ilimEtiketi, 'nahiv');
assert.equal(blockCard.soruCevapKartlari?.[0].id, 'bqa1');

const fnCard = richBook.reviewDeck.find((c) => c.id === 'bqa2');
assert.equal(fnCard?.footnoteMarker, '1');
assert.equal(fnCard?.needsTextReview, true);
assert.ok(richBook.warnings.some((w) => w.includes('OCR riski')));

// Conflict warnings on mismatched bookId/pageNumber and duplicates
const conflictPayload = structuredClone(idPayload);
conflictPayload.pages[0].bookId = 'book_baska_1';
conflictPayload.pages[0].blocks[0].bookId = 'book_baska_2';
conflictPayload.pages[0].blocks[0].pageNumber = 99;
conflictPayload.pages.push({
  ...structuredClone(conflictPayload.pages[0]),
  blocks: [structuredClone(conflictPayload.pages[0].blocks[0])],
});
const conflictBook = convertToAdabKitaplik(conflictPayload);
assert.ok(conflictBook.warnings.some((w) => w.includes('bookId çakışması')));
assert.ok(conflictBook.warnings.some((w) => w.includes('pageNumber çakışması')));
assert.ok(conflictBook.warnings.some((w) => w.includes('Çakışan sayfa numarası')));
assert.ok(conflictBook.warnings.some((w) => w.includes('Çakışan soru-cevap kartı kimliği')));
assert.equal(conflictBook.pages[0].bookId, idPayload.bookId);
assert.equal(conflictBook.pages[0].blocks[0].pageNumber, 1);

// Multi-file isolation & default projectId === book.bookId
const defaultPages = convertAdabBookToBookPages(richBook);
assert.equal(defaultPages[0].projectId, richBook.bookId);
const usedIds = new Set();
const firstRes = resolveImportedProjectId(richBook.bookId, usedIds);
const secondRes = resolveImportedProjectId(richBook.bookId, usedIds);
assert.equal(firstRes.projectId, richBook.bookId);
assert.equal(firstRes.warning, undefined);
assert.equal(secondRes.projectId, `${richBook.bookId}_2`);
assert.ok(secondRes.warning?.includes('çakışması'));

assert.match(appSrc, /const mediaFiles = resolvedFiles\.filter/);
assert.match(appSrc, /const jsonFiles = resolvedFiles\.filter/);
assert.match(appSrc, /resolveImportedProjectId\(/);
assert.match(appSrc, /importWarnings/);
assert.match(appSrc, /<ExportModal[\s\S]*?bookId=/);
console.log('PASS 11: Ortak bookId+pageNumber kimliği, reviewDeck birebir eşleme, Türkçe çakışma uyarıları ve çoklu dosya yalıtımı');

// 12. Enterprise audit safeguards: SahifeError, provider registries, snapshot integrity, base64 check
const wrapped429 = toSahifeError(Object.assign(new Error('HTTP 429'), { status: 429 }));
assert.ok(wrapped429 instanceof SahifeError);
assert.equal(wrapped429.code, 'RATE_LIMITED');
assert.equal(wrapped429.retryable, true);
assert.equal(isAbortError(new DOMException('stopped', 'AbortError')), true);

resetProviderRegistries();
registerOcrProvider(
  {
    id: 'mock-ocr',
    label: 'Mock OCR',
    supportsManuscriptRegions: true,
    async recognizePage() {
      return { detectedLanguage: 'ar', blocks: [], providerId: 'mock-ocr' };
    },
  },
  true,
);
registerPdfProvider(
  {
    id: 'mock-pdf',
    label: 'Mock PDF',
    async renderToImages() {
      return { pages: [], totalPages: 0 };
    },
  },
  true,
);
assert.equal(getActiveOcrProvider()?.id, 'mock-ocr');
assert.equal(getActivePdfProvider()?.id, 'mock-pdf');
resetProviderRegistries();

const backupProjects = [{ id: 'p1', title: 'Test Kitap', createdAt: 100, updatedAt: 200 }];
const backupPages = [{ id: 'g1', projectId: 'p1', order: 0, blocks: [] }];
const validSnapshot = {
  schema: 'sahife-storage-backup-v1',
  createdAt: new Date().toISOString(),
  dbVersion: 1,
  checksum: computeSnapshotChecksum(backupProjects, backupPages),
  projects: backupProjects,
  pages: backupPages,
};
assert.equal(verifySnapshotIntegrity(validSnapshot).ok, true);
assert.equal(
  verifySnapshotIntegrity({ ...validSnapshot, checksum: '00000000' }).ok,
  false,
);
assert.equal(
  verifySnapshotIntegrity({ ...validSnapshot, pages: [{ id: 'bad' }] }).ok,
  false,
);
assert.equal(validateOcrRequestBody({ imageBase64: '!!!not-base64!!!' }).ok, false);
assert.match(serverSrc, /X-Content-Type-Options/);
assert.match(serverSrc, /SIGTERM/);
const mainSrc = read('src/main.tsx');
assert.match(mainSrc, /ErrorBoundary/);
const tsconfigSrc = read('tsconfig.json');
assert.match(tsconfigSrc, /"strict"\s*:\s*true/);
console.log('PASS 12: Merkezi SahifeError, OCR/PDF sağlayıcı kontratları, yedek checksum doğrulama, base64 ve strict mod');

// ---------------------------------------------------------------------------
// PASS 13: Gelişmiş Arapça/Türkçe OCR kalite analizi & görüntü ön işleme metrikleri
// ---------------------------------------------------------------------------
const arRef = 'بِسْمِ ﷲِ الرَّحْمٰنِ الرَّحِيمِ — آياتٌ ﻻ تُنْسَى\nSura 1: Al-Fatiha (صفحة ١)';
const arCleanHyp = arRef;
const arDegradedHyp = 'بسم الله الرحمن الرحيم — ايات لا تنسى [?قراءة] [okunamadı] \uFFFD\n\u064E Sura 1: Al-Fatiha (صفحة ١)';

const arCleanMetrics = compareOcrAgainstReference(arRef, arCleanHyp, 'ar');
const arDegradedMetrics = compareOcrAgainstReference(arRef, arDegradedHyp, 'ar');
assert.equal(arCleanMetrics.exactMatch, true);
assert.equal(arCleanMetrics.cer, 0);
assert.equal(arCleanMetrics.wer, 0);
assert.equal(arCleanMetrics.diacriticPreservationRatio, 1);
assert.ok(arDegradedMetrics.cer > 0.25);
assert.ok(arDegradedMetrics.diacriticPreservationRatio < 0.2);

const arCleanBlock = analyzeBlockOcrQuality({ text: arRef });
const arDegradedBlock = analyzeBlockOcrQuality({
  text: arDegradedHyp,
  originalOcrText: arRef,
});
assert.equal(arCleanBlock.confidence, 'high');
assert.equal(arCleanBlock.score, 100);
assert.ok(arCleanBlock.arabic.totalDiacritics >= 15);
assert.ok(arCleanBlock.arabic.shadda >= 2);
assert.ok(arCleanBlock.arabic.sukun >= 2);
assert.ok(arCleanBlock.arabic.tenvin >= 1);
assert.ok(arCleanBlock.arabic.superscriptAlef >= 1);
assert.ok(arCleanBlock.arabic.ligatures >= 2);
assert.equal(arCleanBlock.mixedScriptLineCount, 1);
assert.deepEqual(detectMixedScriptLines(arRef), [2]);

assert.equal(arDegradedBlock.hasUserEdit, true);
assert.ok(arDegradedBlock.arabic.orphanDiacritics >= 1);
assert.ok(arDegradedBlock.suspects.some((s) => s.kind === 'unreadable'));
assert.ok(arDegradedBlock.suspects.some((s) => s.kind === 'uncertain'));
assert.ok(arDegradedBlock.suspects.some((s) => s.kind === 'orphan_diacritic'));
assert.ok(arDegradedBlock.suspects.some((s) => s.kind === 'replacement_char'));
assert.equal(arDegradedBlock.confidence, 'low');

const trRef = 'İstanbul’da öğrencilerin çalışma ışığı: Ğ, Ş, Ç, Ö, Ü ve ı harfleri.\n¹ Dipnot açıklaması.';
const trCleanHyp = trRef;
const trDegradedHyp = 'Istanbul’da ogrencilerin calisma isigi: G, S, C, O, U ve i harfleri.\n¹ Dipnot aciklamasi.';
const trCleanMetrics = compareOcrAgainstReference(trRef, trCleanHyp, 'tr');
const trDegradedMetrics = compareOcrAgainstReference(trRef, trDegradedHyp, 'tr');
assert.equal(trCleanMetrics.turkishCharRecall, 1);
assert.equal(trCleanMetrics.cer, 0);
assert.ok(trDegradedMetrics.turkishCharRecall < 0.25);

const mixedPageReport = analyzePageOcrQuality([
  { text: arRef },
  { text: trRef },
  { text: arDegradedHyp, originalOcrText: arRef },
]);
assert.equal(mixedPageReport.blockCount, 3);
assert.equal(mixedPageReport.highConfidenceBlocks, 2);
assert.equal(mixedPageReport.lowConfidenceBlocks, 1);
assert.equal(mixedPageReport.editedBlockCount, 1);
assert.equal(mixedPageReport.unreadableCount, 1);
assert.equal(mixedPageReport.uncertainCount, 1);

// Sentetik gri tonlama görüntü tamponları: yatay satırlı (düz), dikey satırlı (90° dönük), gölgeli
const bufW = 64;
const bufH = 64;
const uprightBuf = new Uint8Array(bufW * bufH);
const rotatedBuf = new Uint8Array(bufW * bufH);
const shadowedBuf = new Uint8Array(bufW * bufH);
for (let y = 0; y < bufH; y += 1) {
  for (let x = 0; x < bufW; x += 1) {
    const idx = y * bufW + x;
    uprightBuf[idx] = y % 8 < 2 ? 40 : 230;
    rotatedBuf[idx] = x % 8 < 2 ? 40 : 230;
    const isRight = x >= bufW / 2;
    const isBottom = y >= bufH / 2;
    shadowedBuf[idx] = isRight && isBottom ? 110 : y % 8 < 2 ? 50 : 235;
  }
}
const uprightMetrics = analyzeGrayscaleBuffer(uprightBuf, bufW, bufH);
const rotatedMetrics = analyzeGrayscaleBuffer(rotatedBuf, bufW, bufH);
const shadowedMetrics = analyzeGrayscaleBuffer(shadowedBuf, bufW, bufH);
assert.equal(uprightMetrics.orientationHint, 'portrait_upright');
assert.equal(rotatedMetrics.orientationHint, 'rotated_90_candidate');
assert.ok(shadowedMetrics.shadowSpread > 35);
assert.ok(shadowedMetrics.recommendations.length > 0);

// SideBySideEditor kaynak doğrulaması: ham OCR ayrımı + bidi koruması
const editorQualitySrc = read('src/components/SideBySideEditor.tsx');
assert.match(editorQualitySrc, /originalOcrText/);
assert.match(editorQualitySrc, /\[unicode-bidi:plaintext\]/);
assert.match(editorQualitySrc, /Orijinal OCR/);
assert.match(editorQualitySrc, /THUMB_WINDOW_RADIUS/);
assert.match(editorQualitySrc, /disabled=\{page\.translating \|\| page\.status === 'processing'\}/);

console.log(
  `BENCHMARK AR temiz: CER=${arCleanMetrics.cer} WER=${arCleanMetrics.wer} HarekeOrani=${arCleanMetrics.diacriticPreservationRatio} Skor=${arCleanBlock.score} Ligatur=${arCleanBlock.arabic.ligatures} Hareke=${arCleanBlock.arabic.totalDiacritics}`,
);
console.log(
  `BENCHMARK AR bozuk: CER=${arDegradedMetrics.cer} WER=${arDegradedMetrics.wer} HarekeOrani=${arDegradedMetrics.diacriticPreservationRatio} Skor=${arDegradedBlock.score} Supheli=${arDegradedBlock.suspects.length} AskidaHareke=${arDegradedBlock.arabic.orphanDiacritics}`,
);
console.log(
  `BENCHMARK TR temiz: CER=${trCleanMetrics.cer} WER=${trCleanMetrics.wer} TrRecall=${trCleanMetrics.turkishCharRecall}`,
);
console.log(
  `BENCHMARK TR bozuk: CER=${trDegradedMetrics.cer} WER=${trDegradedMetrics.wer} TrRecall=${trDegradedMetrics.turkishCharRecall}`,
);
console.log(
  `IMG metrikleri: DuzYon=${uprightMetrics.orientationHint} (kontrast=${uprightMetrics.contrastStdDev}, golge=${uprightMetrics.shadowSpread}, keskinlik=${uprightMetrics.sharpnessScore}) | DonukYon=${rotatedMetrics.orientationHint} | GolgeliSpread=${shadowedMetrics.shadowSpread}`,
);
console.log(
  `SAYFA kalite ozeti: OrtSkor=${mixedPageReport.score} Yuksek=${mixedPageReport.highConfidenceBlocks} Dusuk=${mixedPageReport.lowConfidenceBlocks} Duzenlenen=${mixedPageReport.editedBlockCount} KarmaSatir=${mixedPageReport.mixedScriptLineCount}`,
);
console.log('PASS 13: Arapça/Türkçe OCR kalite analizi, hareke koruması, orijinal OCR ayrımı ve görüntü metrikleri');

// ---------------------------------------------------------------------------
// PASS 14: Profesyonel PDF Belge Motoru (gömülü Unicode font, çoklu sayfa, yeniden açma testi)
// ---------------------------------------------------------------------------
const rangeOk = parsePageRangeSelection('1-2, 4, 2', 5);
assert.equal(rangeOk.ok, true);
assert.deepEqual(rangeOk.pageNumbers, [1, 2, 4]);
assert.equal(parsePageRangeSelection('3-1', 5).ok, false);
assert.equal(parsePageRangeSelection('1-9', 5).ok, false);

assert.deepEqual(getPdfPageDimensionsMm('a4'), { widthMm: 210, heightMm: 297, orientation: 'portrait' });
assert.deepEqual(getPdfPageDimensionsMm('a5'), { widthMm: 148, heightMm: 210, orientation: 'portrait' });
assert.deepEqual(getPdfPageDimensionsMm('letter'), { widthMm: 215.9, heightMm: 279.4, orientation: 'portrait' });
const origLandscape = getPdfPageDimensionsMm('original', 2000, 1000);
assert.equal(origLandscape.orientation, 'landscape');
assert.equal(origLandscape.widthMm, 250);
assert.equal(origLandscape.heightMm, 125);

assert.ok(getMarginMm('narrow').x < getMarginMm('normal').x);
assert.ok(getMarginMm('normal').x < getMarginMm('wide').x);
assert.ok(getImageQualityProfile('compact').jpegQuality < getImageQualityProfile('balanced').jpegQuality);
assert.ok(getImageQualityProfile('balanced').jpegQuality < getImageQualityProfile('high').jpegQuality);

const pdfTestPages = [
  {
    id: 'pdf-p1',
    projectId: 'proj-pdf',
    order: 0,
    width: 1200,
    height: 1700,
    status: 'done',
    retries: 0,
    createdAt: 1,
    updatedAt: 1,
    blocks: [
      {
        id: 'pb1',
        type: 'heading',
        dir: 'ltr',
        text: 'İstanbul’da Öğrencilerin Çalışma Işığı',
        translation: 'İçindekiler: Ğ, Ş, Ç, Ö, Ü ve ı harfleri.',
      },
      {
        id: 'pb2',
        type: 'paragraph',
        dir: 'rtl',
        text: 'بِسْمِ ﷲِ الرَّحْمٰنِ الرَّحِيمِ',
        translation: 'Rahmân ve Rahîm olan Allah’ın adıyla.',
      },
    ],
  },
  {
    id: 'pdf-p2',
    projectId: 'proj-pdf',
    order: 1,
    width: 1200,
    height: 1700,
    status: 'done',
    retries: 0,
    createdAt: 2,
    updatedAt: 2,
    blocks: [
      {
        id: 'pb3',
        type: 'paragraph',
        dir: 'ltr',
        text: 'İkinci sayfa Türkçe doğrulaması: çağdaş öğrenci ışığı, şehrin gölgesi.',
      },
    ],
  },
];

assert.equal(validatePdfExportInput([], { exportMode: 'ocr_text' }).ok, false);
assert.equal(
  validatePdfExportInput(pdfTestPages, { exportMode: 'original_image' }).ok,
  false,
);
assert.equal(
  validatePdfExportInput(pdfTestPages, { exportMode: 'bilingual', selectedPageIds: ['pdf-p1'] }).targetPages.length,
  1,
);

const publicSerifPath = path.join(root, 'public/fonts/DejaVuSerif.ttf');
const publicArabicPath = path.join(root, 'public/fonts/NotoNaskhArabic-Regular.ttf');
assert.ok(fs.existsSync(publicSerifPath), 'public/fonts/DejaVuSerif.ttf eksik');
assert.ok(fs.existsSync(publicArabicPath), 'public/fonts/NotoNaskhArabic-Regular.ttf eksik');

const fontBundle = {
  serifBase64: fs.readFileSync(publicSerifPath).toString('base64'),
  arabicBase64: fs.readFileSync(publicArabicPath).toString('base64'),
};

const builtPdf = generateVectorUnicodePdfBytes('Sahife Örnek Kitap', pdfTestPages, {
  exportMode: 'bilingual',
  pageSize: 'a5',
  marginPreset: 'normal',
  headerFooter: {
    showHeader: true,
    headerText: 'Sahife Üstbilgi',
    showFooter: true,
    footerText: 'Dijital Kütüphane',
    includePageNumbers: true,
  },
  fontBundle,
});
assert.equal(builtPdf.embeddedFonts, true);
assert.ok(builtPdf.pageCount >= 2);
const pdfStruct = verifyPdfStructure(builtPdf.bytes);
assert.equal(pdfStruct.ok, true);
assert.equal(pdfStruct.hasPdfHeader, true);
assert.equal(pdfStruct.hasEofMarker, true);
assert.equal(verifyPdfStructure(new Uint8Array([1, 2, 3])).ok, false);

// pdf.js ile gerçek yeniden açma ve Türkçe/Arapça karakter okuma doğrulaması
const reopenTask = pdfjsLegacy.getDocument({
  data: builtPdf.bytes.slice(),
  useSystemFonts: true,
});
const reopenedDoc = await reopenTask.promise;
assert.equal(reopenedDoc.numPages, builtPdf.pageCount);
const page1 = await reopenedDoc.getPage(1);
const page1Text = (await page1.getTextContent()).items
  .map((it) => ('str' in it ? it.str : ''))
  .join(' ');
const page2 = await reopenedDoc.getPage(2);
const page2Text = (await page2.getTextContent()).items
  .map((it) => ('str' in it ? it.str : ''))
  .join(' ');
assert.ok(page1Text.includes('İstanbul'), 'PDF sayfa 1 Türkçe İ karakterini korumalı');
assert.ok(page1Text.includes('Öğrencilerin'), 'PDF sayfa 1 Türkçe Ö/ğ karakterlerini korumalı');
assert.ok(page1Text.includes('Çalışma'), 'PDF sayfa 1 Türkçe Ç/ş karakterlerini korumalı');
assert.ok(page1Text.includes('Sahife Üstbilgi'), 'PDF üstbilgi metni okunmalı');
assert.ok(page2Text.includes('çağdaş öğrenci ışığı'), 'PDF sayfa 2 Türkçe metni okunmalı');
await reopenTask.destroy();

// İptal (AbortSignal) testi — kaynak veriyi değiştirmeden temiz şekilde durmalı
const abortedCtrl = new AbortController();
abortedCtrl.abort();
assert.throws(
  () => generateVectorUnicodePdfBytes('İptal Testi', pdfTestPages, { signal: abortedCtrl.signal }),
  /iptal/i,
);
assert.equal(pdfTestPages.length, 2);

// ExportModal kaynak doğrulaması: 6 mod, boyut/boşluk/kalite/seçim/ilerleme/iptal
const exportModalPdfSrc = read('src/components/ExportModal.tsx');
assert.match(exportModalPdfSrc, /original_image/);
assert.match(exportModalPdfSrc, /image_and_text/);
assert.match(exportModalPdfSrc, /hybrid_searchable/);
assert.match(exportModalPdfSrc, /AbortController/);
assert.match(exportModalPdfSrc, /İptal Et/);
assert.match(exportModalPdfSrc, /verifyAfterBuild:\s*true/);

console.log(
  `PDF TEST: Sayfa=${reopenedDoc.numPages} Boyut=${(builtPdf.bytes.byteLength / 1024).toFixed(1)}KB GomuluFont=${builtPdf.embeddedFonts} Baslik=${pdfStruct.hasPdfHeader} EOF=${pdfStruct.hasEofMarker} TrOk=true`,
);
console.log('PASS 14: Profesyonel PDF motoru (A4/A5/Letter/Özgün, gömülü Unicode TTF, 6 mod, yeniden açma ve iptal doğrulaması)');

// ---------------------------------------------------------------------------
// PASS 15: Performans Mühendisliği (100 / 500 / 1000 sayfa, düşük RAM/CPU/depolama simülasyonu)
// ---------------------------------------------------------------------------
const lowDevice = getDevicePerformanceProfile({ deviceMemory: 2, hardwareConcurrency: 2, viewportWidth: 360 });
const midDevice = getDevicePerformanceProfile({ deviceMemory: 4, hardwareConcurrency: 4, viewportWidth: 390 });
const highDevice = getDevicePerformanceProfile({ deviceMemory: 8, hardwareConcurrency: 8, viewportWidth: 1440 });
assert.equal(lowDevice.tier, 'low');
assert.equal(lowDevice.ocrConcurrency, 1);
assert.equal(lowDevice.maxImageSide, 2200);
assert.equal(midDevice.tier, 'balanced');
assert.equal(midDevice.ocrConcurrency, 2);
assert.equal(highDevice.tier, 'high');
assert.equal(highDevice.ocrConcurrency, 4);

function makeSyntheticBook(count) {
  const arr = new Array(count);
  for (let i = 0; i < count; i += 1) {
    arr[i] = {
      id: `perf-p-${i}`,
      projectId: 'perf-book',
      order: count - 1 - i,
      width: 1200,
      height: 1600,
      status: i % 5 === 0 ? 'error' : i % 2 === 0 ? 'done' : 'idle',
      retries: 0,
      blocks: [],
      createdAt: i,
      updatedAt: i,
    };
  }
  return arr;
}

for (const count of [100, 500, 1000]) {
  const book = makeSyntheticBook(count);
  const tOldStart = performance.now();
  const sorted = [...book].sort((a, b) => a.order - b.order);
  const oldDone = sorted.filter((p) => p.status === 'done').length;
  const oldErr = sorted.filter((p) => p.status === 'error').length;
  const tOldMs = performance.now() - tOldStart;

  const tNewStart = performance.now();
  const fastSum = summarizePagesFast(book);
  const tNewMs = performance.now() - tNewStart;

  assert.equal(fastSum.pageCount, count);
  assert.equal(fastSum.doneCount, oldDone);
  assert.equal(fastSum.errorCount, oldErr);

  const winLow = computeVirtualWindow({
    totalItems: count,
    scrollTop: 430 * 10,
    viewportHeight: 800,
    rowHeight: 430,
    columns: 1,
    overscanRows: lowDevice.virtualOverscanRows,
  });
  const winDesk = computeVirtualWindow({
    totalItems: count,
    scrollTop: 430 * 5,
    viewportHeight: 900,
    rowHeight: 430,
    columns: 5,
    overscanRows: highDevice.virtualOverscanRows,
  });
  assert.ok(winLow.renderedCount <= 10, `Düşük RAM mobil görünümde DOM tavanı aşıldı: ${winLow.renderedCount}`);
  assert.ok(winDesk.renderedCount <= 40, `Masaüstü ızgarada DOM tavanı aşıldı: ${winDesk.renderedCount}`);
  console.log(
    `PERF ${count} sayfa: EskiOzet=${tOldMs.toFixed(3)}ms YeniOzet=${tNewMs.toFixed(3)}ms | MobilDOM=${winLow.renderedCount}/${count} MasaustuDOM=${winDesk.renderedCount}/${count}`,
  );
}

// LRU BlobUrl Cache testi (düşük RAM tavanı: 48 URL)
let createdUrls = 0;
let revokedUrls = 0;
const testCache = new BlobUrlLruCache(
  8,
  () => `blob:test-${++createdUrls}`,
  () => {
    revokedUrls += 1;
  },
);
const blobs = Array.from({ length: 20 }, (_, i) => ({ id: i }));
for (const b of blobs) {
  testCache.acquire(b);
  testCache.release(b);
}
assert.equal(testCache.size, 8);
assert.equal(revokedUrls, 12);
// Son kullanılan 8 öğeden biri tekrar istenirse cache hit vermeli
const hitBefore = testCache.hits;
testCache.acquire(blobs[19]);
assert.equal(testCache.hits, hitBefore + 1);
testCache.clearAll();
assert.equal(testCache.size, 0);

// Devam ettirilebilir OCR checkpoint ve düşük depolama (QuotaExceeded) testi
const memStoreMap = new Map();
const mockStorage = {
  getItem: (k) => memStoreMap.get(k) ?? null,
  setItem: (k, v) => memStoreMap.set(k, v),
  removeItem: (k) => memStoreMap.delete(k),
};
const savedOk = saveOcrCheckpoint(
  {
    projectId: 'proj-1000',
    ocrMode: 'standard',
    remainingPageIds: ['p-40', 'p-41'],
    totalCount: 1000,
    completedCount: 39,
    updatedAt: 123,
  },
  mockStorage,
);
assert.equal(savedOk, true);
assert.deepEqual(loadOcrCheckpoint('proj-1000', mockStorage)?.remainingPageIds, ['p-40', 'p-41']);
assert.equal(loadOcrCheckpoint('other-proj', mockStorage), null);
clearOcrCheckpoint(mockStorage);
assert.equal(loadOcrCheckpoint('proj-1000', mockStorage), null);

const fullQuotaStorage = {
  getItem: () => null,
  setItem: () => {
    throw new Error('QuotaExceededError');
  },
  removeItem: () => {},
};
assert.equal(
  saveOcrCheckpoint(
    {
      projectId: 'p',
      ocrMode: 'standard',
      remainingPageIds: ['1'],
      totalCount: 1,
      completedCount: 0,
      updatedAt: 1,
    },
    fullQuotaStorage,
  ),
  false,
);

// Statik mimari kontrolleri: lazy modals, dynamic pdfImport, manualChunks, sanal liste, canvas temizliği
assert.match(read('vite.config.ts'), /manualChunks/);
assert.match(appSrc, /const ExportModal = lazy\(/);
assert.match(appSrc, /await import\('\.\/lib\/pdfImport'\)/);
assert.match(appSrc, /Promise\.all\(/);
assert.match(appSrc, /Yarıda kalan OCR kuyruğu/);
assert.match(read('src/components/PageGrid.tsx'), /computeVirtualWindow/);
assert.match(read('src/lib/imageUtils.ts'), /canvas\.width = 0/);
assert.match(read('src/lib/imageUtils.ts'), /fullCanvas\.width = 0/);

console.log(
  `PERF CACHE: Tavan=8 Olusturulan=${createdUrls} Temizlenen=${revokedUrls} Hit=${testCache.hits} | Profil(low)=conc:${lowDevice.ocrConcurrency},img:${lowDevice.maxImageSide}px`,
);
console.log('PASS 15: 100/500/1000 sayfa sanal liste, LRU önbellek, düşük RAM/depolama profili ve devam ettirilebilir OCR');

// ---------------------------------------------------------------------------
// PASS 16: Veri Güvenliği, SHA-256 Bütünlük ve Felaket Kurtarma Testleri
// ---------------------------------------------------------------------------
const drCoverBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const drPageImgBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const drOcrImgBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7, 6]);
const drProjects = [
  {
    id: 'dr-book-1',
    title: 'İhya-i Ulûmiddîn',
    folder: 'Fıkıh',
    tags: ['klâsik', 'tasavvuf'],
    coverBlob: new Blob([drCoverBytes], { type: 'image/jpeg' }),
    defaultOcrMode: 'manuscript',
    defaultSourceLang: 'ar',
    defaultTargetLang: 'tr',
    createdAt: 1000,
    updatedAt: 2000,
  },
];
const drPages = [
  {
    id: 'dr-page-1',
    projectId: 'dr-book-1',
    order: 0,
    imageBlob: new Blob([drPageImgBytes], { type: 'image/png' }),
    ocrImageBlob: new Blob([drOcrImgBytes], { type: 'image/png' }),
    thumbnailBlob: new Blob([drPageImgBytes], { type: 'image/png' }),
    width: 1200,
    height: 1600,
    status: 'done',
    retries: 0,
    detectedLanguage: 'mixed',
    ilimEtiketi: 'Tasavvuf',
    blocks: [
      {
        id: 'dr-blk-1',
        type: 'paragraph',
        location: 'main',
        dir: 'rtl',
        text: 'بِسْمِ اللّٰهِ الرَّحْمٰنِ الرَّحِيمِ',
        originalOcrText: 'بسم الله الرحمن الرحيم',
        translation: 'Rahmân ve Rahîm olan Allah’ın adıyla',
        kirikMana: [{ id: 'km-1', source: 'بِسْمِ', meaning: 'adıyla' }],
        terkipNotu: 'Câr-mecrûr müteallak',
      },
    ],
    createdAt: 1000,
    updatedAt: 2000,
  },
];

// 1) Geçerli tam yedek (görseller + OCR + ayarlar + SHA-256)
const drBackup = await buildFullBackupFromRecords(drProjects, drPages, {
  includeImages: true,
  settings: {
    activeProjectId: 'dr-book-1',
    viewMode: 'grid',
    defaultOcrMode: 'manuscript',
    defaultSourceLang: 'ar',
    defaultTargetLang: 'tr',
    otaTranscription: true,
  },
});
assert.equal(drBackup.schema, 'sahife-full-backup-v2');
assert.equal(drBackup.hashAlgorithm, 'sha256');
const drValidReport = await validateFullBackup(drBackup);
assert.equal(drValidReport.ok, true);
assert.equal(drValidReport.hashVerified, true);
assert.equal(drValidReport.projectCount, 1);
assert.equal(drValidReport.pageCount, 1);
assert.ok(drValidReport.imageCount >= 3);
assert.equal(drValidReport.hasSettings, true);
assert.equal(drValidReport.orphanPages, 0);
assert.equal(drValidReport.duplicateIds, 0);
assert.equal(drValidReport.corruptAssets, 0);

// Görsel baytlarının SHA-256 ile birebir geri açıldığı doğrulansın
const verifiedPageAsset = await deserializeAndVerifyBlobAsset(drBackup.pages[0].imageAsset, 'test-page');
assert.equal(verifiedPageAsset.ok, true);
assert.deepEqual(new Uint8Array(await verifiedPageAsset.blob.arrayBuffer()), drPageImgBytes);

// 2) OCR metni değiştirilmiş (kurcalanmış) yedek reddedilmeli
const tamperedTextBackup = JSON.parse(JSON.stringify(drBackup));
tamperedTextBackup.pages[0].blocks[0].text += ' X';
const tamperedTextReport = await validateFullBackup(tamperedTextBackup);
assert.equal(tamperedTextReport.ok, false);
assert.equal(tamperedTextReport.hashVerified, false);

// 3) Görsel baytı bozulmuş yedek reddedilmeli
const tamperedImgBackup = JSON.parse(JSON.stringify(drBackup));
const origB64 = tamperedImgBackup.pages[0].imageAsset.dataBase64;
tamperedImgBackup.pages[0].imageAsset.dataBase64 =
  (origB64[0] === 'A' ? 'B' : 'A') + origB64.slice(1);
const tamperedImgReport = await validateFullBackup(tamperedImgBackup);
assert.equal(tamperedImgReport.ok, false);
assert.ok(tamperedImgReport.corruptAssets >= 1);

// 4) Yetim sayfa (olmayan kitaba bağlı sayfa) reddedilmeli
const orphanBackup = JSON.parse(JSON.stringify(drBackup));
orphanBackup.pages.push({
  ...orphanBackup.pages[0],
  id: 'orphan-page-99',
  projectId: 'missing-book-id',
});
const orphanReport = await validateFullBackup(orphanBackup);
assert.equal(orphanReport.ok, false);
assert.equal(orphanReport.orphanPages, 1);

// 5) Yinelenen kimlik reddedilmeli
const dupBackup = JSON.parse(JSON.stringify(drBackup));
dupBackup.pages.push({ ...dupBackup.pages[0] });
const dupReport = await validateFullBackup(dupBackup);
assert.equal(dupReport.ok, false);
assert.ok(dupReport.duplicateIds >= 1);

// 6) Bozuk/eksik/uyumsuz JSON biçimleri reddedilmeli
assert.equal((await validateFullBackup(null)).ok, false);
assert.equal((await validateFullBackup('bozuk')).ok, false);
assert.equal((await validateFullBackup({ schema: 'bilinmeyen-sema' })).compatibility, 'unknown_schema');

const missingArrReport = await validateFullBackup({ schema: 'sahife-full-backup-v2', formatVersion: 2, dbVersion: 1 });
assert.equal(missingArrReport.ok, false);

// 7) Daha yeni (gelecek) sürüm yedeği reddedilmeli
const futureBackup = { ...drBackup, dbVersion: 99, formatVersion: 99 };
const futureReport = await validateFullBackup(futureBackup);
assert.equal(futureReport.ok, false);
assert.equal(futureReport.compatibility, 'incompatible_future');

// 8) Tek kitap export (sahife-library-v1) tam geri yüklemede reddedilmeli
const singleBookExportReport = await validateFullBackup({
  schema: 'sahife-library-v1',
  title: 'Tek Kitap',
  pages: [],
});
assert.equal(singleBookExportReport.ok, false);
assert.equal(singleBookExportReport.compatibility, 'library_export_only');

// 9) Eski v1 yedek (sahife-storage-backup-v1) geçerliyse yükseltilerek kabul edilmeli, bozuksa reddedilmeli
const legacyProjects = [{ id: 'leg-b1', title: 'Eski Kitap', createdAt: 100, updatedAt: 200 }];
const legacyPages = [{ id: 'leg-p1', projectId: 'leg-b1', order: 0, width: 800, height: 1000, status: 'done', retries: 0, blocks: [{ id: 'lb1', type: 'paragraph', dir: 'tr' === 'ar' ? 'rtl' : 'ltr', text: 'Eski OCR metni' }], createdAt: 100, updatedAt: 200 }];
const legacyValid = {
  schema: 'sahife-storage-backup-v1',
  createdAt: new Date().toISOString(),
  dbVersion: 1,
  checksum: computeSnapshotChecksum(legacyProjects, legacyPages),
  projects: legacyProjects,
  pages: legacyPages,
};
const legacyOkReport = await validateFullBackup(legacyValid);
assert.equal(legacyOkReport.ok, true);
assert.equal(legacyOkReport.compatibility, 'legacy_upgraded');
assert.ok(legacyOkReport.warnings.length >= 1);

const legacyBadReport = await validateFullBackup({ ...legacyValid, checksum: 'deadbeef' });
assert.equal(legacyBadReport.ok, false);

// 10) Statik güvenlik ve işlem atomikliği kontrolleri
assert.match(appSrc, /ConfirmDialog/);
assert.match(appSrc, /deleteProjectsBatch/);
assert.match(appSrc, /deletePageAndReorder/);
assert.match(appSrc, /deletePagesBatch/);
assert.match(read('src/components/ProjectsModal.tsx'), /Yedekleme ve Veri Güvenliği/);
assert.match(read('src/components/ProjectsModal.tsx'), /inspectStorageHealth/);
assert.match(read('src/lib/importUtils.ts'), /&#39;/);
assert.match(read('src/lib/storage.ts'), /applyValidatedRestoreAtomic/);

console.log(
  `DR TEST: Algo=${drBackup.hashAlgorithm} Gorsel=${drValidReport.imageCount} TamperReddedildi=true YetimReddedildi=true GelecekSurumReddedildi=true EskiV1Yukseltildi=true`,
);
console.log('PASS 16: Veri güvenliği, SHA-256 yedek/doğrulama, bozuk/eksik/uyumsuz yedek reddi ve atomik geri yükleme');

// ---------------------------------------------------------------------------
// PASS 17: Uluslararası Hazırlık (5 dil, RTL/LTR, tarih/sayı, genişletilebilirlik, erişilebilirlik)
// ---------------------------------------------------------------------------
const requiredUiLocales = ['tr', 'en', 'ar', 'fa', 'ur'];
const registeredCodes = listUiLocales().map((l) => l.code);
for (const code of requiredUiLocales) {
  assert.ok(registeredCodes.includes(code), `Zorunlu UI dili eksik: ${code}`);
  const cov = getLocaleCoverage(code);
  assert.equal(
    cov.missingKeys.length,
    0,
    `${code} sözlüğünde eksik anahtarlar var: ${cov.missingKeys.join(', ')}`,
  );
}

// RTL / LTR yön kontrolü
assert.equal(getUiDirection('tr'), 'ltr');
assert.equal(getUiDirection('en'), 'ltr');
assert.equal(getUiDirection('ar'), 'rtl');
assert.equal(getUiDirection('fa'), 'rtl');
assert.equal(getUiDirection('ur'), 'rtl');

// Tarayıcı dil algılama & varsayılan yedek
assert.equal(detectPreferredUiLocale('ur-PK'), 'ur');
assert.equal(detectPreferredUiLocale('fa-IR'), 'fa');
assert.equal(detectPreferredUiLocale('ar-EG'), 'ar');
assert.equal(detectPreferredUiLocale('en-GB'), 'en');
assert.equal(detectPreferredUiLocale('xx-YY'), 'tr');

// Parametre yerleştirme ve yerelleştirilmiş tarih/sayı biçimleri
assert.ok(translateText('en', 'action.allBooks', { count: 12 }).includes('12'));
assert.ok(translateText('ar', 'action.allBooks', { count: 12 }).includes('12'));
assert.ok(translateText('fa', 'settings.directionBadge', { dir: 'RTL' }).includes('RTL'));
assert.ok(translateText('ur', 'version.upToDate', { version: APP_VERSION }).includes(APP_VERSION));
const sampleTs = Date.UTC(2026, 11, 31, 12, 0, 0);
const dateTr = formatLocalizedDate(sampleTs, 'tr');
const dateEn = formatLocalizedDate(sampleTs, 'en');
const dateAr = formatLocalizedDate(sampleTs, 'ar');
const numTr = formatLocalizedNumber(12450.75, 'tr');
const numEn = formatLocalizedNumber(12450.75, 'en');
assert.ok(dateTr.length > 0 && dateEn.length > 0 && dateAr.length > 0);
assert.notEqual(numTr, numEn, 'TR ve EN sayı biçimleri yerel ayraca sahip olmalı');

// Dinamik dil ekleme (genişletilebilirlik) + eksik anahtarlarda TR yedeği
registerUiLocale(
  { code: 'de', nativeName: 'Deutsch', englishName: 'German', dir: 'ltr', bcp47: 'de-DE' },
  { 'nav.home': 'Übersicht' },
);
assert.equal(translateText('de', 'nav.home'), 'Übersicht');
assert.equal(translateText('de', 'nav.library'), translateText('tr', 'nav.library'));

// Erişilebilirlik, ayarlar, gizlilik, yardım, rehber ve çevrimdışı koruma kontrolleri
const settingsSrc = read('src/components/SettingsHelpModal.tsx');
const onboardingSrc = read('src/components/OnboardingModal.tsx');
const i18nMainSrc = read('src/main.tsx');
assert.match(i18nMainSrc, /I18nProvider/);
assert.match(appSrc, /#sahife-main/);
assert.match(appSrc, /SettingsHelpModal/);
assert.match(appSrc, /OnboardingModal/);
assert.match(settingsSrc, /role="tablist"/);
assert.match(settingsSrc, /Escape/);
assert.match(settingsSrc, /privacy\.localOnly/);
assert.match(settingsSrc, /version\.offlineNote/);
assert.match(onboardingSrc, /role="dialog"/);
assert.ok(fs.existsSync(path.join(root, 'public/fonts/DejaVuSerif.ttf')));
assert.ok(fs.existsSync(path.join(root, 'public/fonts/NotoNaskhArabic-Regular.ttf')));

console.log(
  `I18N TEST: Diller=${requiredUiLocales.join(',')} AnahtarSayisi=${getLocaleCoverage('tr').total} Tarih(TR/EN/AR)=OK Sayi(TR=${numTr}|EN=${numEn}) Surum=v${APP_VERSION}`,
);
console.log('PASS 17: 5 dilli merkezi arayüz, RTL/LTR, tarih/sayı biçimi, genişletilebilir dil, erişilebilirlik ve çevrimdışı uyumluluk');
console.log('VERIFY_SAHIFE_OK');
