/**
 * Visual continuity while a workspace tray changes the PDF reading width.
 *
 * A fitted page follows the reading width, but the real fit waits for the
 * tray geometry to settle and then asks PDFium for one re-render at the new
 * scale. Re-fitting on every animation frame would re-render on every frame.
 * Instead, the bridge paints a copy of the pages as they were last drawn and
 * scales that copy on the compositor in step with the tray, toward where the
 * fit will place the page. The live viewer keeps its layout (only its paint
 * is hidden), does its single real fit, and the copy is removed once the live
 * page has reached its fitted scale.
 */

import { VIEWER_RASTER_ATTRIBUTE, holdRasterUrls } from './raster-url-lifetime.js';

export interface ViewerRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface ViewerResizeSnapshot {
  readonly viewport: HTMLElement;
  readonly content: HTMLElement;
  /** Painted rect, the copy, and the copy's own layout size (its paint may be scaled). */
  readonly pages: ReadonlyMap<number, {
    readonly rect: ViewerRect;
    readonly clone: HTMLElement;
    readonly size: { readonly width: number; readonly height: number };
  }>;
}

export interface ViewerResizeBridgeOptions {
  readonly snapshot: ViewerResizeSnapshot;
  /** Page whose painted rect maps onto `to`. */
  readonly pageIndex: number;
  /** Predicted client rect of `pageIndex` once the fit has run. */
  readonly to: ViewerRect;
  readonly duration: number;
  readonly easing: string;
  /** True once the live viewer has finished its fit. */
  isSettled(livePage: ViewerRect | null): boolean;
  /** Give up and reveal the live viewer after this long. */
  readonly maximumHoldMs?: number;
  readonly onFinish?: (reason: ViewerResizeBridgeEnd) => void;
}

/** Why the copy was removed: the fit landed, input or a new layout interrupted it, or the hold ran out. */
export type ViewerResizeBridgeEnd = 'landed' | 'corrected' | 'interrupted' | 'timeout' | 'detached';

export interface ViewerResizeBridge {
  /** Removes the copy immediately and reveals the live viewer. */
  cancel(): void;
  /**
   * The copy's pages where they are painted right now, so a layout change
   * that arrives mid-transition can continue from what is on screen.
   */
  capturePainted(): ViewerResizeSnapshot | null;
  readonly finished: boolean;
}

const PAGE_SELECTOR = '[data-page-index]';
// Any wheel, pointer, or key input reveals the live viewer at once, so a
// generous hold only matters when the fit itself is slow to land.
const DEFAULT_MAXIMUM_HOLD_MS = 1500;
const CORRECTION_MS = 90;
/** Longer than any copy can show: its slide, the hold and a correction. */
const RASTER_HOLD_MS = 3000;
/** A sub-pixel or one-pixel difference is not worth a correction glide. */
const LANDED_TOLERANCE_PX = 1.5;
/** Mounted pages within this many viewport heights are copied, so a shrinking page reveals painted neighbours. */
const CAPTURE_OVERSCAN = 1;

function rectOf(element: Element): ViewerRect {
  const rect = element.getBoundingClientRect();
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
}

function scrollportRect(viewport: HTMLElement): ViewerRect {
  const bounds = viewport.getBoundingClientRect();
  return {
    left: bounds.left + viewport.clientLeft,
    top: bounds.top + viewport.clientTop,
    width: viewport.clientWidth,
    height: viewport.clientHeight,
  };
}

/**
 * Paint that the copy keeps after losing the attributes and page class its
 * stylesheet rules select on (page chrome, highlight and mark styles).
 */
const PAINT_PROPERTIES = [
  'background-color',
  'background-image',
  'box-shadow',
  'border-top',
  'border-right',
  'border-bottom',
  'border-left',
  'border-radius',
  'color',
  'opacity',
  'outline',
  'mix-blend-mode',
  'text-decoration',
] as const;

/** Layout properties an image's canvas stand-in needs to occupy the same box. */
const IMAGE_BOX_PROPERTIES = [
  'display', 'position', 'left', 'top', 'right', 'bottom', 'width', 'height',
  'transform', 'transform-origin', 'object-fit', 'pointer-events',
] as const;

