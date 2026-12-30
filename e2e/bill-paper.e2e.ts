import { billCollections, billDesigns, demoSharingNote } from '../lib/bill-design';
import { expect, test } from '@playwright/test';

test('the recipient opens the paper chosen in People in light and dark', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/people');
  await page.getByRole('button', { name: /Alex/, expanded: false }).click();
  await page.getByRole('link', { name: 'Create bill' }).click();
  await expect(page.getByText(demoSharingNote, { exact: true })).toBeVisible();
  const reviewURL = page.url();
  await page.getByRole('button', { name: 'Bill style' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose bill paper' });
  await expect(picker.getByText('Shared bill', { exact: true })).toBeVisible();
  for (const [title, designs] of Object.entries(billCollections)) {
    const group = picker.getByRole('group', { name: title, exact: true });
    await expect(group.getByRole('radio')).toHaveCount(Object.keys(designs).length);
  }
  for (const [paper, name] of Object.entries(billDesigns)) {
    await picker.getByRole('radio', { name }).check();
    await expect(picker.locator('.bill-proof')).toHaveAttribute('data-paper', paper);
    if (paper !== 'classic') {
      const background = await picker.locator('.bill-proof').evaluate(el => {
        const style = getComputedStyle(el, '::before');
        return { url: style.backgroundImage.match(/^url\("(.*)"\)$/)?.[1], mask: style.maskImage };
      });
      expect(background.mask).not.toBe('none');
      expect(background.url).toBeTruthy();
      expect((await page.request.get(background.url!)).ok()).toBe(true);
      const tile = await picker.locator(`.bill-swatch-art[data-paper="${paper}"]`).evaluate(
        (swatch) => getComputedStyle(swatch).backgroundImage.match(/^url\("(.*)"\)$/)?.[1],
      );
      expect(tile).toBeTruthy();
      expect((await page.request.get(tile!)).ok()).toBe(true);
    }
  }
  await page.setViewportSize({ width: 360, height: 760 });
  await picker.getByRole('radio', { name: 'Snow village' }).check();
  const ink = picker.getByRole('slider', { name: 'Ink strength' });
  const size = picker.getByRole('slider', { name: 'Pattern size' });
  await ink.press('Home');
  await size.press('End');
  await expect(ink).toHaveValue('0');
  await expect(size).toHaveValue('155');
  await picker.getByRole('button', { name: 'Reset pattern' }).click();
  await expect(ink).toHaveValue('100');
  await expect(size).toHaveValue('100');
  await ink.press('ArrowLeft');
  await size.press('ArrowRight');
  await expect(picker.locator('.bill-proof')).toHaveCSS('--paper-ink', '0.95');
  await expect(picker.locator('.bill-proof')).toHaveCSS('--paper-scale', '1.05');
  await expect(picker.locator('.bill-proof')).toBeInViewport();
  await expect(picker.getByRole('button', { name: 'Done' })).toBeInViewport();
  expect(await picker.locator('.bill-swatches').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await picker.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Create link' }).click();
  await page.getByRole('button', { name: 'Copy link' }).click();
  await expect(page.getByRole('button', { name: 'Link copied' })).toBeVisible();
  const url = new URL(await page.evaluate(() => navigator.clipboard.readText()));
  expect(url.search).toBe('');
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.goto(url.pathname + url.search);
    await expect(page.getByRole('heading', { name: 'Our tab, Alex' })).toBeVisible();
    await expect(page.locator('.shared-check')).toHaveAttribute('data-paper', 'christmas-village');
    await expect(page.locator('.shared-check')).toHaveCSS('--paper-ink', '0.95');
    const village = await page.locator('.shared-check').evaluate(el => ({
      size: getComputedStyle(el, '::before').backgroundSize,
      footer: getComputedStyle(el, '::after').backgroundImage.match(/^url\("(.*)"\)$/)?.[1],
    }));
    expect(village.size).toContain('105%');
    expect(village.footer).toBeTruthy();
    expect((await page.request.get(village.footer!)).ok()).toBe(true);
    const ornament = await page.locator('.shared-check header').evaluate(el => {
      const style = getComputedStyle(el, '::before');
      return style.content !== 'none' && style.backgroundImage !== 'none';
    });
    expect(ornament).toBe(true);
    await expect(page.getByText('Shared bill', { exact: true })).toBeVisible();
    await expect(page.locator('.shared-check')).toContainText(demoSharingNote);
    await expect(page.locator('.shared-check')).toContainText('Previous balance');
  }
  await page.goto(url.pathname + '?paper=flowers');
  await expect(page.locator('.shared-check')).toHaveAttribute('data-paper', 'christmas-village');
  await expect(page.getByRole('heading', { name: 'Our tab, Alex' })).toBeVisible();
  await page.goto(reviewURL);
  await page.getByRole('button', { name: 'Bill style' }).click();
  await expect(picker.getByRole('radio', { name: 'Snow village' })).toBeChecked();
  await expect(ink).toHaveValue('95');
  await expect(size).toHaveValue('105');
});
