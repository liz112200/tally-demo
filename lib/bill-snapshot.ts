import type { BillDesign, PaperSettings } from './bill-design';

// Only the recipient's products. The public viewer never reads a source receipt.
export type PurchaseDetails = {
  products: { description: string; price: number; participants: number; share: number }[];
  tax: number;
  tip: number;
  expanded?: boolean;
};

export type ShareSnapshotLine = {
  date: string;
  description: string;
  outstandingCents: number;
  category: string | null;
  purchase?: PurchaseDetails;
  pickedPayment?: number;
  carried?: { date: string; previous: number; cash: number; adjustment: number };
};

// Recipient-facing figures frozen when the owner creates a link.
export type PreviousBalance = {
  date: string;
  token?: string;
  side: 'owed' | 'owing';
  previous: number;
  partialSource?: boolean;
  payments: number;
  paymentDetails?: { date: string; amount: number }[];
  adjustments: number;
  omitted: number;
  included: number;
  assigned: { description: string; date: string; paid: number; remaining?: number }[];
};

// Signed from the recipient's perspective. Only details enabled at publication
// belong here. Private item and payment identifiers stay in the review state.
export type StatementRow = {
  label: string;
  amount: number;
  date?: string;
};
export type RunningStatement = {
  token?: string;
  rows: StatementRow[];
  allocations: StatementRow[];
  credit?: { owed: number; owing: number };
  owed: ShareSnapshotLine[];
  owing: ShareSnapshotLine[];
};

export type BillSnapshot = {
  statement?: RunningStatement;
  previousBalances?: PreviousBalance[];
  paper: BillDesign;
  paperSettings?: PaperSettings;
  personName: string;
  groupedByCategory: boolean;
  createdAt: Date;
  // What the person owes the owner.
  owedCents: number;
  owed: ShareSnapshotLine[];
  // What the owner owes the person.
  owingCents: number;
  owing: ShareSnapshotLine[];
  // owedCents - owingCents; positive means the person owes the owner.
  netCents: number;
};

// Figures belong to the snapshot. Links follow the current revocation state
// of the original bill, including when it is turned off after publication.
export async function availablePreviousBalances(
  groups: PreviousBalance[] | null,
  activeTokens: (tokens: string[]) => Promise<{ token: string }[]>,
) {
  if (!groups?.length) return groups ?? undefined;
  const tokens = [...new Set(groups.flatMap(group => group.token ? [group.token] : []))];
  if (!tokens.length) return groups;
  const active = new Set((await activeTokens(tokens)).map(row => row.token));
  return groups.map(group => group.token && !active.has(group.token) ? { ...group, token: undefined } : group);
}

export async function availableStatement(
  statement: RunningStatement | null,
  active: (token: string) => Promise<boolean>,
) {
  if (!statement?.token || await active(statement.token)) return statement ?? undefined;
  return { ...statement, token: undefined };
}
