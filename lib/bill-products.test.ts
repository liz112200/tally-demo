import fc from 'fast-check';
import { expect, test } from 'vitest';
import { purchaseDetails } from './bill-products';
import { purchaseAmounts } from './bill-display';
import { distributeRemainder, toCents } from './money';

const personOrder = ['owner', 'guest', 'friend'];
const input = { ownerId: 'owner', personId: 'guest', personOrder, tax: 0, tip: 0 };
const product = (description: string, amountCents: number, assigneePersonIds = ['owner', 'guest']) =>
  ({ description, amountCents, assigneePersonIds });

test('keeps paper order, balances odd cents within each pool and hides unrelated purchases', () => {
  const items = [product('First', 9990), product('Coffee', 3500, ['guest']), product('Private', 5000, []),
    product('Second', 9990), product('Zelle to Sam 12345678901', 3000, personOrder)];
  const purchase = purchaseDetails({ ...input, items, original: 14490 })!;
  expect(purchase.products.map(p => [p.description, p.participants, p.share])).toEqual([
    ['First', 2, 4990], ['Coffee', 1, 3500], ['Second', 2, 5000], ['Zelle to Sam ••••', 3, 1000],
  ]);
  expect(purchaseDetails({ ...input, items, original: 14489 })).toBeUndefined();
  expect(purchaseDetails({ ...input, items: [], original: 0 })).toBeUndefined();
});

test('the product breakdown follows the cent assigned to its parent purchase', () => {
  const purchase = purchaseDetails({ ...input, original: 4995, items: [product('Fruit', 4995, ['guest'])] })!;
  expect(purchaseAmounts(purchase, 4995, 4990).amounts).toEqual([4990]);
  expect(purchaseAmounts(purchase, 4995, 5000).amounts).toEqual([5000]);
});

test('every product and tax or tip reconciles across buyers, including sub-cent prices', () => {
  const amount = fc.integer({ min: 0, max: 100000 });
  const buyers = ['guest', 'friend', 'neighbor'];
  fc.assert(fc.property(fc.array(amount, { minLength: 1, maxLength: 15 }), amount, amount, (prices, tax, tip) => {
    const items = prices.map(price => product('Fruit', price, buyers));
    const shares = distributeRemainder(toCents(prices.reduce((a, b) => a + b, 0)), 3);
    const fees = distributeRemainder(toCents(tax + tip), 3);
    const purchases = buyers.map((personId, i) => purchaseDetails({
      ...input, personOrder: ['owner', ...buyers], personId, items, tax, tip, original: shares[i] + fees[i],
    })!);
    expect(prices.map((_, i) => purchases.reduce((s, p) => s + p.products[i].share, 0))).toEqual(prices);
    expect(purchases.reduce((s, p) => s + p.tax, 0)).toBe(tax);
    expect(purchases.reduce((s, p) => s + p.tip, 0)).toBe(tip);
  }));
});
