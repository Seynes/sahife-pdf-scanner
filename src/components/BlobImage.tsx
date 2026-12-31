import { memo, useEffect, useState } from 'react';
import { FileText } from 'lucide-react';
import { BlobUrlLruCache, getDevicePerformanceProfile } from '../lib/perfUtils';

interface BlobImageProps {
  blob: Blob;
  alt: string;
  className?: string;
  /** `true` ise yalnızca görünür/yakın alandayken Blob URL alınır; uzaklaşınca LRU havuzuna bırakılır. */
  observeVisibility?: boolean;
}

const sharedBlobUrlCache = new BlobUrlLruCache(
  getDevicePerformanceProfile().blobCacheMaxEntries,
);

function BlobImageInner({
  blob,
  alt,
  className = '',
  observeVisibility = true,
}: BlobImageProps) {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const [isVisible, setIsVisible] = useState<boolean>(
    () => !observeVisibility || typeof IntersectionObserver === 'undefined',
  );
  const [url, setUrl] = useState<string>('');

  useEffect(() => {
    if (!observeVisibility || typeof IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return;
    }
    if (!node) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) {
          setIsVisible(entry.isIntersecting);
        }
      },
      { rootMargin: '200px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [observeVisibility, node]);

  useEffect(() => {
    if (!isVisible) {
      setUrl('');
      return;
    }
    if (observeVisibility) {
      const cachedUrl = sharedBlobUrlCache.acquire(blob);
      setUrl(cachedUrl);
      return () => {
        sharedBlobUrlCache.release(blob);
      };
    }
    const objUrl = URL.createObjectURL(blob);
    setUrl(objUrl);
    return () => {
      URL.revokeObjectURL(objUrl);
    };
  }, [blob, isVisible, observeVisibility]);

  if (!url) {
    return (
      <div
        ref={setNode}
        className={`flex items-center justify-center bg-slate-100 text-slate-400 ${className}`}
      >
        <FileText className="w-6 h-6" />
      </div>
    );
  }

  return (
    <img
      ref={setNode}
      src={url}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      className={className}
    />
  );
}

export const BlobImage = memo(BlobImageInner);
