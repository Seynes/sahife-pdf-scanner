import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  PageBreak,
  Paragraph,
  TextRun,
} from 'docx';
import { jsPDF } from 'jspdf';
import JSZip from 'jszip';
import type { BlockLocation, BlockType, BookPage, ExportContentMode } from '../types';
import { buildAlternatingPages, type ExportPageLayout } from './bilingualPages';
import {
  DEFAULT_SOURCE_LANG,
  DEFAULT_TARGET_LANG,
  getLanguageDirection,
  type SupportedLanguage,
} from './languages';

export interface ExportOptions {
  /** Tercümesi eksik bloklarda asıl metni [Tercümesi eksik] uyarısıyla koru (varsayılan: true). */
  includeFallbackForMissing?: boolean;
  /** Kaynak dil (varsayılan: 'ar'). */
  sourceLang?: SupportedLanguage;
  /** Hedef dil (varsayılan: 'tr'). */
  targetLang?: SupportedLanguage;
}

function sanitizeFilename(title: string): string {
  const cleaned = title
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '_');
  return cleaned || 'sahife_kitap';
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

interface ExportLineItem {
  kind: BlockType;
  location?: BlockLocation;
  dir: 'ltr' | 'rtl';
  text: string;
  footnoteMarker?: string;
  isTranslation?: boolean;
  isMissingFallback?: boolean;
}

const LOCATION_TEXT: Record<BlockLocation, string> = {
  main: 'Ana Metin',
  top_margin: 'Üst Kenar',
  bottom_margin: 'Alt Kenar',
  right_margin: 'Sağ Kenar',
  left_margin: 'Sol Kenar',
  interlinear: 'Satır Arası',
};

function getMarginaliaPrefix(item: ExportLineItem): string {
  if (item.isTranslation) return '';
  if (item.kind === 'hasiye') {
    const locLabel =
      item.location && item.location !== 'main'
        ? ` · ${LOCATION_TEXT[item.location]}`
        : '';
    const marker = item.footnoteMarker ? ` ${item.footnoteMarker}` : '';
    return `[Haşiye${locLabel}${marker}] `;
  }
  if (item.kind === 'interlinear') {
    return '[Satır Arası Not] ';
  }
  return '';
}

function collectPageExportItems(
  page: BookPage,
  mode: ExportContentMode,
  targetDir: 'ltr' | 'rtl' = 'ltr',
): ExportLineItem[] {
  const items: ExportLineItem[] = [];
  for (const blk of page.blocks) {
    const originalText = blk.text.trim();
    const translatedText = blk.translation?.trim();

    if (mode === 'original') {
      if (originalText) {
        items.push({
          kind: blk.type,
          location: blk.location,
          dir: blk.dir,
          text: originalText,
          footnoteMarker: blk.footnoteMarker,
        });
      }
    } else if (mode === 'translation') {
      const txt = translatedText || originalText;
      const dir = translatedText ? targetDir : blk.dir;
      if (txt) {
        items.push({
          kind: blk.type,
          location: blk.location,
          dir,
          text: txt,
          footnoteMarker: blk.footnoteMarker,
          isTranslation: Boolean(translatedText),
        });
      }
    } else {
      // bilingual
      if (originalText) {
        items.push({
          kind: blk.type,
          location: blk.location,
          dir: blk.dir,
          text: originalText,
          footnoteMarker: blk.footnoteMarker,
        });
      }
      if (translatedText && translatedText !== originalText) {
        items.push({
          kind: blk.type === 'footnote' ? 'footnote' : blk.type === 'hasiye' ? 'hasiye' : blk.type === 'interlinear' ? 'interlinear' : 'paragraph',
          location: blk.location,
          dir: targetDir,
          text: translatedText,
          footnoteMarker: blk.footnoteMarker,
          isTranslation: true,
        });
      }
    }
  }
  return items;
}

