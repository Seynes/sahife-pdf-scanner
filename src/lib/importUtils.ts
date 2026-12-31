import type { BookPage } from '../types';
import {
  SahifeSchemaError,
  type AdabKitaplikBook,
} from './adabKitaplikAdapter';

export type ImportFileKind = 'json' | 'pdf' | 'image' | 'unsupported';

const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|bmp|avif|tiff?|heic|heif)$/i;
const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1', 'avif', 'avis']);

function normalizeFileName(rawName: string): string {
  return (rawName || '').split('?')[0].split('#')[0].trim().toLowerCase();
}

/**
 * Dosya uzantısı ve MIME türüne göre güvenli içe aktarma türünü belirler.
 * Android SAF / Windows / WhatsApp kaynaklı büyük harf uzantılı veya boş MIME'li dosyaları tanır.
 */
export function classifyImportFile(file: {
  name: string;
  type?: string;
}): ImportFileKind {
  const name = normalizeFileName(file.name);
  const type = (file.type || '').trim().toLowerCase();

  if (
    name.endsWith('.sahife.json') ||
    name.endsWith('.json') ||
    type === 'application/json' ||
    type === 'text/json'
  ) {
    return 'json';
  }
  if (
    name.endsWith('.pdf') ||
    type === 'application/pdf' ||
    type === 'application/x-pdf'
  ) {
    return 'pdf';
  }
  if (type.startsWith('image/') || IMAGE_EXT_RE.test(name)) {
    return 'image';
  }
  return 'unsupported';
}

/**
 * Dosya başlık baytlarına (magic bytes) bakarak uzantısız veya octet-stream gelen
 * Android SAF dosyalarının gerçek türünü tespit eder.
 */
export function detectImportFileKindFromHeader(
  bytes: Uint8Array,
): ImportFileKind | null {
  if (!bytes || bytes.byteLength === 0) return null;

  // PDF: %PDF- (PDF standardına göre ilk 1024 bayt içinde yer alabilir)
  const pdfScanLimit = Math.min(bytes.byteLength - 4, 1020);
  for (let i = 0; i <= pdfScanLimit; i++) {
    if (
      bytes[i] === 0x25 &&
      bytes[i + 1] === 0x50 &&
      bytes[i + 2] === 0x44 &&
      bytes[i + 3] === 0x46 &&
      bytes[i + 4] === 0x2d
    ) {
      return 'pdf';
    }
  }

  // JPEG: FF D8 FF
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image';
  }
  // PNG: 89 50 4E 47
  if (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image';
  }
  // GIF: GIF8
  if (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return 'image';
  }
  // WebP: RIFF....WEBP
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image';
  }
  // BMP: BM
  if (bytes.byteLength >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'image';
  }
  // TIFF: II*\0 or MM\0*
  if (
    bytes.byteLength >= 4 &&
    ((bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
      (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a))
  ) {
    return 'image';
  }
  // HEIC / HEIF / AVIF: ....ftyp<brand>
  if (
    bytes.byteLength >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]).toLowerCase();
    if (HEIF_BRANDS.has(brand)) return 'image';
  }

  // JSON: isteğe bağlı UTF-8 BOM sonrasında '{' veya '['
  let offset = 0;
  if (
    bytes.byteLength >= 3 &&
    bytes[0] === 0xef &&
    bytes[1] === 0xbb &&
    bytes[2] === 0xbf
  ) {
    offset = 3;
  }
  while (offset < bytes.byteLength) {
    const ch = bytes[offset];
    if (ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d) {
      offset++;
      continue;
    }
    if (ch === 0x7b || ch === 0x5b) return 'json';
    break;
  }

  return null;
}

/**
 * Android SAF'tan gelen dosya uzantısız veya application/octet-stream ise ilk 1024 baytı
 * okuyarak dosya türünü güvenli biçimde doğrular.
 */
