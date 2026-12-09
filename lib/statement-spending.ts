import type { PeriodGroup, PeriodRow, PeriodStatement } from './statement-periods';

type SpendingRow = PeriodRow & { countsAsSpending: boolean; categoryName: string | null };
export type CategorySpend = { name: string | null; amount: number; count: number };
export type StatementSpend = {
  closingDate: string;
  from: string | null;
  rowCount: number;
  count: number;
  total: number;
  categories: CategorySpend[];
};

// Use the account's full period groups, before search or hidden-import filters.
// The oldest closing can lack a known start. Keep it selectable without
// attributing all older transactions to that one statement.
export function statementSpending(
  statements: readonly PeriodStatement[],
  groups: readonly PeriodGroup<SpendingRow>[],
): StatementSpend[] {
  const byClose = new Map(groups.flatMap(g => g.statement ? [[g.statement.closingDate, g] as const] : []));
  return [...statements].sort((a, b) => b.closingDate.localeCompare(a.closingDate)).map(({ closingDate }) => {
    const group = byClose.get(closingDate);
    const categories = new Map<string | null, CategorySpend>();
    let total = 0;
    let count = 0;
    for (const row of group?.rows ?? []) {
      if (row.pending || row.unverified || !row.countsAsSpending || row.amountCents <= 0 ||
          (row.source === 'manual' && row.alongsideOfId !== null)) continue;
      const name = row.categoryName;
      const category = categories.get(name) ?? { name, amount: 0, count: 0 };
      category.amount += row.amountCents;
      category.count++;
      categories.set(name, category);
      total += row.amountCents;
      count++;
    }
    return { closingDate, from: group?.from ?? null, rowCount: group?.count ?? 0, count, total,
      categories: [...categories.values()].sort((a, b) => b.amount - a.amount ||
        (a.name ?? 'Uncategorized').localeCompare(b.name ?? 'Uncategorized', 'en')) };
  });
}
