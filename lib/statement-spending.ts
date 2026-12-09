import type { PeriodGroup, PeriodRow, PeriodStatement } from './statement-periods';

type SpendingRow = PeriodRow & { countsAsSpending: boolean; categoryName: string | null; descriptionRaw: string };
type Charge = { id: string; description: string; date: string; amount: number };
export type CategorySpend = { name: string | null; amount: number; items: Charge[] };
export type StatementSpend = {
  key: string;
  closingDate: string | null;
  from: string | null;
  rowCount: number;
  count: number;
  total: number;
  categories: CategorySpend[];
};

function breakdown(key: string, closingDate: string | null, group?: PeriodGroup<SpendingRow>): StatementSpend {
  const categories = new Map<string | null, CategorySpend>();
  let total = 0;
  let count = 0;
  for (const row of group?.rows ?? []) {
    if (row.pending || row.unverified || !row.countsAsSpending || row.amountCents <= 0 ||
        (row.source === 'manual' && row.alongsideOfId !== null)) continue;
    const name = row.categoryName;
    const category = categories.get(name) ?? { name, amount: 0, items: [] };
    category.amount += row.amountCents;
    category.items.push({ id: row.id, description: row.descriptionRaw, date: row.postedDate, amount: row.amountCents });
    categories.set(name, category);
    total += row.amountCents;
    count++;
  }
  for (const category of categories.values()) {
    category.items.sort((a, b) => b.amount - a.amount || b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  }
  return { key, closingDate, from: group?.from ?? null, rowCount: group?.count ?? 0, count, total,
    categories: [...categories.values()].sort((a, b) => b.amount - a.amount ||
      (a.name ?? 'Uncategorized').localeCompare(b.name ?? 'Uncategorized', 'en')) };
}

// Full account groups, before table filters. Never invent the oldest statement's start.
export function statementSpending(statements: readonly PeriodStatement[], groups: readonly PeriodGroup<SpendingRow>[]): StatementSpend[] {
  const byClose = new Map(groups.flatMap(g => g.statement ? [[g.statement.closingDate, g] as const] : []));
  const periods = [...statements].sort((a, b) => b.closingDate.localeCompare(a.closingDate))
    .map(({ closingDate }) => breakdown(closingDate, closingDate, byClose.get(closingDate)));
  const open = groups.find(g => g.kind === 'current');
  if (open?.from) periods.push(breakdown('current', null, open));
  return periods;
}
