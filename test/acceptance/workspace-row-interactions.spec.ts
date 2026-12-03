import { expect, test, type Locator, type Page } from '@playwright/test';
import { waitForStaticPdf } from '../../scripts/static-browser-journey.js';

const rowPaint = (row: Locator) => row.evaluate((element) => {
  const style = getComputedStyle(element);
  return { background: style.backgroundColor, shadow: style.boxShadow, outline: style.outlineWidth };
});

async function leaveRow(page: Page) {
  await page.mouse.move(0, 0);
  await page.locator('.reader-chrome__page-input').focus();
}

async function expectPageCenteredOnLastAction(row: Locator) {
  const centers = await row.evaluate((element) => {
    const number = element.querySelector('.outline-navigator__page, .annotation-item__page, .pdf-search__result-page')!;
    const range = document.createRange();
    range.selectNodeContents(number);
    const text = range.getBoundingClientRect();
    const icon = element.querySelector('.row-action-group__direct > :last-child .reader-icon')!.getBoundingClientRect();
    return { textX: text.x + text.width / 2, textY: text.y + text.height / 2,
      iconX: icon.x + icon.width / 2, iconY: icon.y + icon.height / 2 };
  });
  expect(Math.abs(centers.textX - centers.iconX)).toBeLessThan(.5);
  expect(Math.abs(centers.textY - centers.iconY)).toBeLessThan(1);
}

for (const scrollbarWidth of [8, 17]) {
  test(`workspace right inset includes its ${scrollbarWidth}px scrollbar`, async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Custom classic scrollbar sizes are a Chromium geometry fixture.');
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/test/acceptance/reader-harness/index.html?visual=tray&search=canonical');
    await page.addStyleTag({ content: `
      #workspace-panel-annotations, #workspace-panel-outline, .pdf-search__results {
        max-height: 150px; overflow-y: scroll; scrollbar-gutter: stable; scrollbar-width: auto; scrollbar-color: auto;
      }
      #workspace-panel-annotations::-webkit-scrollbar,
      #workspace-panel-outline::-webkit-scrollbar,
      .pdf-search__results::-webkit-scrollbar { width: ${scrollbarWidth}px; }
    ` });
    for (const mode of ['Outline', 'Annotations', 'Search']) {
      await page.getByRole('tab', { name: mode, exact: true }).click();
      if (mode === 'Search') await page.getByRole('searchbox').fill('signal');
      const row = page.locator(mode === 'Outline' ? '.outline-navigator__row:visible'
        : mode === 'Search' ? '[data-search-result]:visible' : 'li[data-annotation-origin]:visible').first();
      await expect(row).toBeVisible();
      const scroller = page.locator(mode === 'Search' ? '.pdf-search__results'
        : `#workspace-panel-${mode.toLowerCase()}`);
      await expect.poll(() => scroller.evaluate((element) => (element as HTMLElement).offsetWidth - element.clientWidth)).toBe(scrollbarWidth);
      await expect.poll(async () => {
        const scrollBounds = (await scroller.boundingBox())!;
        const rowBounds = (await row.boundingBox())!;
        return Math.round(scrollBounds.x + scrollBounds.width - rowBounds.x - rowBounds.width);
      }).toBe(Math.max(12, scrollbarWidth));
    }
  });
}

