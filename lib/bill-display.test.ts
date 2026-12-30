import fc from 'fast-check';
import { expect, test } from 'vitest';
import { receiptAllocations, receiptAmounts, receiptDescription } from './bill-display';
import { MINOR_UNITS_PER_CENT as cent, roundHalfEvenToCents, toCents } from './money';

test('receipt items sum to the payable total without moving a whole-cent line', () => {
  fc.assert(fc.property(fc.array(fc.integer({ min: 0, max: 1000000 })), amounts => {
    const shown = receiptAmounts(amounts);
    const total = amounts.reduce((a, b) => a + b, 0);
    expect(shown.reduce((a, b) => a + b, 0)).toBe(roundHalfEvenToCents(toCents(total)) * cent);
    expect(shown.every((n, i) => n % cent === 0 && Math.abs(n - amounts[i]) < cent)).toBe(true);
  }));
});

test('largest fractions take priority and ties preserve half-even then display order', () => {
  expect(receiptAmounts([4995, 4995])).toEqual([5000, 4990]);
  expect(receiptAmounts([4985, 4995])).toEqual([4980, 5000]);
  expect(receiptAmounts([1004, 1003, 1003])).toEqual([1010, 1000, 1000]);
  expect(receiptAmounts([1005])).toEqual([1000]);
  expect(receiptAmounts([1015])).toEqual([1020]);
});

test('payment breakdown balances each direction and keeps payer labels', () => {
  const rows = [4995, -4995, 4995, -4995].map(amount => ({ label: 'Store', amount }));
  const shown = receiptAllocations(rows);
  expect(shown.map(r => r.amount)).toEqual([5000, 5000, 4990, 4990]);
  expect(shown.map(r => r.label)).toEqual(['Store · you paid', 'Store · I paid', 'Store · you paid', 'Store · I paid']);
  expect(rows[1]).toEqual({ label: 'Store', amount: -4995 });
});

test('Zelle references are masked once while unrelated numbers stay intact', () => {
  expect(receiptDescription('ZELLE PAYMENT TO SAM (SJ) 12345678901')).toBe('ZELLE PAYMENT TO SAM ••••');
  expect(receiptDescription('Zelle from Sam JPM9976654')).toBe('Zelle from Sam ••••');
  expect(receiptDescription('zelle Sam Ref #ABC123')).toBe('zelle Sam ••••');
  expect(receiptDescription('Zelle Sam ••••')).toBe('Zelle Sam ••••');
  expect(receiptDescription('Market 12345678901')).toBe('Market 12345678901');
});
