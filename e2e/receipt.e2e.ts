import { expect, test } from '@playwright/test';

test('sample and transaction share the Ledger editor and bulk assignments persist', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Split a sample dinner' }).click();
  const drawer = page.getByRole('dialog', { name: 'Dinner at Alba' });
  const method = drawer.getByLabel('Split method');
  await expect(method).toHaveValue('item');
  const bounds = (await drawer.boundingBox())!;
  expect(bounds.y).toBe(0);
  expect(bounds.x + bounds.width).toBe(page.viewportSize()!.width);
  const bread = drawer.getByRole('group', { name: 'Assign Garlic bread', exact: true });
  const preview = drawer.getByRole('region', { name: 'Split preview' });
  await expect(preview.locator('[aria-live]')).toContainText('$26.00');
  await bread.getByRole('button', { name: /^Everyone/ }).click();
  await bread.getByRole('button', { name: 'Alex', exact: true }).click();
  await expect(drawer.getByText('Everyone except Alex')).toBeVisible();
  await drawer.getByRole('button', { name: 'Apply to all items' }).click();
  await expect(drawer.getByText('Everyone except Alex', { exact: true })).toHaveCount(3);
  await drawer.getByRole('button', { name: 'Undo' }).click();
  await expect(drawer.getByText('Everyone except Alex', { exact: true })).toHaveCount(1);
  await bread.getByRole('button', { name: 'Meal group (2)' }).click();
  await expect(preview.locator('[aria-live]')).toContainText('$26.00');
  await bread.getByRole('button', { name: 'Same as previous' }).click();
  await expect(preview.locator('[aria-live]')).toContainText('$30.00');
  await method.selectOption('percent');
  await expect(drawer.getByRole('group', { name: 'Participants' })).toBeVisible();
  await method.selectOption('item');
  await expect(preview.locator('[aria-live]')).toContainText('$30.00');
  await preview.getByRole('button', { name: 'Save split' }).click();
  await expect(drawer).toHaveCount(0);
  await expect(page).not.toHaveURL(/split=item/);
  await expect(page.getByRole('link', { name: 'View balances', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Edit split', exact: true }).click();
  await expect(method).toHaveValue('item');
  await expect(preview.locator('[aria-live]')).toContainText('$30.00');
  // No dish is shared on reopen, so the first item starts expanded.
  await drawer.getByRole('button', { name: /Garlic bread/ }).click();
  await bread.getByRole('button', { name: 'You', exact: true }).click();
  await preview.getByRole('button', { name: 'Save split' }).click();
  await expect(drawer).toHaveCount(0);
  await page.getByRole('link', { name: 'View balances', exact: true }).click();
  await expect(page).toHaveURL(/\/people$/);
});

test('the sample dinner expands only Alex’s products in the preview and shared bill', async ({ page }) => {
  // The preceding walkthrough saved the sample with one shared dish.
  async function openBill() {
    await page.goto('/people');
    await page.getByRole('button', { name: /Alex/, expanded: false }).click();
    await page.getByRole('link', { name: 'Create bill' }).click();
  }
  await openBill();
  const allow = page.getByRole('checkbox', { name: 'Allow expanding product details' });
  const expand = page.getByRole('checkbox', { name: 'Expand all purchases automatically' });
  await expect(allow).toBeChecked();
  await expect(expand).not.toBeChecked();
  await page.getByText(/Full preview/).click();
  const dinner = page.locator('.bill-purchase').filter({ hasText: 'Rigatoni' });
  await expect(dinner.locator('summary')).toContainText('2 products');
  await expect(dinner.locator('dl')).toBeHidden();
  await dinner.locator('summary').click();
  await expect(dinner.locator('dl')).toBeVisible();
  await expect(dinner).toContainText('All yours');
  await expect(dinner).toContainText('$8.00 total · Split 2 ways');
  await expect(dinner).not.toContainText('Margherita');
  await allow.uncheck();
  await expect(expand).toBeDisabled();
  await expect(page.locator('.shared-check')).not.toContainText('Rigatoni');
  await allow.check();
  await expand.check();
  await expect(dinner.locator('dl')).toBeVisible();
  await page.getByRole('button', { name: 'Create link' }).click();
  const href = await page.getByRole('link', { name: 'Open bill' }).getAttribute('href');
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(href!);
  await expect(dinner.locator('dl')).toBeVisible();
  await expect(dinner.locator('summary')).toContainText('$26.00');
  await expect(dinner.locator('dd')).toHaveText(['Your share', '$16.00', '$4.00', '$2.00', '$4.00']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await dinner.locator('summary').press('Enter');
  await expect(dinner.locator('dl')).toBeHidden();
  await openBill();
  await expect(expand).toBeChecked();
});

test('the ordinary split uses the same drawer and Escape returns to the ledger', async ({ page }) => {
  await page.goto('/expenses');
  const split = page.getByRole('button', { name: /^Split / }).filter({ hasText: 'Split' }).first();
  // The latest demo month can contain only transfers and already-split purchases.
  const months = page.getByRole('button', { name: / · \d+ rows?$/ });
  await expect(months.first()).toBeVisible();
  for (const month of await months.all()) {
    if (await split.count()) break;
    if (await month.getAttribute('aria-expanded') === 'false') {
      await month.click();
      await expect(month).toHaveAttribute('aria-expanded', 'true');
    }
  }
  await expect(split).toBeVisible();
  await split.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Split method')).toHaveValue('equal');
  const people = dialog.getByRole('group', { name: 'Participants' });
  const checkboxes = people.getByRole('checkbox');
  // The seeded default may already include everyone.
  if (await people.getByRole('button', { name: 'Clear selection' }).count())
    await people.getByRole('button', { name: 'Clear selection' }).click();
  await people.getByRole('button', { name: 'Select everyone' }).click();
  await expect(people.getByRole('checkbox', { checked: true })).toHaveCount(await checkboxes.count());
  await dialog.getByLabel('Split method').selectOption('amount');
  await checkboxes.first().uncheck();
  await people.getByRole('button', { name: 'Select everyone' }).click();
  await dialog.getByLabel('Split method').selectOption('percent');
  await people.getByRole('button', { name: 'Clear selection' }).click();
  await expect(people.getByRole('checkbox', { checked: true })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Save split' })).toBeDisabled();
  await expect(dialog.getByRole('group', { name: 'Participants' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});
