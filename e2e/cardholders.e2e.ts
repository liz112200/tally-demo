import { expect, test } from '@playwright/test';
import { accounts } from './band';
import { parseDollars } from '../lib/money';

test('assigning a synced card updates its spending chart and all charges after reload', async ({ page }) => {
  const { Amex } = await accounts(page);
  await page.goto('/accounts/' + Amex);
  const settings = page.locator('#cardholders');
  const first = settings.getByLabel('••0142');
  const save = settings.getByRole('button',{name:'Save assignment for 0142'});
  const open = page.getByRole('button',{name:'View spending for this cycle'});
  const panel = page.getByRole('dialog',{name:'Spending breakdown'});
  const picker = panel.getByRole('combobox', {name:'Cardholder', exact:true});
  await first.selectOption({label:'Riley (me)'});
  await save.click();
  await expect(save).toBeDisabled();
  await expect(page.getByText('Cardholder assignment for ••0142 saved.',{exact:true})).toBeVisible();
  await page.reload();
  await expect(first.locator('option:checked')).toHaveText('Riley (me)');
  // Some demo days have only the scripted flight after cutover.
  const second = settings.getByLabel('••0753');
  if (await second.count()) {
    await second.selectOption({label:'Alex'});
    await settings.getByRole('button',{name:'Save assignment for 0753'}).click();
    await expect(page.getByText('Cardholder assignment for ••0753 saved.',{exact:true})).toBeVisible();
  }
  await open.click();
  const full = parseDollars(await panel.locator('.spend-center strong').innerText());
  let sum = 0;
  for (const [scope,ending] of [['My spending','0142'],['Alex','0753'],['Unassigned','']]) {
    if (scope === 'Alex' && !(await picker.locator('option').allTextContents()).includes(scope)) continue;
    await picker.selectOption({label:scope});
    if (await panel.locator('.spend-empty').count()) { expect(scope).not.toBe('My spending'); continue; }
    const total = parseDollars(await panel.locator('.spend-center strong').innerText());
    sum += total;
    await panel.getByRole('button',{name:/View all .*charges?/}).click();
    const rows = panel.getByRole('list',{name:'Charges, largest first'});
    const amounts = (await rows.locator('b').allTextContents()).map(parseDollars);
    expect(amounts).toEqual([...amounts].sort((a,b)=>b-a));
    expect(amounts.reduce((a,b)=>a+b,0)).toBe(total);
    for (const line of await rows.locator('time').allTextContents()) expect(line).toContain(ending ? '••'+ending : 'Unassigned');
    await picker.selectOption('all');
    expect((await rows.locator('b').allTextContents()).map(parseDollars).reduce((a,b)=>a+b,0)).toBe(full);
    await panel.getByRole('button',{name:'All categories'}).click();
  }
  expect(sum).toBe(full);
  await picker.selectOption('all');
  expect(parseDollars(await panel.locator('.spend-center strong').innerText())).toBe(full);
});