for (const width of [1280, 620, 390]) {
  test(`workspace row intent and page/action endcaps match the outline at ${width}px`, async ({ page, browserName }) => {
    page.on('pageerror', (error) => { throw error; });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/test/acceptance/reader-harness/index.html?visual=outline');
    const openOutlineWorkspace = page.getByRole('button', { name: 'Show Workspace', exact: true });
    if (await openOutlineWorkspace.isVisible()) await openOutlineWorkspace.click();
    await page.getByRole('tab', { name: 'Outline', exact: true }).click();
    const collapse = page.locator('[data-outline-expansion-toggle]:visible');
    await page.mouse.move(0, 0);
    await page.locator('.reader-chrome__page-input').focus();
    await expect(collapse).toHaveCSS('opacity', '0');
    await page.locator('.reader-workspace__header:visible').first().hover();
    await expect(collapse).toHaveCSS('opacity', '1');
    await page.mouse.move(0, 0);
    await page.keyboard.press('Tab');
    await collapse.focus();
    await expect(collapse).toHaveCSS('opacity', '1');

    const outline = page.locator('.outline-navigator__row:visible:not([data-current="true"]):has(.row-action-group)').first();
    await outline.hover();
    const outlineBounds = (await outline.boundingBox())!;
    const outlineTitleBounds = (await outline.locator('.outline-navigator__title').boundingBox())!;
    // 32px outline rows around a single title line (reader polish).
    expect(outlineBounds.height - outlineTitleBounds.height).toBeCloseTo(12.5, 1);
    const outlineHover = await rowPaint(outline);
    expect(outlineHover.background).toBe('rgb(231, 231, 231)');
    await expect(outline.locator('.outline-navigator__page')).toHaveCSS('opacity', '0');
    await expect(outline.locator('.row-action-group__direct')).toHaveCSS('opacity', '1');
    await expectPageCenteredOnLastAction(outline);
    await outline.locator('.outline-navigator__destination').click();
    const pointerFocusesOutline = await outline.locator('.outline-navigator__destination')
      .evaluate((element) => element === document.activeElement);

    await page.goto('/test/acceptance/reader-harness/index.html?visual=tray&search=canonical');
    const openTrayWorkspace = page.getByRole('button', { name: 'Show Workspace', exact: true });
    if (await openTrayWorkspace.isVisible()) await openTrayWorkspace.click();
    await page.getByRole('tab', { name: 'Annotations', exact: true }).click();
    for (const annotation of await page.locator('li[data-annotation-origin]').all()) {
      const heading = (await annotation.locator('.annotation-item__title-row').boundingBox())!;
      const number = (await annotation.locator('.annotation-item__page').boundingBox())!;
      expect(Math.abs(number.x + number.width - heading.x - heading.width)).toBeLessThan(1);
    }

    for (const kind of ['Annotations', 'Search']) {
      await page.getByRole('tab', { name: kind, exact: true }).click();
      if (kind === 'Search') await page.getByRole('searchbox').fill('signal');
      const row = kind === 'Search'
        ? page.locator('[data-search-result]').first()
        : page.locator('[data-annotation-item="owned-replace"]');
      await row.hover();
      await expectPageCenteredOnLastAction(row);
      const cardBounds = (await row.locator('.annotation-item__content').boundingBox())!;
      const lastActionBounds = (await row.locator('.row-action-group__direct > :last-child').boundingBox())!;
      expect(Math.abs((lastActionBounds.y - cardBounds.y)
        - (cardBounds.x + cardBounds.width - lastActionBounds.x - lastActionBounds.width))).toBeLessThan(1);
      const navigation = row.locator('.annotation-item__navigation');
      const actions = row.locator('.row-action-group__direct');
      const number = row.locator('.annotation-item__page, .pdf-search__result-page');
      await leaveRow(page);
      await expect(actions).toHaveCSS('display', 'flex');
      await expect(row.locator('.row-action-group__secondary')).toBeHidden();
      await expect(actions).toHaveCSS('opacity', '0');
      await expect(number).toHaveCSS('opacity', '1');
      const body = row.locator('.annotation-item__body-row, .pdf-search__excerpt');
      const before = await body.boundingBox();
      await row.hover();
      expect(await rowPaint(row)).toEqual(outlineHover);
      await expect(actions).toHaveCSS('opacity', '1');
      await expect(number).toHaveCSS('opacity', '0');
      expect(await body.boundingBox()).toEqual(before);
      const numberBox = (await number.boundingBox())!;
      const actionBox = (await actions.boundingBox())!;
      expect(Math.abs(numberBox.x + numberBox.width - actionBox.x - actionBox.width)).toBeLessThan(1);
      const previousSelection = await row.getAttribute('data-active');
      await actions.locator('.copy-link-control__trigger').click();
      await expect(row).toHaveAttribute('data-active', previousSelection!);
      await navigation.click();
      await expect(row).toHaveAttribute('data-active', 'true');
      await page.mouse.move(0, 0);
      expect(await navigation.evaluate((element) => element === document.activeElement)).toBe(pointerFocusesOutline);
      await expect(actions).toHaveCSS('opacity', pointerFocusesOutline ? '1' : '0');
      await expect(number).toHaveCSS('opacity', pointerFocusesOutline ? '0' : '1');
      await expect(row).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      await leaveRow(page);
      await expect(actions).toHaveCSS('opacity', '0');
      await expect(number).toHaveCSS('opacity', '1');
      await row.hover();
      await expect(row).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      await navigation.focus();
      await page.mouse.move(0, 0);
      await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
      await expect(actions.locator('button').first()).toBeFocused();
      await expect(actions).toHaveCSS('opacity', '1');
      await expect(number).toHaveCSS('opacity', '0');
      await expect(actions.locator('button').first()).toHaveCSS('outline-color', 'rgb(47, 111, 196)');
      await leaveRow(page);
    }
  });
}

