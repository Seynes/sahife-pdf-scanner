import type {
  BlockLocation,
  BlockType,
  DetectedLanguage,
  KirikManaEntry,
  SoruCevapKarti,
  TextDirection,
} from '../types';
import {
  deriveBookId,
  type LibraryExportBlock,
  type LibraryExportPage,
  type LibraryExportPayload,
} from './libraryExport';
import { inspectOcrQualityRisk } from './medrese';
import type { PageQualityFlag } from './pageQuality';

const VALID_LANGUAGES = new Set<DetectedLanguage>(['tr', 'ar', 'mixed', 'other']);
const VALID_BLOCK_TYPES = new Set<BlockType>([
  'heading',
  'subheading',
  'paragraph',
  'footnote',
  'hasiye',
  'interlinear',
]);
const VALID_BLOCK_LOCATIONS = new Set<BlockLocation>([
  'main',
  'top_margin',
  'bottom_margin',
  'right_margin',
  'left_margin',
  'interlinear',
]);
const VALID_DIRECTIONS = new Set<TextDirection>(['ltr', 'rtl']);
const VALID_QUALITY_FLAGS = new Set<PageQualityFlag>(['low_res', 'empty_or_unreadable']);

export class SahifeSchemaError extends Error {
  readonly path: string;

  constructor(path: string, message: string) {
    super(`Şema hatası (${path}): ${message}`);
    this.name = 'SahifeSchemaError';
    this.path = path;
  }
}

export interface AdabKitaplikBlock {
  id: string;
  bookId: string;
  pageNumber: number;
  type: BlockType;
  location: BlockLocation;
  dir: TextDirection;
  /** Harekeli asıl OCR metni (değiştirilmeden korunur). */
  text: string;
  /** Arama/indeksleme için harekesiz kopya. */
  normalizedText: string;
  /** Türkçe çeviri (yoksa boş string). */
  translation: string;
  footnoteMarker?: string;
  kirikMana?: KirikManaEntry[];
  terkipNotu?: string;
  topluMana?: string;
  ilimEtiketi?: string;
  soruCevapKartlari?: SoruCevapKarti[];
}

export interface AdabKitaplikPage {
  bookId: string;
  pageNumber: number;
  width: number;
  height: number;
  detectedLanguage: DetectedLanguage;
  pageQuality: PageQualityFlag[];
  ilimEtiketi?: string;
  soruCevapKartlari?: SoruCevapKarti[];
  blocks: AdabKitaplikBlock[];
}

export interface AdabKitaplikReviewItem extends SoruCevapKarti {
  bookId: string;
  pageNumber: number;
  blockId?: string;
  pageQuality: PageQualityFlag[];
  footnoteMarker?: string;
  kirikMana?: KirikManaEntry[];
  terkipNotu?: string;
  topluMana?: string;
  ilimEtiketi?: string;
  soruCevapKartlari?: SoruCevapKarti[];
}

export interface AdabKitaplikOptions {
  /** Dosya adı kökü gibi geriye dönük uyum için `bookId` türetim yedeği. */
  fallbackSource?: string;
}

export interface AdabKitaplikBook {
  sourceSchema: 'sahife-library-v1';
  bookId: string;
  title: string;
  exportedAt: string;
  pages: AdabKitaplikPage[];
  reviewDeck: AdabKitaplikReviewItem[];
  /** Eksik kimlik varsayılanları, çakışmalar veya OCR risk uyarıları (Türkçe). */
  warnings: string[];
  stats: {
    totalPages: number;
    totalBlocks: number;
    translatedBlocks: number;
    flaggedPages: number;
    qaCardCount: number;
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertString(value: unknown, path: string, label: string, allowEmpty = true): string {
  if (typeof value !== 'string') {
    throw new SahifeSchemaError(path, `${label} metin (string) olmalıdır.`);
  }
  if (!allowEmpty && value.trim().length === 0) {
    throw new SahifeSchemaError(path, `${label} boş olamaz.`);
  }
  return value;
}

function assertNonNegativeNumber(value: unknown, path: string, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new SahifeSchemaError(path, `${label} sıfır veya pozitif bir sayı olmalıdır.`);
  }
  return value;
}

function validateKirikMana(
  raw: unknown,
  basePath: string,
): KirikManaEntry[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    throw new SahifeSchemaError(`${basePath}.kirikMana`, 'Kırık mâna listesi (kirikMana) bir dizi olmalıdır.');
  }
  return raw.map((item, idx) => {
    const itemPath = `${basePath}.kirikMana[${idx}]`;
    if (!isRecord(item)) {
      throw new SahifeSchemaError(itemPath, 'Kırık mâna öğesi bir nesne olmalıdır.');
    }
    return {
      id: assertString(item.id, `${itemPath}.id`, 'Kırık mâna kimliği (id)', false),
      source: assertString(item.source, `${itemPath}.source`, 'Kaynak kelime/öbek (source)'),
      meaning: assertString(item.meaning, `${itemPath}.meaning`, 'Karşılık anlam (meaning)'),
    };
  });
}

