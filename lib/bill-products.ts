import type { PurchaseDetails } from './bill-snapshot';
import { receiptDescription } from './bill-display';
import { distributeRemainder, MINOR_UNITS_PER_CENT as cent, toCents } from './money';
import { explainItemShares } from './split';

export type PurchaseItem = { description: string; amountCents: number; assigneePersonIds: string[] };

// An item split pools products with the same buyers. Hand out whole cents
// in rotation across those products, so the first buyer doesn't get every
// odd cent. Fit any mills left on the products into the remaining budgets.
function portions(prices: number[], count: number, rank: number) {
  const budgets: number[] = distributeRemainder(toCents(prices.reduce((a, b) => a + b, 0)), count);
  let start = 0;
  const amounts: number[] = prices.map(price => {
    const whole = price - price % cent;
    const parts = distributeRemainder(toCents(whole), count);
    parts.forEach((amount, i) => { budgets[(start + i) % count] -= amount; });
    const share = parts[(rank - start + count) % count];
    start = (start + whole / cent) % count;
    return share;
  });
  let buyer = 0;
  prices.forEach((price, index) => {
    let remaining = price % cent;
    while (remaining > 0) {
      while (budgets[buyer] === 0) buyer++;
      const take = Math.min(remaining, budgets[buyer]);
      if (buyer === rank) amounts[index] += take;
      budgets[buyer] -= take;
      remaining -= take;
    }
  });
  return amounts;
}

export function purchaseDetails(input: {
  items: PurchaseItem[]; ownerId: string; personOrder: string[]; personId: string;
  tax: number; tip: number; original: number;
}): PurchaseDetails | undefined {
  const { items, ownerId, personOrder, personId, tax, tip, original } = input;
  if (personId === ownerId || !items.length || tax < 0 || tip < 0 || items.some(item => item.amountCents < 0)) return;
  const shares = explainItemShares({
    ownerId, personOrder, taxCents: toCents(tax), tipCents: toCents(tip),
    items: items.map(item => ({ amountCents: toCents(item.amountCents), assigneePersonIds: item.assigneePersonIds })),
  });
  const rank = shares.findIndex(share => share.personId === personId);
  const saved = shares[rank];
  // If an old split can no longer be reconstructed, keep its original row.
  if (!saved || saved.amountCents !== original) return;
  const products = new Map<number, PurchaseDetails['products'][number]>();
  for (const { itemIndexes } of saved.lines) {
    const buyers = items[itemIndexes[0]].assigneePersonIds;
    const ordered = personOrder.filter(id => buyers.includes(id));
    const amounts = portions(itemIndexes.map(i => items[i].amountCents), ordered.length, ordered.indexOf(personId));
    itemIndexes.forEach((index, i) => {
      const item = items[index];
      products.set(index, { description: receiptDescription(item.description), price: item.amountCents,
        participants: ordered.length, share: amounts[i] });
    });
  }
  const [taxShare, tipShare] = portions([tax, tip], shares.length, rank);
  const ordered = [...products.keys()].sort((a, b) => a - b).map(i => products.get(i)!);
  if (ordered.reduce((sum, item) => sum + item.share, taxShare + tipShare) !== original) return;
  return { products: ordered, tax: taxShare, tip: tipShare };
}
