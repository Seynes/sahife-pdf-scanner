import type {
  BlockLocation,
  BlockType,
  BookPage,
  BookProject,
  DetectedLanguage,
  KirikManaEntry,
  OcrBlock,
  OcrMode,
  PageStatus,
  QuadPoints,
  SoruCevapKarti,
  TextDirection,
} from '../types';
import { SahifeError } from './errors';
import {
  applyValidatedRestoreAtomic,
  computeSnapshotChecksum,
  exportAllLibraryRecords,
  getActiveProjectId,
  getCurrentDbVersion,
  setActiveProjectId,
  type StorageBackupSnapshot,
} from './storage';

export const FULL_BACKUP_SCHEMA = 'sahife-full-backup-v2' as const;
export const LEGACY_BACKUP_SCHEMA = 'sahife-storage-backup-v1' as const;
export const LIBRARY_EXPORT_SCHEMA = 'sahife-library-v1' as const;
export const BACKUP_FORMAT_VERSION = 2;

const VIEW_MODE_KEY = 'sahife_home_view_mode';

const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/svg+xml',
]);

const ALLOWED_BLOCK_TYPES = new Set<BlockType>([
  'heading',
  'subheading',
  'paragraph',
  'footnote',
  'hasiye',
  'interlinear',
]);

const ALLOWED_BLOCK_LOCATIONS = new Set<BlockLocation>([
  'main',
  'top_margin',
  'bottom_margin',
  'right_margin',
  'left_margin',
  'interlinear',
]);

const ALLOWED_PAGE_STATUSES = new Set<PageStatus>([
  'idle',
  'queued',
  'processing',
  'done',
  'error',
]);

const ALLOWED_DETECTED_LANGS = new Set<DetectedLanguage>(['tr', 'ar', 'mixed', 'other']);
const ALLOWED_DIRECTIONS = new Set<TextDirection>(['ltr', 'rtl']);

export type BackupHashAlgorithm = 'sha256' | 'fnv1a';

export interface SerializedBlobAsset {
  mimeType: string;
  byteLength: number;
  sha256: string;
  dataBase64: string;
}

export interface SerializedProjectRecord {
  id: string;
  title: string;
  folder?: string;
  tags?: string[];
  defaultOcrMode?: OcrMode;
  defaultSourceLang?: string;
  defaultTargetLang?: string;
  createdAt: number;
  updatedAt: number;
  coverAsset?: SerializedBlobAsset;
}

export interface SerializedPageRecord {
  id: string;
  projectId: string;
  order: number;
  width: number;
  height: number;
  status: PageStatus;
  error?: string;
  retries: number;
  detectedLanguage?: DetectedLanguage;
  corners?: QuadPoints;
  filterApplied?: boolean;
  blocks: OcrBlock[];
  ilimEtiketi?: string;
  soruCevapKartlari?: SoruCevapKarti[];
  translationError?: string;
  createdAt: number;
  updatedAt: number;
  imageAsset?: SerializedBlobAsset;
  ocrImageAsset?: SerializedBlobAsset;
  thumbnailAsset?: SerializedBlobAsset;
  rawImageAsset?: SerializedBlobAsset;
}

export interface BackupUserSettings {
  activeProjectId?: string;
  viewMode?: 'grid' | 'list';
  defaultOcrMode?: OcrMode;
  defaultSourceLang?: string;
  defaultTargetLang?: string;
  otaTranscription?: boolean;
}

export interface SahifeFullBackupV2 {
  schema: typeof FULL_BACKUP_SCHEMA;
  formatVersion: number;
  dbVersion: number;
  createdAt: string;
  includesImages: boolean;
  includesRawFrames: boolean;
  hashAlgorithm: BackupHashAlgorithm;
  integrityHash: string;
  settings: BackupUserSettings;
  projects: SerializedProjectRecord[];
  pages: SerializedPageRecord[];
  warnings?: string[];
}

export type BackupCompatibilityStatus =
  | 'exact'
  | 'legacy_upgraded'
  | 'library_export_only'
  | 'incompatible_future'
  | 'unknown_schema';

export interface BackupValidationReport {
  ok: boolean;
  schema: string | null;
  compatibility: BackupCompatibilityStatus;
  hashAlgorithm: BackupHashAlgorithm | null;
  hashVerified: boolean;
  projectCount: number;
  pageCount: number;
  imageCount: number;
  totalImageBytes: number;
  orphanPages: number;
  duplicateIds: number;
  corruptAssets: number;
  hasSettings: boolean;
  warnings: string[];
  errors: string[];
  normalizedBackup?: SahifeFullBackupV2;
}

export interface BuildBackupOptions {
  includeImages?: boolean;
  includeRawCameraFrames?: boolean;
  settings?: BackupUserSettings;
  onProgress?: (label: string, current: number, total: number) => void;
}

export interface RestoreExecutionResult {
  projectCount: number;
  pageCount: number;
  imageCount: number;
  settingsRestored: boolean;
  warnings: string[];
  preRestoreProjectCount: number;
  preRestorePageCount: number;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const cleaned = b64.replace(/\s+/g, '');
  if (!cleaned) return new Uint8Array(0);
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(cleaned, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength).slice();
  }
  const binary = atob(cleaned);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function fnv1aHexBytes(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export async function computeBytesHash(
  bytes: Uint8Array,
): Promise<{ algorithm: BackupHashAlgorithm; hash: string }> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle && typeof subtle.digest === 'function') {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const digest = await subtle.digest('SHA-256', copy.buffer as ArrayBuffer);
    return { algorithm: 'sha256', hash: bytesToHex(new Uint8Array(digest)) };
  }
  return { algorithm: 'fnv1a', hash: fnv1aHexBytes(bytes) };
}