test('touch rows expose actions in the page slot while read-only rows retain page numbers', async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 390, height: 800 } });
  const page = await context.newPage();
  try {
    await page.goto('/test/acceptance/reader-harness/index.html?visual=tray&search=canonical');
    const open = page.getByRole('button', { name: 'Show Workspace', exact: true });
    if (await open.isVisible()) await open.click();
    await page.getByRole('tab', { name: 'Annotations', exact: true }).click();
    const owned = page.locator('[data-annotation-item="owned-highlight"]');
    await expect(owned.locator('.annotation-item__page')).toHaveCSS('opacity', '0');
    await expect(owned.locator('.row-action-group__direct')).toHaveCSS('opacity', '1');
    for (const button of await owned.locator('.row-action-group__direct button').all()) {
      await expect(button).toHaveCSS('height', '44px');
    }
    const source = page.locator('[data-existing-annotation="source-highlight-short"]');
    await source.locator('.annotation-item__navigation').click();
    await expect(source).toHaveAttribute('data-active', 'true');
    await expect(source.locator('.annotation-item__page')).toHaveCSS('opacity', '1');
    await expect(source.locator('.row-action-group')).toHaveCount(0);
    await expect(source).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await page.getByRole('tab', { name: 'Search', exact: true }).click();
    await page.getByRole('searchbox').fill('signal');
    const result = page.locator('[data-search-result]').first();
    await expect(result.locator('.pdf-search__result-page')).toHaveCSS('opacity', '0');
    await expect(result.locator('.row-action-group__direct')).toHaveCSS('opacity', '1');
  } finally {
    await context.close();
  }
});