/**
 * A canvas holding an image's decoded pixels, in the image's box. Images other
 * than page rasters (annotation appearances, for example) revoke their blob
 * URL once loaded, and some hosts would request a cloned image's URL again.
 * These images are small, so copying their pixels is cheap.
 */
function imageStandIn(source: HTMLImageElement): HTMLCanvasElement {
  const canvas = source.ownerDocument.createElement('canvas');
  for (const { name, value } of source.attributes) {
    if (name !== 'src' && name !== 'srcset' && name !== 'alt' && name !== 'loading' && name !== 'decoding') {
      canvas.setAttribute(name, value);
    }
  }
  const computed = getComputedStyle(source);
  for (const property of IMAGE_BOX_PROPERTIES) canvas.style.setProperty(property, computed.getPropertyValue(property));
  if (source.complete && source.naturalWidth > 0 && source.naturalHeight > 0) {
    canvas.width = source.naturalWidth;
    canvas.height = source.naturalHeight;
    try {
      canvas.getContext('2d')?.drawImage(source, 0, 0);
    } catch {
      // An undecodable image leaves its copy blank for one transition.
    }
  } else {
    canvas.width = 0;
    canvas.height = 0;
  }
  return canvas;
}

/**
 * Deep-clones `source`, pairing every element with its copy in document
 * order. Page rasters are cloned as images (their URLs are held while a copy
 * shows); any other image becomes a canvas copy of its pixels.
 */
function clonePaired(source: Element, pairs: Array<[Element, Element]>): Element {
  if (source instanceof HTMLImageElement && !source.hasAttribute(VIEWER_RASTER_ATTRIBUTE)) {
    const standIn = imageStandIn(source);
    pairs.push([source, standIn]);
    return standIn;
  }
  const copy = source.cloneNode(false) as Element;
  pairs.push([source, copy]);
  for (const child of source.childNodes) {
    copy.appendChild(child instanceof Element ? clonePaired(child, pairs) : child.cloneNode(true));
  }
  return copy;
}

/**
 * Copies a page for painting only. The reader and its tests locate pages,
 * marks, and cursors through ids, data attributes, and the page class, so the
 * copy carries none of them and cannot be mistaken for live content. The
 * computed paint of every element that loses a styling hook is inlined first.
 */
function inertCopy(page: HTMLElement): HTMLElement {
  const pairs: Array<[Element, Element]> = [];
  const clone = clonePaired(page, pairs) as HTMLElement;
  for (const [source, copy] of pairs) {
    if (!(copy instanceof HTMLElement || copy instanceof SVGElement)) continue;
    const styled = copy === clone || [...copy.attributes].some(({ name }) => name.startsWith('data-'));
    if (styled) {
      const computed = getComputedStyle(source);
      for (const property of PAINT_PROPERTIES) {
        copy.style.setProperty(property, computed.getPropertyValue(property));
      }
    }
    for (const { name } of [...copy.attributes]) {
      if (name === VIEWER_RASTER_ATTRIBUTE) continue;
      if (name === 'id' || name === 'tabindex' || name === 'role' || name.startsWith('data-') || name.startsWith('aria-')) {
        copy.removeAttribute(name);
      }
    }
  }
  for (const transient of clone.querySelectorAll('.page-note-placement-cursor')) transient.remove();
  clone.removeAttribute('class');
  clone.setAttribute('data-viewer-resize-bridge-page', page.dataset.pageIndex ?? '');
  copyCanvasPixels(pairs);
  return clone;
}

/** Canvas pixels are not part of a DOM clone. */
function copyCanvasPixels(pairs: ReadonlyArray<readonly [Element, Element]>): void {
  for (const [source, target] of pairs) {
    if (!(source instanceof HTMLCanvasElement) || !(target instanceof HTMLCanvasElement)) continue;
    if (source.width === 0 || source.height === 0) continue;
    target.width = source.width;
    target.height = source.height;
    try {
      target.getContext('2d')?.drawImage(source, 0, 0);
    } catch {
      // A tainted or lost canvas leaves its copy blank for one transition.
    }
  }
}

