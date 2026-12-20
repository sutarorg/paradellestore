'use client';
import { useState, useCallback, type ImgHTMLAttributes } from 'react';

/** Signed/private media and local previews must never enter the shared Next image cache. */
export function PrivateImage({
  src,
  alt,
  ...props
}: ImgHTMLAttributes<HTMLImageElement> & { src: string; alt: string }) {
  const [failed, setFailed] = useState('');
  const [status, setStatus] = useState<number | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  const diagnose = useCallback(async (url: string) => {
    // Local blob previews — no server status to check
    if (url.startsWith('blob:')) {
      setStatus(null);
      return;
    }
    try {
      const res = await fetch(url, { method: 'HEAD', credentials: 'include', cache: 'no-store' });
      setStatus(res.status);
      // Log diagnostic without exposing secrets
      if (!res.ok) {
        console.error(JSON.stringify({ level: 'warn', operation: 'private-image:load', status: res.status, url: url.slice(0, 120) }));
      }
    } catch {
      setStatus(null);
      console.error(JSON.stringify({ level: 'warn', operation: 'private-image:load', status: 'network-failed', url: url.slice(0, 120) }));
    }
  }, []);

  const handleError = useCallback(() => {
    setFailed(src);
    diagnose(src);
  }, [src, diagnose]);

  const retry = useCallback(() => {
    setFailed('');
    setStatus(null);
    setRetryKey((k) => k + 1);
  }, []);

  if (failed === src) {
    let msg = 'Image unavailable';
    let hint = '';
    if (src.startsWith('blob:')) {
      msg = 'Preview unavailable';
      hint = 'Select the image again.';
    } else if (status === 404) {
      msg = 'Image not found';
      hint = 'It may not be saved yet or you lack access. Save draft and refresh.';
    } else if (status === 403) {
      msg = 'Access denied';
      hint = 'Sign in again to view this image.';
    } else if (status !== null && status >= 500) {
      msg = 'Storage temporarily unavailable';
      hint = 'Retry in a moment.';
    } else if (status !== null) {
      msg = `Image unavailable (${status})`;
      hint = 'Try retrying.';
    } else {
      hint = 'Check connection and retry.';
    }
    return (
      <span className="ad-image-error" role="alert">
        <span>{msg}</span>
        {hint && <small style={{ display: 'block', fontWeight: 400, fontSize: '11px', marginTop: '2px' }}>{hint}</small>}
        <button
          type="button"
          className="ad-textlink"
          onClick={retry}
          style={{ marginTop: '6px', fontSize: '11px' }}
          aria-label={`Retry loading ${alt}`}
        >
          Retry
        </button>
      </span>
    );
  }

  // key forces remount on retry to re-trigger load
  return (
    // biome-ignore lint/performance/noImgElement: Private or blob URL; bypass public image optimisation and omit the referrer.
    <img
      key={`${src}-${retryKey}`}
      {...props}
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={handleError}
    />
  );
}
