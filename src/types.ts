export type BlockType =
  | 'heading'
  | 'subheading'
  | 'paragraph'
  | 'footnote'
  | 'hasiye'
  | 'interlinear';

export type BlockLocation =
  | 'main'
  | 'top_margin'
  | 'bottom_margin'
  | 'right_margin'
  | 'left_margin'
  | 'interlinear';

export type TextDirection = 'ltr' | 'rtl';

export type OcrMode = 'standard' | 'manuscript';

export interface KirikManaEntry {
  id: string;
  source: string;
  meaning: string;
}

export interface SoruCevapKarti {
  id: string;
  soru: string;
  cevap: string;
  ilimEtiketi?: string;
  needsTextReview?: boolean;
}

export interface OcrBlock {
  id: string;
  type: BlockType;
  location?: BlockLocation;
  dir: TextDirection;
  text: string;
  /** Kullanıcı düzenleme yaptığında ham OCR çıktısını korumak için tutulur. */
  originalOcrText?: string;
  translation?: string;
  footnoteMarker?: string;
  /** İsteğe bağlı kelime/öbek bazlı kırık mâna eşleştirmeleri. */
  kirikMana?: KirikManaEntry[];
  /** İsteğe bağlı sarf/nahiv/terkip/irâb notu. */
  terkipNotu?: string;
  /** İsteğe bağlı bütünlüklü toplu mâna. */
  topluMana?: string;
  /** 12 ilim veya genişletilebilir özel ilim etiketi. */
  ilimEtiketi?: string;
  /** İsteğe bağlı blok düzeyi soru-cevap çalışma kartları. */
  soruCevapKartlari?: SoruCevapKarti[];
}

export type PageStatus = 'idle' | 'queued' | 'processing' | 'done' | 'error';

export type DetectedLanguage = 'tr' | 'ar' | 'mixed' | 'other';

export interface Point2D {
  x: number;
  y: number;
}

/** [topLeft, topRight, bottomRight, bottomLeft] normalized in [0..1] */
export type QuadPoints = [Point2D, Point2D, Point2D, Point2D];

export interface BookPage {
  id: string;
  projectId: string;
  order: number;
  /** Displayed image (may have optional visual filter applied) */
  imageBlob: Blob;
  thumbnailBlob: Blob;
  /** Unfiltered, color, full-resolution image always used for OCR */
  ocrImageBlob?: Blob;
  /** Uncropped raw camera frame for re-adjusting 4 corners */
  rawImageBlob?: Blob;
  corners?: QuadPoints;
  filterApplied?: boolean;
  width: number;
  height: number;
  status: PageStatus;
  error?: string;
  retries: number;
  detectedLanguage?: DetectedLanguage;
  blocks: OcrBlock[];
  /** İsteğe bağlı sayfa düzeyi 12 ilim etiketi. */
  ilimEtiketi?: string;
  /** İsteğe bağlı sayfa düzeyi soru-cevap çalışma kartları. */
  soruCevapKartlari?: SoruCevapKarti[];
  translating?: boolean;
  translationError?: string;
  createdAt: number;
  updatedAt: number;
}

export interface BookProject {
  id: string;
  title: string;
  /** İsteğe bağlı kitap kapak görseli (IndexedDB geriye dönük uyumlu). */
  coverBlob?: Blob;
  /** İsteğe bağlı klasör adı. */
  folder?: string;
  /** İsteğe bağlı kitap etiketleri. */
  tags?: string[];
  /** İsteğe bağlı varsayılan okuma modu ve dil çifti. */
  defaultOcrMode?: OcrMode;
  defaultSourceLang?: string;
  defaultTargetLang?: string;
  createdAt: number;
  updatedAt: number;
}

export type ExportFormat = 'docx' | 'epub' | 'pdf';

export type ExportContentMode = 'original' | 'translation' | 'bilingual' | 'alternating';

export type AppView = 'pages' | 'editor';
