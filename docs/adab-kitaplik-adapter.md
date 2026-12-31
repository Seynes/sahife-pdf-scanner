# Âdâb Kitaplık Adaptörü (`sahife-library-v1`)

Sahife'den dışa aktarılan `.sahife.json` dosyalarını doğrulayıp **Âdâb Kitaplık** içe aktarma formatına (`AdabKitaplikBook`) dönüştürür. Harekeli `text`, `normalizedText`, `translation`, `footnoteMarker`, `pageNumber` ve `pageQuality` alanları değiştirilmeden korunur.

## Kullanım Örneği

```ts
import {
  parseSahifeLibraryJson,
  convertToAdabKitaplik,
  SahifeSchemaError,
} from '../src/lib/adabKitaplikAdapter';

// 1) Ham .sahife.json metninden dönüştürme
try {
  const book = parseSahifeLibraryJson(rawJsonText);
  console.log(book.title, book.stats);

  for (const page of book.pages) {
    console.log(`Sayfa ${page.pageNumber}`, page.pageQuality);
    for (const block of page.blocks) {
      // Harekeli asıl metin, arama metni, çeviri ve dipnot işareti korunur
      console.log(block.text, block.normalizedText, block.translation, block.footnoteMarker);
    }
  }
} catch (err) {
  if (err instanceof SahifeSchemaError) {
    console.error(`[${err.path}] ${err.message}`);
  } else {
    throw err;
  }
}

// 2) Zaten JSON.parse edilmiş nesneden dönüştürme
const fromObject = convertToAdabKitaplik(parsedObject);
```

## Örnek Türkçe Hata Mesajları

- Yanlış şema: `Şema hatası (schema): Desteklenmeyen şema "other-v1". Beklenen şema: "sahife-library-v1".`
- Geçersiz sayfa numarası: `Şema hatası (pages[0].pageNumber): Sayfa numarası (pageNumber) 1 veya daha büyük bir tam sayı olmalıdır.`
- Eksik arama metni: `Şema hatası (pages[0].blocks[1].normalizedText): Arama metni (normalizedText) metin (string) olmalıdır.`
- Bozuk JSON: `Şema hatası ($): Geçersiz JSON biçimi. Dosya içeriği okunamadı.`