export async function resolveImportFileKind(file: File): Promise<ImportFileKind> {
  const byMeta = classifyImportFile(file);
  if (byMeta !== 'unsupported') return byMeta;
  if (file.size === 0) return 'unsupported';

  try {
    const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
    return detectImportFileKindFromHeader(head) ?? 'unsupported';
  } catch {
    return 'unsupported';
  }
}

/**
 * İçe aktarma hatalarını kullanıcıya gösterilecek tek satırlık anlaşılır Türkçe mesaja çevirir.
 */
export function formatImportErrorMessage(
  err: unknown,
  fileName?: string,
): string {
  const prefix = fileName ? `${fileName}: ` : '';
  let msg = '';

  if (err instanceof SahifeSchemaError) {
    msg = err.message;
  } else if (err instanceof DOMException && err.name === 'AbortError') {
    msg = 'İçe aktarma iptal edildi.';
  } else if (err && typeof err === 'object') {
    const maybe = err as { name?: string; message?: string };
    const raw = typeof maybe.message === 'string' ? maybe.message : '';
    const errName = typeof maybe.name === 'string' ? maybe.name : '';

    if (
      errName === 'PasswordException' ||
      /password/i.test(raw)
    ) {
      msg = 'Şifre korumalı PDF açılamıyor.';
    } else if (
      errName === 'InvalidPDFException' ||
      /invalid pdf|corrupt/i.test(raw)
    ) {
      msg = 'Geçersiz veya bozuk PDF dosyası.';
    } else if (
      errName === 'NotReadableError' ||
      errName === 'SecurityError' ||
      /could not be read|permission|not readable/i.test(raw)
    ) {
      msg = 'Dosya okunamadı; Android seçiciden dosyayı yerel indirip yeniden seçin.';
    } else if (/out of memory|allocation|memory/i.test(raw)) {
      msg = 'Dosya çok büyük olduğu için cihaz belleği yetersiz kaldı.';
    } else if (/0 bayt|boş \(0/i.test(raw)) {
      msg = raw;
    } else if (/decode|image|görsel yüklenemedi|görsel dosyası okunamadı/i.test(raw)) {
      msg = 'Görsel dosyası okunamadı veya desteklenmeyen biçimde.';
    } else if (raw.trim().length > 0) {
      msg = raw;
    }
  }

  if (!msg) {
    msg = 'Dosya içe aktarılırken bir hata oluştu.';
  }

  return `${prefix}${msg.replace(/\s+/g, ' ').trim()}`;
}

/**
 * `.sahife.json` paketleri ham tarama fotoğrafı içermediğinde sayfa kartı ve editör
 * görünümü için hafif yer tutucu görsel Blob'u üretir.
 */
export function createImportedPlaceholderBlob(
  width: number,
  height: number,
  pageNumber: number,
  title: string,
): Blob {
  const safeW = width > 0 ? Math.min(1200, Math.max(600, Math.round(width))) : 900;
  const safeH = height > 0 ? Math.min(1600, Math.max(800, Math.round(height))) : 1200;
  const safeTitle = title
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .slice(0, 60);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${safeW}" height="${safeH}" viewBox="0 0 ${safeW} ${safeH}">
  <rect width="100%" height="100%" fill="#F8FAFC"/>
  <rect x="36" y="36" width="${safeW - 72}" height="${safeH - 72}" rx="20" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="2" stroke-dasharray="10 8"/>
  <text x="${safeW / 2}" y="${safeH / 2 - 22}" text-anchor="middle" font-family="sans-serif" font-size="34" font-weight="700" fill="#0F2540">Sayfa ${pageNumber}</text>
  <text x="${safeW / 2}" y="${safeH / 2 + 24}" text-anchor="middle" font-family="sans-serif" font-size="20" fill="#475569">${safeTitle}</text>
  <text x="${safeW / 2}" y="${safeH / 2 + 60}" text-anchor="middle" font-family="sans-serif" font-size="16" fill="#0F766E">sahife-library-v1 paketinden içe aktarıldı</text>
</svg>`;

  return new Blob([svg], { type: 'image/svg+xml' });
}

/**
 * Aynı çoklu içe aktarma oturumunda birden fazla `.sahife.json` dosyasının
 * aynı `bookId` üzerinde çakışmasını önler; çakışma yoksa paketin kendi `bookId`'sini korur.
 */
export function resolveImportedProjectId(
  bookId: string,
  usedIds: Set<string>,
): { projectId: string; warning?: string } {
  const base = bookId.trim() || 'book_sahife-kitap';
  if (!usedIds.has(base)) {
    usedIds.add(base);
    return { projectId: base };
  }
  let suffix = 2;
  while (usedIds.has(`${base}_${suffix}`)) suffix += 1;
  const projectId = `${base}_${suffix}`;
  usedIds.add(projectId);
  return {
    projectId,
    warning: `bookId çakışması (${base}); çoklu dosya karışmasını önlemek için ${projectId} olarak ayrıldı.`,
  };
}

/**
 * Doğrulanmış `AdabKitaplikBook` (`.sahife.json`) içeriğini editör ve çeviri kuyruğuyla
 * doğrudan uyumlu `BookPage[]` listesine dönüştürür. Tüm blok ve medrese alanları korunur.
 * `projectId` verilmezse eski oturum kimliği yerine paketin kendi `bookId` değeri kullanılır.
 */
export function convertAdabBookToBookPages(
  book: AdabKitaplikBook,
  projectId?: string,
  startOrder = 0,
): BookPage[] {
  const resolvedProjectId = projectId?.trim() || book.bookId;
  const now = Date.now();
  return book.pages.map((page, idx) => {
    const order = startOrder + idx;
    const width = page.width > 0 ? page.width : 900;
    const height = page.height > 0 ? page.height : 1200;
    const placeholder = createImportedPlaceholderBlob(
      width,
      height,
      page.pageNumber,
      book.title,
    );
    const idBase = `page_${now}_${idx}_${Math.random().toString(36).slice(2, 6)}`;

    return {
      id: idBase,
      projectId: resolvedProjectId,
      order,
      imageBlob: placeholder,
      ocrImageBlob: placeholder,
      thumbnailBlob: placeholder,
      filterApplied: false,
      width,
      height,
      status: page.blocks.length > 0 ? 'done' : 'idle',
      retries: 0,
      detectedLanguage: page.detectedLanguage,
      ...(page.ilimEtiketi !== undefined ? { ilimEtiketi: page.ilimEtiketi } : {}),
      ...(page.soruCevapKartlari !== undefined
        ? { soruCevapKartlari: page.soruCevapKartlari.map((c) => ({ ...c })) }
        : {}),
      blocks: page.blocks.map((blk) => ({
        id: blk.id,
        type: blk.type,
        location: blk.location,
        dir: blk.dir,
        text: blk.text,
        ...(blk.translation ? { translation: blk.translation } : {}),
        ...(blk.footnoteMarker !== undefined
          ? { footnoteMarker: blk.footnoteMarker }
          : {}),
        ...(blk.kirikMana !== undefined
          ? { kirikMana: blk.kirikMana.map((m) => ({ ...m })) }
          : {}),
        ...(blk.terkipNotu !== undefined ? { terkipNotu: blk.terkipNotu } : {}),
        ...(blk.topluMana !== undefined ? { topluMana: blk.topluMana } : {}),
        ...(blk.ilimEtiketi !== undefined ? { ilimEtiketi: blk.ilimEtiketi } : {}),
        ...(blk.soruCevapKartlari !== undefined
          ? { soruCevapKartlari: blk.soruCevapKartlari.map((c) => ({ ...c })) }
          : {}),
      })),
      createdAt: now,
      updatedAt: now,
    };
  });
}
