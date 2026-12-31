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
import JSZip from 'jszip';
import type { BlockLocation, BlockType, BookPage, ExportContentMode } from '../types';
import { buildAlternatingPages, type ExportPageLayout } from './bilingualPages';
import {
  DEFAULT_SOURCE_LANG,
  DEFAULT_TARGET_LANG,
  getLanguageDirection,
  type SupportedLanguage,
} from './languages';
import {
  generateProfessionalPdf,
  mapLegacyContentModeToPdfMode,
  type PdfBuildResult,
  type PdfExportOptions,
} from './pdfEngine';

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

export async function exportToPdf(
  projectTitle: string,
  pages: BookPage[],
  mode: ExportContentMode,
  includePageNumbers: boolean,
  layout: ExportPageLayout = 'single',
  options: ExportOptions = {},
  pdfOptions: PdfExportOptions = {},
): Promise<PdfBuildResult> {
  const effectiveMode =
    pdfOptions.exportMode ?? mapLegacyContentModeToPdfMode(mode, layout);
  return generateProfessionalPdf(projectTitle, pages, {
    ...pdfOptions,
    exportMode: effectiveMode,
    includeFallbackForMissing:
      pdfOptions.includeFallbackForMissing ?? options.includeFallbackForMissing ?? true,
    sourceLang: pdfOptions.sourceLang ?? options.sourceLang,
    targetLang: pdfOptions.targetLang ?? options.targetLang,
    headerFooter: {
      showHeader: pdfOptions.headerFooter?.showHeader ?? false,
      headerText: pdfOptions.headerFooter?.headerText,
      showFooter: pdfOptions.headerFooter?.showFooter ?? false,
      footerText: pdfOptions.headerFooter?.footerText,
      includePageNumbers:
        pdfOptions.headerFooter?.includePageNumbers ?? includePageNumbers,
    },
  });
}

/**
 * Çözümlenmiş sayfaları UTF-8 düz metin (`.txt`) olarak dışa aktarır.
 * Asıl metin, tercüme, iki dilli ve arka arka modlarını destekler.
 */
export function exportToText(
  projectTitle: string,
  pages: BookPage[],
  mode: ExportContentMode,
  includePageNumbers: boolean,
  layout: ExportPageLayout = 'single',
  options: ExportOptions = {},
): void {
  const units = resolveExportUnits(pages, mode, layout, projectTitle, options);
  const chunks: string[] = [];

  for (const unit of units) {
    const headerLines: string[] = [];
    if (includePageNumbers) {
      headerLines.push(`=== ${unit.label} (Sayfa ${unit.pageNumber}) ===`);
    }
    if (unit.referenceLabel) {
      headerLines.push(`[${unit.referenceLabel}]`);
    }
    const bodyLines = unit.items.map((item) => {
      const prefix =
        item.kind === 'footnote' && item.footnoteMarker
          ? `[${item.footnoteMarker}] `
          : item.kind === 'hasiye'
            ? '[Haşiye] '
            : item.kind === 'interlinear'
              ? '[Satır Arası] '
              : '';
      return `${prefix}${item.text}`;
    });
    chunks.push([...headerLines, ...bodyLines].join('\n\n'));
  }

  const content = chunks.join('\n\n\n');
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  triggerDownload(blob, `${sanitizeFilename(projectTitle)}.txt`);
}

/**
 * Sayfa görsellerini tek sayfa için doğrudan görsel, çoklu sayfa için ZIP paketi olarak indirir.
 */
export async function exportPagesAsImages(
  projectTitle: string,
  pages: BookPage[],
  activePageId?: string | null,
): Promise<{ count: number; asZip: boolean }> {
  const sorted = [...pages].sort((a, b) => a.order - b.order);
  if (sorted.length === 0) {
    throw new Error('Dışa aktarılacak sayfa görseli bulunamadı.');
  }

  const targetPages = activePageId
    ? sorted.filter((p) => p.id === activePageId)
    : sorted;
  const finalPages = targetPages.length > 0 ? targetPages : sorted;

  const baseName = sanitizeFilename(projectTitle);

  if (finalPages.length === 1) {
    const page = finalPages[0];
    const ext = page.imageBlob.type === 'image/png' ? 'png' : 'jpg';
    triggerDownload(page.imageBlob, `${baseName}_sayfa_01.${ext}`);
    return { count: 1, asZip: false };
  }

  const zip = new JSZip();
  finalPages.forEach((page, idx) => {
    const ext = page.imageBlob.type === 'image/png' ? 'png' : 'jpg';
    const num = String(idx + 1).padStart(3, '0');
    zip.file(`${baseName}_sayfa_${num}.${ext}`, page.imageBlob);
  });
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  triggerDownload(zipBlob, `${baseName}_gorseller.zip`);
  return { count: finalPages.length, asZip: true };
}

