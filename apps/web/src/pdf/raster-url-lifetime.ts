/**
 * Page rasters are blob URLs, revoked once a newer raster replaces them. A
 * copy of the painted page (the resize bridge) clones those images, and a
 * clone may request its URL again: not every host serves it from the image
 * cache. While such a copy can still be loading, revocation waits.
 */
type Revoke = (url: string) => void;

/** Marks a page raster image, whose URL a copy can keep valid by holding it. */
export const VIEWER_RASTER_ATTRIBUTE = 'data-viewer-raster';

let heldUntil = 0;
let flushTimer: ReturnType<typeof setTimeout> | undefined;
const deferred = new Map<string, Revoke>();

function flush(): void {
  flushTimer = undefined;
  const wait = heldUntil - Date.now();
  if (wait > 0) {
    flushTimer = setTimeout(flush, wait);
    return;
  }
  for (const [url, revoke] of deferred) revoke(url);
  deferred.clear();
}

/** Keeps every raster URL valid for at least `durationMs` from now. */
export function holdRasterUrls(durationMs: number): void {
  heldUntil = Math.max(heldUntil, Date.now() + durationMs);
}

/** Revokes `url` now, or once the current hold ends. */
export function revokeRasterUrl(url: string, revoke: Revoke): void {
  if (Date.now() >= heldUntil) {
    revoke(url);
    return;
  }
  deferred.set(url, revoke);
  flushTimer ??= setTimeout(flush, heldUntil - Date.now());
}
