import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  OCR_MODEL,
  sanitizeBlocks,
  validateOcrRequestBody,
  validateTranslateRequestBody,
} from './server-model-guard.ts';
import { getLanguageMeta, type SupportedLanguage } from './src/lib/languages.ts';

function buildLanguageOcrRule(sourceLang: SupportedLanguage, otaTranscription: boolean): string {
  switch (sourceLang) {
    case 'fa':
      return 'KAYNAK DİL (Farsça - FA / RTL): Farsça harfleri (ک, گ, پ, چ, ژ, ی) birebir koru. Arapça ة → ه veya ک → ك / ی → ي dönüşümü kesinlikle yapma.';
    case 'ota':
      return otaTranscription
        ? 'KAYNAK DİL (Osmanlıca - OTA / RTL): Osmanlı Türkçesi imlasını, harflerini ve varsa mevcut transkripsiyon işaretlerini bozma. Asla modern Türkçeye çevirerek yazma; şüpheli kelimeleri [?kelime], okunamayan yerleri [okunamadı] olarak bırak.'
        : 'KAYNAK DİL (Osmanlıca - OTA / RTL): Görseldeki Osmanlı Türkçesi metni ve imla işaretlerini birebir koru; şüpheli kelimeleri [?kelime], okunamayan yerleri [okunamadı] olarak bırak.';
    case 'de':
      return 'KAYNAK DİL (Almanca - DE / LTR): Almanca özel karakter ve aksanları (ä, ö, ü, ß, Ä, Ö, Ü) eksiksiz koru.';
    case 'bs':
      return 'KAYNAK DİL (Boşnakça - BS / LTR): Boşnakça özel karakter ve aksanları (č, ć, dž, đ, š, ž, Č, Ć, Dž, Đ, Š, Ž) eksiksiz koru.';
    case 'en':
      return 'KAYNAK DİL (İngilizce - EN / LTR): Metni ve varsa aksanlı alıntı karakterleri birebir koru.';
    case 'tr':
      return 'KAYNAK DİL (Türkçe - TR / LTR): Türkçe karakterleri (ğ, Ğ, ü, Ü, ş, Ş, ı, İ, ö, Ö, ç, Ç) eksiksiz koru.';
    case 'ar':
    default:
      return 'KAYNAK DİL (Arapça - AR / RTL): Yalnızca görselde fiziksel olarak bulunan harekeleri koru; harekesiz kelimeye hareke ekleme.';
  }
}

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
  if (raw.includes('GEMINI_API_KEY')) {
    return raw;
  }
  return IS_PROD
    ? 'Sunucu işlemi sırasında bir hata oluştu. Lütfen tekrar deneyin.'
    : raw || 'Bilinmeyen sunucu hatası.';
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

const JSON_BODY_LIMIT = process.env.JSON_BODY_LIMIT || '35mb';
const DEFAULT_WINDOW_MS = Math.max(
  1_000,
  Number(process.env.API_RATE_LIMIT_WINDOW_MS) || 60_000,
);
const FALLBACK_RATE_LIMIT_MAX = Math.max(
  1,
  Number(process.env.API_RATE_LIMIT_MAX) || 40,
);
const OCR_RATE_LIMIT_WINDOW_MS = Math.max(
  1_000,
  Number(process.env.OCR_RATE_LIMIT_WINDOW_MS) || DEFAULT_WINDOW_MS,
);
const OCR_RATE_LIMIT_MAX = Math.max(
  1,
  Number(process.env.OCR_RATE_LIMIT_MAX) || 60,
);
const TRANSLATE_RATE_LIMIT_WINDOW_MS = Math.max(
  1_000,
  Number(process.env.TRANSLATE_RATE_LIMIT_WINDOW_MS) || DEFAULT_WINDOW_MS,
);
const TRANSLATE_RATE_LIMIT_MAX = Math.max(
  1,
  Number(process.env.TRANSLATE_RATE_LIMIT_MAX) || 60,
);
const OCR_TIMEOUT_MS = Math.max(
  5_000,
  Number(process.env.OCR_TIMEOUT_MS) || 90_000,
);
const TRANSLATE_TIMEOUT_MS = Math.max(
  5_000,
  Number(process.env.TRANSLATE_TIMEOUT_MS) || 60_000,
);
const MAX_RATE_LIMIT_KEYS = 10_000;