export interface ExportPageUnit {
  sourcePageId?: string;
  sourcePageNumber?: number;
  pageNumber: number;
  linkedPageNumber?: number;
  role?: 'original' | 'translation';
  label: string;
  referenceLabel?: string;
  bookTitle?: string;
  sectionHeading?: string;
  items: ExportLineItem[];
  pageDir?: 'rtl' | 'ltr';
  missingTranslationCount?: number;
}

function collectAlternatingTranslationItems(
  page: BookPage,
  includeFallbackForMissing: boolean,
  targetDir: 'ltr' | 'rtl' = 'ltr',
): ExportLineItem[] {
  const items: ExportLineItem[] = [];
  for (const blk of page.blocks) {
    const originalText = blk.text.trim();
    const translatedText = blk.translation?.trim();
    if (!originalText && !translatedText) continue;

    if (translatedText) {
      items.push({
        kind: blk.type,
        location: blk.location,
        dir: targetDir,
        text: translatedText,
        footnoteMarker: blk.footnoteMarker,
        isTranslation: true,
      });
    } else if (includeFallbackForMissing && originalText) {
      // Never silently drop untranslated blocks; preserve [?kelime] / [okunamadı] and RTL direction.
      items.push({
        kind: blk.type,
        location: blk.location,
        dir: blk.dir,
        text: originalText,
        footnoteMarker: blk.footnoteMarker,
        isTranslation: false,
        isMissingFallback: true,
      });
    }
  }
  return items;
}

function getItemPrefix(item: ExportLineItem): string {
  const missingTag = item.isMissingFallback
    ? '[Tercümesi eksik — Asıl metin] '
    : '';
  const marginalia = getMarginaliaPrefix(item);
  if (missingTag && marginalia) return `${missingTag}${marginalia}`;
  return missingTag || marginalia;
}

export function resolveExportUnits(
  pages: BookPage[],
  mode: ExportContentMode,
  layout: ExportPageLayout,
  projectTitle?: string,
  options: ExportOptions = {},
): ExportPageUnit[] {
  const includeFallbackForMissing = options.includeFallbackForMissing ?? true;
  const sourceLang = options.sourceLang ?? DEFAULT_SOURCE_LANG;
  const targetLang = options.targetLang ?? DEFAULT_TARGET_LANG;
  const targetDir = getLanguageDirection(targetLang);
  const sorted = [...pages].sort((a, b) => a.order - b.order);
  const isAlternating =
    mode === 'alternating' || (mode === 'bilingual' && layout === 'alternating-ar-tr');

  if (isAlternating) {
    const pageById = new Map(sorted.map((p) => [p.id, p]));
    const specs = buildAlternatingPages(sorted, {
      bookTitle: projectTitle,
      sourceLang,
      targetLang,
      includeFallbackForMissing,
      skipEmptyPages: true,
    });
    const units: ExportPageUnit[] = [];

    for (const spec of specs) {
      const page = pageById.get(spec.sourcePageId);
      if (!page) continue;

      if (spec.role === 'original') {
        const origItems = collectPageExportItems(page, 'original', targetDir);
        if (origItems.length === 0) continue;
        units.push({
          sourcePageId: spec.sourcePageId,
          sourcePageNumber: spec.sourcePageNumber,
          pageNumber: spec.pageNumber,
          linkedPageNumber: spec.linkedPageNumber,
          role: 'original',
          label: spec.title,
          bookTitle: spec.bookTitle,
          sectionHeading: spec.sectionHeading,
          pageDir: spec.dir,
          items: origItems,
          missingTranslationCount: spec.missingTranslationCount,
        });
      } else {
        const trItems = collectAlternatingTranslationItems(
          page,
          includeFallbackForMissing,
          targetDir,
        );
        // Never emit a blank translation page.
        if (trItems.length === 0) continue;
        units.push({
          sourcePageId: spec.sourcePageId,
          sourcePageNumber: spec.sourcePageNumber,
          pageNumber: spec.pageNumber,
          linkedPageNumber: spec.linkedPageNumber,
          role: 'translation',
          label: spec.title,
          referenceLabel: spec.referenceLabel,
          bookTitle: spec.bookTitle,
          sectionHeading: spec.sectionHeading,
          pageDir: targetDir,
          items: trItems,
          missingTranslationCount: spec.missingTranslationCount,
        });
      }
    }
    return units;
  }

  return sorted
    .map((page, idx) => ({
      sourcePageId: page.id,
      sourcePageNumber: page.order + 1,
      pageNumber: idx + 1,
      label: `Sayfa ${idx + 1}`,
      items: collectPageExportItems(page, mode, targetDir),
    }))
    .filter((u) => u.items.length > 0);
}

