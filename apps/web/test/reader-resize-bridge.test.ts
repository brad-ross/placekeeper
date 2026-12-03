import { describe, expect, it } from 'vitest';

import { layoutChangeRefits, type ReaderResizeLayout } from '../src/app/ReaderResizeBridge.js';

const closed: ReaderResizeLayout = {
  toolsOpen: false,
  narrow: false,
  dock: 'right',
  dockedRightWidth: null,
  bottomDockHeight: 0,
};
const opened: ReaderResizeLayout = { ...closed, toolsOpen: true, dockedRightWidth: 304 };

describe('layoutChangeRefits', () => {
  it('bridges an opening tray only when the opening carries the fit over', () => {
    expect(layoutChangeRefits(closed, opened, { openingFollowsFit: true, follows: false })).toBe(true);
    expect(layoutChangeRefits(closed, opened, { openingFollowsFit: false, follows: true })).toBe(false);
  });

  it('bridges a closing or resized docked tray only while the page follows its fit', () => {
    expect(layoutChangeRefits(opened, closed, { openingFollowsFit: false, follows: true })).toBe(true);
    expect(layoutChangeRefits(opened, closed, { openingFollowsFit: false, follows: false })).toBe(false);
    expect(layoutChangeRefits(opened, { ...opened, dockedRightWidth: 360 }, { openingFollowsFit: false, follows: true })).toBe(true);
  });

  it('bridges a bottom dock height change while the page follows its fit', () => {
    const bottom = { ...closed, dock: 'bottom', bottomDockHeight: 240 };
    expect(layoutChangeRefits(bottom, { ...bottom, bottomDockHeight: 320 }, { openingFollowsFit: false, follows: true })).toBe(true);
  });

  it('does not bridge an overlay tray closing in the narrow layout, which keeps its scale', () => {
    const narrowOpen = { ...closed, narrow: true, toolsOpen: true };
    const narrowClosed = { ...closed, narrow: true };
    expect(layoutChangeRefits(narrowOpen, narrowClosed, { openingFollowsFit: true, follows: true })).toBe(false);
  });

  it('does not treat a switch between layouts as an opening', () => {
    expect(layoutChangeRefits(closed, { ...opened, narrow: true, dockedRightWidth: null }, { openingFollowsFit: true, follows: false })).toBe(false);
  });
});