for (const width of [1280, 620]) {
  test(`returning from a long annotation releases pointer hover and preserves keyboard return at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/test/acceptance/reader-harness/index.html?visual=tray');
    const open = page.getByRole('button', { name: 'Show Workspace', exact: true });
    if (await open.isVisible()) await open.click();
    await page.getByRole('tab', { name: 'Annotations', exact: true }).click();
    const row = page.locator('[data-annotation-item="owned-highlight"]');
    const more = row.locator('[data-read-full-annotation="true"]');
    await more.click();
    await page.locator('[data-full-annotation-action="back"]').click();
    await expect(page.locator('#workspace-panel-annotations')).toBeFocused();
    await page.mouse.move(0, 0);
    await expect(row.locator('.row-action-group__direct')).toHaveCSS('opacity', '0');
    await expect(row.locator('.annotation-item__page')).toHaveCSS('opacity', '1');
    await row.hover();
    await expect(row.locator('.row-action-group__direct')).toHaveCSS('opacity', '1');
    await expect(row.locator('.annotation-item__page')).toHaveCSS('opacity', '0');
    await page.mouse.move(0, 0);
    await expect(row.locator('.row-action-group__direct')).toHaveCSS('opacity', '0');
    await more.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-full-annotation-action="back"]')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(more).toBeFocused();
  });
}

for (const { width, surface } of [{ width: 1280, surface: 'right' }, { width: 620, surface: 'bottom' }]) {
  test(`closed ${surface} workspace gives the PDF its full reading width`, async ({ playwright, browserName, baseURL }) => {
    // Headless Chromium hides scrollbars yet still reserves their stable
    // gutter, which shortens the reachable horizontal scroll range by that
    // gutter. Readers always have painted scrollbars, so frame with them.
    const browser = await playwright[browserName].launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
    const page = await browser.newPage(baseURL === undefined ? {} : { baseURL });
    try {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/test/acceptance/reader-harness/?fit-modes=book');
      await waitForStaticPdf(page);
      const stage = page.locator('[data-reader-stage]');
      const document = stage.locator('.reader-document');
      const scrollport = document.locator('[data-viewer-framing-viewport]');
      const toggle = page.getByRole('group', { name: 'Workspace trays' })
        .locator(`[data-workspace-tray-toggle="${surface}"]`);
      if (await toggle.getAttribute('aria-expanded') === 'true') await toggle.click();

      const expectClosedFraming = async () => {
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await expect(stage).toHaveAttribute(`data-${surface}-overlay`, 'false');
        await expect(scrollport).toHaveCSS('padding-left', '10px');
        await expect(scrollport).toHaveCSS('padding-right', '10px');
        await expect.poll(async () => (await document.boundingBox())!.width).toBe((await stage.boundingBox())!.width);
        // Settle at the right edge so horizontal overflow can't show its scroll
        // cue. The closing refit can still reposition the page after the tray
        // has closed, so return to the edge on every poll.
        await expect.poll(async () => {
          await scrollport.evaluate(element => { element.scrollLeft = element.scrollWidth; });
          return scrollport.locator('.pdf-workspace__scrollbar-backing')
            .evaluate(element => getComputedStyle(element, '::after').display);
        }).toBe('none');
      };
      await expectClosedFraming();
      await toggle.click();
      await expect(stage).toHaveAttribute(`data-${surface}-overlay`, 'true');
      await expect.poll(() => scrollport.locator('.pdf-workspace__scrollbar-backing')
        .evaluate(element => getComputedStyle(element, '::after').display)).toBe('block');
      if (surface === 'right') {
        await expect(scrollport).toHaveCSS('padding-left', '24px');
        await expect.poll(async () => (await document.boundingBox())!.width).toBeLessThan((await stage.boundingBox())!.width);
      }
      await toggle.click();
      await expectClosedFraming();

      await expect(scrollport).toHaveCSS('overflow-y', 'auto');
      await expect(scrollport).toHaveCSS('scrollbar-width', 'auto');
      await expect.poll(() => scrollport.evaluate(element => {
        element.scrollTop = element.scrollHeight;
        return element.scrollHeight - element.clientHeight - element.scrollTop;
      })).toBeLessThan(1);
      expect(await scrollport.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    } finally {
      await browser.close();
    }
  });
}

test('bottom resize handle sits inside the tray with a thin faded upper edge', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/test/acceptance/reader-harness/index.html?visual=reference-layout');
  await page.getByRole('button', { name: 'Show References', exact: true }).click();
  const handle = page.locator('[data-reference-resize-handle="bottom"]');
  const tray = page.locator('.reader-workspace[data-workspace-presentation="bottom"]');
  await expect(handle).toBeVisible();
  await expect.poll(async () => Math.abs((await handle.boundingBox())!.y - (await tray.boundingBox())!.y)).toBeLessThan(0.5);
  const trayBox = (await tray.boundingBox())!;
  const handleBox = (await handle.boundingBox())!;
  expect(handleBox.y).toBeCloseTo(trayBox.y, 0);
  expect(handleBox.x).toBeCloseTo(trayBox.x, 0);
  expect(handleBox.width).toBeCloseTo(trayBox.width, 0);
  await handle.hover();
  const paint = await handle.evaluate((element) => {
    const line = getComputedStyle(element, '::after');
    return { radius: line.borderTopLeftRadius, top: line.top, border: line.borderTopWidth, opacity: line.opacity, thickness: line.height, gradient: line.backgroundImage };
  });
  expect(paint).toMatchObject({ radius: '1px', top: '0px', border: '0px', thickness: '1.5px' });
  expect(paint.gradient).toContain('to right');
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + 5);
  await page.mouse.down();
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y - 45, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await tray.boundingBox())!.height).toBeGreaterThan(trayBox.height + 30);
});

test('vertical reference tabs fill their rail and horizontal tabs fit their titles', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/test/acceptance/reader-harness/index.html?visual=reference-layout');
  await page.getByRole('button', { name: 'Show References', exact: true }).click();
  const tab = page.locator('.reference-tab-segment:visible').first();
  await expect(tab).toBeVisible();
  const title = tab.locator('.reference-tab-segment__selector span').first();
  const verticalTabs = page.locator('.reference-tabs[data-reference-tabs-orientation="vertical"]:visible');
  await expect(verticalTabs).toBeVisible();
  await title.evaluate((element) => { element.textContent = 'A long reference title that should reach the maximum tab width'; });
  expect((await tab.boundingBox())!.width).toBeCloseTo((await verticalTabs.boundingBox())!.width, 0);
  await title.evaluate((element) => { element.textContent = 'Note'; });
  expect((await tab.boundingBox())!.width).toBeCloseTo((await verticalTabs.boundingBox())!.width, 0);
  const dockRight = page.getByRole('button', { name: 'Move References to right', exact: true });
  await dockRight.focus();
  await dockRight.press('Enter');
  const horizontalTabs = page.locator('.reference-tabs[data-reference-tabs-orientation="horizontal"]:visible');
  await expect(horizontalTabs).toBeVisible();
  await title.evaluate((element) => { element.textContent = 'A long reference title that should reach the maximum tab width'; });
  const longWidth = (await tab.boundingBox())!.width;
  await title.evaluate((element) => { element.textContent = 'Note'; });
  expect((await tab.boundingBox())!.width).toBeLessThan(longWidth);
  expect((await tab.boundingBox())!.width).toBeGreaterThanOrEqual(112);
  const handle = page.locator('[data-reference-resize-handle="right"]');
  const tray = page.locator('.reader-workspace[data-workspace-presentation="right"]');
  await expect(handle).toBeVisible();
  await expect.poll(async () => Math.abs((await handle.boundingBox())!.x - (await tray.boundingBox())!.x)).toBeLessThan(.5);
  const shape = await handle.evaluate((element) => {
    const style = getComputedStyle(element, '::after');
    return { radius: style.borderTopLeftRadius, gradient: style.backgroundImage, overflow: getComputedStyle(element).overflow, thickness: style.width };
  });
  expect(shape.radius).toBe('1px');
  expect(shape.thickness).toBe('1.5px');
  // Chromium omits the default downward direction when serializing gradients.
  expect(shape.gradient).toBe('linear-gradient(rgba(0, 0, 0, 0), rgb(170, 170, 170) 25%, rgb(170, 170, 170) 75%, rgba(0, 0, 0, 0))');
  expect(shape.overflow).toBe('hidden');
});

test('horizontal reference tabs in a bottom workspace fit short titles', async ({ page }) => {
  await page.setViewportSize({ width: 620, height: 900 });
  await page.goto('/test/acceptance/reader-harness/index.html?visual=reference-layout');
  await page.getByRole('button', { name: 'Show Workspace', exact: true }).click();
  await page.getByRole('tab', { name: 'References', exact: true }).click();
  const tabs = page.locator('.reference-tabs[data-reference-tabs-orientation="horizontal"]:visible');
  await expect(tabs).toBeVisible();
  const tab = tabs.locator('.reference-tab-segment').first();
  const title = tab.locator('.reference-tab-segment__selector span').first();
  await title.evaluate((element) => { element.textContent = 'A long reference title that should reach the maximum tab width'; });
  const longWidth = (await tab.boundingBox())!.width;
  await title.evaluate((element) => { element.textContent = 'Note'; });
  expect((await tab.boundingBox())!.width).toBeLessThan(longWidth);
  expect((await tab.boundingBox())!.width).toBeGreaterThanOrEqual(112);
});

test('workspace scrollbars retain native appearance and scroll normally', async ({ page }) => {
  await page.goto('/test/acceptance/reader-harness/index.html?visual=tray&search=canonical');
  await page.addStyleTag({ content: `
    #workspace-panel-annotations, #workspace-panel-outline, .pdf-search__results {
      max-height: 24px; min-height: 0; overflow-y: scroll;
    }
  ` });
  for (const mode of ['Outline', 'Annotations', 'Search']) {
    await page.getByRole('tab', { name: mode, exact: true }).click();
    if (mode === 'Search') await page.getByRole('searchbox').fill('signal');
    const scroller = page.locator(mode === 'Search' ? '.pdf-search__results'
      : `#workspace-panel-${mode.toLowerCase()}`);
    await expect(scroller).toHaveCSS('scrollbar-width', 'auto');
    await expect(scroller).toHaveCSS('scrollbar-color', await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('scrollbar-color')));
    expect(await scroller.evaluate((element) => getComputedStyle(element, '::-webkit-scrollbar').width)).toBe('auto');
    await scroller.hover();
    await page.mouse.wheel(0, 30);
    await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await expect(scroller).not.toHaveAttribute('data-scrollbar-active');
  }
});


