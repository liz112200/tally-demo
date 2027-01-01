import { test, expect } from '@playwright/test';

test('a recipient saves a private draft, submits and sees the owner’s decision', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/people/updates');
  const alex = page.getByRole('link', { name: /Alex.*Portal/ });
  if (!(await alex.isVisible())) await page.getByText('Manage access').click();
  await alex.click();
  await page.getByRole('link', { name: /Open latest receipt/ }).click();
  const button = (name: string | RegExp) =>
    page.getByRole('button', { name, exact: typeof name === 'string' });
  await button('Add expense or payment').click();
  await button('Send code').click();
  await button(/Use demo code/).click();
  await button('Verify').click();
  const sheet = page.getByRole('dialog');
  await sheet.getByPlaceholder('Dinner').fill('Cafe test');
  await sheet.getByLabel('Total paid').fill('100');
  await button('Other').click();
  await sheet.getByLabel('Share amount').fill('40');
  await expect(sheet.getByText('$40.00', { exact: true })).toBeVisible();
  expect(await sheet.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
  await button('Close').click();
  await button('Keep editing').click();
  await button('Close').click();
  await button('Save draft').click();
  const reviewer = await context.newPage();
  await reviewer.goto('/people/updates');
  await expect(reviewer.getByText('Cafe test')).toHaveCount(0);
  await page.reload();
  await button('View live balance').click();
  await button('Delete').click();
  await button('Undo').click();
  await button('Continue').click();
  await button('Submit').click();
  await expect(page.getByText('Pending', { exact: true })).toBeVisible();
  await reviewer.reload();
  const record = reviewer.locator('article').filter({ hasText: 'Cafe test' });
  await record.getByLabel('Note to Alex').fill('Thanks for dinner');
  await record.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(record.getByText('Approved', { exact: true }).first()).toBeVisible();
  await page.reload();
  await button('View live balance').click();
  await expect(page.getByText(/Thanks for dinner/).first()).toBeVisible();
  await page.getByText('History (2)').click();
  await expect(page.getByText('Submitted', { exact: true })).toBeVisible();
  await button(/Add expense or payment/).click();
  await button('Payment').click();
  await sheet.getByLabel('Amount sent').fill('150');
  await button('Submit').click();
  await button('Edit').click();
  await sheet.getByLabel('Amount sent').fill('145');
  await button('Resubmit').click();
  await expect(page.getByText('$145.00', { exact: true }).first()).toBeVisible();
  page.once('dialog', (d) => d.accept());
  await button('Withdraw').click();
  await expect(page.getByText('Withdrawn', { exact: true }).first()).toBeVisible();
  await button('Receipts').click();
  await expect(page.getByText(/This receipt/)).toBeVisible();
  await button('Sign out').click();
  await button('View live balance').click();
  await expect(button('Send code')).toBeVisible();
});
