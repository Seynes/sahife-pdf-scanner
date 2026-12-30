import { useEffect, useState } from 'react';
import { FileText } from 'lucide-react';

interface BlobImageProps {
  blob: Blob;
  alt: string;
  className?: string;
}

export function BlobImage({ blob, alt, className = '' }: BlobImageProps) {
  const [url, setUrl] = useState<string>('');

  useEffect(() => {
    const objUrl = URL.createObjectURL(blob);
    setUrl(objUrl);
    return () => {
      URL.revokeObjectURL(objUrl);
    };
  }, [blob]);

  if (!url) {
    return (
      <div className={`flex items-center justify-center bg-slate-100 text-slate-400 ${className}`}>
        <FileText className="w-6 h-6" />
      </div>
    );
  }

  return (
    <img
      src={url}
      alt={alt}
      referrerPolicy="no-referrer"
      className={className}
    />
  );
}