async function openReferences(page: Page, width: number, returnAvailable = true) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`/test/acceptance/reader-harness/index.html?visual=reference-layout${returnAvailable ? '&referenceReturn=visible' : ''}`);
  if (width >= 900) await page.getByRole('button', { name: 'Show References', exact: true }).click();
  else {
    await page.getByRole('button', { name: 'Show Workspace', exact: true }).click();
    await page.getByRole('tab', { name: 'References', exact: true }).click();
  }
  const tabs = page.locator('.reference-tabs:visible');
  await expect(tabs).toBeVisible();
  return tabs;
}

async function referenceTabGeometry(tab: Locator) {
  return tab.evaluate((element) => {
    const page = element.querySelector('.reference-tab-segment__page')!;
    const textRange = document.createRange();
    textRange.selectNodeContents(page);
    const number = textRange.getBoundingClientRect();
    const icon = element.querySelector('[data-reference-tab-action="close"] .reader-icon')!.getBoundingClientRect();
    return {
      tab: element.getBoundingClientRect().toJSON(),
      title: element.querySelector('.reference-tab-segment__selector')!.getBoundingClientRect().toJSON(),
      numberX: number.x + number.width / 2,
      numberY: number.y + number.height / 2,
      iconX: icon.x + icon.width / 2,
      iconY: icon.y + icon.height / 2,
    };
  });
}

