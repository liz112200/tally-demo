import type { BillSnapshot, StatementRow } from './bill-snapshot';
import { MINOR_UNITS_PER_CENT as cent, roundHalfEvenToCents, toCents } from './money';

// Keep the recipient's name, but omit the bank reference and any alias
// immediately before it. Older receipts may still have the raw bank text.
export function receiptDescription(description: string) {
  if (!/\bzelle\b/i.test(description)) return description;
  return description.replace(
    /\s+(?:\([^)]*\)\s*)?(?:(?:ref(?:erence)?|conf(?:irmation)?|id)\b\s*[:#-]?\s*\S+|#?(?=[a-z0-9-]*\d)[a-z0-9-]{5,}\b).*$/i,
    ' ••••',
  );
}

export function maskDescriptions<T extends { description: string }>(lines: readonly T[]) {
  return lines.map(line => ({ ...line, description: receiptDescription(line.description) }));
}

// Only recipient-facing fields are transformed. Private matching data and
// original ledger descriptions must survive the creation of a receipt.
export function recipientSnapshot(snapshot: BillSnapshot): BillSnapshot {
  const { statement, previousBalances } = snapshot;
  return {
    ...snapshot,
    owed: maskDescriptions(snapshot.owed),
    owing: maskDescriptions(snapshot.owing),
    previousBalances: previousBalances?.map(group => ({ ...group, assigned: maskDescriptions(group.assigned) })),
    statement: statement && {
      ...statement,
      owed: maskDescriptions(statement.owed),
      owing: maskDescriptions(statement.owing),
      allocations: statement.allocations.map(row => ({ ...row, label: receiptDescription(row.label) })),
    },
  };
}

const payable = (amount: number) => roundHalfEvenToCents(toCents(amount)) * cent;
const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

// A carried balance or recorded payment must keep its own payable amount.
// Disclose any difference when those rounded figures are combined.
export function receiptRounding(amounts: readonly number[]) {
  return payable(sum(amounts)) - sum(amounts.map(payable));
}

// Work in integer mills. Round the section once, then give leftover cents
// to the largest fractions. Prefer half-even on ties, then receipt order.
export function receiptAmounts(amounts: readonly number[]) {
  const floors = amounts.map(amount => Math.floor(amount / cent) * cent);
  const extra = (payable(sum(amounts)) - sum(floors)) / cent;
  if (extra) {
    const ranked = amounts.map((amount, index) => ({
      index, fraction: amount - floors[index], roundUp: payable(amount) - floors[index],
    })).sort((a, b) => b.fraction - a.fraction || b.roundUp - a.roundUp || a.index - b.index);
    for (const { index } of ranked.slice(0, extra)) floors[index] += cent;
  }
  return floors;
}

export function receiptLines<T extends { outstandingCents: number }>(lines: readonly T[]) {
  const amounts = receiptAmounts(lines.map(line => line.outstandingCents));
  return lines.map((line, i) => ({ ...line, outstandingCents: amounts[i] }));
}

export function receiptAllocations(rows: StatementRow[]) {
  const shown = rows.map(row => ({ ...row }));
  for (const incoming of [true, false]) {
    const group = shown.filter(row => (row.amount > 0) === incoming);
    const amounts = receiptAmounts(group.map(row => Math.abs(row.amount)));
    group.forEach((row, i) => {
      row.label += incoming ? ' · you paid' : ' · I paid';
      row.amount = amounts[i];
    });
  }
  return shown;
}
