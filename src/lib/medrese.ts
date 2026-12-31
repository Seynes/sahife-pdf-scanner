import type { KirikManaEntry, OcrBlock, SoruCevapKarti } from '../types';

export interface IlimOption {
  id: string;
  label: string;
}

/**
 * Klasik medrese 12 ilim kataloğu.
 * `ilimEtiketi` alanı metin (string) olarak tutulduğu için özel ilim adlarıyla genişletilebilir.
 */
export const CLASSIC_ILIMLER: readonly IlimOption[] = [
  { id: 'sarf', label: 'Sarf' },
  { id: 'nahiv', label: 'Nahiv' },
  { id: 'belagat', label: 'Belâgat' },
  { id: 'mantik', label: 'Mantık' },
  { id: 'akaid_kelam', label: 'Akaid ve Kelâm' },
  { id: 'fikih', label: 'Fıkıh' },
  { id: 'usul_fikih', label: 'Usûl-i Fıkıh' },
  { id: 'hadis', label: 'Hadis' },
  { id: 'tefsir', label: 'Tefsir' },
  { id: 'siyer_tarih', label: 'Siyer ve Tarih' },
  { id: 'ahlak_tasavvuf', label: 'Ahlâk ve Tasavvuf' },
  { id: 'edebiyat_lugat', label: 'Edebiyat ve Lügat' },
] as const;

const ILIM_LABEL_MAP = new Map<string, string>(
  CLASSIC_ILIMLER.map((item) => [item.id, item.label]),
);

export function getIlimDisplayLabel(tag?: string): string {
  if (!tag) return '';
  const trimmed = tag.trim();
  return ILIM_LABEL_MAP.get(trimmed) ?? trimmed;
}

const UNREADABLE_RE = /\[okunamad[ıi]\]/gi;
const UNCERTAIN_RE = /\[\?[^\]\r\n]+\]/g;

export interface OcrQualityRisk {
  hasRisk: boolean;
  unreadableCount: number;
  uncertainCount: number;
}

/**
 * `[okunamadı]`/`[okunamadi]` veya `[?kelime]` belirsizlik işaretlerini denetler.
 * Otomatik soru-cevap kartı üretimi için kalite kilididir.
 */
export function inspectOcrQualityRisk(text: string): OcrQualityRisk {
  const safe = text ?? '';
  const unreadableCount = safe.match(UNREADABLE_RE)?.length ?? 0;
  const uncertainCount = safe.match(UNCERTAIN_RE)?.length ?? 0;
  return {
    hasRisk: unreadableCount > 0 || uncertainCount > 0,
    unreadableCount,
    uncertainCount,
  };
}

export type DraftQaResult =
  | {
      allowed: true;
      card: SoruCevapKarti;
      risk: OcrQualityRisk;
    }
  | {
      allowed: false;
      reason: string;
      risk: OcrQualityRisk;
    };

function createStudyId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Bir bloktan yerel (API çağrısız) taslak soru-cevap kartı üretir.
 * Blokta `[okunamadı]` veya `[?kelime]` varsa kalite kilidi devreye girer ve üretim durdurulur.
 */
export function createDraftQaCardForBlock(
  block: Pick<
    OcrBlock,
    'id' | 'text' | 'translation' | 'topluMana' | 'terkipNotu' | 'ilimEtiketi'
  >,
  pageIlimEtiketi?: string,
): DraftQaResult {
  const risk = inspectOcrQualityRisk(block.text);
  if (risk.hasRisk) {
    const details = [
      risk.unreadableCount > 0 ? `${risk.unreadableCount} [okunamadı]` : '',
      risk.uncertainCount > 0 ? `${risk.uncertainCount} [?kelime]` : '',
    ]
      .filter(Boolean)
      .join(' ve ');
    return {
      allowed: false,
      risk,
      reason: `Bu blokta ${details} işareti bulundu. Otomatik soru-cevap kartı üretmeden önce asıl metni kontrol edin.`,
    };
  }

  const trimmedSource = block.text.trim();
  const ilim = block.ilimEtiketi?.trim() || pageIlimEtiketi?.trim() || undefined;
  const ilimLabel = getIlimDisplayLabel(ilim);
  const answer =
    block.topluMana?.trim() ||
    block.translation?.trim() ||
    block.terkipNotu?.trim() ||
    '';

  const snippet =
    trimmedSource.length > 140 ? `${trimmedSource.slice(0, 140)}…` : trimmedSource;
  const soruPrefix = ilimLabel ? `[${ilimLabel}] ` : '';

  return {
    allowed: true,
    risk,
    card: {
      id: createStudyId('qa'),
      soru: `${soruPrefix}Bu ibarenin anlamı nedir? "${snippet}"`,
      cevap: answer || 'Toplu mâna veya çeviri ekleyerek cevabı tamamlayın.',
      ...(ilim ? { ilimEtiketi: ilim } : {}),
      needsTextReview: false,
    },
  };
}

/**
 * Blok metnini boşluklara göre kelime/öbek taslaklarına bölerek kırık mâna satırları oluşturur.
 */
export function splitTextToKirikManaSlots(
  text: string,
  maxItems = 24,
): KirikManaEntry[] {
  const tokens = text
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .slice(0, maxItems);

  return tokens.map((word, idx) => ({
    id: `${createStudyId('km')}_${idx}`,
    source: word,
    meaning: '',
  }));
}