for (const width of [1280, 620]) {
  test(`reference pages swap with actions without moving ${width >= 900 ? 'vertical' : 'horizontal'} tabs`, async ({ page, browserName }) => {
    const tabWithReturn = '.reference-tab-segment[data-reference-page-swap="true"]';
    const withoutReturn = (await openReferences(page, width, false)).locator(tabWithReturn);
    await expect(withoutReturn.getByRole('button', { name: 'Return to reference' })).toHaveCount(0);
    const originalWidth = (await withoutReturn.boundingBox())!.width;
    const tabs = await openReferences(page, width);
    const active = tabs.locator(tabWithReturn);
    const number = active.locator('.reference-tab-segment__page');
    const actions = active.locator('.reference-tab-segment__action, .reference-panel__return');
    const selector = active.getByRole('tab');
    await page.mouse.move(0, 0);
    await page.locator('.reader-chrome__page-input').focus();
    // The title contains "Lemma 2"; page metadata correctly supplies 18.
    await expect(number).toHaveText('18');
    await expect(number).toHaveCSS('opacity', '1');
    for (const action of await actions.all()) await expect(action).toHaveCSS('opacity', '0');
    await page.locator("[data-reader-stage]").evaluate(async element => {
      await Promise.all(element.getAnimations({ subtree: true }).filter(animation => animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => undefined)));
    });
    const before = await referenceTabGeometry(active);
    expect(before.tab.width).toBeCloseTo(originalWidth, 1);
    const name = selector.locator('span').first();
    const originalNameWidth = (await name.boundingBox())!.width;
    expect(Math.abs(before.numberX - before.iconX)).toBeLessThan(.5);
    expect(Math.abs(before.numberY - before.iconY)).toBeLessThan(1);
    await active.hover();
    await expect(number).toHaveCSS('opacity', '0');
    for (const action of await actions.all()) await expect(action).toHaveCSS('opacity', '1');
    expect(await referenceTabGeometry(active)).toEqual(before);
    expect((await name.boundingBox())!.width).toBeLessThan(originalNameWidth);
    const inactive = tabs.locator('.reference-tab-segment:not([data-reference-page-swap])').first();
    await inactive.hover();
    await expect(inactive.locator('.reference-tab-segment__page-label')).toBeVisible();
    await expect(inactive.locator('.reference-tab-segment__action')).toHaveCount(0);
    const expectMatchingPagePosition = async () => {
      const offset = await inactive.evaluate((element) => {
        const label = element.querySelector('.reference-tab-segment__page-label')!;
        const range = document.createRange();
        range.selectNodeContents(label);
        const text = range.getBoundingClientRect();
        return element.getBoundingClientRect().right - (text.x + text.width / 2);
      });
      expect(offset).toBeCloseTo(before.tab.x + before.tab.width - before.numberX, 0);
    };
    await expectMatchingPagePosition();
    // Exercise the single-child markup used when the destination is just a page.
    await inactive.getByRole('tab').evaluate((element) => {
      const number = document.createElement('span');
      number.className = 'reference-tab-segment__page-label';
      number.textContent = '27';
      element.replaceChildren(number);
    });
    await expectMatchingPagePosition();
    await page.mouse.move(0, 0);
    await selector.focus();
    await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
    await expect(actions.first()).toBeFocused();
    await expect(number).toHaveCSS('opacity', '0');
    await expect(actions.first()).toHaveCSS('opacity', '1');
    expect(await referenceTabGeometry(active)).toEqual(before);
  });
}

test('touch reference tabs expose actions instead of page metadata only on the active tab', async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 620, height: 900 } });
  const page = await context.newPage();
  try {
    const tabs = await openReferences(page, 620);
    const active = tabs.locator('[data-reference-page-swap="true"]');
    await expect(active.locator('.reference-tab-segment__page')).toHaveCSS('opacity', '0');
    for (const action of await active.locator('.reference-tab-segment__action, .reference-panel__return').all()) {
      await expect(action).toHaveCSS('opacity', '1');
      await expect(action).toHaveCSS('height', '44px');
    }
    const measured = await referenceTabGeometry(active);
    expect(Math.abs(measured.numberX - measured.iconX)).toBeLessThan(.5);
    expect(Math.abs(measured.numberY - measured.iconY)).toBeLessThan(1);
    await expect(tabs.locator('.reference-tab-segment:not([data-reference-page-swap])').first()
      .locator('.reference-tab-segment__page-label')).toBeVisible();
  } finally {
    await context.close();
  }
});


test('decorative backing leaves zero-width native overlay scrollbars exposed', async ({ page }) => {
  await page.goto('/test/acceptance/reader-harness/index.html?visual=outline');
  await page.locator('.reader-layout').evaluate(element => {
    (element as HTMLElement).style.setProperty('--reader-main-scrollbar-width', '0px');
    (element as HTMLElement).style.setProperty('--reader-main-scrollbar-height', '0px');
  });
  await expect(page.locator('.reader-overlay-frame')).toHaveCSS('clip-path', 'inset(0px 16px 16px 0px)');
});

test('native scrollbar backing stays stationary without changing document scroll extents', async ({ page }) => {
  await page.goto('/test/acceptance/reader-harness/index.html?visual=outline');
  const result = await page.evaluate(async () => {
    const modulePath = '/apps/web/src/reader/use-reader-overlay-geometry.ts';
    const { protectNativeScrollbarBacking } = await import(modulePath);
    const viewport = document.createElement('div');
    viewport.style.cssText = 'position:fixed;inset:0 auto auto 0;width:300px;height:200px;box-sizing:border-box;padding:12px 20px;overflow:auto;scrollbar-width:none;--reader-surface-canvas:rgb(240,240,240)';
    viewport.innerHTML = '<div class="pdf-workspace__scrollbar-backing"></div><div data-viewer-framing-content style="width:600px;height:800px;background:red"></div>';
    document.body.append(viewport);
    protectNativeScrollbarBacking(viewport);
    const backing = viewport.firstElementChild as HTMLElement;
    const snapshots = [];
    for (const [left, top] of [[0, 0], [50, 100], [10000, 10000], [0, 0]]) {
      viewport.scrollLeft = left!;
      viewport.scrollTop = top!;
      await new Promise(requestAnimationFrame);
      const bounds = backing.getBoundingClientRect();
      snapshots.push({ x: bounds.x, y: bounds.y, width: bounds.width,
        scrollWidth: viewport.scrollWidth, scrollHeight: viewport.scrollHeight });
    }
    let changes = 0;
    const observer = new MutationObserver(records => { changes += records.length; });
    observer.observe(viewport, { attributes: true, subtree: true });
    for (let frame = 0; frame < 10; frame++) {
      protectNativeScrollbarBacking(viewport);
      await new Promise(requestAnimationFrame);
    }
    observer.disconnect();
    viewport.remove();
    return { snapshots, changes };
  });
  expect(result.changes).toBe(0);
  for (const snapshot of result.snapshots) expect(snapshot).toEqual(result.snapshots[0]);
  expect(result.snapshots[0]).toMatchObject({ x: 0, y: 0, width: 0 });
});

