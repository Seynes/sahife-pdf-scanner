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

export interface OcrBlock {
  id: string;
  type: BlockType;
  location?: BlockLocation;
  dir: TextDirection;
  text: string;
  translation?: string;
  footnoteMarker?: string;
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
  translating?: boolean;
  translationError?: string;
  createdAt: number;
  updatedAt: number;
}

export interface BookProject {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
}

export type ExportFormat = 'docx' | 'epub' | 'pdf';

export type ExportContentMode = 'original' | 'translation' | 'bilingual' | 'alternating';

export type AppView = 'pages' | 'editor';
