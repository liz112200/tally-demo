import type { PeriodGroup, PeriodRow, PeriodStatement } from './statement-periods';

type SpendingRow = PeriodRow & { countsAsSpending: boolean; categoryName: string | null; descriptionRaw: string };
type Charge = { id: string; description: string; date: string; amount: number; ending: string | null };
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

function breakdown(key: string, closingDate: string | null, endings: ReadonlyMap<string, string>, group?: PeriodGroup<SpendingRow>): StatementSpend {
  const categories = new Map<string | null, CategorySpend>();
  let total = 0;
  let count = 0;
  for (const row of group?.rows ?? []) {
    if (row.pending || row.unverified || !row.countsAsSpending || row.amountCents <= 0 ||
        (row.source === 'manual' && row.alongsideOfId !== null)) continue;
    const name = row.categoryName;
    const category = categories.get(name) ?? { name, amount: 0, items: [] };
    category.amount += row.amountCents;
    category.items.push({ id: row.id, description: row.descriptionRaw, date: row.postedDate, amount: row.amountCents, ending: endings.get(row.id) ?? null });
    categories.set(name, category);
    total += row.amountCents;
    count++;
  }
  for (const category of categories.values()) {
    category.items.sort(chargeOrder);
  }
  return { key, closingDate, from: group?.from ?? null, rowCount: group?.count ?? 0, count, total,
    categories: [...categories.values()].sort(categoryOrder) };
}

// Full account groups, before table filters. Never invent the oldest statement's start.
export function statementSpending(statements: readonly PeriodStatement[], groups: readonly PeriodGroup<SpendingRow>[], endings: ReadonlyMap<string, string> = new Map()): StatementSpend[] {
  const byClose = new Map(groups.flatMap(g => g.statement ? [[g.statement.closingDate, g] as const] : []));
  const periods = [...statements].sort((a, b) => b.closingDate.localeCompare(a.closingDate))
    .map(({ closingDate }) => breakdown(closingDate, closingDate, endings, byClose.get(closingDate)));
  const open = groups.find(g => g.kind === 'current');
  if (open && (open.from || endings.size)) periods.push(breakdown('current', null, endings, open));
  return periods;
}

export type HolderCard = { ending: string; personId: string | null };
export type HolderPerson = { id: string; name: string; isOwner: boolean; archived?: boolean };
export type HolderSetup = { cards: HolderCard[]; people: HolderPerson[] };
const categoryOrder = (a: CategorySpend, b: CategorySpend) => b.amount - a.amount ||
  (a.name ?? 'Uncategorized').localeCompare(b.name ?? 'Uncategorized', 'en');

export function holderSpending(period: StatementSpend, cards: HolderCard[], scope: string): StatementSpend {
  if (scope === 'all') return period;
  const owners = new Map(cards.map(c => [c.ending, c.personId]));
  const categories = period.categories.flatMap(c => {
    const items = c.items.filter(i => ((i.ending ? owners.get(i.ending) : null) ?? 'unassigned') === scope);
    return items.length ? [{ ...c, items, amount: items.reduce((s, i) => s + i.amount, 0) }] : [];
  }).sort(categoryOrder);
  return { ...period, categories, total: categories.reduce((s, c) => s + c.amount, 0),
    count: categories.reduce((s, c) => s + c.items.length, 0) };
}

export const chargeOrder = (a: Charge, b: Charge) => b.amount - a.amount || b.date.localeCompare(a.date) || a.id.localeCompare(b.id);