for (const presentation of ['right', 'bottom']) {
  test(`document shadow clears the bottom backing with a ${presentation} workspace`, async ({ page }) => {
    await page.goto('/test/acceptance/reader-harness/index.html?visual=outline');
    const clearance = await page.evaluate(presentation => {
      const host = document.createElement('div');
      host.className = 'reader-document';
      host.style.cssText = 'position:fixed;inset:0 auto auto 0;width:600px;height:400px';
      const runway = presentation === 'bottom' ? 180 : 0;
      host.innerHTML = `<div class="pdf-workspace__viewport" style="box-sizing:border-box;scrollbar-width:none"><div style="position:relative;height:800px"><div data-last-page style="height:800px;background:white"></div><div style="position:absolute;top:0;height:calc(${800 + runway}px + ${runway > 0 ? 'var(--reader-page-bottom-clearance)' : '0px'});width:1px;visibility:hidden"></div></div></div>`;
      document.body.append(host);
      const viewport = host.firstElementChild as HTMLElement;
      viewport.scrollTop = viewport.scrollHeight;
      const page = host.querySelector('[data-last-page]')!;
      const gap = viewport.getBoundingClientRect().bottom - runway - page.getBoundingClientRect().bottom;
      host.remove();
      return gap;
    }, presentation);
    expect(clearance).toBeGreaterThanOrEqual(64);
  });
}

test('bottom workspace keeps its inset from the native scrollbar edges', async ({ page }) => {
  await page.goto('/test/acceptance/reader-harness/index.html?visual=outline');
  const margins = await page.evaluate(() => {
    const layout = document.createElement('div');
    layout.className = 'reader-layout';
    layout.style.cssText = 'position:fixed;width:800px;height:600px;--reader-overlay-inset:12px';
    layout.dataset.workspacePresentation = 'bottom';
    layout.innerHTML = '<div class="reader-tools-workspace" data-workspace-presentation="bottom" data-tools-workspace-open="true"></div>';
    document.body.append(layout);
    const tray = getComputedStyle(layout.firstElementChild!);
    const result = { right: tray.right, bottom: tray.bottom };
    layout.remove();
    return result;
  });
  expect(margins).toEqual({ right: '12px', bottom: '12px' });
});

test('empty references do not paint a bottom edge fade', async ({ page }) => {
  await page.goto('/test/acceptance/reader-harness/index.html?visual=outline');
  const display = await page.evaluate(() => {
    const layout = document.createElement('div');
    layout.className = 'reader-layout';
    layout.dataset.referencesAvailable = 'false';
    layout.dataset.scrollBottomFade = 'true';
    layout.dataset.bottomOverlay = 'false';
    layout.innerHTML = '<div class="reader-overlay-frame"><span class="reader-overlay-frame__outer-bottom-fade"></span></div>';
    document.body.append(layout);
    const fade = layout.querySelector('span')!;
    const empty = getComputedStyle(fade).display;
    layout.dataset.referencesAvailable = 'true';
    const populated = getComputedStyle(fade).display;
    layout.remove();
    return { empty, populated };
  });
  expect(display).toEqual({ empty: 'none', populated: 'block' });
});

test('bottom workspace margins leave both native scrollbars above their backing', async ({ page }) => {
  await page.goto('/test/acceptance/reader-harness/index.html?visual=outline');
  const styles = await page.evaluate(() => {
    const layout = document.createElement('div');
    layout.className = 'reader-layout';
    Object.assign(layout.dataset, { workspacePresentation: 'bottom', bottomOverlay: 'true', rightOverlay: 'false', scrollRightFade: 'true' });
    layout.style.cssText = '--reader-surface-canvas:#f7f7f7;--reader-main-scrollbar-width:0px;--reader-main-scrollbar-height:0px;--reader-overlay-bottom-start:200px;--scrollbar-backing-width:600px;--scrollbar-backing-height:400px';
    layout.innerHTML = '<div class="reader-overlay-frame"><span class="reader-overlay-frame__outer-right-fade"></span></div><div class="pdf-workspace__scrollbar-backing"></div>';
    document.body.append(layout);
    const frame = layout.firstElementChild!;
    const backing = getComputedStyle(layout.lastElementChild!, '::after');
    const result = { clip: getComputedStyle(frame).clipPath, fade: getComputedStyle(frame.firstElementChild!).display,
      display: backing.display, size: backing.backgroundSize };
    layout.remove();
    return result;
  });
  expect(styles.clip).toBe('inset(0px 16px 16px 0px)');
  expect(styles.fade).toBe('none');
  expect(styles.display).not.toBe('none');
  expect(styles.size).toBe('auto, auto');
});

