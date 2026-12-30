import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { SharedBill } from '../share/app/_components/shared-bill';
import { billPreferences, compareBills, composeBill, type BillPreferences, type BillReview, type ReviewItem } from './bill-review';
import { initialSelection } from './running-balance';

const date = '2026-11-01';
const paid = { id: 'cash-id', date: '2026-11-20', appliedAt: '2026-11-22' };
function item(shareId: string, original: number, cash = 0): ReviewItem {
  return { shareId, description: 'Merchant ' + shareId, category: null, date, side: 'owed',
    outstandingCents: original - cash, original, allocated: cash, cash,
    payments: cash ? [{ ...paid, amount: cash }] : [] };
}
function example(opening: number, items: ReviewItem[]): BillReview {
  const old = item('old', opening);
  return { personId: 'person', name: 'Alex', items, bills: [
    { id: 'prior', date, tracked: true, token: 'prior-token', items: [{ ...old, source: old }] },
  ] };
}
function draft(data: BillReview, options: Partial<BillPreferences> = {}, selection?: string[]) {
  const view = compareBills(data, 'prior');
  const prefs = { ...billPreferences(data), ...options };
  return composeBill(data, view, selection ? new Set(selection) : initialSelection(view, prefs.format === 'running'),
    'classic', false, new Date('2026-11-30'), prefs);
}
const rows = (data: BillReview) => draft(data).snapshot.statement!.rows.map(r => [r.label, r.amount]);

test('expansion explains the original purchase and keeps later payments separate', () => {
  const purchase = { products: [{ description: 'Coffee', price: 8000, participants: 2, share: 4000 }], tax: 500, tip: 500 };
  const data = example(10000, [item('old', 10000), { ...item('groceries', 5000, 2000), purchase }]);
  const render = (options: Partial<BillPreferences>) => {
    const { snapshot } = draft(data, options, ['old', 'groceries']);
    return renderToStaticMarkup(createElement(SharedBill, { snapshot, billBase: null }));
  };
  expect(billPreferences(data)).toMatchObject({ showProducts: true, expandProducts: false });
  const html = render({});
  expect(html).toContain('Coffee');
  expect(html).toContain('$8.00 total · Split 2 ways');
  expect(html).toContain('You paid');
  expect(html).not.toContain('Payments and credits');
  expect(html).not.toContain('<details class="bill-purchase" open');
  expect(render({ expandProducts: true })).toContain('<details class="bill-purchase" open');
  for (const options of [{ showProducts: false }, { showItems: false }]) {
    expect(JSON.stringify(draft(data, options).snapshot)).not.toContain('Coffee');
    expect(render(options)).not.toContain('bill-purchase');
  }
  const partial = render({ format: 'outstanding' });
  expect(partial).toContain('Original share</dt><dd>$5.00');
  expect(partial).toContain('Payments and credits</dt><dd>-$2.00');
  expect(partial).toContain('Remaining</dt><dd>$3.00');
  const cleared = example(10000, [item('old', 10000), { ...item('groceries', 5000, 5000), purchase }]);
  expect(draft(cleared).snapshot.statement!.owed[0].purchase?.products).toEqual(purchase.products);
});

test('published details balance across open and cleared shares without changing the exact ledger', () => {
  const description = 'Zelle payment to Sam (SJ) 12345678901';
  const data = example(10000, [item('old', 10000), item('open', 4995), { ...item('paid', 4995, 4995), description }]);
  const { snapshot, reviewState } = draft(data, { showAllocations: true });
  const statement = snapshot.statement!;
  expect(statement.owed.map(l => l.outstandingCents)).toEqual([4995, 4995]);
  expect(statement.owed[1].description).toBe('Zelle payment to Sam ••••');
  expect(statement.allocations[0].label).toBe('Zelle payment to Sam ••••');
  expect(JSON.stringify(snapshot)).not.toContain('12345678901');
  expect(reviewState!.lines!.owed.at(-1)!.description).toBe(description);
  expect(snapshot.netCents).toBe(14995);
  // A legacy snapshot may contain the unmasked text in both places.
  statement.owed[1].description = statement.allocations[0].label = description;
  for (const groupedByCategory of [false, true]) {
    const html = renderToStaticMarkup(createElement(SharedBill, { snapshot: { ...snapshot, groupedByCategory }, billBase: null }));
    expect(html).not.toContain('12345678901');
    expect(html).toContain('Sam •••• · you paid');
    expect(html).toMatch(/Rounding<\/dt><dd[^>]*>\$0\.01/);
    expect(html.match(/<li\b.*?<\/li>/g)?.map(line => line.match(/\$[\d.]+/)?.[0])).toEqual(['$5.00', '$4.99']);
    expect(html).toContain('$9.99');
  }
  expect(statement.owed[1].outstandingCents).toBe(4995);
  data.items[1].description = description;
  const outstanding = draft(data, { format: 'outstanding' }, ['open']);
  expect(outstanding.snapshot.owed[0].description).toBe('Zelle payment to Sam ••••');
  expect(JSON.stringify(outstanding.snapshot)).not.toContain('12345678901');
});

