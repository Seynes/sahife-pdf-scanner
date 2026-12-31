import type { OcrBlock } from '../types';

export type OcrConfidenceLevel = 'high' | 'medium' | 'low';

export interface ArabicDiacriticStats {
  totalDiacritics: number;
  fethaKesreDamme: number;
  tenvin: number;
  shadda: number;
  sukun: number;
  madda: number;
  superscriptAlef: number;
  ligatures: number;
  orphanDiacritics: number;
}

export interface TurkishCharStats {
  totalSpecialChars: number;
  counts: Record<string, number>;
}

export interface SuspectToken {
  kind: 'unreadable' | 'uncertain' | 'replacement_char' | 'orphan_diacritic';
  value: string;
}

export interface BlockOcrQualityReport {
  score: number;
  confidence: OcrConfidenceLevel;
  arabic: ArabicDiacriticStats;
  turkish: TurkishCharStats;
  mixedScriptLineCount: number;
  suspects: SuspectToken[];
  hasUserEdit: boolean;
}

export interface PageOcrQualityReport {
  score: number;
  confidence: OcrConfidenceLevel;
  blockCount: number;
  highConfidenceBlocks: number;
  mediumConfidenceBlocks: number;
  lowConfidenceBlocks: number;
  totalDiacritics: number;
  totalLigatures: number;
  totalSuspects: number;
  unreadableCount: number;
  uncertainCount: number;
  mixedScriptLineCount: number;
  editedBlockCount: number;
  turkishSpecialChars: number;
}

export interface OcrBenchmarkMetrics {
  lang: 'ar' | 'tr' | 'mixed';
  referenceChars: number;
  hypothesisChars: number;
  charEditDistance: number;
  cer: number;
  wordEditDistance: number;
  wer: number;
  diacriticPreservationRatio: number;
  turkishCharRecall: number;
  exactMatch: boolean;
}

const ARABIC_LETTER_RE = /[\u0621-\u064A\u066E-\u06D3\u06FA-\u06FC\uFB50-\uFDFF\uFE70-\uFEFF]/;
const LATIN_LETTER_RE = /[A-Za-zÇçĞğİıÖöŞşÜüÄäÖöÜüßČčĆćĐđŠšŽž]/;
const DIACRITIC_RE = /[\u064B-\u0653\u0670]/;
const TURKISH_SPECIAL_CHARS = ['İ', 'ı', 'ğ', 'Ğ', 'ş', 'Ş', 'ç', 'Ç', 'ö', 'Ö', 'ü', 'Ü'] as const;

const UNREADABLE_RE = /\[(?:okunamadı|okunamadi)\]/gi;
const UNCERTAIN_RE = /\[\?[^\]]+\]/g;

/**
 * Arapça harekeleri, şedde, sükûn, tenvin, med, asılı elif ve ligatürleri
 * yalnızca SAYAR; metne hiçbir karakter eklemez, silmez veya değiştirmez.
 */
export function analyzeArabicDiacritics(text: string): ArabicDiacriticStats {
  let fethaKesreDamme = 0;
  let tenvin = 0;
  let shadda = 0;
  let sukun = 0;
  let madda = 0;
  let superscriptAlef = 0;
  let ligatures = 0;
  let orphanDiacritics = 0;

  let prevWasArabicBase = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const code = text.charCodeAt(i);

    if (code >= 0x064b && code <= 0x064d) {
      tenvin += 1;
      if (!prevWasArabicBase) orphanDiacritics += 1;
    } else if (code >= 0x064e && code <= 0x0650) {
      fethaKesreDamme += 1;
      if (!prevWasArabicBase) orphanDiacritics += 1;
    } else if (code === 0x0651) {
      shadda += 1;
      if (!prevWasArabicBase) orphanDiacritics += 1;
    } else if (code === 0x0652) {
      sukun += 1;
      if (!prevWasArabicBase) orphanDiacritics += 1;
    } else if (code === 0x0653) {
      madda += 1;
      if (!prevWasArabicBase) orphanDiacritics += 1;
    } else if (code === 0x0670) {
      superscriptAlef += 1;
      if (!prevWasArabicBase) orphanDiacritics += 1;
    } else if ((code >= 0xfb50 && code <= 0xfdff) || (code >= 0xfe70 && code <= 0xfeff)) {
      ligatures += 1;
      prevWasArabicBase = true;
    } else {
      prevWasArabicBase = ARABIC_LETTER_RE.test(ch);
    }
  }

  return {
    totalDiacritics:
      fethaKesreDamme + tenvin + shadda + sukun + madda + superscriptAlef,
    fethaKesreDamme,
    tenvin,
    shadda,
    sukun,
    madda,
    superscriptAlef,
    ligatures,
    orphanDiacritics,
  };
}

