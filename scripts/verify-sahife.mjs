import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  sanitizeBlocks,
  validateOcrRequestBody,
  validateTranslateRequestBody,
} from '../server-model-guard.ts';
import { analyzeAlternatingExport, buildAlternatingPages } from '../src/lib/bilingualPages.ts';
import { resolveExportUnits } from '../src/lib/exporters.ts';
import {
  getLanguageDirection,
  normalizeTextForLanguage,
  SUPPORTED_LANGUAGE_CODES,
} from '../src/lib/languages.ts';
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
import { rotateBookPageAllLayers } from '../src/lib/pageRotationSync.ts';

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
console.log('VERIFY_SAHIFE_OK');