test('right tray and horizontal overflow use the same full-height fade layer', async ({ page }) => {
  await page.goto('/test/acceptance/reader-harness/index.html?visual=outline');
  const result = await page.evaluate(() => {
    const layout = document.createElement('div');
    layout.className = 'reader-layout';
    Object.assign(layout.dataset, { workspacePresentation: 'right', rightOverlay: 'true' });
    layout.style.cssText = '--reader-surface-canvas:#f7f7f7;--reader-overlay-right-start:560px;--reader-overlay-fade-size:12px;--scrollbar-backing-width:600px;--scrollbar-backing-height:400px';
    layout.innerHTML = '<div class="reader-overlay-frame"><span class="reader-overlay-frame__right-backing"></span><span class="reader-overlay-frame__right-fade"></span></div><div class="pdf-workspace__scrollbar-backing"></div>';
    document.body.append(layout);
    const backing = layout.lastElementChild!;
    const open = getComputedStyle(backing, '::after');
    const openStyles = { background: open.backgroundImage, height: open.height, display: open.display };
    const oldLayers = [...layout.querySelectorAll('span')].map(element => getComputedStyle(element).display);
    layout.dataset.rightOverlay = 'false';
    const closed = getComputedStyle(backing, '::after').display;
    layout.dataset.scrollRightFade = 'true';
    const scroll = getComputedStyle(backing, '::after');
    const scrollStyles = { background: scroll.backgroundImage, height: scroll.height, display: scroll.display };
    layout.dataset.bottomOverlay = 'true';
    layout.style.setProperty('--reader-overlay-bottom-start', '300px');
    const bottomWithScroll = getComputedStyle(backing, '::after').backgroundImage;
    layout.remove();
    return { open: openStyles, closed, scroll: scrollStyles, bottomWithScroll, oldLayers };
  });
  expect(result.open).toMatchObject({ height: '400px', display: 'block' });
  expect(result.open.background).toContain('560px');
  expect(result.closed).toBe('none');
  expect(result.scroll).toMatchObject({ height: '400px', display: 'block' });
  expect(result.scroll.background).toContain('12px');
  expect(result.bottomWithScroll).toContain('linear-gradient(to left');
  expect(result.bottomWithScroll).toContain('linear-gradient(to top');
  expect(result.oldLayers).toEqual(['none', 'none']);
});

test('top fade spans the complete scrollport beneath native scrollbars', async ({ page }) => {
  await page.goto('/test/acceptance/reader-harness/index.html?visual=outline');
  const result = await page.evaluate(() => {
    const layout = document.createElement('div');
    layout.className = 'reader-layout';
    layout.dataset.scrollTopFade = 'true';
    layout.style.cssText = '--reader-surface-canvas:#f7f7f7;--scrollbar-backing-width:600px;--reader-overlay-fade-size:12px';
    layout.innerHTML = '<div class="reader-overlay-frame"><span class="reader-overlay-frame__top-fade"></span></div><div class="pdf-workspace__scrollbar-backing"></div>';
    document.body.append(layout);
    const fade = getComputedStyle(layout.lastElementChild!, '::before');
    const result = { width: fade.width, height: fade.height, oldLayer: getComputedStyle(layout.querySelector('span')!).display };
    layout.remove();
    return result;
  });
  expect(result).toEqual({ width: '600px', height: '12px', oldLayer: 'none' });
});

test('macOS toolbar keeps its native-control clearance during resize and overlay geometry changes', async ({ page }) => {
  await page.goto('/test/acceptance/reader-harness/index.html?visual=outline');
  const positions = await page.evaluate(() => {
    const shell = document.createElement('div');
    shell.className = 'electron-reader-shell';
    shell.dataset.nativePlatform = 'darwin';
    shell.innerHTML = '<header class="reader-chrome"><div data-title>Title and page</div><div>Zoom</div></header>';
    document.body.append(shell);
    const positions = [];
    for (const width of [1200, 900, 700, 1100, 600]) {
      shell.style.width = `${width}px`;
      for (const visible of ['true', 'false']) {
        shell.dataset.windowControlsOverlay = visible;
        positions.push(shell.querySelector('[data-title]')!.getBoundingClientRect().left);
      }
    }
    shell.remove();
    return positions;
  });
  expect(new Set(positions).size).toBe(1);
  expect(positions[0]).toBeGreaterThanOrEqual(92);
});