/** Copies an already inert bridge page, pixels included. */
function copyBridgePage(page: HTMLElement): HTMLElement {
  const pairs: Array<[Element, Element]> = [];
  const copy = clonePaired(page, pairs) as HTMLElement;
  copyCanvasPixels(pairs);
  return copy;
}

/**
 * Captures the painted pages. Call before the DOM changes that resize the
 * reading area, for example from getSnapshotBeforeUpdate.
 */
export function captureViewerResizeSnapshot(root: ParentNode | null): ViewerResizeSnapshot | null {
  const viewport = root?.querySelector<HTMLElement>('[data-viewer-framing-viewport]') ?? null;
  const content = viewport?.querySelector<HTMLElement>('[data-viewer-framing-content]') ?? null;
  if (!viewport || !content || viewport.clientWidth === 0 || viewport.clientHeight === 0) return null;
  const clip = scrollportRect(viewport);
  const overscan = clip.height * CAPTURE_OVERSCAN;
  // The copies clone page images; keep their URLs valid while they show.
  holdRasterUrls(RASTER_HOLD_MS);
  const pages = new Map<number, { rect: ViewerRect; clone: HTMLElement; size: { width: number; height: number } }>();
  for (const page of content.querySelectorAll<HTMLElement>(PAGE_SELECTOR)) {
    const pageIndex = Number(page.dataset.pageIndex);
    if (!Number.isInteger(pageIndex)) continue;
    const rect = rectOf(page);
    if (rect.width <= 0 || rect.height <= 0) continue;
    if (rect.top + rect.height < clip.top - overscan || rect.top > clip.top + clip.height + overscan) continue;
    pages.set(pageIndex, { rect, clone: inertCopy(page), size: { width: rect.width, height: rect.height } });
  }
  return pages.size === 0 ? null : { viewport, content, pages };
}

function transformBetween(from: ViewerRect, to: ViewerRect, origin: { left: number; top: number }) {
  const scale = to.width / from.width;
  const fromLeft = from.left - origin.left;
  const fromTop = from.top - origin.top;
  return {
    scale,
    x: to.left - origin.left - scale * fromLeft,
    y: to.top - origin.top - scale * fromTop,
  };
}

function cssTransform(transform: { scale: number; x: number; y: number }): string {
  return `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`;
}

