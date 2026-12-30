import type { BillPreferences, BillReview, ReviewItem, ReviewPayment, ReviewSource, compareBills } from './bill-review';
import type { RunningStatement, StatementRow } from './bill-snapshot';
import { includeProducts } from './bill-display';

type Comparison = ReturnType<typeof compareBills>;
const sign = (side: ReviewItem['side']) => side === 'owed' ? 1 : -1;

export function initialSelection(view: Comparison, running: boolean) {
  const items = running
    ? [...view.open.filter(item => !view.held.has(item.shareId)), ...view.cleared, ...view.earlierCleared]
    : view.fresh;
  return new Set(items.map(item => item.shareId));
}

// The opening balance is frozen. New charges use the original share, even
// when a payment crossed the boundary between old and new expenses.
export function runningStatement(data: BillReview, view: Comparison, selected: Set<string>, options: BillPreferences) {
  const previous = view.previous!;
  const statement: RunningStatement = {
    token: options.showLink && options.showPrevious ? previous.token : undefined,
    rows: [], allocations: [], owed: [], owing: [],
  };
  let opening = 0, adjustments = 0, omitted = 0, other = 0, earlierCash = 0;
  let newCredit = 0, hasActivity = false;
  const charges = { owed: 0, owing: 0 };
  const payments = new Map<string, StatementRow>();
  function record(payment: ReviewPayment, amount: number) {
    const key = options.showPayments ? payment.id : amount < 0 ? 'incoming' : 'outgoing';
    const row = payments.get(key) ?? { label: amount < 0 ? 'You paid' : 'I paid you',
      amount: 0, date: options.showPayments ? payment.date : undefined };
    row.amount += amount;
    payments.set(key, row);
  }
  function applied(item: ReviewItem, source?: ReviewSource) {
    const direction = sign(item.side);
    let added = 0;
    for (const payment of item.payments ?? []) {
      if (source && (source.paymentIds ? source.paymentIds.includes(payment.id) :
        source.cash > 0 && payment.appliedAt <= previous.date)) continue;
      added += payment.amount;
      if ((payment.recordedAt ?? payment.appliedAt) <= previous.date) {
        earlierCash += direction * payment.amount;
      } else {
        record(payment, -direction * payment.amount);
      }
    }
    // Older snapshots can lack allocation detail. Do not invent payment dates.
    if (!item.payments) {
      added = Math.max(0, item.cash - (source?.cash ?? 0));
      if (added) statement.rows.push({ label: direction > 0 ? 'You paid' : 'I paid you', amount: -direction * added });
    }
    if (options.showAllocations && added > 0) {
      statement.allocations.push({ label: item.description, date: item.date, amount: direction * added });
    }
    return added;
  }

  // Include cleared rows even though there is nothing left to select.
  for (const line of previous.items) {
    if (!line.source) continue;
    const item = view.current.get(line.source.shareId);
    const direction = sign(line.side);
    const remaining = item?.outstandingCents ?? 0;
    const paid = item ? applied(item, line.source) : 0;
    opening += direction * line.outstandingCents;
    adjustments += direction * (remaining - line.outstandingCents + paid);
    if (!selected.has(line.source.shareId)) omitted += direction * remaining;
    if (paid || remaining !== line.outstandingCents) hasActivity = true;
  }
  for (const item of [...view.fresh, ...view.cleared]) {
    if (!selected.has(item.shareId)) continue;
    const original = item.original ?? item.outstandingCents + item.allocated;
    charges[item.side] += original;
    // Non-cash offsets, reversals and corrections are never cash receipts.
    adjustments += sign(item.side) * (item.outstandingCents - original + applied(item));
    if (options.showItems) {
      const { date, description, category } = item;
      statement[item.side].push({ date, description, category, outstandingCents: original, ...includeProducts(item, options) });
    }
  }
  for (const item of [...view.open, ...view.earlierCleared]) {
    const prior = view.known.get(item.shareId);
    if (selected.has(item.shareId) && prior && prior.billId !== previous.id) {
      // Only the amount still open at the latest bill and subsequent
      // payments belong here. Its older payment history was already billed.
      const payments = item.payments?.filter(p => p.appliedAt > previous.date) ?? [];
      other += sign(item.side) * (item.outstandingCents + applied({ ...item, payments }));
    }
  }
  const credit = { owed: 0, owing: 0 };
  for (const entry of data.credits ?? []) {
    credit[entry.side] += entry.amount;
    if ((entry.recordedAt ?? entry.appliedAt) <= previous.date) continue;
    hasActivity = true;
    const amount = sign(entry.side) * entry.amount;
    record(entry, -amount);
    newCredit += amount;
  }
  const add = (label: string, amount: number) => {
    if (amount) statement.rows.push({ label, amount });
  };
  if (options.showPrevious) {
    statement.rows.unshift({ label: previous.tracked ? 'Previous balance' : 'Matched earlier items',
      date: previous.date.slice(0, 10), amount: opening });
    add('Other earlier items', other);
    add('New expenses', charges.owed);
    add('Expenses you covered', -charges.owing);
    add('Left off this bill', -omitted);
    add('Balance adjustments', adjustments);
  } else {
    add('Balance before payments', opening + other + charges.owed - charges.owing - omitted + adjustments);
  }
  add('Earlier payments applied', -earlierCash);
  statement.rows.push(...[...payments.values()].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '')));
  add('Set aside as credit', newCredit);
  return { statement, credit, hasActivity };
}
