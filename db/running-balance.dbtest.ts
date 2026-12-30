import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { publishReviewedBill } from '@/app/people/[personId]/bill/actions';
import { billPreferences, compareBills, type BillPreferences } from '@/lib/bill-review';
import { initialSelection } from '@/lib/running-balance';
import { loadBillReview } from './bill-review';
import { getShareLinkByToken, insertSettlementWithAllocations, revokeSharedBill } from './queries';
import { account, owner, person, ptxn, row, split, sync } from './test/fixtures';

vi.mock('next/cache', () => ({ revalidatePath: () => {} }));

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
      const draft = { personId, requestId: randomUUID(), compareId, selected, version, preferences, paper: 'waves', grouped: true };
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
    expect(second.netCents).toBe(200000);
    expect(second.statement?.rows.map(r => r.amount)).toEqual([100000, 300000, -200000]);
    expect(second.statement?.token).toBe(first.token);
    expect(JSON.stringify(second)).not.toMatch(/secret merchant|shareId|paymentIds/i);
    const review = (await loadBillReview(personId))!.data;
    expect(review.preferences).toMatchObject({ format: 'running', showItems: false, paper: 'waves', grouped: true });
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
