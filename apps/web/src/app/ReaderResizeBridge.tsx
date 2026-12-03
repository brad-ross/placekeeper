import { Component } from 'react';

import type { PdfViewerNavigation } from '../pdf/viewer-navigation-adapter.js';
import type { ViewerRunway } from '../pdf/viewer-framing.js';
import {
  captureViewerResizeSnapshot,
  startViewerResizeBridge,
  type ViewerResizeBridge,
  type ViewerResizeSnapshot,
} from '../pdf/viewer-resize-bridge.js';

/** The workspace layout that decides the PDF reading area. */
export interface ReaderResizeLayout {
  readonly toolsOpen: boolean;
  readonly narrow: boolean;
  readonly dock: string;
  readonly dockedRightWidth: number | null;
  readonly bottomDockHeight: number;
}

export interface ReaderResizeBridgeProps {
  readonly layout: ReaderResizeLayout;
  readonly navigation: PdfViewerNavigation | undefined;
  /** The main reader's document element, which holds the viewer's viewport. */
  readonly documentRoot: () => HTMLElement | null;
  /** The runway the workspace framing will publish for the new layout. */
  readonly runway: () => ViewerRunway;
  /** True when an opening tray carries the current fit over to the new width. */
  readonly openingFollowsFit: () => boolean;
}

const DEFAULT_SURFACE_MOTION_MS = 160;
const ZOOM_TOLERANCE = 0.001;
const MOVE_TOLERANCE_PX = 1.5;

/** Mirrors ReaderShell's refit rules: which layout changes make the fit follow. */
export function layoutChangeRefits(
  previous: ReaderResizeLayout,
  next: ReaderResizeLayout,
  fit: { readonly openingFollowsFit: boolean; readonly follows: boolean },
): boolean {
  const opening = next.toolsOpen && !previous.toolsOpen
    && previous.narrow === next.narrow && previous.dock === next.dock;
  if (opening) return fit.openingFollowsFit;
  const dockResized = previous.dockedRightWidth !== null
    && Math.abs((next.dockedRightWidth ?? 0) - previous.dockedRightWidth) >= 1;
  const bottomResized = Math.abs(next.bottomDockHeight - previous.bottomDockHeight) >= 1;
  return (dockResized || bottomResized) && fit.follows;
}

function sameLayout(first: ReaderResizeLayout, second: ReaderResizeLayout): boolean {
  return first.toolsOpen === second.toolsOpen
    && first.narrow === second.narrow
    && first.dock === second.dock
    && first.dockedRightWidth === second.dockedRightWidth
    && first.bottomDockHeight === second.bottomDockHeight;
}

function surfaceMotionMs(element: Element): number {
  const value = getComputedStyle(element).getPropertyValue('--reader-motion-surface').trim();
  const match = /^([\d.]+)(ms|s)$/u.exec(value);
  if (!match) return DEFAULT_SURFACE_MOTION_MS;
  const amount = Number(match[1]);
  return match[2] === 's' ? amount * 1000 : amount;
}

/**
 * Keeps a fitted PDF moving with a workspace tray. React's snapshot phase is
 * the one point that still sees the pages as last painted before the tray
 * layout commits, so this is a class component.
 */
export class ReaderResizeBridge extends Component<ReaderResizeBridgeProps> {
  private bridge: ViewerResizeBridge | null = null;

  override getSnapshotBeforeUpdate(previous: ReaderResizeBridgeProps): ViewerResizeSnapshot | null {
    const { layout } = this.props;
    if (sameLayout(previous.layout, layout)) return null;
    const active = this.bridge !== null && !this.bridge.finished ? this.bridge : null;
    this.bridge = null;
    const snapshot = this.snapshotForChange(previous, active);
    // A copy that will not be replaced would sit over a different layout.
    if (snapshot === null) active?.cancel();
    return snapshot;
  }

  private snapshotForChange(previous: ReaderResizeBridgeProps, active: ViewerResizeBridge | null): ViewerResizeSnapshot | null {
    const { layout, navigation } = this.props;
    if (navigation?.previewFit === undefined) return null;
    if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return null;
    const fitState = navigation.getFitState?.();
    const follows = Boolean(fitState?.active || fitState?.pending || navigation.followsFitWidth?.());
    if (!layoutChangeRefits(previous.layout, layout, {
      openingFollowsFit: this.props.openingFollowsFit(),
      follows,
    })) return null;
    // A second change while a copy is still showing (a quick re-toggle)
    // continues from the copy as painted; the live pages are hidden.
    if (active) {
      const painted = active.capturePainted();
      active.cancel();
      return painted;
    }
    return captureViewerResizeSnapshot(this.props.documentRoot());
  }

  override componentDidUpdate(_previous: ReaderResizeBridgeProps, _state: unknown, snapshot: ViewerResizeSnapshot | null): void {
    if (snapshot === null) return;
    const preview = this.props.navigation?.previewFit?.({ runway: this.props.runway() });
    if (!preview) return;
    const from = snapshot.pages.get(preview.pageIndex)?.rect;
    if (!from) return;
    // Fit Page often keeps its scale but still re-centres the page.
    const live = snapshot.content
      .querySelector(`[data-page-index="${preview.pageIndex}"]`)
      ?.getBoundingClientRect();
    const zoomChanges = Math.abs(preview.zoom - preview.currentZoom) > ZOOM_TOLERANCE;
    const pageMoves = live !== undefined && (
      Math.abs(live.left - preview.pageRect.left) > MOVE_TOLERANCE_PX
      || Math.abs(live.top - preview.pageRect.top) > MOVE_TOLERANCE_PX
    );
    if (!zoomChanges && !pageMoves) return;
    const navigation = this.props.navigation;
    // Hand over only after the real fit has run (or the live page already has
    // the fitted scale). Tray layout alone moves the live page too, so its
    // position is no evidence that the fit landed.
    let fitRan = false;
    let fitPending = navigation?.getFitState?.().pending === true;
    const unsubscribe = navigation?.subscribeFitState?.(() => {
      const pending = navigation.getFitState?.().pending === true;
      if (fitPending && !pending) fitRan = true;
      fitPending = pending;
    });
    const root = snapshot.viewport.ownerDocument.documentElement;
    delete root.dataset.viewerResizeBridgeEnd;
    this.bridge = startViewerResizeBridge({
      snapshot,
      pageIndex: preview.pageIndex,
      to: preview.pageRect,
      duration: surfaceMotionMs(snapshot.viewport),
      easing: 'ease-out',
      isSettled: (current) => current !== null
        && navigation?.getFitState?.().pending !== true
        && (fitRan || (zoomChanges && Math.abs(current.width - preview.pageRect.width) <= MOVE_TOLERANCE_PX)),
      onFinish: (reason) => {
        unsubscribe?.();
        // Exposed for diagnosis and acceptance tests.
        root.dataset.viewerResizeBridgeEnd = reason;
        this.bridge = null;
      },
    });
  }

  override componentWillUnmount(): void {
    this.bridge?.cancel();
    this.bridge = null;
  }

  override render(): null {
    return null;
  }
}