function validateSoruCevapKartlari(
  raw: unknown,
  basePath: string,
): SoruCevapKarti[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    throw new SahifeSchemaError(
      `${basePath}.soruCevapKartlari`,
      'Soru-cevap kartları (soruCevapKartlari) bir dizi olmalıdır.',
    );
  }
  return raw.map((item, idx) => {
    const itemPath = `${basePath}.soruCevapKartlari[${idx}]`;
    if (!isRecord(item)) {
      throw new SahifeSchemaError(itemPath, 'Soru-cevap kartı bir nesne olmalıdır.');
    }
    const ilimEtiketi =
      item.ilimEtiketi !== undefined
        ? assertString(item.ilimEtiketi, `${itemPath}.ilimEtiketi`, 'İlim etiketi (ilimEtiketi)')
        : undefined;
    const needsTextReview =
      typeof item.needsTextReview === 'boolean' ? item.needsTextReview : undefined;
    return {
      id: assertString(item.id, `${itemPath}.id`, 'Kart kimliği (id)', false),
      soru: assertString(item.soru, `${itemPath}.soru`, 'Soru metni (soru)'),
      cevap: assertString(item.cevap, `${itemPath}.cevap`, 'Cevap metni (cevap)'),
      ...(ilimEtiketi !== undefined ? { ilimEtiketi } : {}),
      ...(needsTextReview !== undefined ? { needsTextReview } : {}),
    };
  });
}

