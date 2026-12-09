import { expect, test } from '@playwright/test';
import { accounts, statements } from './band';
import { parseDollars } from '../lib/money';

test('Discover opens a donut next to its statement and lists the exact charges largest first', async ({ page }) => {
  const { Discover } = await accounts(page);
  const recorded = await statements(page, Discover);
  expect(recorded.length).toBeGreaterThan(2);
  const panel = page.getByRole('dialog', { name: 'Spending breakdown' });
  await expect(panel).toHaveCount(0);
  for (const period of recorded.slice(0, 2)) {
    const trigger = page.locator('#periods').getByRole('button', { name: 'View spending for statement ending ' + period.closing });
    await trigger.click();
    await expect(panel).toBeVisible();
    const bounds = (await panel.boundingBox())!;
    const table = (await page.locator('.ledger-table').boundingBox())!;
    expect(table.x + table.width).toBeLessThanOrEqual(bounds.x);
    const list = panel.getByRole('list', { name: 'Categories ranked by spending' });
    const buttons = list.getByRole('button');
    const amounts = (await list.locator('.spend-value').allInnerTexts()).map(x => parseDollars(x.match(/\$[\d,.]+/)![0]));
    expect(amounts.length).toBeGreaterThan(1);
    expect(amounts).toEqual([...amounts].sort((a, b) => b - a));
    const total = parseDollars(await panel.locator('.spend-center strong').innerText());
    expect(amounts.reduce((a,b) => a+b,0)).toBe(total);
    const slices = panel.locator('svg [role="button"]');
    expect(await slices.count()).toBe(amounts.length);
    const colors = await slices.evaluateAll(nodes => nodes.map(n => getComputedStyle(n).fill));
    expect(new Set(colors).size).toBe(colors.length);
    for (let i = 0; i < amounts.length; i++) {
      const name = (await buttons.nth(i).locator('.spend-name').innerText()).split('\n')[0];
      const pct = await buttons.nth(i).locator('.spend-value small').innerText();
      if (pct === '<0.1%') expect(amounts[i] / total).toBeLessThan(.001);
      else expect(Math.abs(parseFloat(pct) - amounts[i] / total * 100)).toBeLessThanOrEqual(.051);
      if (i === 0) {
        const ring = panel.locator('.spend-wheel svg');
        await ring.scrollIntoViewIfNeeded();
        const box = (await ring.boundingBox())!;
        const angle = Math.PI * amounts[0] / total;
        await page.mouse.click(box.x + box.width * (.5 + .4 * Math.sin(angle)), box.y + box.height * (.5 - .4 * Math.cos(angle)));
      } else await buttons.nth(i).click();
      await expect(panel.getByRole('heading', { name, exact: true })).toBeVisible();
      const charges = panel.getByRole('list', { name: 'Charges, largest first' });
      const values = (await charges.locator('b').allTextContents()).map(parseDollars);
      expect(values.length).toBeGreaterThan(0);
      expect(values).toEqual([...values].sort((a,b) => b-a));
      expect(values.reduce((a,b) => a+b,0)).toBe(amounts[i]);
      await panel.getByRole('button', { name: 'All categories' }).click();
      await expect(buttons.nth(i)).toBeFocused();
    }
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(trigger).toBeFocused();
  }
  await page.locator('#statements').getByRole('button', { name: 'View spending for statement ending ' + recorded.at(-1)!.closing }).click();
  await expect(panel.getByText(/Add the statement start date/)).toBeVisible();
});
