const MAX_FULL_SIDE = 3200;
const MAX_THUMB_SIDE = 380;

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('Görsel dönüştürülemedi.'));
        }
      },
      mimeType,
      quality,
    );
  });
}

async function decodeImageSource(blob: Blob): Promise<{
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      resolve({
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
        cleanup: () => URL.revokeObjectURL(url),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Görsel dosyası okunamadı.'));
    };
    img.src = url;
  });
}

export async function processImageBlob(inputBlob: Blob): Promise<{
  imageBlob: Blob;
  thumbnailBlob: Blob;
  width: number;
  height: number;
}> {
  const source = await decodeImageSource(inputBlob);
  try {
    const scale = Math.min(1, MAX_FULL_SIDE / Math.max(source.width, source.height));
    const width = Math.max(1, Math.round(source.width * scale));
    const height = Math.max(1, Math.round(source.height * scale));

    const fullCanvas = document.createElement('canvas');
    fullCanvas.width = width;
    fullCanvas.height = height;
    const fullCtx = fullCanvas.getContext('2d');
    if (!fullCtx) throw new Error('Canvas bağlamı oluşturulamadı.');
    fullCtx.fillStyle = '#FFFFFF';
    fullCtx.fillRect(0, 0, width, height);
    source.draw(fullCtx, width, height);

    const thumbScale = Math.min(1, MAX_THUMB_SIDE / Math.max(width, height));
    const thumbW = Math.max(1, Math.round(width * thumbScale));
    const thumbH = Math.max(1, Math.round(height * thumbScale));
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = thumbW;
    thumbCanvas.height = thumbH;
    const thumbCtx = thumbCanvas.getContext('2d');
    if (!thumbCtx) throw new Error('Küçük resim bağlamı oluşturulamadı.');
    thumbCtx.drawImage(fullCanvas, 0, 0, thumbW, thumbH);

    const [imageBlob, thumbnailBlob] = await Promise.all([
      canvasToBlob(fullCanvas, 'image/jpeg', 0.88),
      canvasToBlob(thumbCanvas, 'image/jpeg', 0.76),
    ]);

    return { imageBlob, thumbnailBlob, width, height };
  } finally {
    source.cleanup();
  }
}

export async function processCanvasToPageBlobs(sourceCanvas: HTMLCanvasElement): Promise<{
  imageBlob: Blob;
  thumbnailBlob: Blob;
  width: number;
  height: number;
}> {
  const width = sourceCanvas.width;
  const height = sourceCanvas.height;

  const thumbScale = Math.min(1, MAX_THUMB_SIDE / Math.max(width, height));
  const thumbW = Math.max(1, Math.round(width * thumbScale));
  const thumbH = Math.max(1, Math.round(height * thumbScale));
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = thumbW;
  thumbCanvas.height = thumbH;
  const thumbCtx = thumbCanvas.getContext('2d');
  if (!thumbCtx) throw new Error('Küçük resim oluşturulamadı.');
  thumbCtx.drawImage(sourceCanvas, 0, 0, thumbW, thumbH);

  const [imageBlob, thumbnailBlob] = await Promise.all([
    canvasToBlob(sourceCanvas, 'image/jpeg', 0.9),
    canvasToBlob(thumbCanvas, 'image/jpeg', 0.76),
  ]);

  return { imageBlob, thumbnailBlob, width, height };
}

export async function rotateImageBlob(
  inputBlob: Blob,
  degrees: 90 | -90 | 180,
): Promise<{
  imageBlob: Blob;
  thumbnailBlob: Blob;
  width: number;
  height: number;
}> {
  const source = await decodeImageSource(inputBlob);
  try {
    const swapDims = degrees === 90 || degrees === -90;
    const targetW = swapDims ? source.height : source.width;
    const targetH = swapDims ? source.width : source.height;

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Döndürme bağlamı oluşturulamadı.');

    ctx.translate(targetW / 2, targetH / 2);
    ctx.rotate((degrees * Math.PI) / 180);
    ctx.drawImage(
      (() => {
        const tmp = document.createElement('canvas');
        tmp.width = source.width;
        tmp.height = source.height;
        const tctx = tmp.getContext('2d');
        if (tctx) source.draw(tctx, source.width, source.height);
        return tmp;
      })(),
      -source.width / 2,
      -source.height / 2,
    );

    return processCanvasToPageBlobs(canvas);
  } finally {
    source.cleanup();
  }
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('Görsel okunamadı.'));
    reader.readAsDataURL(blob);
  });
}