function validateBlock(raw: unknown, pageIdx: number, blockIdx: number): LibraryExportBlock {
  const basePath = `pages[${pageIdx}].blocks[${blockIdx}]`;
  if (!isRecord(raw)) {
    throw new SahifeSchemaError(basePath, 'Blok geçerli bir JSON nesnesi olmalıdır.');
  }

  const id = assertString(raw.id, `${basePath}.id`, 'Blok kimliği (id)', false);
  const bookId =
    raw.bookId !== undefined
      ? assertString(raw.bookId, `${basePath}.bookId`, 'Blok kitap kimliği (bookId)', false)
      : undefined;
  let blockPageNumber: number | undefined;
  if (raw.pageNumber !== undefined) {
    if (
      typeof raw.pageNumber !== 'number' ||
      !Number.isInteger(raw.pageNumber) ||
      raw.pageNumber < 1
    ) {
      throw new SahifeSchemaError(
        `${basePath}.pageNumber`,
        'Blok sayfa numarası (pageNumber) 1 veya daha büyük bir tam sayı olmalıdır.',
      );
    }
    blockPageNumber = raw.pageNumber;
  }

  const type = assertString(raw.type, `${basePath}.type`, 'Blok türü (type)', false) as BlockType;
  if (!VALID_BLOCK_TYPES.has(type)) {
    throw new SahifeSchemaError(
      `${basePath}.type`,
      `Geçersiz blok türü "${raw.type}". Beklenen: ${Array.from(VALID_BLOCK_TYPES).join(', ')}.`,
    );
  }

  const location = assertString(
    raw.location,
    `${basePath}.location`,
    'Blok konumu (location)',
    false,
  ) as BlockLocation;
  if (!VALID_BLOCK_LOCATIONS.has(location)) {
    throw new SahifeSchemaError(
      `${basePath}.location`,
      `Geçersiz blok konumu "${raw.location}". Beklenen: ${Array.from(VALID_BLOCK_LOCATIONS).join(', ')}.`,
    );
  }

  const dir = assertString(raw.dir, `${basePath}.dir`, 'Metin yönü (dir)', false) as TextDirection;
  if (!VALID_DIRECTIONS.has(dir)) {
    throw new SahifeSchemaError(
      `${basePath}.dir`,
      `Geçersiz metin yönü "${raw.dir}". Beklenen: ltr veya rtl.`,
    );
  }

  const text = assertString(raw.text, `${basePath}.text`, 'Asıl metin (text)');
  const normalizedText = assertString(
    raw.normalizedText,
    `${basePath}.normalizedText`,
    'Arama metni (normalizedText)',
  );
  const translation = assertString(
    raw.translation,
    `${basePath}.translation`,
    'Çeviri metni (translation)',
  );

  let footnoteMarker: string | undefined;
  if (raw.footnoteMarker !== undefined) {
    footnoteMarker = assertString(
      raw.footnoteMarker,
      `${basePath}.footnoteMarker`,
      'Dipnot işareti (footnoteMarker)',
    );
  }

  const kirikMana = validateKirikMana(raw.kirikMana, basePath);
  const terkipNotu =
    raw.terkipNotu !== undefined
      ? assertString(raw.terkipNotu, `${basePath}.terkipNotu`, 'Terkip notu (terkipNotu)')
      : undefined;
  const topluMana =
    raw.topluMana !== undefined
      ? assertString(raw.topluMana, `${basePath}.topluMana`, 'Toplu mâna (topluMana)')
      : undefined;
  const ilimEtiketi =
    raw.ilimEtiketi !== undefined
      ? assertString(raw.ilimEtiketi, `${basePath}.ilimEtiketi`, 'İlim etiketi (ilimEtiketi)')
      : undefined;
  const soruCevapKartlari = validateSoruCevapKartlari(raw.soruCevapKartlari, basePath);

  return {
    id,
    ...(bookId !== undefined ? { bookId } : {}),
    ...(blockPageNumber !== undefined ? { pageNumber: blockPageNumber } : {}),
    type,
    location,
    dir,
    ...(footnoteMarker !== undefined ? { footnoteMarker } : {}),
    text,
    normalizedText,
    translation,
    ...(kirikMana !== undefined ? { kirikMana } : {}),
    ...(terkipNotu !== undefined ? { terkipNotu } : {}),
    ...(topluMana !== undefined ? { topluMana } : {}),
    ...(ilimEtiketi !== undefined ? { ilimEtiketi } : {}),
    ...(soruCevapKartlari !== undefined ? { soruCevapKartlari } : {}),
  };
}