/**
 * Türkçe özel karakterlerini (`İ, ı, ğ, Ğ, ş, Ş, ç, Ç, ö, Ö, ü, Ü`) eksiksiz sayar.
 */
export function analyzeTurkishChars(text: string): TurkishCharStats {
  const counts: Record<string, number> = {};
  let totalSpecialChars = 0;

  for (const ch of text) {
    if ((TURKISH_SPECIAL_CHARS as readonly string[]).includes(ch)) {
      counts[ch] = (counts[ch] ?? 0) + 1;
      totalSpecialChars += 1;
    }
  }

  return { totalSpecialChars, counts };
}

/**
 * Aynı satırda hem Arapça hem Latin karakter barındıran karma satırları tespit eder.
 */
export function detectMixedScriptLines(text: string): number[] {
  const lines = text.split(/\r?\n/);
  const matched: number[] = [];
  lines.forEach((line, idx) => {
    if (ARABIC_LETTER_RE.test(line) && LATIN_LETTER_RE.test(line)) {
      matched.push(idx + 1);
    }
  });
  return matched;
}

export function extractSuspectTokens(text: string): SuspectToken[] {
  const out: SuspectToken[] = [];
  for (const match of text.match(UNREADABLE_RE) ?? []) {
    out.push({ kind: 'unreadable', value: match });
  }
  for (const match of text.match(UNCERTAIN_RE) ?? []) {
    out.push({ kind: 'uncertain', value: match });
  }
  const replacementCount = (text.match(/\uFFFD/g) ?? []).length;
  for (let i = 0; i < replacementCount; i += 1) {
    out.push({ kind: 'replacement_char', value: 'Bozuk karakter' });
  }
  const arabic = analyzeArabicDiacritics(text);
  for (let i = 0; i < arabic.orphanDiacritics; i += 1) {
    out.push({ kind: 'orphan_diacritic', value: 'Askıda hareke' });
  }
  return out;
}

function scoreToConfidence(score: number): OcrConfidenceLevel {
  if (score >= 85) return 'high';
  if (score >= 60) return 'medium';
  return 'low';
}

export function analyzeBlockOcrQuality(
  block: Pick<OcrBlock, 'text' | 'originalOcrText'>,
): BlockOcrQualityReport {
  const text = block.text ?? '';
  const arabic = analyzeArabicDiacritics(text);
  const turkish = analyzeTurkishChars(text);
  const mixedLines = detectMixedScriptLines(text);
  const suspects = extractSuspectTokens(text);

  let penalty = 0;
  for (const s of suspects) {
    if (s.kind === 'unreadable') penalty += 18;
    else if (s.kind === 'uncertain') penalty += 8;
    else if (s.kind === 'replacement_char') penalty += 20;
    else if (s.kind === 'orphan_diacritic') penalty += 10;
  }

  const trimmedLen = text.trim().length;
  if (trimmedLen === 0) penalty = 100;

  const score = Math.max(0, Math.min(100, 100 - penalty));
  return {
    score,
    confidence: scoreToConfidence(score),
    arabic,
    turkish,
    mixedScriptLineCount: mixedLines.length,
    suspects,
    hasUserEdit:
      typeof block.originalOcrText === 'string' && block.originalOcrText !== block.text,
  };
}