export function startViewerResizeBridge(options: ViewerResizeBridgeOptions): ViewerResizeBridge | null {
  const { snapshot } = options;
  const from = snapshot.pages.get(options.pageIndex)?.rect;
  const host = snapshot.viewport.parentElement;
  if (!from || !host || !snapshot.viewport.isConnected || options.to.width <= 0 || from.width <= 0) return null;
  const document = snapshot.viewport.ownerDocument;
  const window = document.defaultView;
  if (!window) return null;

  const hostBounds = host.getBoundingClientRect();
  const clip = scrollportRect(snapshot.viewport);
  const layer = document.createElement('div');
  layer.setAttribute('data-viewer-resize-bridge', '');
  layer.setAttribute('aria-hidden', 'true');
  layer.inert = true;
  Object.assign(layer.style, {
    position: 'absolute',
    zIndex: '1',
    left: `${clip.left - hostBounds.left}px`,
    top: `${clip.top - hostBounds.top}px`,
    width: `${clip.width}px`,
    height: `${clip.height}px`,
    overflow: 'hidden',
    pointerEvents: 'none',
    contain: 'strict',
  } satisfies Partial<CSSStyleDeclaration>);
  const stage = document.createElement('div');
  Object.assign(stage.style, {
    position: 'absolute',
    left: '0',
    top: '0',
    width: '0',
    height: '0',
    transformOrigin: '0 0',
    willChange: 'transform',
  } satisfies Partial<CSSStyleDeclaration>);
  for (const { rect, clone, size } of snapshot.pages.values()) {
    Object.assign(clone.style, {
      position: 'absolute',
      left: `${rect.left - clip.left}px`,
      top: `${rect.top - clip.top}px`,
      width: `${size.width}px`,
      height: `${size.height}px`,
      margin: '0',
      // The painted rect already includes the page's own offset transform;
      // a copy taken mid-transition is scaled from its layout size.
      transformOrigin: '0 0',
      transform: size.width === rect.width ? 'none' : `scale(${rect.width / size.width})`,
    } satisfies Partial<CSSStyleDeclaration>);
    stage.append(clone);
  }
  layer.append(stage);
  host.append(layer);

  // Opacity keeps the live pages in layout, hit testing, and focus while the
  // copy is painted in their place.
  const contentOpacity = snapshot.content.style.opacity;
  snapshot.content.style.opacity = '0';

  const target = transformBetween(from, options.to, clip);
  let current: Animation | null = stage.animate(
    [{ transform: 'none' }, { transform: cssTransform(target) }],
    { duration: options.duration, easing: options.easing, fill: 'forwards' },
  );
  let finished = false;
  let frame = 0;
  const startedAt = window.performance.now();
  const maximumHoldMs = options.maximumHoldMs ?? DEFAULT_MAXIMUM_HOLD_MS;

  const finish = (reason: ViewerResizeBridgeEnd) => {
    if (finished) return;
    finished = true;
    window.cancelAnimationFrame(frame);
    for (const type of ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const) {
      window.removeEventListener(type, cancel, true);
    }
    current?.cancel();
    current = null;
    layer.remove();
    snapshot.content.style.opacity = contentOpacity;
    options.onFinish?.(reason);
  };
  const cancel = () => finish('interrupted');
  for (const type of ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const) {
    window.addEventListener(type, cancel, { capture: true, passive: true });
  }

  const livePageRect = (): ViewerRect | null => {
    const page = snapshot.content.querySelector<HTMLElement>(`${PAGE_SELECTOR}[data-page-index="${options.pageIndex}"]`);
    return page ? rectOf(page) : null;
  };

  let correcting = false;
  const poll = () => {
    if (finished) return;
    if (!snapshot.viewport.isConnected) return finish('detached');
    const elapsed = window.performance.now() - startedAt;
    const live = livePageRect();
    const travelling = elapsed < options.duration;
    if (!travelling && !correcting && options.isSettled(live)) {
      // The live fit can land a little away from the prediction (scroll
      // clamping, a late scrollbar). Glide the copy onto the live page instead
      // of snapping, then hand over.
      const landed = live !== null && Math.abs(live.left - options.to.left) <= LANDED_TOLERANCE_PX
        && Math.abs(live.top - options.to.top) <= LANDED_TOLERANCE_PX
        && Math.abs(live.width - options.to.width) <= LANDED_TOLERANCE_PX;
      if (landed || live === null) return finish('landed');
      correcting = true;
      const landing = transformBetween(from, live, clip);
      current?.cancel();
      current = stage.animate(
        [{ transform: cssTransform(target) }, { transform: cssTransform(landing) }],
        { duration: CORRECTION_MS, easing: 'ease-out', fill: 'forwards' },
      );
      const corrected = () => finish('corrected');
      current.finished.then(corrected, corrected);
      return;
    }
    if (elapsed > options.duration + maximumHoldMs) return finish('timeout');
    frame = window.requestAnimationFrame(poll);
  };
  frame = window.requestAnimationFrame(poll);

  return {
    cancel,
    capturePainted() {
      if (finished) return null;
      holdRasterUrls(RASTER_HOLD_MS);
      const pages = new Map<number, { rect: ViewerRect; clone: HTMLElement; size: { width: number; height: number } }>();
      for (const copy of stage.querySelectorAll<HTMLElement>(':scope > [data-viewer-resize-bridge-page]')) {
        const pageIndex = Number(copy.dataset.viewerResizeBridgePage);
        if (!Number.isInteger(pageIndex)) continue;
        pages.set(pageIndex, {
          rect: rectOf(copy),
          clone: copyBridgePage(copy),
          size: { width: copy.offsetWidth, height: copy.offsetHeight },
        });
      }
      return pages.size === 0 ? null : { viewport: snapshot.viewport, content: snapshot.content, pages };
    },
    get finished() { return finished; },
  };
}