export async function computeTextHash(
  text: string,
): Promise<{ algorithm: BackupHashAlgorithm; hash: string }> {
  const encoded = new TextEncoder().encode(text);
  return computeBytesHash(encoded);
}

function normalizeMimeType(raw: string | undefined): string {
  const clean = (raw || '').trim().toLowerCase().split(';')[0];
  return ALLOWED_IMAGE_MIMES.has(clean) ? clean : 'image/jpeg';
}

function isLikelyBase64(value: string): boolean {
  if (!value || value.length % 4 !== 0) return false;
  return /^[A-Za-z0-9+/]+={0,2}$/.test(value);
}

function buildCanonicalIntegrityPayload(
  backup: Omit<SahifeFullBackupV2, 'integrityHash' | 'hashAlgorithm'>,
): string {
  const projects = [...backup.projects]
    .map((p) => ({
      id: p.id,
      title: p.title,
      folder: p.folder ?? '',
      tags: p.tags ? [...p.tags].sort() : [],
      defaultOcrMode: p.defaultOcrMode ?? '',
      defaultSourceLang: p.defaultSourceLang ?? '',
      defaultTargetLang: p.defaultTargetLang ?? '',
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      coverSha: p.coverAsset?.sha256 ?? '',
      coverLen: p.coverAsset?.byteLength ?? 0,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  const pages = [...backup.pages]
    .map((g) => ({
      id: g.id,
      projectId: g.projectId,
      order: g.order,
      width: g.width,
      height: g.height,
      status: g.status,
      detectedLanguage: g.detectedLanguage ?? '',
      ilimEtiketi: g.ilimEtiketi ?? '',
      soruCevapCount: g.soruCevapKartlari?.length ?? 0,
      filterApplied: Boolean(g.filterApplied),
      updatedAt: g.updatedAt,
      blocks: g.blocks.map((b) => ({
        id: b.id,
        type: b.type,
        location: b.location ?? 'main',
        dir: b.dir,
        text: b.text,
        originalOcrText: b.originalOcrText ?? '',
        translation: b.translation ?? '',
        terkipNotu: b.terkipNotu ?? '',
        topluMana: b.topluMana ?? '',
        ilimEtiketi: b.ilimEtiketi ?? '',
        kirikManaCount: b.kirikMana?.length ?? 0,
        soruCevapCount: b.soruCevapKartlari?.length ?? 0,
      })),
      imageSha: g.imageAsset?.sha256 ?? '',
      ocrImageSha: g.ocrImageAsset?.sha256 ?? '',
      thumbSha: g.thumbnailAsset?.sha256 ?? '',
      rawSha: g.rawImageAsset?.sha256 ?? '',
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  return JSON.stringify({
    schema: backup.schema,
    formatVersion: backup.formatVersion,
    dbVersion: backup.dbVersion,
    includesImages: backup.includesImages,
    settings: {
      activeProjectId: backup.settings.activeProjectId ?? '',
      viewMode: backup.settings.viewMode ?? '',
      defaultOcrMode: backup.settings.defaultOcrMode ?? '',
      defaultSourceLang: backup.settings.defaultSourceLang ?? '',
      defaultTargetLang: backup.settings.defaultTargetLang ?? '',
      otaTranscription: Boolean(backup.settings.otaTranscription),
    },
    projects,
    pages,
  });
}

export async function serializeBlobAsset(
  blob: Blob | undefined,
): Promise<SerializedBlobAsset | undefined> {
  if (!(blob instanceof Blob) || blob.size === 0) return undefined;
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const { hash } = await computeBytesHash(bytes);
  return {
    mimeType: normalizeMimeType(blob.type),
    byteLength: bytes.byteLength,
    sha256: hash,
    dataBase64: bytesToBase64(bytes),
  };
}

export async function deserializeAndVerifyBlobAsset(
  asset: SerializedBlobAsset,
  label: string,
): Promise<{ ok: true; blob: Blob } | { ok: false; reason: string }> {
  if (!asset || typeof asset !== 'object') {
    return { ok: false, reason: `${label}: geçersiz görsel varlık nesnesi.` };
  }
  if (typeof asset.dataBase64 !== 'string' || !isLikelyBase64(asset.dataBase64)) {
    return { ok: false, reason: `${label}: bozuk base64 görsel verisi.` };
  }
  if (!ALLOWED_IMAGE_MIMES.has((asset.mimeType || '').toLowerCase())) {
    return { ok: false, reason: `${label}: desteklenmeyen görsel MIME türü (${asset.mimeType}).` };
  }
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(asset.dataBase64);
  } catch {
    return { ok: false, reason: `${label}: görsel verisi çözümlenemedi.` };
  }
  if (bytes.byteLength === 0 || bytes.byteLength !== asset.byteLength) {
    return { ok: false, reason: `${label}: dosya boyutu uyuşmuyor (beklenen ${asset.byteLength}, okunan ${bytes.byteLength}).` };
  }
  const { hash } = await computeBytesHash(bytes);
  if (typeof asset.sha256 !== 'string' || asset.sha256 !== hash) {
    return { ok: false, reason: `${label}: dosya bütünlük hash kontrolü başarısız oldu.` };
  }
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return { ok: true, blob: new Blob([copy], { type: asset.mimeType.toLowerCase() }) };
}

function isValidKirikManaArray(value: unknown): value is KirikManaEntry[] {
  if (value === undefined) return true;
  if (!Array.isArray(value)) return false;
  return value.every(
    (item) =>
      item &&
      typeof item === 'object' &&
      typeof (item as KirikManaEntry).id === 'string' &&
      typeof (item as KirikManaEntry).source === 'string' &&
      typeof (item as KirikManaEntry).meaning === 'string',
  );
}

function isValidSoruCevapArray(value: unknown): value is SoruCevapKarti[] {
  if (value === undefined) return true;
  if (!Array.isArray(value)) return false;
  return value.every(
    (item) =>
      item &&
      typeof item === 'object' &&
      typeof (item as SoruCevapKarti).id === 'string' &&
      typeof (item as SoruCevapKarti).soru === 'string' &&
      typeof (item as SoruCevapKarti).cevap === 'string',
  );
}

function isValidOcrBlock(value: unknown): value is OcrBlock {
  if (!value || typeof value !== 'object') return false;
  const b = value as Partial<OcrBlock>;
  if (typeof b.id !== 'string' || b.id.trim().length === 0) return false;
  if (typeof b.text !== 'string') return false;
  if (!b.type || !ALLOWED_BLOCK_TYPES.has(b.type)) return false;
  if (!b.dir || !ALLOWED_DIRECTIONS.has(b.dir)) return false;
  if (b.location !== undefined && !ALLOWED_BLOCK_LOCATIONS.has(b.location)) return false;
  if (b.originalOcrText !== undefined && typeof b.originalOcrText !== 'string') return false;
  if (b.translation !== undefined && typeof b.translation !== 'string') return false;
  if (!isValidKirikManaArray(b.kirikMana)) return false;
  if (!isValidSoruCevapArray(b.soruCevapKartlari)) return false;
  return true;
}

function isValidSerializedProject(value: unknown): value is SerializedProjectRecord {
  if (!value || typeof value !== 'object') return false;
  const p = value as Partial<SerializedProjectRecord>;
  return (
    typeof p.id === 'string' &&
    p.id.trim().length > 0 &&
    typeof p.title === 'string' &&
    typeof p.createdAt === 'number' &&
    Number.isFinite(p.createdAt) &&
    typeof p.updatedAt === 'number' &&
    Number.isFinite(p.updatedAt) &&
    (p.tags === undefined || (Array.isArray(p.tags) && p.tags.every((t) => typeof t === 'string')))
  );
}

function isValidSerializedPage(value: unknown): value is SerializedPageRecord {
  if (!value || typeof value !== 'object') return false;
  const p = value as Partial<SerializedPageRecord>;
  return (
    typeof p.id === 'string' &&
    p.id.trim().length > 0 &&
    typeof p.projectId === 'string' &&
    p.projectId.trim().length > 0 &&
    typeof p.order === 'number' &&
    Number.isFinite(p.order) &&
    p.order >= 0 &&
    typeof p.width === 'number' &&
    Number.isFinite(p.width) &&
    p.width >= 0 &&
    typeof p.height === 'number' &&
    Number.isFinite(p.height) &&
    p.height >= 0 &&
    typeof p.status === 'string' &&
    ALLOWED_PAGE_STATUSES.has(p.status as PageStatus) &&
    (p.detectedLanguage === undefined || ALLOWED_DETECTED_LANGS.has(p.detectedLanguage)) &&
    Array.isArray(p.blocks) &&
    p.blocks.every(isValidOcrBlock) &&
    isValidSoruCevapArray(p.soruCevapKartlari)
  );
}

/**
 * Yalnızca hassas olmayan arayüz tercihlerini güvenli biçimde okur.
 * API anahtarları veya tokenlar kesinlikle yedeklenmez.
 */
export function collectSafeUserSettings(
  override?: BackupUserSettings,
): BackupUserSettings {
  const settings: BackupUserSettings = {};
  const activeId = override?.activeProjectId ?? getActiveProjectId() ?? undefined;
  if (activeId && activeId.trim().length > 0) {
    settings.activeProjectId = activeId.trim();
  }
  if (override?.viewMode === 'grid' || override?.viewMode === 'list') {
    settings.viewMode = override.viewMode;
  } else {
    try {
      const savedView = localStorage.getItem(VIEW_MODE_KEY);
      if (savedView === 'grid' || savedView === 'list') {
        settings.viewMode = savedView;
      }
    } catch {
      // Depolama erişim kısıtı varsa sessizce atla
    }
  }
  if (override?.defaultOcrMode === 'standard' || override?.defaultOcrMode === 'manuscript') {
    settings.defaultOcrMode = override.defaultOcrMode;
  }
  if (typeof override?.defaultSourceLang === 'string' && override.defaultSourceLang.trim()) {
    settings.defaultSourceLang = override.defaultSourceLang.trim().slice(0, 16);
  }
  if (typeof override?.defaultTargetLang === 'string' && override.defaultTargetLang.trim()) {
    settings.defaultTargetLang = override.defaultTargetLang.trim().slice(0, 16);
  }
  if (typeof override?.otaTranscription === 'boolean') {
    settings.otaTranscription = override.otaTranscription;
  }
  return settings;
}

/**
 * Yalnızca izin verilen kullanıcı arayüzü tercihlerini geri yükler.
 */
export function applySafeUserSettings(settings: BackupUserSettings | undefined): boolean {
  if (!settings || typeof settings !== 'object') return false;
  let applied = false;
  if (typeof settings.activeProjectId === 'string' && settings.activeProjectId.trim().length > 0) {
    setActiveProjectId(settings.activeProjectId.trim());
    applied = true;
  }
  if (settings.viewMode === 'grid' || settings.viewMode === 'list') {
    try {
      localStorage.setItem(VIEW_MODE_KEY, settings.viewMode);
      applied = true;
    } catch {
      // Kota/erişim kısıtı
    }
  }
  return applied;
}

/**
 * Bellek içi kitap/sayfa dizilerinden SHA-256 doğrulamalı tam yedek nesnesi oluşturur.
 * Hem tarayıcıda hem de Node.js testlerinde doğrudan çağrılabilir.
 */
export async function buildFullBackupFromRecords(
  projects: BookProject[],
  pages: BookPage[],
  options: BuildBackupOptions = {},
): Promise<SahifeFullBackupV2> {
  const includeImages = options.includeImages ?? true;
  const includeRawFrames = includeImages && (options.includeRawCameraFrames ?? false);
  const warnings: string[] = [];

  const totalSteps = projects.length + pages.length;
  let doneSteps = 0;

  const serializedProjects: SerializedProjectRecord[] = [];
  for (const proj of projects) {
    const coverAsset = includeImages ? await serializeBlobAsset(proj.coverBlob) : undefined;
    serializedProjects.push({
      id: proj.id,
      title: proj.title,
      ...(proj.folder !== undefined ? { folder: proj.folder } : {}),
      ...(proj.tags !== undefined ? { tags: [...proj.tags] } : {}),
      ...(proj.defaultOcrMode !== undefined ? { defaultOcrMode: proj.defaultOcrMode } : {}),
      ...(proj.defaultSourceLang !== undefined ? { defaultSourceLang: proj.defaultSourceLang } : {}),
      ...(proj.defaultTargetLang !== undefined ? { defaultTargetLang: proj.defaultTargetLang } : {}),
      createdAt: proj.createdAt,
      updatedAt: proj.updatedAt,
      ...(coverAsset ? { coverAsset } : {}),
    });
    doneSteps += 1;
    options.onProgress?.('Kitap bilgileri paketleniyor...', doneSteps, Math.max(1, totalSteps));
  }

  const serializedPages: SerializedPageRecord[] = [];
  for (const page of pages) {
    let imageAsset: SerializedBlobAsset | undefined;
    let ocrImageAsset: SerializedBlobAsset | undefined;
    let thumbnailAsset: SerializedBlobAsset | undefined;
    let rawImageAsset: SerializedBlobAsset | undefined;

    if (includeImages) {
      imageAsset = await serializeBlobAsset(page.imageBlob);
      if (page.ocrImageBlob && page.ocrImageBlob !== page.imageBlob) {
        ocrImageAsset = await serializeBlobAsset(page.ocrImageBlob);
      }
      if (page.thumbnailBlob && page.thumbnailBlob !== page.imageBlob) {
        thumbnailAsset = await serializeBlobAsset(page.thumbnailBlob);
      }
      if (includeRawFrames && page.rawImageBlob && page.rawImageBlob !== page.imageBlob) {
        rawImageAsset = await serializeBlobAsset(page.rawImageBlob);
      }
      if (!imageAsset) {
        warnings.push(`Sayfa ${page.order + 1} (${page.id}) için görsel bulunamadı veya boş.`);
      }
    }

    serializedPages.push({
      id: page.id,
      projectId: page.projectId,
      order: page.order,
      width: page.width,
      height: page.height,
      status: page.status === 'processing' || page.status === 'queued' ? 'idle' : page.status,
      ...(page.error !== undefined ? { error: page.error } : {}),
      retries: page.retries,
      ...(page.detectedLanguage !== undefined ? { detectedLanguage: page.detectedLanguage } : {}),
      ...(page.corners !== undefined ? { corners: page.corners } : {}),
      ...(page.filterApplied !== undefined ? { filterApplied: page.filterApplied } : {}),
      blocks: page.blocks.map((b) => ({ ...b })),
      ...(page.ilimEtiketi !== undefined ? { ilimEtiketi: page.ilimEtiketi } : {}),
      ...(page.soruCevapKartlari !== undefined
        ? { soruCevapKartlari: page.soruCevapKartlari.map((c) => ({ ...c })) }
        : {}),
      ...(page.translationError !== undefined ? { translationError: page.translationError } : {}),
      createdAt: page.createdAt,
      updatedAt: page.updatedAt,
      ...(imageAsset ? { imageAsset } : {}),
      ...(ocrImageAsset ? { ocrImageAsset } : {}),
      ...(thumbnailAsset ? { thumbnailAsset } : {}),
      ...(rawImageAsset ? { rawImageAsset } : {}),
    });

    doneSteps += 1;
    options.onProgress?.('Sayfalar ve görseller doğrulanıyor...', doneSteps, Math.max(1, totalSteps));
  }

  const unsigned: Omit<SahifeFullBackupV2, 'integrityHash' | 'hashAlgorithm'> = {
    schema: FULL_BACKUP_SCHEMA,
    formatVersion: BACKUP_FORMAT_VERSION,
    dbVersion: getCurrentDbVersion(),
    createdAt: new Date().toISOString(),
    includesImages: includeImages,
    includesRawFrames: includeRawFrames,
    settings: collectSafeUserSettings(options.settings),
    projects: serializedProjects,
    pages: serializedPages,
    ...(warnings.length > 0 ? { warnings } : {}),
  };

  const { algorithm, hash } = await computeTextHash(buildCanonicalIntegrityPayload(unsigned));
  return {
    ...unsigned,
    hashAlgorithm: algorithm,
    integrityHash: hash,
  };
}

/**
 * Yerel IndexedDB'deki tüm kitaplığı tutarlı bir `readonly` transaction ile okuyup
 * indirilebilir tam yedek paketine dönüştürür.
 */
export async function exportFullBackup(
  options: BuildBackupOptions = {},
): Promise<SahifeFullBackupV2> {
  const raw = await exportAllLibraryRecords();
  const backup = await buildFullBackupFromRecords(raw.projects, raw.pages, options);
  const warnings = [...(backup.warnings ?? [])];
  if (raw.skippedCorruptProjects > 0) {
    warnings.push(`Yerel veritabanında ${raw.skippedCorruptProjects} bozuk kitap kaydı yedeğe dahil edilmedi.`);
  }
  if (raw.skippedCorruptPages > 0) {
    warnings.push(`Yerel veritabanında ${raw.skippedCorruptPages} bozuk sayfa kaydı yedeğe dahil edilmedi.`);
  }
  return warnings.length > 0 ? { ...backup, warnings } : backup;
}

export function triggerBackupDownload(backup: SahifeFullBackupV2): { fileName: string; byteSize: number } {
  const json = JSON.stringify(backup);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const dateStamp = new Date().toISOString().slice(0, 10);
  const suffix = backup.includesImages ? 'tam' : 'hafif';
  const fileName = `sahife-yedek-${suffix}-${dateStamp}.sahife-backup.json`;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2000);

  return { fileName, byteSize: blob.size };
}

/**
 * Bilinmeyen bir yedek JSON'unu (v2, eski v1, tek kitap export veya bozuk veri)
 * IndexedDB'ye tek bir bayt bile yazmadan kapsamlı biçimde doğrular.
 */
export async function validateFullBackup(input: unknown): Promise<BackupValidationReport> {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {
      ok: false,
      schema: null,
      compatibility: 'unknown_schema',
      hashAlgorithm: null,
      hashVerified: false,
      projectCount: 0,
      pageCount: 0,
      imageCount: 0,
      totalImageBytes: 0,
      orphanPages: 0,
      duplicateIds: 0,
      corruptAssets: 0,
      hasSettings: false,
      warnings: [],
      errors: ['Yedek dosyası geçerli bir JSON nesnesi değil veya bozulmuş.'],
    };
  }

  const rec = input as Record<string, unknown>;
  const schema = typeof rec.schema === 'string' ? rec.schema : null;

  if (schema === LIBRARY_EXPORT_SCHEMA) {
    return {
      ok: false,
      schema,
      compatibility: 'library_export_only',
      hashAlgorithm: null,
      hashVerified: false,
      projectCount: 1,
      pageCount: Array.isArray(rec.pages) ? rec.pages.length : 0,
      imageCount: 0,
      totalImageBytes: 0,
      orphanPages: 0,
      duplicateIds: 0,
      corruptAssets: 0,
      hasSettings: false,
      warnings: [],
      errors: [
        'Bu dosya tek kitaplık metin çıktısıdır (sahife-library-v1). Tam geri yükleme yerine Panel > İçe Aktar bölümünü kullanın.',
      ],
    };
  }

  if (schema === LEGACY_BACKUP_SCHEMA) {
    const legacy = rec as Partial<StorageBackupSnapshot>;
    if (!Array.isArray(legacy.projects) || !Array.isArray(legacy.pages)) {
      return {
        ok: false,
        schema,
        compatibility: 'legacy_upgraded',
        hashAlgorithm: 'fnv1a',
        hashVerified: false,
        projectCount: 0,
        pageCount: 0,
        imageCount: 0,
        totalImageBytes: 0,
        orphanPages: 0,
        duplicateIds: 0,
        corruptAssets: 0,
        hasSettings: false,
        warnings: [],
        errors: ['Eski v1 yedekte kitap veya sayfa listesi eksik.'],
      };
    }

    const legacyProjects = legacy.projects as BookProject[];
    const legacyPages = legacy.pages as BookPage[];
    const expected = computeSnapshotChecksum(legacyProjects, legacyPages);
    const hashOk = typeof legacy.checksum === 'string' && legacy.checksum === expected;
    if (!hashOk) {
      errors.push('Eski v1 yedek bütünlük kontrolü (checksum) başarısız oldu.');
    }

    const projIds = new Set<string>();
    let duplicateIds = 0;
    for (const p of legacyProjects) {
      if (!p || typeof p.id !== 'string' || !p.id.trim() || typeof p.title !== 'string') {
        errors.push('Eski v1 yedekte bozuk kitap kaydı tespit edildi.');
        continue;
      }
      if (projIds.has(p.id)) duplicateIds += 1;
      projIds.add(p.id);
    }

    let orphanPages = 0;
    const pageIds = new Set<string>();
    for (const g of legacyPages) {
      if (!g || typeof g.id !== 'string' || !g.id.trim() || typeof g.projectId !== 'string') {
        errors.push('Eski v1 yedekte bozuk sayfa kaydı tespit edildi.');
        continue;
      }
      if (pageIds.has(g.id)) duplicateIds += 1;
      pageIds.add(g.id);
      if (!projIds.has(g.projectId)) orphanPages += 1;
    }

    if (duplicateIds > 0) errors.push(`Yedekte ${duplicateIds} yinelenen kimlik tespit edildi.`);
    if (orphanPages > 0) errors.push(`Yedekte bağlı kitabı eksik ${orphanPages} yetim sayfa bulundu.`);

    if (errors.length > 0) {
      return {
        ok: false,
        schema,
        compatibility: 'legacy_upgraded',
        hashAlgorithm: 'fnv1a',
        hashVerified: hashOk,
        projectCount: legacyProjects.length,
        pageCount: legacyPages.length,
        imageCount: 0,
        totalImageBytes: 0,
        orphanPages,
        duplicateIds,
        corruptAssets: 0,
        hasSettings: false,
        warnings,
        errors,
      };
    }

    warnings.push('Eski v1 yedek biçimi algılandı; görsel ve ayar içermeyebilir, v2 biçimine yükseltilerek geri yüklenecek.');
    const upgraded = await buildFullBackupFromRecords(legacyProjects, legacyPages, {
      includeImages: false,
    });
    return {
      ok: true,
      schema,
      compatibility: 'legacy_upgraded',
      hashAlgorithm: 'fnv1a',
      hashVerified: true,
      projectCount: upgraded.projects.length,
      pageCount: upgraded.pages.length,
      imageCount: 0,
      totalImageBytes: 0,
      orphanPages: 0,
      duplicateIds: 0,
      corruptAssets: 0,
      hasSettings: false,
      warnings,
      errors: [],
      normalizedBackup: upgraded,
    };
  }

  if (schema !== FULL_BACKUP_SCHEMA) {
    return {
      ok: false,
      schema,
      compatibility: 'unknown_schema',
      hashAlgorithm: null,
      hashVerified: false,
      projectCount: 0,
      pageCount: 0,
      imageCount: 0,
      totalImageBytes: 0,
      orphanPages: 0,
      duplicateIds: 0,
      corruptAssets: 0,
      hasSettings: false,
      warnings: [],
      errors: ['Tanınmayan veya uyumsuz yedek dosyası biçimi.'],
    };
  }

  const dbVersion = typeof rec.dbVersion === 'number' ? rec.dbVersion : 0;
  const formatVersion = typeof rec.formatVersion === 'number' ? rec.formatVersion : 0;
  if (dbVersion > getCurrentDbVersion() || formatVersion > BACKUP_FORMAT_VERSION) {
    return {
      ok: false,
      schema,
      compatibility: 'incompatible_future',
      hashAlgorithm: null,
      hashVerified: false,
      projectCount: Array.isArray(rec.projects) ? rec.projects.length : 0,
      pageCount: Array.isArray(rec.pages) ? rec.pages.length : 0,
      imageCount: 0,
      totalImageBytes: 0,
      orphanPages: 0,
      duplicateIds: 0,
      corruptAssets: 0,
      hasSettings: false,
      warnings: [],
      errors: [
        'Bu yedek daha yeni bir Sahife sürümüyle oluşturulmuş. Veri kaybını önlemek için uygulamayı güncelleyin.',
      ],
    };
  }

  if (!Array.isArray(rec.projects) || !Array.isArray(rec.pages)) {
    return {
      ok: false,
      schema,
      compatibility: 'exact',
      hashAlgorithm: null,
      hashVerified: false,
      projectCount: 0,
      pageCount: 0,
      imageCount: 0,
      totalImageBytes: 0,
      orphanPages: 0,
      duplicateIds: 0,
      corruptAssets: 0,
      hasSettings: false,
      warnings: [],
      errors: ['Yedekteki kitap veya sayfa listesi eksik veya bozuk.'],
    };
  }

  const projects: SerializedProjectRecord[] = [];
  const pages: SerializedPageRecord[] = [];
  const projectIds = new Set<string>();
  const pageIds = new Set<string>();
  let duplicateIds = 0;
  let orphanPages = 0;
  let imageCount = 0;
  let totalImageBytes = 0;
  let corruptAssets = 0;

  for (const rawProj of rec.projects) {
    if (!isValidSerializedProject(rawProj)) {
      errors.push('Yedekte geçersiz veya eksik alanlı bir kitap kaydı var.');
      continue;
    }
    if (projectIds.has(rawProj.id)) {
      duplicateIds += 1;
      continue;
    }
    projectIds.add(rawProj.id);
    if (rawProj.coverAsset) {
      const check = await deserializeAndVerifyBlobAsset(rawProj.coverAsset, `Kapak (${rawProj.title})`);
      if (!check.ok) {
        corruptAssets += 1;
        errors.push(check.reason);
      } else {
        imageCount += 1;
        totalImageBytes += rawProj.coverAsset.byteLength;
      }
    }
    projects.push(rawProj);
  }

  for (const rawPage of rec.pages) {
    if (!isValidSerializedPage(rawPage)) {
      errors.push('Yedekte geçersiz veya bozuk bir sayfa/OCR kaydı var.');
      continue;
    }
    if (pageIds.has(rawPage.id)) {
      duplicateIds += 1;
      continue;
    }
    pageIds.add(rawPage.id);
    if (!projectIds.has(rawPage.projectId)) {
      orphanPages += 1;
    }

    const assetPairs: Array<[string, SerializedBlobAsset | undefined]> = [
      [`Sayfa ${rawPage.order + 1} görseli`, rawPage.imageAsset],
      [`Sayfa ${rawPage.order + 1} OCR görseli`, rawPage.ocrImageAsset],
      [`Sayfa ${rawPage.order + 1} küçük resmi`, rawPage.thumbnailAsset],
      [`Sayfa ${rawPage.order + 1} ham görüntüsü`, rawPage.rawImageAsset],
    ];
    for (const [label, asset] of assetPairs) {
      if (!asset) continue;
      const check = await deserializeAndVerifyBlobAsset(asset, label);
      if (!check.ok) {
        corruptAssets += 1;
        errors.push(check.reason);
      } else {
        imageCount += 1;
        totalImageBytes += asset.byteLength;
      }
    }
    pages.push(rawPage);
  }

  if (duplicateIds > 0) errors.push(`Yedekte ${duplicateIds} yinelenen kimlik tespit edildi.`);
  if (orphanPages > 0) errors.push(`Yedekte bağlı kitabı bulunmayan ${orphanPages} yetim sayfa bulundu.`);

  const rawSettings =
    rec.settings && typeof rec.settings === 'object' && !Array.isArray(rec.settings)
      ? (rec.settings as BackupUserSettings)
      : {};
  const hasSettings = Object.keys(rawSettings).length > 0;
  const hashAlgorithm: BackupHashAlgorithm =
    rec.hashAlgorithm === 'fnv1a' ? 'fnv1a' : 'sha256';
  const candidateUnsigned: Omit<SahifeFullBackupV2, 'integrityHash' | 'hashAlgorithm'> = {
    schema: FULL_BACKUP_SCHEMA,
    formatVersion,
    dbVersion,
    createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : new Date().toISOString(),
    includesImages: Boolean(rec.includesImages),
    includesRawFrames: Boolean(rec.includesRawFrames),
    settings: rawSettings,
    projects,
    pages,
  };

  let hashVerified = false;
  if (errors.length === 0) {
    const canonical = buildCanonicalIntegrityPayload(candidateUnsigned);
    if (hashAlgorithm === 'sha256' && globalThis.crypto?.subtle) {
      const { hash } = await computeTextHash(canonical);
      hashVerified = typeof rec.integrityHash === 'string' && rec.integrityHash === hash;
    } else if (hashAlgorithm === 'fnv1a') {
      const hash = fnv1aHexBytes(new TextEncoder().encode(canonical));
      hashVerified = typeof rec.integrityHash === 'string' && rec.integrityHash === hash;
    }
    if (!hashVerified) {
      errors.push('Yedek dosyası bütünlük özeti (SHA-256) eşleşmiyor. Dosya değiştirilmiş veya bozulmuş olabilir.');
    }
  }

  if (!candidateUnsigned.includesImages) {
    warnings.push('Bu hafif bir yedektir; sayfa görselleri içermediği için yalnızca metin, yapı ve ayarlar geri yüklenir.');
  }

  const normalizedBackup: SahifeFullBackupV2 | undefined =
    errors.length === 0
      ? {
          ...candidateUnsigned,
          hashAlgorithm,
          integrityHash: String(rec.integrityHash),
        }
      : undefined;

  return {
    ok: errors.length === 0 && hashVerified,
    schema,
    compatibility: 'exact',
    hashAlgorithm,
    hashVerified,
    projectCount: projects.length,
    pageCount: pages.length,
    imageCount,
    totalImageBytes,
    orphanPages,
    duplicateIds,
    corruptAssets,
    hasSettings,
    warnings,
    errors,
    normalizedBackup,
  };
}

function createMinimalPlaceholderBlob(pageNumber: number): Blob {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1100" viewBox="0 0 800 1100"><rect width="100%" height="100%" fill="#F8FAFC"/><rect x="32" y="32" width="736" height="1036" rx="16" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="2" stroke-dasharray="10 8"/><text x="400" y="535" text-anchor="middle" font-family="sans-serif" font-size="32" font-weight="700" fill="#10243D">Sayfa ${pageNumber}</text><text x="400" y="575" text-anchor="middle" font-family="sans-serif" font-size="18" fill="#52606D">Hafif yedekten geri yuklendi</text></svg>`;
  return new Blob([svg], { type: 'image/svg+xml' });
}

export async function parseBackupFileJson(file: File): Promise<unknown> {
  if (!file || file.size === 0) {
    throw new SahifeError({
      code: 'VALIDATION_ERROR',
      userMessage: 'Seçilen yedek dosyası boş (0 bayt).',
    });
  }
  const text = await file.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new SahifeError({
      code: 'CORRUPT_DATA',
      userMessage: 'Yedek dosyası okunamadı; JSON yapısı bozuk veya eksik.',
    });
  }
}

/**
 * Doğrulanmış yedeği mevcut kullanıcı verilerini koruyarak güvenli biçimde geri yükler.
 * Önce mevcut veritabanının kurtarma kopyasını alır, ardından tek atomik transaction ile yazar.
 * Herhangi bir hata halinde önceki kitaplık otomatik olarak geri döndürülür.
 */
export async function restoreValidatedBackup(
  input: unknown,
  mode: 'merge' | 'replace' = 'merge',
): Promise<RestoreExecutionResult> {
  const report = await validateFullBackup(input);
  if (!report.ok || !report.normalizedBackup) {
    throw new SahifeError({
      code: 'CHECKSUM_MISMATCH',
      userMessage: report.errors[0] || 'Yedek doğrulaması başarısız oldu; mevcut verilerinize dokunulmadı.',
      details: { errors: report.errors },
    });
  }

  const backup = report.normalizedBackup;

  // Depolama kotası ön kontrolü
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      if (
        typeof est.quota === 'number' &&
        typeof est.usage === 'number' &&
        report.totalImageBytes > 0 &&
        est.quota - est.usage < report.totalImageBytes * 1.15
      ) {
        throw new SahifeError({
          code: 'STORAGE_ERROR',
          userMessage:
            'Cihazda yeterli depolama alanı yok. Mevcut verileriniz korundu; yer açıp tekrar deneyin.',
        });
      }
    }
  } catch (err) {
    if (err instanceof SahifeError) throw err;
  }

  // Geri yükleme öncesi mevcut verinin bellek içi kurtarma kopyası
  const preRestore = await exportAllLibraryRecords();
  const existingPageMap = new Map(preRestore.pages.map((p) => [p.id, p]));

  const restoredProjects: BookProject[] = [];
  let imageCount = 0;
  for (const proj of backup.projects) {
    let coverBlob: Blob | undefined;
    if (proj.coverAsset) {
      const res = await deserializeAndVerifyBlobAsset(proj.coverAsset, `Kapak (${proj.title})`);
      if (!res.ok) {
        throw new SahifeError({ code: 'CORRUPT_DATA', userMessage: res.reason });
      }
      coverBlob = res.blob;
      imageCount += 1;
    }
    restoredProjects.push({
      id: proj.id,
      title: proj.title,
      ...(proj.folder !== undefined ? { folder: proj.folder } : {}),
      ...(proj.tags !== undefined ? { tags: [...proj.tags] } : {}),
      ...(proj.defaultOcrMode !== undefined ? { defaultOcrMode: proj.defaultOcrMode } : {}),
      ...(proj.defaultSourceLang !== undefined ? { defaultSourceLang: proj.defaultSourceLang } : {}),
      ...(proj.defaultTargetLang !== undefined ? { defaultTargetLang: proj.defaultTargetLang } : {}),
      ...(coverBlob ? { coverBlob } : {}),
      createdAt: proj.createdAt,
      updatedAt: proj.updatedAt,
    });
  }

  const restoredPages: BookPage[] = [];
  for (const page of backup.pages) {
    const existing = existingPageMap.get(page.id);
    let imageBlob: Blob | undefined;
    let ocrImageBlob: Blob | undefined;
    let thumbnailBlob: Blob | undefined;
    let rawImageBlob: Blob | undefined;

    if (page.imageAsset) {
      const res = await deserializeAndVerifyBlobAsset(page.imageAsset, `Sayfa ${page.order + 1}`);
      if (!res.ok) throw new SahifeError({ code: 'CORRUPT_DATA', userMessage: res.reason });
      imageBlob = res.blob;
      imageCount += 1;
    } else if (existing?.imageBlob instanceof Blob && existing.imageBlob.size > 0) {
      // Hafif yedek birleştirilirken mevcut sayfa fotoğrafını koru!
      imageBlob = existing.imageBlob;
    } else {
      imageBlob = createMinimalPlaceholderBlob(page.order + 1);
    }

    if (page.ocrImageAsset) {
      const res = await deserializeAndVerifyBlobAsset(page.ocrImageAsset, `Sayfa ${page.order + 1} OCR`);
      if (!res.ok) throw new SahifeError({ code: 'CORRUPT_DATA', userMessage: res.reason });
      ocrImageBlob = res.blob;
      imageCount += 1;
    } else if (page.imageAsset) {
      ocrImageBlob = imageBlob;
    } else if (existing?.ocrImageBlob instanceof Blob && existing.ocrImageBlob.size > 0) {
      ocrImageBlob = existing.ocrImageBlob;
    } else {
      ocrImageBlob = imageBlob;
    }

    if (page.thumbnailAsset) {
      const res = await deserializeAndVerifyBlobAsset(page.thumbnailAsset, `Sayfa ${page.order + 1} önizleme`);
      if (!res.ok) throw new SahifeError({ code: 'CORRUPT_DATA', userMessage: res.reason });
      thumbnailBlob = res.blob;
      imageCount += 1;
    } else if (page.imageAsset) {
      thumbnailBlob = imageBlob;
    } else if (existing?.thumbnailBlob instanceof Blob && existing.thumbnailBlob.size > 0) {
      thumbnailBlob = existing.thumbnailBlob;
    } else {
      thumbnailBlob = imageBlob;
    }

    if (page.rawImageAsset) {
      const res = await deserializeAndVerifyBlobAsset(page.rawImageAsset, `Sayfa ${page.order + 1} ham`);
      if (!res.ok) throw new SahifeError({ code: 'CORRUPT_DATA', userMessage: res.reason });
      rawImageBlob = res.blob;
      imageCount += 1;
    } else if (existing?.rawImageBlob instanceof Blob) {
      rawImageBlob = existing.rawImageBlob;
    }

    restoredPages.push({
      id: page.id,
      projectId: page.projectId,
      order: page.order,
      imageBlob,
      ocrImageBlob,
      thumbnailBlob,
      ...(rawImageBlob ? { rawImageBlob } : {}),
      ...(page.corners !== undefined ? { corners: page.corners } : {}),
      ...(page.filterApplied !== undefined ? { filterApplied: page.filterApplied } : {}),
      width: page.width,
      height: page.height,
      status: page.status,
      ...(page.error !== undefined ? { error: page.error } : {}),
      retries: page.retries,
      ...(page.detectedLanguage !== undefined ? { detectedLanguage: page.detectedLanguage } : {}),
      blocks: page.blocks.map((b) => ({ ...b })),
      ...(page.ilimEtiketi !== undefined ? { ilimEtiketi: page.ilimEtiketi } : {}),
      ...(page.soruCevapKartlari !== undefined
        ? { soruCevapKartlari: page.soruCevapKartlari.map((c) => ({ ...c })) }
        : {}),
      ...(page.translationError !== undefined ? { translationError: page.translationError } : {}),
      createdAt: page.createdAt,
      updatedAt: page.updatedAt,
    });
  }

  const writeRes = await applyValidatedRestoreAtomic(restoredProjects, restoredPages, mode, {
    projects: preRestore.projects,
    pages: preRestore.pages,
  });

  const settingsRestored = applySafeUserSettings(backup.settings);

  return {
    projectCount: writeRes.projectCount,
    pageCount: writeRes.pageCount,
    imageCount,
    settingsRestored,
    warnings: report.warnings,
    preRestoreProjectCount: preRestore.projects.length,
    preRestorePageCount: preRestore.pages.length,
  };
}