export async function exportToDocx(
  projectTitle: string,
  pages: BookPage[],
  mode: ExportContentMode,
  includePageNumbers: boolean,
  layout: ExportPageLayout = 'single',
  options: ExportOptions = {},
): Promise<void> {
  const children: Paragraph[] = [
    new Paragraph({
      text: projectTitle,
      heading: HeadingLevel.TITLE,
      spacing: { after: 320 },
    }),
  ];

  const isAlternating =
    mode === 'alternating' || (mode === 'bilingual' && layout === 'alternating-ar-tr');
  const units = resolveExportUnits(pages, mode, layout, projectTitle, options);

  units.forEach((unit, unitIdx) => {
    const items = unit.items;
    if (items.length === 0) return;

    if (unitIdx > 0) {
      children.push(new Paragraph({ children: [new PageBreak()] }));
    }

    if (isAlternating && unit.role === 'translation') {
      const refParts = [
        unit.bookTitle || projectTitle,
        unit.referenceLabel || `Asıl sayfa ${unit.sourcePageNumber ?? unit.pageNumber}'in Türkçe tercümesi`,
      ];
      if (unit.sectionHeading) refParts.push(unit.sectionHeading);
      children.push(
        new Paragraph({
          alignment: AlignmentType.LEFT,
          bidirectional: false,
          border: {
            bottom: {
              color: 'CBD5E1',
              space: 6,
              style: BorderStyle.SINGLE,
              size: 6,
            },
          },
          spacing: { after: 200 },
          children: [
            new TextRun({
              text: refParts.join(' · '),
              font: 'Calibri',
              size: 18,
              color: '0F766E',
              bold: true,
            }),
          ],
        }),
      );
    } else if (includePageNumbers || isAlternating) {
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 180 },
          children: [
            new TextRun({
              text: unit.label,
              size: 18,
              color: '64748B',
            }),
          ],
        }),
      );
    }

    const bodyItems = items.filter((it) => it.kind !== 'footnote');
    const footnoteItems = items.filter((it) => it.kind === 'footnote');

    for (const item of bodyItems) {
      const isRtl = item.dir === 'rtl';
      const fontName = isRtl ? 'Amiri' : 'Georgia';
      const heading =
        item.kind === 'heading'
          ? HeadingLevel.HEADING_1
          : item.kind === 'subheading'
            ? HeadingLevel.HEADING_2
            : undefined;
      const isMarginalia = item.kind === 'hasiye' || item.kind === 'interlinear';
      const prefix = getItemPrefix(item);

      children.push(
        new Paragraph({
          heading,
          bidirectional: isRtl,
          alignment: isRtl ? AlignmentType.RIGHT : AlignmentType.LEFT,
          spacing: {
            before: item.kind === 'heading' ? 240 : item.kind === 'subheading' ? 180 : 0,
            after: item.isTranslation ? 180 : 120,
            line: isRtl ? 340 : 280,
          },
          children: [
            ...(prefix
              ? [
                  new TextRun({
                    text: prefix,
                    font: 'Calibri',
                    size: 18,
                    bold: true,
                    color: '475569',
                  }),
                ]
              : []),
            new TextRun({
              text: item.text,
              font: fontName,
              size:
                item.kind === 'heading'
                  ? 32
                  : item.kind === 'subheading'
                    ? 26
                    : isMarginalia
                      ? isRtl
                        ? 22
                        : 19
                      : isRtl
                        ? 26
                        : 22,
              bold: item.kind === 'heading' || item.kind === 'subheading',
              italics: Boolean(item.isTranslation) || item.kind === 'interlinear',
              color: item.isTranslation
                ? '334155'
                : isMarginalia
                  ? '334155'
                  : '0F172A',
              rightToLeft: isRtl,
            }),
          ],
        }),
      );
    }

    if (footnoteItems.length > 0) {
      footnoteItems.forEach((fn, idx) => {
        const isRtl = fn.dir === 'rtl';
        const markerPrefix = fn.footnoteMarker ? `[${fn.footnoteMarker}] ` : '';
        children.push(
          new Paragraph({
            bidirectional: isRtl,
            alignment: isRtl ? AlignmentType.RIGHT : AlignmentType.LEFT,
            border:
              idx === 0
                ? {
                    top: {
                      color: 'CBD5E1',
                      space: 6,
                      style: BorderStyle.SINGLE,
                      size: 6,
                    },
                  }
                : undefined,
            spacing: {
              before: idx === 0 ? 220 : 40,
              after: 80,
            },
            children: [
              new TextRun({
                text: `${markerPrefix}${fn.text}`,
                font: isRtl ? 'Amiri' : 'Georgia',
                size: isRtl ? 22 : 18,
                color: '475569',
                italics: Boolean(fn.isTranslation),
                rightToLeft: isRtl,
              }),
            ],
          }),
        );
      });
    }
  });

  const doc = new Document({
    creator: 'Sahife',
    title: projectTitle,
    sections: [
      {
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  triggerDownload(blob, `${sanitizeFilename(projectTitle)}.docx`);
}

export async function exportToEpub(
  projectTitle: string,
  pages: BookPage[],
  mode: ExportContentMode,
  includePageNumbers: boolean,
  layout: ExportPageLayout = 'single',
  options: ExportOptions = {},
): Promise<void> {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
  );

  const css = `
body {
  font-family: "Lora", Georgia, serif;
  line-height: 1.68;
  color: #111827;
  margin: 1.2em;
}
h1, h2 {
  font-weight: 700;
  line-height: 1.3;
  margin-top: 1.1em;
  margin-bottom: 0.45em;
}
h1 { font-size: 1.45em; }
h2 { font-size: 1.18em; }
p { margin: 0 0 0.85em 0; }
.rtl {
  direction: rtl;
  unicode-bidi: isolate;
  text-align: right;
  font-family: "Amiri", "Noto Naskh Arabic", "Traditional Arabic", serif;
  font-size: 1.15em;
  line-height: 1.95;
}
.ltr {
  direction: ltr;
  unicode-bidi: isolate;
  text-align: left;
}
.translation {
  color: #334155;
  font-style: italic;
  margin-top: -0.35em;
  margin-bottom: 1em;
}
.page-label {
  font-size: 0.78em;
  color: #64748B;
  text-align: center;
  margin-bottom: 1.2em;
}
.footnotes {
  margin-top: 1.6em;
  padding-top: 0.7em;
  border-top: 1px solid #CBD5E1;
  font-size: 0.86em;
  color: #475569;
}
.page-ref {
  font-size: 0.78em;
  color: #0F766E;
  padding-bottom: 0.5em;
  margin-bottom: 1.1em;
  border-bottom: 1px solid #CBD5E1;
  direction: ltr;
  text-align: left;
}
.page-ref a {
  color: #0F2540;
  text-decoration: underline;
}
.fn-marker {
  font-weight: 700;
}
`;
  zip.file('OEBPS/styles.css', css.trim());

  const isAlternating =
    mode === 'alternating' || (mode === 'bilingual' && layout === 'alternating-ar-tr');
  const nonEmptyPages = resolveExportUnits(pages, mode, layout, projectTitle, options);

  const manifestItems: string[] = [
    `<item id="styles" href="styles.css" media-type="text/css"/>`,
    `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`,
    `<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>`,
  ];
  const spineItems: string[] = [];
  const navEntries: string[] = [];
  const ncxNavPoints: string[] = [];

  nonEmptyPages.forEach((entry, idx) => {
    const fileId = `page_${String(entry.pageNumber).padStart(3, '0')}`;
    const filename = `${fileId}.xhtml`;
    const chapterTitle = isAlternating
      ? entry.label
      : entry.items.find((it) => it.kind === 'heading')?.text.slice(0, 64) ||
        entry.label;

    const bodyItems = entry.items.filter((it) => it.kind !== 'footnote');
    const footnoteItems = entry.items.filter((it) => it.kind === 'footnote');

    const bodyHtml = bodyItems
      .map((item) => {
        const dirAttr = item.dir === 'rtl' ? 'rtl' : 'ltr';
        const isMarginalia = item.kind === 'hasiye' || item.kind === 'interlinear';
        const classes = [
          dirAttr,
          item.isTranslation ? 'translation' : '',
          isMarginalia ? 'footnotes' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const tag = item.kind === 'heading' ? 'h1' : item.kind === 'subheading' ? 'h2' : 'p';
        const prefix = getItemPrefix(item);
        const prefixHtml = prefix
          ? `<span class="fn-marker">${escapeXml(prefix)}</span>`
          : '';
        return `<${tag} dir="${dirAttr}" class="${classes}">${prefixHtml}${escapeXml(item.text)}</${tag}>`;
      })
      .join('\n');

    const fnHtml =
      footnoteItems.length > 0
        ? `<aside class="footnotes">\n${footnoteItems
            .map((fn) => {
              const dirAttr = fn.dir === 'rtl' ? 'rtl' : 'ltr';
              const classes = [dirAttr, fn.isTranslation ? 'translation' : ''].filter(Boolean).join(' ');
              const marker = fn.footnoteMarker
                ? `<span class="fn-marker">[${escapeXml(fn.footnoteMarker)}]</span> `
                : '';
              const missingPrefix = fn.isMissingFallback
                ? `<span class="fn-marker">[Tercümesi eksik — Asıl metin] </span>`
                : '';
              return `<p dir="${dirAttr}" class="${classes}">${missingPrefix}${marker}${escapeXml(fn.text)}</p>`;
            })
            .join('\n')}\n</aside>`
        : '';

    const linkedHref = entry.linkedPageNumber
      ? `page_${String(entry.linkedPageNumber).padStart(3, '0')}.xhtml`
      : '';

    const pageHeader =
      isAlternating && entry.role === 'translation'
        ? `<div class="page-ref" data-source-page-id="${escapeXml(entry.sourcePageId ?? '')}"><strong>${escapeXml(entry.bookTitle || projectTitle)}</strong> · ${escapeXml(entry.referenceLabel || `Asıl sayfa ${entry.sourcePageNumber ?? entry.pageNumber}'in Türkçe tercümesi`)}${entry.sectionHeading ? ` · ${escapeXml(entry.sectionHeading)}` : ''}${linkedHref ? ` · <a href="${linkedHref}">Asıl sayfaya dön</a>` : ''}</div>\n`
        : includePageNumbers || isAlternating
          ? `<div class="page-label" data-source-page-id="${escapeXml(entry.sourcePageId ?? '')}">${escapeXml(entry.label)}${isAlternating && linkedHref ? ` · <a href="${linkedHref}">Çeviriye geç</a>` : ''}</div>\n`
          : '';

    const xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="tr" lang="tr">
<head>
  <meta charset="utf-8"/>
  <title>${escapeXml(chapterTitle)}</title>
  <link rel="stylesheet" type="text/css" href="styles.css"/>
</head>
<body>
${pageHeader}${bodyHtml}
${fnHtml}
</body>
</html>`;

    zip.file(`OEBPS/${filename}`, xhtml);
    manifestItems.push(
      `<item id="${fileId}" href="${filename}" media-type="application/xhtml+xml"/>`,
    );
    spineItems.push(`<itemref idref="${fileId}"/>`);
    navEntries.push(`<li><a href="${filename}">${escapeXml(chapterTitle)}</a></li>`);
    ncxNavPoints.push(`
    <navPoint id="navPoint-${idx + 1}" playOrder="${idx + 1}">
      <navLabel><text>${escapeXml(chapterTitle)}</text></navLabel>
      <content src="${filename}"/>
    </navPoint>`);
  });

  const bookUuid = `urn:uuid:${crypto.randomUUID ? crypto.randomUUID() : Date.now()}`;
  const modifiedIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

  zip.file(
    'OEBPS/nav.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="tr" lang="tr">
<head>
  <meta charset="utf-8"/>
  <title>İçindekiler</title>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>İçindekiler</h1>
    <ol>
      ${navEntries.join('\n      ')}
    </ol>
  </nav>
</body>
</html>`,
  );

  zip.file(
    'OEBPS/toc.ncx',
    `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="${bookUuid}"/>
  </head>
  <docTitle><text>${escapeXml(projectTitle)}</text></docTitle>
  <navMap>
    ${ncxNavPoints.join('\n')}
  </navMap>
</ncx>`,
  );

  const srcLang = options.sourceLang ?? DEFAULT_SOURCE_LANG;
  const tgtLang = options.targetLang ?? DEFAULT_TARGET_LANG;
  const dcLanguages =
    srcLang === tgtLang
      ? `<dc:language>${escapeXml(tgtLang)}</dc:language>`
      : `<dc:language>${escapeXml(tgtLang)}</dc:language>\n    <dc:language>${escapeXml(srcLang)}</dc:language>`;

  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="pub-id">${bookUuid}</dc:identifier>
    <dc:title>${escapeXml(projectTitle)}</dc:title>
    ${dcLanguages}
    <meta property="dcterms:modified">${modifiedIso}</meta>
  </metadata>
  <manifest>
    ${manifestItems.join('\n    ')}
  </manifest>
  <spine toc="ncx">
    ${spineItems.join('\n    ')}
  </spine>
</package>`,
  );

  const epubBlob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/epub+zip',
  });
  triggerDownload(epubBlob, `${sanitizeFilename(projectTitle)}.epub`);
}

function wrapTextForCanvas(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const paragraphs = text.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push('');
      continue;
    }
    const words = trimmed.split(/\s+/);
    let currentLine = '';

    for (const word of words) {
      const candidate = currentLine ? `${currentLine} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        currentLine = candidate;
      } else {
        if (currentLine) {
          lines.push(currentLine);
          currentLine = word;
        } else {
          // Single very long word
          lines.push(word);
          currentLine = '';
        }
      }
    }
    if (currentLine) {
      lines.push(currentLine);
    }
  }

  return lines;
}

export async function exportToPdf(
  projectTitle: string,
  pages: BookPage[],
  mode: ExportContentMode,
  includePageNumbers: boolean,
  layout: ExportPageLayout = 'single',
  options: ExportOptions = {},
): Promise<void> {
  if (document.fonts && document.fonts.ready) {
    await document.fonts.ready;
  }

  // A4 at ~150 DPI for crisp Turkish & diacriticized Arabic rendering
  const PAGE_W = 1240;
  const PAGE_H = 1754;
  const MARGIN_X = 104;
  const MARGIN_TOP = 108;
  const MARGIN_BOTTOM = 104;
  const CONTENT_W = PAGE_W - MARGIN_X * 2;
  const MAX_Y = PAGE_H - MARGIN_BOTTOM;

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const canvas = document.createElement('canvas');
  canvas.width = PAGE_W;
  canvas.height = PAGE_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('PDF oluşturma bağlamı başlatılamadı.');

  let pdfPageCount = 0;

  const resetCanvasPage = (sourcePageLabel?: string) => {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);

    if (sourcePageLabel) {
      ctx.save();
      ctx.font = '500 18px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = '#64748B';
      ctx.direction = 'ltr';
      ctx.textAlign = 'center';
      ctx.fillText(sourcePageLabel, PAGE_W / 2, 64);
      ctx.restore();
    }
  };

  const commitCanvasPage = (footerNumber?: number) => {
    if (footerNumber !== undefined) {
      ctx.save();
      ctx.font = '500 18px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = '#64748B';
      ctx.direction = 'ltr';
      ctx.textAlign = 'center';
      ctx.fillText(String(footerNumber), PAGE_W / 2, PAGE_H - 48);
      ctx.restore();
    }

    const imgData = canvas.toDataURL('image/jpeg', 0.92);
    if (pdfPageCount > 0) {
      pdf.addPage('a4', 'portrait');
    }
    pdf.addImage(imgData, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
    pdfPageCount += 1;
  };

  // Cover/Title header on first page
  resetCanvasPage();
  let y = MARGIN_TOP;

  ctx.save();
  ctx.font = '700 40px "Lora", Georgia, serif';
  ctx.fillStyle = '#0F172A';
  ctx.direction = 'ltr';
  ctx.textAlign = 'left';
  const titleLines = wrapTextForCanvas(ctx, projectTitle, CONTENT_W);
  for (const line of titleLines) {
    ctx.fillText(line, MARGIN_X, y);
    y += 52;
  }
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(MARGIN_X, y + 6);
  ctx.lineTo(PAGE_W - MARGIN_X, y + 6);
  ctx.stroke();
  ctx.restore();
  y += 42;

  let hasWrittenAnyContent = false;

  const isAlternating =
    mode === 'alternating' || (mode === 'bilingual' && layout === 'alternating-ar-tr');
  const units = resolveExportUnits(pages, mode, layout, projectTitle, options);

  units.forEach((unit) => {
    const items = unit.items;
    if (items.length === 0) return;

    const headerLabel =
      isAlternating && unit.role === 'translation'
        ? [
            unit.bookTitle || projectTitle,
            unit.referenceLabel || `Asıl sayfa ${unit.sourcePageNumber ?? unit.pageNumber}'in Türkçe tercümesi`,
            unit.sectionHeading,
          ]
            .filter(Boolean)
            .join(' · ')
        : isAlternating
          ? unit.label
          : `Kaynak ${unit.label}`;

    if (hasWrittenAnyContent) {
      commitCanvasPage(includePageNumbers ? pdfPageCount + 1 : undefined);
      resetCanvasPage(includePageNumbers || isAlternating ? headerLabel : undefined);
      y = MARGIN_TOP;
    } else if (includePageNumbers || isAlternating) {
      ctx.save();
      ctx.font = '500 18px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = isAlternating && unit.role === 'translation' ? '#0F766E' : '#64748B';
      ctx.direction = 'ltr';
      ctx.textAlign = 'left';
      ctx.fillText(headerLabel, MARGIN_X, y);
      ctx.restore();
      y += 34;
    }

    hasWrittenAnyContent = true;

    const bodyItems = items.filter((it) => it.kind !== 'footnote');
    const footnoteItems = items.filter((it) => it.kind === 'footnote');

    const drawItem = (item: ExportLineItem, isFirstFootnote: boolean) => {
      const isRtl = item.dir === 'rtl';
      const isMarginalia = item.kind === 'hasiye' || item.kind === 'interlinear';
      const fontSize =
        item.kind === 'heading'
          ? isRtl
            ? 34
            : 30
          : item.kind === 'subheading'
            ? isRtl
              ? 28
              : 24
            : item.kind === 'footnote' || isMarginalia
              ? isRtl
                ? 22
                : 18
              : isRtl
                ? 26
                : 22;
      const lineHeight =
        item.kind === 'footnote' || isMarginalia
          ? isRtl
            ? 40
            : 28
          : isRtl
            ? 50
            : Math.round(fontSize * 1.56);

      const fontWeight =
        item.kind === 'heading' || item.kind === 'subheading' ? '700' : '400';
      const fontStyle =
        item.isTranslation || item.kind === 'interlinear' ? 'italic' : 'normal';
      const fontFamily = isRtl
        ? '"Amiri", "Noto Naskh Arabic", "Traditional Arabic", serif'
        : '"Lora", Georgia, serif';

      ctx.font = `${fontStyle} ${fontWeight} ${fontSize}px ${fontFamily}`;

      const prefix =
        item.kind === 'footnote' && item.footnoteMarker
          ? `${item.isMissingFallback ? '[Tercümesi eksik — Asıl metin] ' : ''}[${item.footnoteMarker}] `
          : getItemPrefix(item);
      const lines = wrapTextForCanvas(ctx, `${prefix}${item.text}`, CONTENT_W);

      const blockTopPad =
        item.kind === 'heading'
          ? 20
          : item.kind === 'subheading'
            ? 14
            : isFirstFootnote
              ? 28
              : 4;

      if (y + blockTopPad + lineHeight > MAX_Y) {
        commitCanvasPage(includePageNumbers ? pdfPageCount + 1 : undefined);
        resetCanvasPage(includePageNumbers || isAlternating ? `${headerLabel} (devam)` : undefined);
        y = MARGIN_TOP;
      }

      y += blockTopPad;

      if (isFirstFootnote) {
        ctx.save();
        ctx.strokeStyle = '#CBD5E1';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(MARGIN_X, y - 16);
        ctx.lineTo(MARGIN_X + 260, y - 16);
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      ctx.font = `${fontStyle} ${fontWeight} ${fontSize}px ${fontFamily}`;
      ctx.fillStyle =
        item.kind === 'footnote'
          ? '#475569'
          : item.isTranslation
            ? '#334155'
            : '#0F172A';
      ctx.direction = isRtl ? 'rtl' : 'ltr';
      ctx.textAlign = isRtl ? 'right' : 'left';
      const drawX = isRtl ? PAGE_W - MARGIN_X : MARGIN_X;

      for (const line of lines) {
        if (y + lineHeight > MAX_Y) {
          ctx.restore();
          commitCanvasPage(includePageNumbers ? pdfPageCount + 1 : undefined);
          resetCanvasPage(includePageNumbers || isAlternating ? `${headerLabel} (devam)` : undefined);
          y = MARGIN_TOP;
          ctx.save();
          ctx.font = `${fontStyle} ${fontWeight} ${fontSize}px ${fontFamily}`;
          ctx.fillStyle =
            item.kind === 'footnote'
              ? '#475569'
              : item.isTranslation
                ? '#334155'
                : '#0F172A';
          ctx.direction = isRtl ? 'rtl' : 'ltr';
          ctx.textAlign = isRtl ? 'right' : 'left';
        }
        ctx.fillText(line, drawX, y);
        y += lineHeight;
      }
      ctx.restore();

      y += item.kind === 'footnote' ? 8 : item.isTranslation ? 18 : 12;
    };

    for (const item of bodyItems) {
      drawItem(item, false);
    }
    footnoteItems.forEach((fn, idx) => {
      drawItem(fn, idx === 0);
    });
  });

  commitCanvasPage(includePageNumbers ? pdfPageCount + 1 : undefined);
  pdf.save(`${sanitizeFilename(projectTitle)}.pdf`);
}
