import { expect, test } from '@playwright/test';
import { accounts, statements } from './band';
import { parseDollars } from '../lib/money';

test('Discover ranks categories and updates their shares when the statement changes', async ({ page }) => {
  const { Discover } = await accounts(page);
  expect(Discover).toBeTruthy();
  const recorded = await statements(page, Discover);
  const chart = page.getByRole('region', { name: 'Statement spending by category' });
  const picker = chart.getByRole('combobox', { name: 'Statement' });
  expect(recorded.length).toBeGreaterThan(2);
  await expect(picker).toHaveValue(recorded[0].closing);
  expect(await picker.locator('option').evaluateAll(options => options.map(o => (o as HTMLOptionElement).value)))
    .toEqual(recorded.map(s => s.closing));

  for (const period of recorded.slice(0, 2)) {
    await picker.selectOption(period.closing);
    const list = chart.getByRole('list', { name: 'Categories ranked by spending' });
    await expect(list).toBeVisible();
    const ranked = await list.getByRole('listitem').allInnerTexts();
    expect(ranked.length).toBeGreaterThan(1);
    const totals = ranked.map(line => {
      const [, count, dollars, percent] = line.match(/(\d+) charges?\s+(\$[\d,.]+)\s+(<?[\d.]+)%/)!;
      return { count: Number(count), amount: parseDollars(dollars), pct: percent };
    });
    const amounts = totals.map(s => s.amount);
    expect(amounts).toEqual([...amounts].sort((a, b) => b - a));
    const total = totals.reduce((sum, s) => sum + s.amount, 0);
    expect(total).toBe(parseDollars(await chart.getByText('Total spending', { exact: true }).locator('+ p').innerText()));
    const charges = totals.reduce((sum, s) => sum + s.count, 0);
    await expect(chart.getByText(`${charges} posted charges`, { exact: true })).toBeVisible();
    for (const s of totals) {
      const percent = 100 * s.amount / total;
      if (s.pct.startsWith('<')) expect(percent).toBeLessThan(0.1);
      else expect(Math.abs(Number(s.pct) - percent)).toBeLessThanOrEqual(0.051);
    }
  }
  await picker.selectOption(recorded.at(-1)!.closing);
  await expect(chart.getByText(/Add the start date/)).toBeVisible();
  await expect(chart.getByRole('list')).toHaveCount(0);
});
