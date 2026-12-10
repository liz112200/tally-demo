import { expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from './index';
import { persons } from './schema';
import { getCardholders, setCardholder } from './cardholders';
import { deleteSplitByTransactionId, getInsightRows, getMyShareRows } from './queries';
import { account, owner, person, ptxn, row, split, sync } from './test/fixtures';

it('assigns only real transaction endings, keeps ledgers separate and supports reassignment and clearing', async () => {
  const a = await account(), b = await account(), me = await owner(), guest = await person('Guest');
  for (const acc of [a,b]) {
    await sync(acc, {added: ['0123', 'not a mask', null].map(value => ptxn(acc, {raw:{account_owner:value}}))});
  }
  const ledger = a.ledgerAccountId;
  expect((await getCardholders(ledger)).cards).toEqual([{ending:'0123',personId:null}]);
  expect((await getCardholders(ledger)).byRow.size).toBe(1);
  expect(await setCardholder(ledger,'0000',guest)).toHaveProperty('error'); // Account-level mask is not a card identifier.
  expect(await setCardholder(ledger,'0123',me)).toHaveProperty('ok');
  expect((await getCardholders(b.ledgerAccountId)).cards[0].personId).toBeNull();
  expect(await setCardholder(ledger,'0123',guest)).toHaveProperty('ok');
  expect((await getCardholders(ledger)).cards[0].personId).toBe(guest);
  await db.update(persons).set({deletedAt:new Date()}).where(eq(persons.id,guest));
  expect((await getCardholders(ledger)).archived[0].id).toBe(guest);
  expect(await setCardholder(b.ledgerAccountId,'0123',guest)).toHaveProperty('error');
  expect(await setCardholder(ledger,'0123',null)).toHaveProperty('ok');
  expect((await getCardholders(ledger)).cards[0].personId).toBeNull();
});

it('My share uses splits first and excludes only unsplit charges assigned to someone else on this ledger', async () => {
  const a = await account(), b = await account(), me = await owner(), guest = await person('Second cardholder');
  const add = async (acc: typeof a, ending: string | null, amount: number) => {
    const txn = ptxn(acc, { amountCents: amount, raw: { account_owner: ending } });
    await sync(acc, { added: [txn] });
    return (await row(acc, txn.providerTransactionId))!.id;
  };
  const theirs = await add(a, ' 0456 ', 60000);
  const shared = await add(a, '0456', 80000);
  const guestOnly = await add(a, '0456', 20000);
  const mine = await add(a, '0123', 30000);
  const unknown = await add(a, null, 10000);
  const differentLedger = await add(b, '0456', 50000);
  await split(shared, 80000, [{personId: me, amountCents: 25000}, {personId: guest, amountCents: 55000}]);
  await split(guestOnly, 20000, [{personId: guest, amountCents: 20000}]);
  const myShare = async () => new Map((await getMyShareRows()).map(r => [r.id, r.amountCents]));
  const paid = async () => (await getInsightRows()).sort((a, b) => a.id.localeCompare(b.id));
  const paidBefore = await paid();
  expect((await myShare()).get(theirs)).toBe(60000);
  await setCardholder(a.ledgerAccountId, '0456', guest);
  await setCardholder(a.ledgerAccountId, '0123', me);
  const result = await myShare();
  expect(result.has(theirs)).toBe(false);
  expect(result.get(shared)).toBe(25000);
  expect(result.get(guestOnly)).toBe(0);
  expect(result.get(mine)).toBe(30000);
  expect(result.get(unknown)).toBe(10000);
  expect(result.get(differentLedger)).toBe(50000);
  expect(await paid()).toEqual(paidBefore);
  await split(theirs, 60000, [{ personId: me, amountCents: 15000 }, { personId: guest, amountCents: 45000 }]);
  expect((await myShare()).get(theirs)).toBe(15000);
  await deleteSplitByTransactionId(theirs);
  expect((await myShare()).has(theirs)).toBe(false);
  await db.update(persons).set({ deletedAt: new Date() }).where(eq(persons.id, guest));
  expect((await myShare()).has(theirs)).toBe(false);
  await setCardholder(a.ledgerAccountId,'0456',null);
  expect((await myShare()).get(theirs)).toBe(60000);
  expect((await myShare()).get(shared)).toBe(25000);
});
