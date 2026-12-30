import 'server-only';
import { createHash } from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import { db } from './index';
import { persons, settlements, settlementAllocations as allocations, shareLinks, splits, receipts, receiptItems, receiptItemAssignments } from './schema';
import { getDebtShares, type DebtShareRow, type Tx } from './queries';
import { purchaseDetails, type PurchaseItem } from '@/lib/bill-products';
import type { BillReview, PriorItem, ReviewPayment } from '@/lib/bill-review';
import type { ShareSnapshotLine } from '@/lib/bill-snapshot';
import { matchOlderBill, type ShareHistory } from '@/lib/older-bill-matches';
import { readBillDesign } from '@/lib/bill-design';
import { shareStatus } from '@/lib/allocations';

// Load all item splits in one batch, including purchases paid off between
// bills. Only the recipient's projected lines leave this read transaction.
async function readPurchases(tx: Tx, rows: DebtShareRow[]) {
  const eligible = rows.filter(row => row.direction === 'incoming' && row.method === 'item');
  const purchases = new Map<string, ShareSnapshotLine['purchase']>();
  if (!eligible.length) return purchases;
  const people = await tx.select({ id: persons.id }).from(persons).orderBy(asc(persons.createdAt));
  const personOrder = people.map(p => p.id);
  const records = await tx.select({
    split: splits.id, ownerId: splits.payerPersonId, tax: splits.taxCents, tip: splits.tipCents,
    id: receiptItems.id, description: receiptItems.description, price: receiptItems.amountCents,
    buyer: receiptItemAssignments.personId,
  }).from(splits)
    .innerJoin(receipts, eq(receipts.transactionId, splits.transactionId))
    .innerJoin(receiptItems, eq(receiptItems.receiptId, receipts.id))
    .leftJoin(receiptItemAssignments, eq(receiptItemAssignments.receiptItemId, receiptItems.id))
    .where(inArray(splits.id, eligible.map(row => row.splitId)))
    .orderBy(asc(receiptItems.position), asc(receiptItems.id));
  const grouped = new Map<string, { ownerId: string; tax: number; tip: number; items: Map<string, PurchaseItem> }>();
  for (const { split, ownerId, tax, tip, id, description, price, buyer } of records) {
    const group = grouped.get(split) ?? { ownerId, tax, tip, items: new Map<string, PurchaseItem>() };
    const item = group.items.get(id) ?? { description, amountCents: price, assigneePersonIds: [] as string[] };
    if (buyer) item.assigneePersonIds.push(buyer);
    group.items.set(id, item);
    grouped.set(split, group);
  }
  for (const row of eligible) {
    const group = grouped.get(row.splitId);
    if (group) purchases.set(row.shareId, purchaseDetails({
      ...group, items: [...group.items.values()], personOrder, personId: row.counterpartyId, original: row.amountCents,
    }));
  }
  return purchases;
}

