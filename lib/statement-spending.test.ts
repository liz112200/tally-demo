import { expect, it } from 'vitest';
import { groupByPeriod, type PeriodStatement } from './statement-periods';
import { holderSpending, statementSpending } from './statement-spending';
import { filterByTab } from './expense-filters';

const statement = (closingDate: string, periodStart: string | null = null): PeriodStatement =>
  ({ closingDate, periodStart, nextClosingDate: null, startsNewCycle: false, chargesCents: null, creditsCents: null });
const base = { date: '2026-10-25', postedDate: '2026-10-25', ledgerAccountId: 'Discover', source: 'plaid', pending: false,
  unverified: false, categoryName: 'Dining' as string | null, countsAsSpending: true, alongsideOfId: null as string | null, amountCents: 10000 };
const row = (id: string, overrides: Partial<typeof base> = {}) => ({ ...base, ...overrides, id, descriptionRaw: 'Merchant ' + id });

it('ranks full posted charges from the selected account in their actual statement periods', () => {
  const statements = [statement('2026-10-26', '2026-09-27'), statement('2026-11-26')];
  const all = filterByTab([
    row('d1'), row('d2'), row('untagged', { categoryName: null, amountCents: 22000 }),
    row('fee', { categoryName: 'Fees', amountCents: 20000 }),
    row('other card', { ledgerAccountId: 'Amex' }), row('paid', { countsAsSpending: false }),
    row('credit', { amountCents: -12000 }), row('zero', { amountCents: 0 }),
    row('pending', { pending: true }), row('unverified', { unverified: true }),
    row('cash tip', { alongsideOfId: 'd1', source: 'manual' }),
    row('posts later', { postedDate: '2026-10-27', amountCents: 34567 }),
    row('open cycle', { postedDate: '2026-11-27' }),
  ], { kind: 'ledger', id: 'Discover' });
  const [nov, oct, current] = statementSpending(statements, groupByPeriod({ all, visible: all, statements, purchaseDatedCsv: false }));
  expect(nov).toMatchObject({ from: '2026-10-27', closingDate: '2026-11-26', count: 1, total: 34567 });
  expect(current).toMatchObject({ key: 'current', from: '2026-11-27', count: 1, total: 10000 });
  expect(oct).toMatchObject({ count: 4, total: 62000, categories: [
    { name: null, amount: 22000 }, { name: 'Dining', amount: 20000 }, { name: 'Fees', amount: 20000 },
  ] });
});

it('keeps empty and unknown-start statements distinct without assigning unrelated rows', () => {
  const statements = [statement('2026-09-26'), statement('2026-10-26'), statement('2026-11-26', '2026-11-03')];
  const all = [row('old', { postedDate: '2026-09-20' }), row('gap', { postedDate: '2026-11-02' }), row('payment', { amountCents: -11000 })];
  const report = statementSpending(statements, groupByPeriod({ all, visible: all, statements, purchaseDatedCsv: false }));
  expect(report.map(s => [s.from, s.rowCount, s.total, s.categories])).toEqual([
    ['2026-11-03', 0, 0, []], ['2026-09-27', 1, 0, []], [null, 0, 0, []], ['2026-11-27', 0, 0, []],
  ]);
});

it('lists the exact charges behind a category, highest first, with ties in reverse date order', () => {
  const statements = [statement('2026-10-26', '2026-09-27')];
  const all = [row('small'), row('older', { amountCents: 30000 }), row('newer', { postedDate: '2026-10-26', amountCents: 30000 })];
  const [period] = statementSpending(statements, groupByPeriod({ all, visible: all, statements, purchaseDatedCsv: false }));
  const [category] = period.categories;
  expect(category.items.map(i => [i.id, i.description, i.amount])).toEqual([
    ['newer', 'Merchant newer', 30000], ['older', 'Merchant older', 30000], ['small', 'Merchant small', 10000],
  ]);
  expect(category.items.reduce((sum, item) => sum + item.amount, 0)).toBe(category.amount);
});

it('partitions a full statement by mapped person and leaves unknown, unmapped and CSV charges unassigned', () => {
  const all = [row('a'), row('b', { amountCents: 20000 }), row('c', { categoryName: 'Fees', amountCents: 50000 }),
    row('d'), row('csv', {source:'discover'}), row('payment', {amountCents:-80000}), row('pending', {pending:true})];
  const statements = [statement('2026-10-26', '2026-09-27')];
  const endings = new Map([['a','0101'],['b','0202'],['c','0303'],['d','0404'],['payment','0202'],['pending','0202']]);
  const [full] = statementSpending(statements, groupByPeriod({all,visible:all,statements,purchaseDatedCsv:false}), endings);
  const cards = [{ending:'0101',personId:'me'},{ending:'0303',personId:'me'},{ending:'0202',personId:'guest'}];
  const [mine,guest,unknown] = ['me','guest','unassigned'].map(s => holderSpending(full,cards,s));
  expect(mine.categories.map(c => [c.name,c.amount])).toEqual([['Fees',50000],['Dining',10000]]);
  expect(guest.categories[0].items.map(i => i.id)).toEqual(['b']);
  expect(unknown.categories[0].items.map(i => i.id).sort()).toEqual(['csv','d']);
  expect(mine.total + guest.total + unknown.total).toBe(full.total);
  expect(mine.count + guest.count + unknown.count).toBe(full.count);
  expect(holderSpending(full,cards,'all')).toBe(full);
  expect(holderSpending(full,[], 'guest')).toMatchObject({total:0,count:0,categories:[]});
  expect(statementSpending([],groupByPeriod({all,visible:all,statements:[],purchaseDatedCsv:false}),endings)[0]).toMatchObject({key:'current',from:null,count:5});
});