export function analyzePageOcrQuality(
  blocks: ReadonlyArray<Pick<OcrBlock, 'text' | 'originalOcrText'>>,
): PageOcrQualityReport {
  if (blocks.length === 0) {
    return {
      score: 0,
      confidence: 'low',
      blockCount: 0,
      highConfidenceBlocks: 0,
      mediumConfidenceBlocks: 0,
      lowConfidenceBlocks: 0,
      totalDiacritics: 0,
      totalLigatures: 0,
      totalSuspects: 0,
      unreadableCount: 0,
      uncertainCount: 0,
      mixedScriptLineCount: 0,
      editedBlockCount: 0,
      turkishSpecialChars: 0,
    };
  }

  let scoreSum = 0;
  let highConfidenceBlocks = 0;
  let mediumConfidenceBlocks = 0;
  let lowConfidenceBlocks = 0;
  let totalDiacritics = 0;
  let totalLigatures = 0;
  let totalSuspects = 0;
  let unreadableCount = 0;
  let uncertainCount = 0;
  let mixedScriptLineCount = 0;
  let editedBlockCount = 0;
  let turkishSpecialChars = 0;

  for (const b of blocks) {
    const rep = analyzeBlockOcrQuality(b);
    scoreSum += rep.score;
    if (rep.confidence === 'high') highConfidenceBlocks += 1;
    else if (rep.confidence === 'medium') mediumConfidenceBlocks += 1;
    else lowConfidenceBlocks += 1;

    totalDiacritics += rep.arabic.totalDiacritics;
    totalLigatures += rep.arabic.ligatures;
    totalSuspects += rep.suspects.length;
    unreadableCount += rep.suspects.filter((s) => s.kind === 'unreadable').length;
    uncertainCount += rep.suspects.filter((s) => s.kind === 'uncertain').length;
    mixedScriptLineCount += rep.mixedScriptLineCount;
    if (rep.hasUserEdit) editedBlockCount += 1;
    turkishSpecialChars += rep.turkish.totalSpecialChars;
  }

  const avgScore = Math.round(scoreSum / blocks.length);
  return {
    score: avgScore,
    confidence: scoreToConfidence(avgScore),
    blockCount: blocks.length,
    highConfidenceBlocks,
    mediumConfidenceBlocks,
    lowConfidenceBlocks,
    totalDiacritics,
    totalLigatures,
    totalSuspects,
    unreadableCount,
    uncertainCount,
    mixedScriptLineCount,
    editedBlockCount,
    turkishSpecialChars,
  };
}

function levenshtein<T>(a: ReadonlyArray<T>, b: ReadonlyArray<T>): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Uint32Array(n + 1);
  let curr = new Uint32Array(n + 1);
  for (let j = 0; j <= n; j += 1) prev[j] = j;

  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

function countDiacriticsInString(text: string): number {
  let count = 0;
  for (const ch of text) {
    if (DIACRITIC_RE.test(ch)) count += 1;
  }
  return count;
}

/**
 * Referans (ground-truth) metin ile OCR çıktısını karşılaştırıp sayısal
 * metrikler (CER, WER, hareke korunma oranı, Türkçe özel karakter recall) üretir.
 */
export function compareOcrAgainstReference(
  reference: string,
  hypothesis: string,
  lang: 'ar' | 'tr' | 'mixed',
): OcrBenchmarkMetrics {
  const ref = reference.trim();
  const hyp = hypothesis.trim();

  const refChars = Array.from(ref);
  const hypChars = Array.from(hyp);
  const charEditDistance = levenshtein(refChars, hypChars);
  const cer = refChars.length > 0 ? Number((charEditDistance / refChars.length).toFixed(4)) : 0;

  const refWords = ref.length > 0 ? ref.split(/\s+/) : [];
  const hypWords = hyp.length > 0 ? hyp.split(/\s+/) : [];
  const wordEditDistance = levenshtein(refWords, hypWords);
  const wer = refWords.length > 0 ? Number((wordEditDistance / refWords.length).toFixed(4)) : 0;

  const refDiacritics = countDiacriticsInString(ref);
  const hypDiacritics = countDiacriticsInString(hyp);
  const diacriticPreservationRatio =
    refDiacritics > 0
      ? Number(Math.min(1, hypDiacritics / refDiacritics).toFixed(4))
      : 1;

  const refTr = analyzeTurkishChars(ref);
  const hypTr = analyzeTurkishChars(hyp);
  let preservedTr = 0;
  for (const [ch, count] of Object.entries(refTr.counts)) {
    preservedTr += Math.min(count, hypTr.counts[ch] ?? 0);
  }
  const turkishCharRecall =
    refTr.totalSpecialChars > 0
      ? Number((preservedTr / refTr.totalSpecialChars).toFixed(4))
      : 1;

  return {
    lang,
    referenceChars: refChars.length,
    hypothesisChars: hypChars.length,
    charEditDistance,
    cer,
    wordEditDistance,
    wer,
    diacriticPreservationRatio,
    turkishCharRecall,
    exactMatch: ref === hyp,
  };
}
