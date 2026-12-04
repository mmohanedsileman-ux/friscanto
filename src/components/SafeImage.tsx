import { useEffect, useState } from 'react';
import { Citrus } from 'lucide-react';
import {
  extractFirestoreImageId,
  isFirestoreImageRef,
  resolveFirestoreImage,
} from '../lib/firestoreService';

interface SafeImageProps {
  src: string;
  alt: string;
  className?: string;
  fallbackLabel?: string;
  eager?: boolean;
}

const SAFE_DATA_IMAGE_RE = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

function isSafeImageSrc(src: string): boolean {
  const trimmed = src.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/')) return !trimmed.startsWith('//');
  if (SAFE_DATA_IMAGE_RE.test(trimmed)) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function SafeImage({
  src,
  alt,
  className = '',
  fallbackLabel,
  eager = false,
}: SafeImageProps) {
  const trimmed = (src || '').trim();
  const isFsRef = isFirestoreImageRef(trimmed);

  const [resolvedMap, setResolvedMap] = useState<Record<string, string | null>>({});
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  useEffect(() => {
    if (!isFsRef) return;
    if (Object.prototype.hasOwnProperty.call(resolvedMap, trimmed)) return;

    let active = true;
    const imageId = extractFirestoreImageId(trimmed);
    void resolveFirestoreImage(imageId).then((dataUrl) => {
      if (!active) return;
      setResolvedMap((prev) => ({ ...prev, [trimmed]: dataUrl }));
    });
    return () => {
      active = false;
    };
  }, [isFsRef, trimmed, resolvedMap]);

  const effectiveSrc = isFsRef ? resolvedMap[trimmed] ?? '' : trimmed;
  const isLoadingFs = isFsRef && !Object.prototype.hasOwnProperty.call(resolvedMap, trimmed);
  const failed = failedSrc === effectiveSrc;

  if (isLoadingFs) {
    return (
      <div
        className={`flex items-center justify-center bg-[#F3F2EE] animate-pulse ${className}`}
        role="img"
        aria-label={alt}
      />
    );
  }

  if (!isSafeImageSrc(effectiveSrc) || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[#F3F2EE] to-[#E6E8E1] text-[#4A5546] p-4 text-center ${className}`}
        role="img"
        aria-label={alt}
      >
        <Citrus className="w-8 h-8 mb-2 opacity-60 text-[#15803D]" />
        <span className="text-xs font-medium opacity-75 line-clamp-1">
          {fallbackLabel || alt}
        </span>
      </div>
    );
  }

  return (
    <img
      src={effectiveSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailedSrc(effectiveSrc)}
      className={className}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
    />
  );
}