function validatePage(raw: unknown, pageIdx: number): LibraryExportPage {
  const basePath = `pages[${pageIdx}]`;
  if (!isRecord(raw)) {
    throw new SahifeSchemaError(basePath, 'Sayfa geçerli bir JSON nesnesi olmalıdır.');
  }

  const pageBookId =
    raw.bookId !== undefined
      ? assertString(raw.bookId, `${basePath}.bookId`, 'Sayfa kitap kimliği (bookId)', false)
      : undefined;

  if (typeof raw.pageNumber !== 'number' || !Number.isInteger(raw.pageNumber) || raw.pageNumber < 1) {
    throw new SahifeSchemaError(
      `${basePath}.pageNumber`,
      'Sayfa numarası (pageNumber) 1 veya daha büyük bir tam sayı olmalıdır.',
    );
  }

  const width = assertNonNegativeNumber(raw.width, `${basePath}.width`, 'Sayfa genişliği (width)');
  const height = assertNonNegativeNumber(raw.height, `${basePath}.height`, 'Sayfa yüksekliği (height)');

  const detectedLanguage = assertString(
    raw.detectedLanguage,
    `${basePath}.detectedLanguage`,
    'Algılanan dil (detectedLanguage)',
    false,
  ) as DetectedLanguage;
  if (!VALID_LANGUAGES.has(detectedLanguage)) {
    throw new SahifeSchemaError(
      `${basePath}.detectedLanguage`,
      `Geçersiz dil kodu "${raw.detectedLanguage}". Beklenen: ${Array.from(VALID_LANGUAGES).join(', ')}.`,
    );
  }

  if (!Array.isArray(raw.pageQuality)) {
    throw new SahifeSchemaError(
      `${basePath}.pageQuality`,
      'Sayfa kalite bayrakları (pageQuality) bir dizi olmalıdır.',
    );
  }
  const pageQuality: PageQualityFlag[] = raw.pageQuality.map((flag, flagIdx) => {
    if (typeof flag !== 'string' || !VALID_QUALITY_FLAGS.has(flag as PageQualityFlag)) {
      throw new SahifeSchemaError(
        `${basePath}.pageQuality[${flagIdx}]`,
        `Geçersiz kalite bayrağı "${String(flag)}". Beklenen: ${Array.from(VALID_QUALITY_FLAGS).join(', ')}.`,
      );
    }
    return flag as PageQualityFlag;
  });

  if (!Array.isArray(raw.blocks)) {
    throw new SahifeSchemaError(`${basePath}.blocks`, 'Sayfa blokları (blocks) bir dizi olmalıdır.');
  }
  const blocks = raw.blocks.map((block, blockIdx) => validateBlock(block, pageIdx, blockIdx));

  const ilimEtiketi =
    raw.ilimEtiketi !== undefined
      ? assertString(raw.ilimEtiketi, `${basePath}.ilimEtiketi`, 'Sayfa ilim etiketi (ilimEtiketi)')
      : undefined;
  const soruCevapKartlari = validateSoruCevapKartlari(raw.soruCevapKartlari, basePath);

  return {
    ...(pageBookId !== undefined ? { bookId: pageBookId } : {}),
    pageNumber: raw.pageNumber,
    width,
    height,
    detectedLanguage,
    pageQuality,
    ...(ilimEtiketi !== undefined ? { ilimEtiketi } : {}),
    ...(soruCevapKartlari !== undefined ? { soruCevapKartlari } : {}),
    blocks,
  };
}

/**
 * Bilinmeyen bir nesneyi `sahife-library-v1` şemasına göre doğrular.
 * Uyumsuzluk durumunda anlaşılır Türkçe `SahifeSchemaError` fırlatır.
 */
export function validateSahifeLibraryPayload(raw: unknown): LibraryExportPayload {
  if (!isRecord(raw)) {
    throw new SahifeSchemaError('$', 'Dosya içeriği geçerli bir JSON nesnesi olmalıdır.');
  }

  if (raw.schema !== 'sahife-library-v1') {
    throw new SahifeSchemaError(
      'schema',
      `Desteklenmeyen şema "${String(raw.schema ?? '')}". Beklenen şema: "sahife-library-v1".`,
    );
  }

  const bookId =
    raw.bookId !== undefined
      ? assertString(raw.bookId, 'bookId', 'Kitap kimliği (bookId)', false)
      : undefined;
  const title = assertString(raw.title, 'title', 'Kitap başlığı (title)', false);
  const exportedAt = assertString(raw.exportedAt, 'exportedAt', 'Dışa aktarma tarihi (exportedAt)', false);
  if (Number.isNaN(Date.parse(exportedAt))) {
    throw new SahifeSchemaError(
      'exportedAt',
      `Geçersiz tarih biçimi "${exportedAt}". ISO-8601 tarih bekleniyor.`,
    );
  }

  if (!Array.isArray(raw.pages)) {
    throw new SahifeSchemaError('pages', 'Sayfa listesi (pages) bir dizi olmalıdır.');
  }

  const pages = raw.pages.map((page, pageIdx) => validatePage(page, pageIdx));

  return {
    schema: 'sahife-library-v1',
    ...(bookId !== undefined ? { bookId } : {}),
    title,
    exportedAt,
    pages,
  };
}

