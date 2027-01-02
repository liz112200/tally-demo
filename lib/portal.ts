import { formatUSD, toCents, tryParseDollars } from './money';
import { receiptDescription } from './bill-display';

export const methods = ['Zelle', 'Venmo', 'Cash', 'Bank transfer', 'Other'];
export type Entry = {
  kind: 'expense' | 'payment';
  name: string;
  date: string;
  amount: number;
  total: number;
  note: string;
};
export type EntryEvent = {
  at: string;
  state: string;
  entry?: Entry;
  note?: string;
};
export type Update = {
  id: string;
  entry: Entry;
  revision: number;
  state: string;
  events: EntryEvent[];
};
export type Totals = { incoming: number; outgoing: number; credit: number; prepaid: number };
export const activityFilters = {
  all: 'All updates',
  changes: 'Changes requested',
  pending: 'Pending',
  approved: 'Approved',
  declined: 'Declined',
  withdrawn: 'Withdrawn',
};
export type ActivityFilter = keyof typeof activityFilters;
export const pageSize = 10;
export type Tab = {
  filter: ActivityFilter;
  page: number;
  count: number;
  active: { id: string; state: string; revision: number; kind: Entry['kind']; amount: number }[];
  totals: Totals;
  owner: string;
  name: string;
  scope: string;
  updates: Update[];
  bills: { token: string; date: string; net: number }[];
};
export const money = (value: number) => formatUSD(toCents(Math.abs(value)));
export const editable = (state: string) => state === 'pending' || state === 'changes';
export const net = (b: Totals) => b.incoming - b.outgoing;
export function direction(value: number, name: string, owner = false) {
  if (!value) return 'Settled';
  return value > 0 === owner ? name + ' owes you' : 'You owe ' + name;
}
export function project(base: Totals, entries: Pick<Entry, 'kind' | 'amount'>[]): Totals {
  const b = { ...base };
  for (const entry of entries) {
    if (entry.kind === 'payment') {
      const allocated = Math.min(entry.amount, b.incoming);
      b.incoming -= allocated;
      b.credit += entry.amount - allocated;
    } else {
      const applied = Math.min(entry.amount, b.prepaid);
      b.outgoing += entry.amount - applied;
      b.prepaid -= applied;
    }
  }
  return b;
}
export function validDate(d: string) {
  return (
    /^\d{4}-\d\d-\d\d$/.test(d) &&
    d >= '1900-01-01' &&
    d <= new Date(Date.now() + 14 * 3600000).toISOString().slice(0, 10) &&
    Number.isFinite(Date.parse(d)) &&
    new Date(d).toISOString().slice(0, 10) === d
  );
}
export function readEntry(value: unknown): Entry | null {
  if (!value || typeof value !== 'object') return null;
  const { kind, name, date, total, amount, note } = value as Entry;
  if (
    (kind !== 'expense' && kind !== 'payment') ||
    typeof name !== 'string' ||
    !name.trim() ||
    name.length > 100 ||
    typeof date !== 'string' ||
    !validDate(date) ||
    typeof note !== 'string' ||
    note.length > 300 ||
    !Number.isSafeInteger(total) ||
    !Number.isSafeInteger(amount) ||
    amount < 1 ||
    amount > total ||
    total > 999999999 ||
    (kind === 'payment' && (amount !== total || !methods.includes(name)))
  )
    return null;
  return {
    kind,
    name: receiptDescription(name.trim()),
    amount,
    total,
    date,
    note: receiptDescription(note.trim()),
  };
}
export type Draft = {
  id: string;
  original?: string;
  revision: number;
  kind: Entry['kind'];
  name: string;
  method: string;
  date: string;
  total: string;
  share: string;
  split: 'half' | 'all' | 'other';
  note: string;
};
export function draftEntry(d: Draft): Entry | null {
  const total = tryParseDollars(d.total);
  if (!total || total < 0) return null;
  const pay = d.kind === 'payment';
  const amount =
    pay || d.split === 'all'
      ? total
      : d.split === 'half'
        ? Math.round(total / 2)
        : tryParseDollars(d.share);
  return readEntry({
    kind: d.kind,
    name: pay ? d.method : d.name,
    date: d.date,
    total,
    amount,
    note: d.note,
  });
}
export const statusLabel: Record<string, string> = {
  pending: 'Pending',
  changes: 'Changes requested',
  declined: 'Declined',
  withdrawn: 'Withdrawn',
  approved: 'Approved',
  linked: 'Matched',
};
export type PortalMode = 'approval' | 'email' | 'manual';
export const demoAccount = 'guest@example.test';
export type Command =
  | { action: 'read'; filter?: ActivityFilter; page?: number }
  | { action: 'reply'; id: string; revision: number; note: string }
  | { action: 'logout' | 'request' | 'requestStatus' | 'demoSignIn' | 'approvalStatus' }
  | { action: 'google'; credential: string }
  | { action: 'verify'; code: string }
  | { action: 'submit'; id: string; revision: number; entry: Entry }
  | { action: 'withdraw'; id: string; revision: number };
export type PortalResult = {
  tab?: Tab;
  error?: string;
  locked?: boolean;
  google?: { clientId: string; nonce: string };
  approval?: 'waiting' | 'closed';
  mode?: PortalMode;
  manual?: 'waiting' | 'issued' | 'closed';
};
export type PortalAction = (token: string, command: Command) => Promise<PortalResult>;
