# Sahife — Android / Capacitor APK Hazırlık Kılavuzu

Bu depo şu anda bir **web (Vite + Express)** projesidir; yerel `android/` klasörü henüz oluşturulmamıştır. Aşağıdaki adımlar Capacitor Android projesini güvenli biçimde üretip `.github/workflows/android-apk.yml` ile APK derlemeniz içindir.

## 1. Yerel Kurulum ve Sync

```bash
npm ci
npm run lint
npm run build
npm install @capacitor/core @capacitor/android
npm install -D @capacitor/cli
npx cap add android
npx cap sync android
```

## 2. Gerekli İzinler (`android/app/src/main/AndroidManifest.xml`)

`android-apk.yml` iş akışı bu izinleri kontrol eder ve eksikse otomatik ekler:

```xml
<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.CAMERA" />
<uses-permission android:name="android.permission.READ_MEDIA_IMAGES" />
```

## 3. Güvenlik Notu (`GEMINI_API_KEY`)

- `GEMINI_API_KEY` değerini **asla** APK veya `.env` dosyası içine gömmeyin.
- Üretimde Express backend (`server.ts`, yalnızca `POST /api/ocr` ve `POST /api/translate`) HTTPS üzerinden barındırılmalı ve mobil istemci o sunucuya bağlanmalıdır.