/**
 * Doğrulanmış `sahife-library-v1` verisini Âdâb Kitaplık / El-kitâb dijital kütüphane akışına
 * uygun `AdabKitaplikBook` yapısına dönüştürür. Ortak kimlik (`bookId` + `pageNumber`),
 * harekeli `text`, `normalizedText`, `translation`, `footnoteMarker`, `pageQuality` ve
 * Medrese alanları `reviewDeck` kayıtlarıyla birebir eşleştirilir.
 * Eksik kimlik veya çakışmalarda anlaşılır Türkçe `warnings` döndürür.
 */
export function convertToAdabKitaplik(
  raw: unknown,
  options: AdabKitaplikOptions = {},
): AdabKitaplikBook {
  const payload = validateSahifeLibraryPayload(raw);
  const warnings: string[] = [];

  const rootBookId =
    payload.bookId?.trim() ||
    deriveBookId(payload.title || options.fallbackSource || 'sahife-kitap');

  if (!payload.bookId?.trim()) {
    warnings.push(
      `Kitap kimliği (bookId) eksikti; kitap kökünden deterministik atandı: ${rootBookId}.`,
    );
  }

  const sortedPages = [...payload.pages].sort((a, b) => a.pageNumber - b.pageNumber);
  const reviewDeck: AdabKitaplikReviewItem[] = [];
  const seenPageNumbers = new Set<number>();
  const seenCardIds = new Set<string>();
  let totalBlocks = 0;
  let translatedBlocks = 0;
  let flaggedPages = 0;

  const pages: AdabKitaplikPage[] = sortedPages.map((page) => {
    if (seenPageNumbers.has(page.pageNumber)) {
      warnings.push(
        `Çakışan sayfa numarası (pageNumber=${page.pageNumber}) birden fazla sayfada bulundu.`,
      );
    }
    seenPageNumbers.add(page.pageNumber);

    if (page.bookId !== undefined && page.bookId.trim() !== rootBookId) {
      warnings.push(
        `Sayfa ${page.pageNumber}: bookId çakışması (${page.bookId} ≠ ${rootBookId}); kitap kimliği esas alındı.`,
      );
    }

    if (page.pageQuality.length > 0) flaggedPages += 1;

    const pageQualityCopy = [...page.pageQuality];
    const pageCardsCopy = page.soruCevapKartlari?.map((c) => ({ ...c }));

    if (pageCardsCopy) {
      for (const card of pageCardsCopy) {
        if (seenCardIds.has(card.id)) {
          warnings.push(
            `Çakışan soru-cevap kartı kimliği (${card.id}) Sayfa ${page.pageNumber} içinde tekrarlandı.`,
          );
        }
        seenCardIds.add(card.id);
        reviewDeck.push({
          ...card,
          bookId: rootBookId,
          pageNumber: page.pageNumber,
          pageQuality: [...pageQualityCopy],
          ...(card.ilimEtiketi ?? page.ilimEtiketi
            ? { ilimEtiketi: card.ilimEtiketi ?? page.ilimEtiketi }
            : {}),
          soruCevapKartlari: pageCardsCopy.map((c) => ({ ...c })),
        });
      }
    }

    const seenBlockIds = new Set<string>();

    const blocks: AdabKitaplikBlock[] = page.blocks.map((block) => {
      totalBlocks += 1;
      if (block.translation.trim().length > 0) translatedBlocks += 1;

      if (seenBlockIds.has(block.id)) {
        warnings.push(
          `Çakışan blok kimliği (${block.id}) Sayfa ${page.pageNumber} içinde tekrarlandı.`,
        );
      }
      seenBlockIds.add(block.id);

      if (block.bookId !== undefined && block.bookId.trim() !== rootBookId) {
        warnings.push(
          `Sayfa ${page.pageNumber} / blok ${block.id}: bookId çakışması (${block.bookId} ≠ ${rootBookId}); kitap kimliği esas alındı.`,
        );
      }
      if (block.pageNumber !== undefined && block.pageNumber !== page.pageNumber) {
        warnings.push(
          `Sayfa ${page.pageNumber} / blok ${block.id}: pageNumber çakışması (${block.pageNumber} ≠ ${page.pageNumber}); sayfa numarası esas alındı.`,
        );
      }

      const blockRisk = inspectOcrQualityRisk(block.text);
      const preservedCards = block.soruCevapKartlari?.map((card) => ({
        ...card,
        ...(blockRisk.hasRisk && card.needsTextReview === undefined
          ? { needsTextReview: true }
          : {}),
      }));

      if (preservedCards && preservedCards.length > 0 && blockRisk.hasRisk) {
        warnings.push(
          `Sayfa ${page.pageNumber} / blok ${block.id}: OCR riski bulunan soru-cevap kartı metin kontrolü için işaretlendi.`,
        );
      }

      const kirikManaCopy = block.kirikMana?.map((m) => ({ ...m }));

      if (preservedCards) {
        for (const card of preservedCards) {
          if (seenCardIds.has(card.id)) {
            warnings.push(
              `Çakışan soru-cevap kartı kimliği (${card.id}) Sayfa ${page.pageNumber} içinde tekrarlandı.`,
            );
          }
          seenCardIds.add(card.id);
          reviewDeck.push({
            ...card,
            bookId: rootBookId,
            pageNumber: page.pageNumber,
            blockId: block.id,
            pageQuality: [...pageQualityCopy],
            ...(block.footnoteMarker !== undefined
              ? { footnoteMarker: block.footnoteMarker }
              : {}),
            ...(kirikManaCopy !== undefined
              ? { kirikMana: kirikManaCopy.map((m) => ({ ...m })) }
              : {}),
            ...(block.terkipNotu !== undefined ? { terkipNotu: block.terkipNotu } : {}),
            ...(block.topluMana !== undefined ? { topluMana: block.topluMana } : {}),
            ...(card.ilimEtiketi ?? block.ilimEtiketi ?? page.ilimEtiketi
              ? { ilimEtiketi: card.ilimEtiketi ?? block.ilimEtiketi ?? page.ilimEtiketi }
              : {}),
            soruCevapKartlari: preservedCards.map((c) => ({ ...c })),
          });
        }
      }

      return {
        id: block.id,
        bookId: rootBookId,
        pageNumber: page.pageNumber,
        type: block.type,
        location: block.location,
        dir: block.dir,
        text: block.text,
        normalizedText: block.normalizedText,
        translation: block.translation,
        ...(block.footnoteMarker !== undefined
          ? { footnoteMarker: block.footnoteMarker }
          : {}),
        ...(kirikManaCopy !== undefined ? { kirikMana: kirikManaCopy } : {}),
        ...(block.terkipNotu !== undefined ? { terkipNotu: block.terkipNotu } : {}),
        ...(block.topluMana !== undefined ? { topluMana: block.topluMana } : {}),
        ...(block.ilimEtiketi !== undefined ? { ilimEtiketi: block.ilimEtiketi } : {}),
        ...(preservedCards !== undefined ? { soruCevapKartlari: preservedCards } : {}),
      };
    });

    return {
      bookId: rootBookId,
      pageNumber: page.pageNumber,
      width: page.width,
      height: page.height,
      detectedLanguage: page.detectedLanguage,
      pageQuality: pageQualityCopy,
      ...(page.ilimEtiketi !== undefined ? { ilimEtiketi: page.ilimEtiketi } : {}),
      ...(pageCardsCopy !== undefined ? { soruCevapKartlari: pageCardsCopy } : {}),
      blocks,
    };
  });

  return {
    sourceSchema: 'sahife-library-v1',
    bookId: rootBookId,
    title: payload.title,
    exportedAt: payload.exportedAt,
    pages,
    reviewDeck,
    warnings,
    stats: {
      totalPages: pages.length,
      totalBlocks,
      translatedBlocks,
      flaggedPages,
      qaCardCount: reviewDeck.length,
    },
  };
}

/**
 * Ham `.sahife.json` metnini ayrıştırır, doğrular ve Âdâb Kitaplık formatına dönüştürür.
 */
export function parseSahifeLibraryJson(
  rawJson: string,
  options: AdabKitaplikOptions = {},
): AdabKitaplikBook {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new SahifeSchemaError('$', 'Geçersiz JSON biçimi. Dosya içeriği okunamadı.');
  }
  return convertToAdabKitaplik(parsed, options);
}
