import { expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from './index';
import { persons } from './schema';
import { getCardholders, setCardholder } from './cardholders';
import { account, owner, person, ptxn, sync } from './test/fixtures';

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
