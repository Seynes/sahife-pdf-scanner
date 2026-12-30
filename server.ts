import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { OCR_MODEL, sanitizeBlocks } from './server-model-guard.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY tanımlı değil. Lütfen Settings > Secrets panelinden API anahtarınızı kontrol edin.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getHttpStatusFromError(err: unknown): number {
  if (err && typeof err === 'object') {
    const maybe = err as { status?: number; code?: number; message?: string };
    if (typeof maybe.status === 'number' && maybe.status >= 400 && maybe.status < 600) {
      return maybe.status;
    }
    if (typeof maybe.code === 'number' && maybe.code >= 400 && maybe.code < 600) {
      return maybe.code;
    }
    const msg = maybe.message || '';
    if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) return 429;
    if (msg.includes('PERMISSION_DENIED') || msg.includes('403')) return 403;
    if (msg.includes('API_KEY_INVALID') || msg.includes('400')) return 400;
  }
  return 500;
}

function getReadableErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return 'İstek sınırı aşıldı (429). Kısa bir süre sonra otomatik veya elle tekrar deneyin.';
  }
  if (raw.includes('PERMISSION_DENIED') || raw.includes('API_KEY_INVALID')) {
    return 'Gemini API anahtarı geçersiz veya eksik. Lütfen Settings > Secrets panelini kontrol edin.';
  }
  return raw || 'Bilinmeyen sunucu hatası.';
}

