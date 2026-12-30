import type { PageStatus } from '../types';

export type PageQualityFlag = 'low_res' | 'empty_or_unreadable';

export const PAGE_QUALITY_LABELS: Record<PageQualityFlag, string> = {
  low_res: 'Düşük çözünürlük',
  empty_or_unreadable: 'Boş veya okunamadı',
};

/**
 * Sayfanın çözünürlüğü ve (OCR tamamlandıysa) çıkan metin miktarına göre
 * kalite uyarı bayraklarını döndürür.
 *
 * - Kısa kenar 900 pikselin altındaysa `'low_res'`.
 * - OCR tamamlanmışsa (`status` belirtilmemişse veya `'done'` ise) ve toplam
 *   karakter sayısı 15'in altındaysa `'empty_or_unreadable'`.
 *   Henüz okunmamış (`idle` / `queued` / `processing`) sayfalar yanlışlıkla işaretlenmez.
 */
export function getPageQualityFlags(page: {
  width: number;
  height: number;
  status?: PageStatus;
  blocks?: { text: string }[];
}): PageQualityFlag[] {
  const flags: PageQualityFlag[] = [];

  if (page.width > 0 && page.height > 0 && Math.min(page.width, page.height) < 900) {
    flags.push('low_res');
  }

  const canCheckText = page.status === undefined || page.status === 'done';
  if (canCheckText && page.blocks) {
    const totalChars = page.blocks.reduce((acc, b) => acc + b.text.trim().length, 0);
    if (totalChars < 15) {
      flags.push('empty_or_unreadable');
    }
  }

  return flags;
}