export async function readBillReview(tx: Tx, personId: string) {
  const [person] = await tx.select({ name: persons.name, owner: persons.isOwner, createdAt: persons.createdAt }).from(persons).where(eq(persons.id, personId));
  if (!person || person.owner) return null;
  const rows = await getDebtShares(tx, personId);
  const purchases = await readPurchases(tx, rows);
  const history = new Map<string, ShareHistory>(rows.map(row => [row.shareId, {
    createdAt: row.splitCreatedAt.toISOString(), allocations: [],
  }]));
  const paid = await tx.select({
    shareId: allocations.splitShareId, paymentId: settlements.id, amount: allocations.amountCents,
    recordedAt: settlements.createdAt, total: settlements.amountCents, direction: settlements.direction,
    offset: settlements.isOffset, picked: allocations.picked, date: settlements.date, appliedAt: allocations.createdAt,
  }).from(settlements).leftJoin(allocations, eq(settlements.id, allocations.settlementId))
    .where(eq(settlements.personId, personId))
    .orderBy(asc(settlements.date), asc(settlements.id), asc(allocations.splitShareId));
  const cash = new Map<string, { total: number; picked: number; payments: ReviewPayment[] }>();
  const credits = new Map<string, ReviewPayment & { side: 'owed' | 'owing' }>();
  for (const row of paid) {
    const recordedAt = row.recordedAt.toISOString();
    if (!row.offset && !credits.has(row.paymentId)) {
      credits.set(row.paymentId, { id: row.paymentId, date: row.date, amount: row.total,
        side: row.direction === 'incoming' ? 'owed' : 'owing', recordedAt, appliedAt: recordedAt });
    }
    // Allocations on deleted expenses return to the credit pool.
    if (!row.shareId || !row.appliedAt || row.amount === null || !history.has(row.shareId)) continue;
    history.get(row.shareId)?.allocations.push({ amount: row.amount, at: row.appliedAt.toISOString(),
      paymentId: row.paymentId, cash: !row.offset, picked: Boolean(row.picked) });
    if (row.offset) continue;
    credits.get(row.paymentId)!.amount -= row.amount;
    const share = cash.get(row.shareId) ?? { total: 0, picked: 0, payments: [] };
    share.total += row.amount;
    if (row.picked) share.picked += row.amount;
    share.payments.push({ id: row.paymentId, date: row.date, amount: row.amount, recordedAt, appliedAt: row.appliedAt.toISOString() });
    cash.set(row.shareId, share);
  }
  // Legacy snapshots contain a name only. Never bind across namesakes.
  const namesakes = await tx.select({ id: persons.id }).from(persons).where(eq(persons.name, person.name)).limit(2);
  const bills = await tx.select({
    id: shareLinks.id, token: shareLinks.token, revoked: shareLinks.revokedAt, date: shareLinks.createdAt, sources: shareLinks.reviewSources, hasBalanceSnapshot: sql<boolean>`${shareLinks.previousBalances} is not null`,
    state: shareLinks.reviewState, paper: shareLinks.paper, grouped: shareLinks.groupedByCategory,
    owed: shareLinks.lines, owing: shareLinks.owingLines,
  }).from(shareLinks).where(or(eq(shareLinks.reviewPersonId, personId),
    namesakes.length === 1 ? and(isNull(shareLinks.reviewPersonId), eq(shareLinks.personName, person.name), gte(shareLinks.createdAt, person.createdAt)) : undefined))
    .orderBy(desc(shareLinks.createdAt), desc(shareLinks.id));
  const saved = bills.find(bill => bill.state);
  const data: BillReview = {
    preferences: saved?.state ? { ...saved.state.preferences, paper: readBillDesign(saved.paper), grouped: saved.grouped } : undefined,
    credits: [...credits.values()].filter(entry => entry.amount > 0),
    personId, name: person.name,
    items: rows.reverse().map(row => ({
      createdAt: row.splitCreatedAt.toISOString(), original: row.amountCents,
      shareId: row.shareId, payments: cash.get(row.shareId)?.payments ?? [],
      purchase: purchases.get(row.shareId),
      cash: cash.get(row.shareId)?.total ?? 0, pickedCash: cash.get(row.shareId)?.picked ?? 0, allocated: row.allocatedCents,
      date: row.date, description: row.merchantLabel || row.description, category: row.categoryName,
      outstandingCents: shareStatus(row).outstandingCents, side: row.direction === 'incoming' ? 'owed' : 'owing',
    })),
    bills: bills.map(bill => {
      // Builder receipts store previous_balances (including an empty list).
      // Older receipts reviewed in the first demo stored only reconstructed
      // sources with payment IDs, or a skipped marker. Original tracked
      // receipts from before dated payments had neither.
      const editable = !bill.hasBalanceSnapshot && (!bill.sources || bill.sources.some(s =>
        s && ('paymentIds' in s || 'skipped' in s || 'reconsider' in s)));
      const items: PriorItem[] = [];
      for (const side of ['owed', 'owing'] as const) {
        for (const line of bill.state?.lines?.[side] ?? bill[side] as ShareSnapshotLine[]) {
          const stored = bill.sources?.[items.length];
          items.push({ ...line, side, editableMatch: editable, reconsider: stored && 'reconsider' in stored ? true : undefined, source: stored && 'shareId' in stored ? stored : undefined,
            skipped: stored && 'skipped' in stored ? true : undefined });
        }
      }
      return { id: bill.id, token: bill.revoked ? undefined : bill.token, date: bill.date.toISOString(), tracked: items.every(line => Boolean(line.source)), items };
    }),
  };
  data.bills = data.bills.map(bill => {
    if (bill.tracked) return bill;
    const matched = matchOlderBill(bill, data.items, history);
    // An earlier link discloses its entire receipt, including unresolved rows.
    return matched.tracked ? matched : { ...matched, token: undefined };
  });
  const version = createHash('sha256').update(JSON.stringify(data)).digest('hex');
  return { data, version };
}

export function loadBillReview(personId: string) {
  return db.transaction(tx => readBillReview(tx, personId), { isolationLevel: 'repeatable read', accessMode: 'read only' });
}