interface RateEntry {
  count: number;
  resetAt: number;
}

function createRateLimiter(bucketName: string, maxRequests: number, windowMs: number) {
  // Bellek içi rota bazlı hız sınırı (prod'da reverse proxy/Redis ile desteklenmelidir)
  const bucket = new Map<string, RateEntry>();

  const prune = (now: number) => {
    for (const [key, entry] of bucket) {
      if (now > entry.resetAt) bucket.delete(key);
    }
  };

  const timer = setInterval(() => prune(Date.now()), windowMs);
  timer.unref?.();

  return (
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    const ip = req.ip || req.socket.remoteAddress || 'local';
    const now = Date.now();
    const entry = bucket.get(ip);

    res.setHeader('X-RateLimit-Bucket', bucketName);
    res.setHeader('X-RateLimit-Limit', String(maxRequests));

    if (!entry || now > entry.resetAt) {
      if (bucket.size >= MAX_RATE_LIMIT_KEYS) {
        prune(now);
        if (bucket.size >= MAX_RATE_LIMIT_KEYS) {
          const oldestKey = bucket.keys().next().value;
          if (oldestKey !== undefined) bucket.delete(oldestKey);
        }
      }
      bucket.set(ip, { count: 1, resetAt: now + windowMs });
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, maxRequests - 1)));
      return next();
    }

    entry.count += 1;
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, maxRequests - entry.count)));

    if (entry.count > maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        error: 'rate_limited',
        bucket: bucketName,
        retryAfterSeconds: retryAfterSec,
      });
    }

    return next();
  };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error(`${label} zaman aşımına uğradı (${Math.round(timeoutMs / 1000)} sn).`) as Error & {
        status?: number;
      };
      err.status = 504;
      reject(err);
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.use(express.json({ limit: JSON_BODY_LIMIT }));

  const ocrRateLimit = createRateLimiter('ocr', OCR_RATE_LIMIT_MAX, OCR_RATE_LIMIT_WINDOW_MS);
  const translateRateLimit = createRateLimiter(
    'translate',
    TRANSLATE_RATE_LIMIT_MAX,
    TRANSLATE_RATE_LIMIT_WINDOW_MS,
  );
  const apiFallbackRateLimit = createRateLimiter(
    'api',
    FALLBACK_RATE_LIMIT_MAX,
    DEFAULT_WINDOW_MS,
  );

  // /api/health hız sınırından muaftır; /api/ocr ve /api/translate ayrı kotalara sahiptir.
  app.use('/api', (req, res, next) => {
    if (req.path === '/health') return next();
    if (req.path === '/ocr') return ocrRateLimit(req, res, next);
    if (req.path === '/translate') return translateRateLimit(req, res, next);
    return apiFallbackRateLimit(req, res, next);
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/ocr', async (req, res) => {
    try {
      const validation = validateOcrRequestBody(req.body);
      if (!validation.ok) {
        res.status(400).json({ error: validation.error });
        return;
      }

      const {
        imageBase64,
        mimeType: safeMime,
        ocrMode,
        region,
        sourceLang,
        otaTranscription,
      } = validation.data;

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
        '1. EZBERDEN TAMAMLAMA YASAK: Metni (ayet, hadis, beyit, bilinen bir klasik eser veya modern cümle olsa bile) tanıdığını düşünsen dahi ezberden veya bağlamdan tek bir kelime bile tamamlama, değiştirme, "düzeltme" veya ekleme.',
        '2. HAREKE EKLEME YASAK: Arapça/Osmanlıca/Farsça metinlerde YALNIZCA fotoğrafta gözle görülür biçimde basılı/yazılı olan harekeleri koru. Fotoğrafta harekesiz yazılmış kelimeye kesinlikle hareke ekleme.',
        '3. BELİRSİZLİK VE OKUNAMAMA İŞARETLERİ:',
        '   - Harfleri seçilebilen ama okunuşundan %100 emin olmadığın kelimeyi TAM OLARAK [?kelime] biçiminde yaz (ör. [?kitab] veya [?مكتوب]).',
        '   - Tamamen silik, yırtık, leke altında, kesik veya okunamayan yerleri TAM OLARAK [okunamadı] yaz. Asla tahmini kelime uydurma.',
        '4. ' + buildLanguageOcrRule(sourceLang, otaTranscription),
        '5. Yapıyı ve konumu bloklara ayır:',
        '   - type: "heading" (ana başlık), "subheading" (alt başlık), "paragraph" (gövde metni), "footnote" (sayfa altı dipnot), "hasiye" (kenar haşiyesi/şerh), "interlinear" (satır arası not).',
        '   - location: "main", "top_margin", "bottom_margin", "right_margin", "left_margin", "interlinear".',
        '6. Yön (dir): Arapça/Osmanlıca/Farsça alfabe ağırlıklı bloklar için "rtl", Türkçe/Latin alfabe ağırlıklı bloklar için "ltr".',
        '7. Türkçe, Almanca ve Boşnakça özel karakterlerini (ğ, ş, ı, İ, ä, ö, ü, ß, č, ć, dž, đ, š, ž) ve Farsça harflerini (ک, گ, پ, چ, ژ, ی) eksiksiz koru.',
        manuscriptGuidance,
      ]
        .filter(Boolean)
        .join('\n');

      const regionPrompt = getRegionDescription(region);

      const response = await withTimeout(
        ai.models.generateContent({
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
        }),
        OCR_TIMEOUT_MS,
        'OCR isteği',
      );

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
      const validation = validateTranslateRequestBody(req.body);
      if (!validation.ok) {
        res.status(400).json({ error: validation.error });
        return;
      }

      const { blocks, sourceLang, targetLang, otaTranscription } = validation;
      const ai = getAiClient();
      const srcMeta = getLanguageMeta(sourceLang);
      const tgtMeta = getLanguageMeta(targetLang);

      const otaRule =
        sourceLang === 'ota' && otaTranscription
          ? 'OSMANLICA (OTA) KURALI: Her blok için varsayılan olarak "transkripsiyon + çeviri" biçimini kullan. Önce asıla sadık transkripsiyonu ("Transkripsiyon: ...") koruyarak yaz, ardından yeni satırda hedef dildeki anlam çevirisini ("Çeviri: ...") ekle. Transkripsiyon işaretlerini, imla özelliklerini, [okunamadı] ve [?kelime] rozetlerini kesinlikle bozma.'
          : '';

      const systemInstruction = [
        `Sen Arapça, Osmanlı Türkçesi, Farsça, Türkçe, İngilizce, Almanca ve Boşnakça akademik metinler konusunda uzman bir çevirmensin.`,
        `Görev: Kaynak dili ${srcMeta.label} (${srcMeta.shortLabel}) olan metin bloklarını akıcı, sadık ve anlaşılır ${tgtMeta.label} (${tgtMeta.shortLabel}) diline aktarmak.`,
        'KURALLAR:',
        '1. Asıl metindeki anlamı koru; özetleme veya ekstra açıklama/yorum ekleme.',
        '2. Metinde [okunamadı] veya [?kelime] işaretleri varsa çıktıda uygun yerde aynen koru.',
        `3. Kaynak ve hedef dil aynıysa (${srcMeta.shortLabel} → ${tgtMeta.shortLabel}), ota transkripsiyon kuralı aktif değilse metni bozmadan geri döndür.`,
        '4. Farsça harfleri (ک, گ, پ, چ, ژ, ی) ve Almanca/Boşnakça/Türkçe özel karakterleri (ä, ö, ü, ß, č, ć, dž, đ, š, ž, ğ, ş, ı, İ) bozmadan koru.',
        '5. Tüm başlıkları, paragrafları, haşiyeleri, satır arası notları ve dipnotları eksiksiz aktar.',
        '6. Her blok için verilen "id" değerini birebir eşleştirerek döndür.',
        otaRule,
      ]
        .filter(Boolean)
        .join('\n');

      const inputPayload = blocks.map((b) => ({
        id: b.id,
        type: b.type,
        dir: b.dir,
        text: b.text,
      }));

      const response = await withTimeout(
        ai.models.generateContent({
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
        }),
        TRANSLATE_TIMEOUT_MS,
        'Çeviri isteği',
      );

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

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Sahife sunucusu http://0.0.0.0:${PORT} adresinde çalışıyor.`);
  });

  const shutdown = (signal: string) => {
    console.log(`Sahife sunucusu (${signal}) zarif şekilde kapatılıyor...`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref?.();
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Sunucu başlatılamadı:', err);
  process.exit(1);
});