function getRegionDescription(region?: string): string {
  switch (region) {
    case 'top_margin':
      return 'Bu görsel sayfanın ÜST KENAR (üst boşluk / başlık / üst haşiye) bölgesidir. Burada gördüğün üst başlıkları ve üst kenar haşiyelerini oku.';
    case 'bottom_margin':
      return 'Bu görsel sayfanın ALT KENAR (dipnot / reddade-takibe / alt haşiye) bölgesidir. Burada gördüğün dipnotları ve alt kenar haşiyelerini oku.';
    case 'right_margin':
      return 'Bu görsel sayfanın SAĞ KENAR (sağ haşiye) bölgesidir. Yazılar dikey veya eğik olabilir; okunabilmesi için görsel döndürülmüş olabilir. Yalnızca bu kenar bölgesindeki haşiye ve notları oku.';
    case 'left_margin':
      return 'Bu görsel sayfanın SOL KENAR (sol haşiye) bölgesidir. Yazılar dikey veya eğik olabilir; okunabilmesi için görsel döndürülmüş olabilir. Yalnızca bu kenar bölgesindeki haşiye ve notları oku.';
    case 'main':
      return 'Bu görsel sayfanın ANA METİN bölgesidir. Ana metin paragraflarını, başlıkları ve satır aralarındaki küçük satır arası notları (beyne’s-sutûr) ayrı bloklar halinde oku.';
    default:
      return 'Bu kitap sayfasının tamamını yapısal bloklar halinde birebir çözümle.';
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '35mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/ocr', async (req, res) => {
    const body = req.body as {
      imageBase64?: string;
      mimeType?: string;
      pageNumber?: number;
      ocrMode?: 'standard' | 'manuscript';
      region?: 'main' | 'top_margin' | 'bottom_margin' | 'right_margin' | 'left_margin';
    };

    try {
      const { imageBase64, mimeType, ocrMode = 'standard', region } = body;

      if (!imageBase64 || typeof imageBase64 !== 'string') {
        res.status(400).json({ error: 'Görsel verisi eksik.' });
        return;
      }

      const safeMime =
        mimeType === 'image/png' || mimeType === 'image/webp' || mimeType === 'image/jpeg'
          ? mimeType
          : 'image/jpeg';

      const ai = getAiClient();

      const manuscriptGuidance =
        ocrMode === 'manuscript'
          ? [
              'EL YAZMASI MODU KURALLARI:',
              '- Görselde el yazması ana metin, üst/alt/sağ/sol kenar haşiyeleri ve satır aralarında (eğik veya küçük) satır arası notlar bulunabilir.',
              '- Her bloğun türünü ("heading", "subheading", "paragraph", "footnote", "hasiye", "interlinear") ve konumunu ("main", "top_margin", "bottom_margin", "right_margin", "left_margin", "interlinear") mutlaka doğru etiketle.',
              '- Satır aralarına yazılmış küçük veya çapraz şerh/açıklama notlarını "interlinear" (Satır arası not) türüyle ve "interlinear" konumuyla ayrı blok yap.',
              '- Sayfa kenarındaki tüm şerhleri/kenar notlarını "hasiye" türüyle ve bulundukları kenar konumuyla ("top_margin", "bottom_margin", "right_margin", "left_margin") kaydet.',
              '- Kırmızı veya farklı renkli mürekkeple yazılmış başlık, bab veya fasıl kelimelerini atlama.',
            ].join('\n')
          : '';

      const systemInstruction = [
        'Sen son derece titiz, paleografya ve matbu metin konusunda uzman bir OCR motorusun.',
        'GÖREV: YALNIZCA görselin piksellerinde fiziksel olarak görünen harfleri, kelimeleri ve işaretleri birebir yazmak.',
        'KESİN SADAKAT KURALLARI:',
        '1. EZBERDEN TAMAMLAMA YASAK: Metni (ayet, hadis, beyit, bilinen bir klasik eser veya Türkçe cümle olsa bile) tanıdığını düşünsen dahi ezberden veya bağlamdan tek bir kelime bile tamamlama, değiştirme, "düzeltme" veya ekleme.',
        '2. HAREKE EKLEME YASAK: Arapça/Osmanlıca metinlerde YALNIZCA fotoğrafta gözle görülür biçimde basılı/yazılı olan harekeleri koru. Fotoğrafta harekesiz yazılmış kelimeye kesinlikle hareke ekleme.',
        '3. BELİRSİZLİK VE OKUNAMAMA İŞARETLERİ:',
        '   - Harfleri seçilebilen ama okunuşundan %100 emin olmadığın kelimeyi TAM OLARAK [?kelime] biçiminde yaz (ör. [?kitab] veya [?مكتوب]).',
        '   - Tamamen silik, yırtık, leke altında, kesik veya okunamayan yerleri TAM OLARAK [okunamadı] yaz. Asla tahmini kelime uydurma.',
        '4. Türkçe karakterleri (ğ, Ğ, ü, Ü, ş, Ş, ı, İ, ö, Ö, ç, Ç) eksiksiz koru.',
        '5. Yapıyı ve konumu bloklara ayır:',
        '   - type: "heading" (ana başlık), "subheading" (alt başlık), "paragraph" (gövde metni), "footnote" (sayfa altı dipnot), "hasiye" (kenar haşiyesi/şerh), "interlinear" (satır arası not).',
        '   - location: "main", "top_margin", "bottom_margin", "right_margin", "left_margin", "interlinear".',
        '6. Yön (dir): Arapça/Osmanlıca alfabe ağırlıklı bloklar için "rtl", Türkçe/Latin alfabe ağırlıklı bloklar için "ltr".',
        manuscriptGuidance,
      ]
        .filter(Boolean)
        .join('\n');

      const regionPrompt = getRegionDescription(region);

      const response = await ai.models.generateContent({
        model: OCR_MODEL,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: safeMime,
                data: imageBase64,
              },
            },
            {
              text: regionPrompt,
            },
          ],
        },
        config: {
          systemInstruction,
          thinkingConfig: {
            thinkingLevel:
              ocrMode === 'manuscript' ? ThinkingLevel.HIGH : ThinkingLevel.LOW,
          },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              detectedLanguage: {
                type: Type.STRING,
                description: "Sayfadaki baskın dil: 'tr', 'ar', 'mixed' veya 'other'",
              },
              blocks: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    type: {
                      type: Type.STRING,
                      description:
                        "Blok türü: 'heading', 'subheading', 'paragraph', 'footnote', 'hasiye' veya 'interlinear'",
                    },
                    location: {
                      type: Type.STRING,
                      description:
                        "Sayfa konumu: 'main', 'top_margin', 'bottom_margin', 'right_margin', 'left_margin' veya 'interlinear'",
                    },
                    dir: {
                      type: Type.STRING,
                      description: "Yazı yönü: Arapça/Osmanlıca için 'rtl', Türkçe/Latin için 'ltr'",
                    },
                    footnoteMarker: {
                      type: Type.STRING,
                      description: "Varsa dipnot veya haşiye işareti (ör. '1', '*', '(١)')",
                    },
                    text: {
                      type: Type.STRING,
                      description:
                        'Yalnızca görselde görünen birebir metin. Şüpheli kelimeler [?kelime], okunamayanlar [okunamadı] olmalıdır.',
                    },
                  },
                  required: ['type', 'location', 'dir', 'text'],
                },
              },
            },
            required: ['detectedLanguage', 'blocks'],
          },
        },
      });

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText) as {
        detectedLanguage?: string;
        blocks?: unknown;
      };

      const blocks = sanitizeBlocks(parsed.blocks, region);

      const detectedLanguage =
        parsed.detectedLanguage === 'tr' ||
        parsed.detectedLanguage === 'ar' ||
        parsed.detectedLanguage === 'mixed'
          ? parsed.detectedLanguage
          : 'other';

      res.json({ detectedLanguage, blocks });
    } catch (err) {
      const status = getHttpStatusFromError(err);
      res.status(status).json({ error: getReadableErrorMessage(err) });
    }
  });

  app.post('/api/translate', async (req, res) => {
    try {
      const { blocks } = req.body as {
        blocks?: Array<{
          id: string;
          type: string;
          dir: string;
          text: string;
          footnoteMarker?: string;
        }>;
      };

      if (!Array.isArray(blocks) || blocks.length === 0) {
        res.status(400).json({ error: 'Çevrilecek metin bloğu bulunamadı.' });
        return;
      }

      const ai = getAiClient();

      const systemInstruction = [
        'Sen Arapça, Osmanlı Türkçesi ve akademik metinler konusunda uzman bir çevirmensin.',
        'Görev: Sana verilen metin bloklarını akıcı, sadık ve anlaşılır modern Türkçeye çevirmek.',
        'KURALLAR:',
        '1. Asıl metindeki anlamı koru; özetleme veya ekstra açıklama/yorum ekleme.',
        '2. Metinde [okunamadı] veya [?kelime] işaretleri varsa çeviride de uygun yerde koru.',
        '3. Bir blok zaten tamamen güncel Türkçe ise, anlamını bozmadan aynı metni geri döndür.',
        '4. Arapça veya karma metinlerdeki tüm cümleleri, başlıkları, haşiyeleri, satır arası notları ve dipnotları eksiksiz Türkçeye aktar.',
        '5. Her blok için verilen "id" değerini birebir eşleştirerek döndür.',
      ].join('\n');

      const inputPayload = blocks.map((b) => ({
        id: b.id,
        type: b.type,
        dir: b.dir,
        text: b.text,
      }));

      const response = await ai.models.generateContent({
        model: OCR_MODEL,
        contents: JSON.stringify(inputPayload),
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              translations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    translation: { type: Type.STRING },
                  },
                  required: ['id', 'translation'],
                },
              },
            },
            required: ['translations'],
          },
        },
      });

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText) as {
        translations?: Array<{ id?: string; translation?: string }>;
      };

      const map: Record<string, string> = {};
      if (Array.isArray(parsed.translations)) {
        for (const item of parsed.translations) {
          if (item && typeof item.id === 'string' && typeof item.translation === 'string') {
            map[item.id] = item.translation.trim();
          }
        }
      }

      res.json({ translations: map });
    } catch (err) {
      const status = getHttpStatusFromError(err);
      res.status(status).json({ error: getReadableErrorMessage(err) });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Sahife sunucusu http://0.0.0.0:${PORT} adresinde çalışıyor.`);
  });
}

startServer().catch((err) => {
  console.error('Sunucu başlatılamadı:', err);
  process.exit(1);
});
