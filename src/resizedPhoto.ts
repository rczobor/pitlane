import type { ReactEventHandler } from "react";

// Must be listed in `images.sizes` and `images.qualities` in vercel.json: the optimizer
// rejects any other width or quality.
type Width = 320 | 640 | 1280;
const quality = 75;

/**
 * Props for the <img> of a stored photo. Production builds fetch it through Vercel's image
 * optimizer (`images` in vercel.json), which resizes it, re-encodes it as AVIF or WebP and
 * caches the result, so Convex serves each full-size original (up to 20 MB) about once.
 * Dev builds, and photos that are not in this deployment's storage (the listing site's own
 * URL, kept when archiving failed), load the URL as it is. The optimizer only takes
 * production's Convex host, so previews' photos fall back to the original too.
 */
export function resizedPhoto(url: string, width: Width, hiDpiWidth?: Width) {
  if (!import.meta.env.PROD || !url.startsWith(`${import.meta.env.CONVEX_URL}/api/storage/`)) return { src: url };
  const at = (w: Width) => `/_vercel/image?url=${encodeURIComponent(url)}&w=${w}&q=${quality}`;
  const onError: ReactEventHandler<HTMLImageElement> = ({ currentTarget: img }) => {
    // Past the Hobby plan's monthly quota the optimizer answers new images with 402, so fall
    // back to the original rather than show nothing. React leaves these attributes alone
    // until `url` changes.
    if (img.src === url) return;
    img.removeAttribute("srcset");
    img.src = url;
  };
  return { src: at(width), srcSet: hiDpiWidth && `${at(width)} 1x, ${at(hiDpiWidth)} 2x`, onError };
}
