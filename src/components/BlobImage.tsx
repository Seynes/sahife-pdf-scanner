import { useEffect, useRef, useState } from 'react';
import { FileText } from 'lucide-react';

interface BlobImageProps {
  blob: Blob;
  alt: string;
  className?: string;
  /** `true` ise yalnızca görünür/yakın alandayken Blob URL oluşturulur ve çıkınca hemen serbest bırakılır. */
  observeVisibility?: boolean;
}

export function BlobImage({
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
    const objUrl = URL.createObjectURL(blob);
    setUrl(objUrl);
    return () => {
      URL.revokeObjectURL(objUrl);
    };
  }, [blob, isVisible]);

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