test('the first bill does not opt out of running balances, and a saved format overrides the default', () => {
  const data = example(100000, [item('old',100000), item('new',300000,100000)]);
  expect(billPreferences({ ...data, bills: [] }).format).toBeUndefined();
  expect(billPreferences(data).format).toBe('running');
  data.preferences = { ...billPreferences(data), format: 'outstanding', paper: 'classic', grouped: false };
  const { snapshot } = draft(data, {}, ['old', 'new']);
  expect(snapshot.statement).toBeUndefined();
  expect(snapshot.owed.map(line => line.outstandingCents)).toEqual([100000, 200000]);
  expect(snapshot.owed[0].carried).toBeUndefined();
});

test('one payment clears the prior balance, a new expense and part of a second new expense', () => {
  const data = example(100000, [item('old',100000,100000), item('one',80000,80000), item('two',220000,20000)]);
  const { snapshot, reviewState } = draft(data);
  expect(rows(data)).toEqual([['Previous balance',100000], ['New expenses',300000], ['You paid',-200000]]);
  expect(snapshot.netCents).toBe(200000);
  expect(snapshot.statement?.owed.map(l => l.outstandingCents)).toEqual([220000,80000]);
  expect(reviewState?.lines?.owed.map(l => l.outstandingCents)).toEqual([200000,0]);
  expect(snapshot.statement?.rows[2].date).toBe(paid.date);
  const compact = draft(data, { showItems:false, showPayments:false, showLink:false }).snapshot;
  expect(compact.netCents).toBe(snapshot.netCents);
  expect(JSON.stringify(compact)).not.toMatch(/Merchant|prior-token|cash-id|2026-11-20/);
  const publicBill = renderToStaticMarkup(createElement(SharedBill, { snapshot: compact, billBase: '' }));
  expect(publicBill).toContain('You paid');
  expect(publicBill).toContain('-$200.00');
  expect(publicBill).not.toContain('Merchant');
  const hidden = draft(data, { showPrevious: false }).snapshot.statement!;
  expect(hidden.token).toBeUndefined();
  expect(hidden.rows.map(r => r.amount)).toEqual([400000, -200000]);
});

test('smaller payment leaves old and new items open, with optional allocation detail', () => {
  const data = example(300000, [item('old',300000,200000), item('new',200000)]);
  expect(rows(data)).toEqual([['Previous balance',300000], ['New expenses',200000], ['You paid',-200000]]);
  expect(draft(data).snapshot.netCents).toBe(300000);
  expect(draft(data).snapshot.statement!.allocations).toEqual([]);
  expect(draft(data, { showAllocations: true }).snapshot.statement!.allocations)
    .toEqual([{ label: 'Merchant old', date, amount: 200000 }]);
  const partial = draft(data, {}, ['new']).snapshot;
  expect(partial.netCents).toBe(200000);
  expect(partial.statement!.rows).toContainEqual({ label: 'Left off this bill', amount: -100000 });
});

test('payment-only, overpayment, credit reuse, and a deleted expense reconcile', () => {
  const data = example(100000, [item('old',100000,100000)]);
  data.credits = [{ ...paid, side: 'owed', amount: 30000 }];
  const final = draft(data);
  expect(final.canPublish).toBe(true);
  expect(final.snapshot.netCents).toBe(0);
  expect(final.snapshot.statement?.credit?.owed).toBe(30000);
  expect(rows(data)).toEqual([['Previous balance',100000], ['You paid',-130000], ['Set aside as credit',30000]]);
  const next = example(0, [item('next',50000,30000)]);
  next.bills[0].date = '2026-11-23';
  expect(rows(next)).toEqual([['Previous balance',0], ['New expenses',50000], ['Earlier payments applied',-30000]]);
  expect(rows(example(100000, []))).toEqual([['Previous balance',100000], ['Balance adjustments',-100000]]);
});

test('separate cash payments, offsets and the opposite direction stay distinct', () => {
  const old = item('old',300000,200000);
  old.payments = [{ ...paid, amount: 75000 }, { ...paid, id: 'later', date: '2026-11-23', amount: 125000 }];
  const theirs = { ...item('theirs',80000), side:'owing' as const, allocated:30000, outstandingCents:50000 };
  const data = example(300000, [old, theirs]);
  expect(rows(data)).toEqual([['Previous balance',300000], ['Expenses you covered',-80000],
    ['Balance adjustments',30000], ['You paid',-75000], ['You paid',-125000]]);
  expect(draft(data, { showPayments:false }).snapshot.statement!.rows.at(-1)).toEqual({ label:'You paid', amount:-200000 });
});

test('an intervening custom bill does not split a later payment into a smaller receipt', () => {
  const old = item('old',100000,100000);
  const data = example(100000, [old, item('new',300000,100000)]);
  data.bills[0].id = 'older';
  data.bills.unshift({ id: 'prior', date: '2026-11-15', tracked: true, items: [] });
  expect(rows(data)).toEqual([['Previous balance',0], ['Other earlier items',100000],
    ['New expenses',300000], ['You paid',-200000]]);
  expect(draft(data).snapshot.netCents).toBe(200000);
});
