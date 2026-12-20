'use client';
import Image, { type ImageProps, type ImageLoaderProps } from 'next/image';
const rendition = ({ src, width }: ImageLoaderProps) =>
  `${src}?w=${width <= 320 ? 320 : width <= 640 ? 640 : width <= 960 ? 960 : 1800}`;
/** Never put a revocable private object through the shared Next optimisation cache. */
export function GarmentImage(props: ImageProps) {
  const isMedia = typeof props.src === 'string' && (props.src.startsWith('/api/media/') || props.src.startsWith('/admin/media/'));
  return (
    <Image
      {...props}
      alt={props.alt}
      loader={isMedia ? rendition : undefined}
    />
  );
}
