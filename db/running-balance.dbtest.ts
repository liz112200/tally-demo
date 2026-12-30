import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { publishReviewedBill } from '@/app/people/[personId]/bill/actions';
import { billPreferences, compareBills, type BillPreferences } from '@/lib/bill-review';
import { initialSelection } from '@/lib/running-balance';
import { loadBillReview } from './bill-review';
import { getReceiptByTransactionId, getShareLinkByToken, insertReceiptWithItems, insertSettlementWithAllocations, replaceItemSplit, revokeSharedBill } from './queries';
import { account, owner, person, ptxn, row, split, sync } from './test/fixtures';

vi.mock('next/cache', () => ({ revalidatePath: () => {} }));

it('freezes only the recipient’s products and remembers disclosure options separately', async () => {
  vi.stubEnv('DEMO_MODE', '1');
  try {
    const ownerId = await owner();
    const guest = await person('Product guest');
    const other = await person('Other buyer');
    const acc = await account();
    const txn = ptxn(acc, { amountCents: 36000, descriptionRaw: 'Grocery store' });
    await sync(acc, { added: [txn] });
    const transactionId = (await row(acc, txn.providerTransactionId)).id;
    const { receiptId } = await insertReceiptWithItems({
      transactionId, blobUrls: ['private-photo'], rawLlmResponse: null, merchant: 'Store', date: txn.date,
      subtotalCents: 30000, taxCents: 3000, tipCents: 3000, totalCents: 36000,
      items: ['Coffee', 'Tea', 'Private snack', 'Owner only'].map((description, i) =>
        ({ description, amountCents: [10000,12000,5000,3000][i], quantity: 1 })),
    });
    const receipt = (await getReceiptByTransactionId(transactionId))!;
    const assignments = [[guest], [guest, other], [other], []].flatMap((people, i) =>
      people.map(personId => ({ receiptItemId: receipt.items[i].id, personId })));
    await replaceItemSplit({
      transactionId, receiptId, payerPersonId: ownerId, taxCents: 3000, tipCents: 3000, assignments,
      shares: [{ personId: guest, amountCents: 18000 }, { personId: other, amountCents: 13000 },
        { personId: ownerId, amountCents: 5000 }],
    });
    async function publish(personId: string, showProducts: boolean) {
      const { data, version } = (await loadBillReview(personId))!;
      const result = await publishReviewedBill({ personId, version, compareId: '', requestId: randomUUID(),
        selected: [data.items[0].shareId], preferences: { ...billPreferences(data), showProducts, expandProducts: showProducts },
        paper: 'classic', grouped: false });
      if (!('href' in result)) throw new Error(result.error);
      return (await getShareLinkByToken(result.href.split('/').at(-1)!))!;
    }
    const first = await publish(guest, true);
    expect(first.owed[0].purchase).toEqual({
      products: [{ description: 'Coffee', price: 10000, participants: 1, share: 10000 },
        { description: 'Tea', price: 12000, participants: 2, share: 6000 }],
      tax: 1000, tip: 1000, expanded: true,
    });
    for (const secret of ['Owner only', 'Other buyer', 'Private snack', 'private-photo', other, receiptId, transactionId])
      expect(JSON.stringify(first)).not.toContain(secret);
    const hidden = await publish(other, false);
    expect(JSON.stringify(hidden.owed)).not.toMatch(/purchase|Private snack|Tea/);
    expect(billPreferences((await loadBillReview(guest))!.data)).toMatchObject({ showProducts: true, expandProducts: true });
    expect(billPreferences((await loadBillReview(other))!.data)).toMatchObject({ showProducts: false, expandProducts: false });
  } finally {
    vi.unstubAllEnvs();
  }
});

it('publishes one payment spanning two bills, remembers private choices, then issues a paid-in-full receipt', async () => {
  vi.stubEnv('DEMO_MODE', '1');
  try {
    const personId = await person('Running bill');
    const acc = await account();
    async function charge(date: string, amount: number, label: string) {
      const txn = ptxn(acc, { date, amountCents: amount * 2, descriptionRaw: label });
      await sync(acc, { added: [txn] });
      await split((await row(acc, txn.providerTransactionId)).id, txn.amountCents, [
        { personId, amountCents: amount }, { personId: await owner(), amountCents: amount },
      ]);
    }
    async function publish(options: Partial<BillPreferences> = {}) {
      const { data, version } = (await loadBillReview(personId))!;
      const compareId = data.bills[0]?.id ?? '';
      const preferences = { ...billPreferences(data), ...options };
      const selected = [...initialSelection(compareBills(data, compareId), preferences.format === 'running')];
      const paperSettings = compareId ? { ink: 60, size: 135 } : undefined;
      const draft = { personId, requestId: randomUUID(), compareId, selected, version, preferences, paper: 'waves', paperSettings, grouped: true };
      expect(await publishReviewedBill({ ...draft, paperSettings: { ink: 500, size: 100 } })).toHaveProperty('error');
      const result = await publishReviewedBill(draft);
      if (!('href' in result)) throw new Error(result.error);
      expect(await publishReviewedBill(draft)).toEqual(result);
      return (await getShareLinkByToken(result.href.split('/').at(-1)!))!;
    }
    const pay = () => insertSettlementWithAllocations({ personId, amountCents: 200000,
      date: '2026-11-20', direction: 'incoming', note: null });

    await charge('2026-11-01', 100000, 'Opening');
    const first = await publish();
    expect(first.statement).toBeUndefined();
    await charge('2026-11-12', 300000, 'Secret merchant');
    await pay();
    const second = await publish({ showItems: false });
    expect(second.paperSettings).toEqual({ ink: 60, size: 135 });
    expect((await getShareLinkByToken(first.token))!.paperSettings).toEqual({ ink: 100, size: 100 });
    expect(second.netCents).toBe(200000);
    expect(second.statement?.rows.map(r => r.amount)).toEqual([100000, 300000, -200000]);
    expect(second.statement?.token).toBe(first.token);
    expect(JSON.stringify(second)).not.toMatch(/secret merchant|shareId|paymentIds/i);
    const review = (await loadBillReview(personId))!.data;
    expect(review.preferences).toMatchObject({ format: 'running', showItems: false, paper: 'waves', grouped: true });
    expect(review.preferences?.paperSettings).toEqual(second.paperSettings);
    expect(review.bills[0].items[0].outstandingCents).toBe(200000);
    expect((await loadBillReview(await person('Another person')))!.data.preferences).toBeUndefined();
    await revokeSharedBill(review.bills[1].id);
    expect((await getShareLinkByToken(second.token))!.statement?.token).toBeUndefined();
    const repeat = await publish({ showLink: false });
    expect(repeat.statement?.rows.map(r => r.amount)).toEqual([200000]);
    expect(repeat.statement?.token).toBeUndefined();
    await pay();
    const final = await publish();
    expect(final.netCents).toBe(0);
    expect(final.statement?.rows.map(r => r.amount)).toEqual([200000, -200000]);
    expect((await getShareLinkByToken(second.token))!.netCents).toBe(200000);
  } finally {
    vi.unstubAllEnvs();
  }
});
