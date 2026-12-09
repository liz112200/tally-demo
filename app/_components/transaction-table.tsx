'use client';

import { Fragment, useEffect, useMemo, useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import {
  type CellContext,
  type ColumnDef,
  type HeaderContext,
  type Row,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table';
import { ChevronDown, ChevronRight, Plus, ReceiptText, Split as SplitIcon, Upload, Zap } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { formatUSD, toCents } from '@/lib/money';
import type { TransactionRow } from '@/db/queries';
import type { ReceiptView, ReplacementCandidate } from '@/db/queries';
import {
  nextSort,
  readSort,
  sortPatch,
  sortRows,
  type SortSpec,
  type SortState,
} from '@/lib/table-state';
import {
  applyExpenseFilters,
  hiddenImportText,
  withHiddenImports,
  availableTabs,
  filterByTab,
  filterPatch,
  hasActiveFilters,
  readFilters,
  readTab,
  tabPatch,
  summarizeView,
  needsReview,
  type ExpenseTab,
} from '@/lib/expense-filters';
import { foldEmptyPeriods, groupByPeriod, type PeriodStatement } from '@/lib/statement-periods';
import { groupByMonth } from '@/lib/month-groups';
import { FoldedPeriodsRow, PeriodHeader, type PeriodNote } from '@/app/_components/period-header';
import type { ImportGroupMeta } from '@/lib/import-groups';
import { useTableState } from '@/app/_lib/use-table-state';
import { SortHeaderButton } from '@/app/_components/sort-controls';
import { showAllImports } from '@/app/_actions/import';
import { BulkActionBar } from '@/app/_components/bulk-action-bar';
import { NoteIndicator } from '@/app/_components/note-block';
import {
  AccountTabs,
  ExpenseFilterBar,
  SummaryStrip,
} from '@/app/_components/expense-filter-bar';
import { CategoryCell } from '@/app/_components/category-cell';
import { TransactionDetailPanel } from '@/app/_components/transaction-detail';
import {
  SplitCell,
  SplitDialog,
  type PersonOption,
  type SplitSummary,
} from '@/app/_components/split-editor';
import {
  AddTransactionDialog,
  ImportDialog,
} from '@/app/_components/expense-dialogs';
import { useAction } from './page-result';

type Category = { id: string; name: string };

const EXPENSES_SORT: SortSpec = {
  columns: ['date', 'descriptionRaw', 'category', 'source', 'split', 'amountCents'],
  defaultSort: 'date',
  defaultDir: 'desc',
  firstDir: { date: 'desc', amountCents: 'desc', split: 'desc' },
};

const HEADER_LABELS: Record<string, string> = {
  date: 'Date',
  descriptionRaw: 'Description',
  category: 'Category',
  source: 'Source',
  split: 'Split',
  amountCents: 'Amount',
};

// Per-column classes, threaded through TanStack's column meta.
type ColMeta = { th?: string; td?: string };

// Page-level data the cells need, threaded through the table's meta option
// rather than closed over in column defs. COLUMNS below is a module-level
// constant with stable cell component identities: rebuilding column defs on
// every data refresh would give each cell a new component type, making
// React remount the whole cell subtree — which silently closed any open
// dialog (split editor, receipt wizard) whenever a Server Action
// revalidated the page.
type TableMeta = {
  categories: Category[];
  persons: PersonOption[];
  splitsByTransaction: Record<string, SplitSummary>;
  defaultParticipantIds: string[];
  receiptsByTransaction: Record<string, ReceiptView>;
  sort: SortState;
  onSort: (columnId: string) => void;
  // Bulk selection (phase 7). Selection lives in React state on the page,
  // scoped to the current view: tab or filter changes clear it.
  selection: {
    has: (id: string) => boolean;
    toggleRow: (id: string) => void;
    allChecked: boolean;
    anyChecked: boolean;
    toggleAll: () => void;
  };
};

function tableMeta(
  ctx: CellContext<TransactionRow, unknown> | HeaderContext<TransactionRow, unknown>,
): TableMeta {
  return ctx.table.options.meta as TableMeta;
}

// Every column header sorts; the sort state lives in table meta so COLUMNS
// stays a module-level constant (see the note above TableMeta).
function SortableHeader(ctx: HeaderContext<TransactionRow, unknown>) {
  const meta = tableMeta(ctx);
  const id = ctx.column.id;
  return (
    <SortHeaderButton
      label={HEADER_LABELS[id] ?? id}
      active={meta.sort.sort === id}
      dir={meta.sort.dir}
      onToggle={() => meta.onSort(id)}
    />
  );
}

function CategoryColumnCell(ctx: CellContext<TransactionRow, unknown>) {
  const { row } = ctx;
  return (
    <CategoryCell
      transactionId={row.original.id}
      categoryId={row.original.categoryId}
      categorySource={row.original.categorySource}
      categories={tableMeta(ctx).categories}
    />
  );
}

function SplitColumnCell(ctx: CellContext<TransactionRow, unknown>) {
  const { row } = ctx;
  const meta = tableMeta(ctx);
  const receipt = meta.receiptsByTransaction[row.original.id] ?? null;
  return (
    <span className="inline-flex items-center gap-1">
      <SplitCell
        transactionId={row.original.id}
        description={row.original.descriptionRaw}
        date={row.original.date}
        amountCents={row.original.amountCents}
        isSplittable={row.original.isSplittable}
        persons={meta.persons}
        existing={meta.splitsByTransaction[row.original.id] ?? null}
        defaultParticipantIds={meta.defaultParticipantIds}
        receipt={receipt}
      />
      {row.original.note && <NoteIndicator />}
      {/* Presence indicator only — attach/view moved into the expanded
          row's receipt block (phase 6 consolidation). */}
      {receipt && (
        <ReceiptText
          className="size-3 text-primary/70"
          aria-label="Receipt attached"
        />
      )}
    </span>
  );
}

// The description, with what bank sync says about the row: pending (not yet
// final, not counted), or flagged for the owner's review.
function DescriptionColumnCell(ctx: CellContext<TransactionRow, unknown>) {
  const row = ctx.row.original;
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <span className="min-w-0 truncate">{row.descriptionRaw}<span className="ledger-row-date">{row.date}</span></span>
      {row.pending && (
        <span
          className="shrink-0 rounded border border-dashed px-1 py-px text-[10px] font-medium uppercase tracking-wide text-muted-foreground"
          title="Pending at the bank: not counted, and split or receipt wait until it posts"
        >
          pending
        </span>
      )}
      {needsReview(row) && (
        <span
          className="shrink-0 rounded border border-warning/40 bg-warning/10 px-1 py-px text-[10px] font-medium uppercase tracking-wide text-warning"
          title={
            row.bankAmountBeforeCents !== null
              ? 'The bank changed the amount of this split row'
              : 'The bank removed this row'
          }
        >
          review
        </span>
      )}
    </div>
  );
}

function SelectHeaderCell(ctx: HeaderContext<TransactionRow, unknown>) {
  const { selection } = tableMeta(ctx);
  return (
    <Checkbox
      aria-label="Select all in view"
      checked={selection.allChecked}
      indeterminate={selection.anyChecked && !selection.allChecked}
      onCheckedChange={() => selection.toggleAll()}
    />
  );
}

function SelectRowCell(ctx: CellContext<TransactionRow, unknown>) {
  const { selection } = tableMeta(ctx);
  const id = ctx.row.original.id;
  return (
    <Checkbox
      aria-label={`Select ${ctx.row.original.descriptionRaw}`}
      checked={selection.has(id)}
      onCheckedChange={() => selection.toggleRow(id)}
    />
  );
}

const COLUMNS: ColumnDef<TransactionRow>[] = [
  {
    id: 'select',
    header: SelectHeaderCell,
    cell: SelectRowCell,
    meta: { th: 'w-9', td: 'w-9' } satisfies ColMeta,
  },
  {
    accessorKey: 'date',
    header: SortableHeader,
    meta: {
      th: 'w-28',
      td: 'whitespace-nowrap font-mono text-xs text-muted-foreground',
    } satisfies ColMeta,
  },
  {
    accessorKey: 'descriptionRaw',
    header: SortableHeader,
    // No width in meta: under table-fixed this column takes whatever the
    // sized columns leave, and truncates to it.
    cell: DescriptionColumnCell,
  },
  {
    id: 'category',
    accessorFn: (row) => row.categoryName,
    header: SortableHeader,
    meta: { th: 'w-44', td: 'whitespace-nowrap' } satisfies ColMeta,
    cell: CategoryColumnCell,
  },
  {
    accessorKey: 'source',
    header: SortableHeader,
    meta: { th: 'w-24', td: 'whitespace-nowrap' } satisfies ColMeta,
    cell: ({ getValue }) => (
      <span className="rounded border px-1 py-px text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
        {getValue<string>()}
      </span>
    ),
  },
  {
    id: 'split',
    header: SortableHeader,
    meta: { th: 'w-24', td: 'whitespace-nowrap' } satisfies ColMeta,
    cell: SplitColumnCell,
  },
  {
    accessorKey: 'amountCents',
    header: SortableHeader,
    meta: {
      th: 'w-28 text-right',
      td: 'whitespace-nowrap text-right font-mono',
    } satisfies ColMeta,
    cell: ({ getValue }) => {
      const cents = getValue<number>();
      return (
        // Spending stays in plain ink; credits and refunds (negative) go
        // quietly green.
        <span className={cn(cents < 0 && 'text-positive')}>
          {formatUSD(toCents(cents))}
        </span>
      );
    },
  },
];

function EmptyState({ categories }: { categories: Category[] }) {
  return (
    <div className="flex flex-col items-center gap-5 rounded-xl border bg-card px-6 py-24 text-center">
      <div className="flex size-12 items-center justify-center rounded-full bg-muted">
        <ReceiptText className="size-5 text-muted-foreground" aria-hidden />
      </div>
      <div className="space-y-1">
        <p className="text-sm font-medium">No transactions yet</p>
        <p className="text-sm text-muted-foreground">
          Import a bank CSV or add your first expense by hand.
        </p>
      </div>
      <div className="flex items-center gap-2">
        <AddTransactionDialog
          categories={categories}
          trigger={
            <Button size="sm">
              <Plus data-icon="inline-start" />
              Add transaction
            </Button>
          }
        />
        <ImportDialog
          trigger={
            <Button variant="outline" size="sm">
              <Upload data-icon="inline-start" />
              Import CSV
            </Button>
          }
        />
      </div>
    </div>
  );
}

export function TransactionTable({
  data,
  categories,
  persons,
  splitsByTransaction,
  defaultParticipantIds,
  receiptsByTransaction,
  replacementCandidates,
  creditByPerson,
  imports,
  ledgers,
  account,
  conversions,
  pointOut = [],
  keptRaised = {},
  periodNotes = {},
}: {
  data: TransactionRow[];
  categories: Category[];
  persons: PersonOption[];
  splitsByTransaction: Record<string, SplitSummary>;
  defaultParticipantIds: string[];
  receiptsByTransaction: Record<string, ReceiptView>;
  replacementCandidates: Record<string, ReplacementCandidate[]>;
  creditByPerson: Record<string, number>;
  // Every live import; hidden ones keep their rows out of the view.
  imports: ImportGroupMeta[];
  // One tab each (STATEMENT-CYCLES.md, the period view), with what its
  // statement periods need.
  ledgers: { id: string; label: string; csvSource: string | null; kind: 'card' | 'checking'; purchaseDatedCsv: boolean; statements: PeriodStatement[] }[];
  // An account's own page (the accounts board, 2026-11-05): its rows only,
  // by statement period, with no tabs and no import strips; the page's
  // Imports section holds Hide, Show, Undo and Restore.
  account?: string;
  // Raised rows with a split: null when the conversion would accept it, else
  // why not (lib/conversion.ts).
  conversions: Record<string, string | null>;
  // What each point-out rule points out (lib/categorize matcher, server-side).
  pointOut?: { ruleId: string; pattern: string; categoryName: string; rowIds: string[] }[];
  // Raised rows kept raised by a review that still applies.
  keptRaised?: Record<string, { note: string; reviewedAt: string }>;
  // On an account's page, by statement closing date: what explains a
  // statement's difference, and its latest review (PeriodHeader).
  periodNotes?: Record<string, PeriodNote>;
}) {
  const { params, apply } = useTableState();
  const sort = readSort(params, EXPENSES_SORT);
  const filters = readFilters(params);
  const tab: ExpenseTab = account ? { kind: 'ledger', id: account } : readTab(params, ledgers);
  const tabs = useMemo(() => availableTabs(data, ledgers), [data, ledgers]);
  // Statement periods on an account's own page only; Expenses reads by month.
  const ledger = account ? (ledgers.find((l) => l.id === account) ?? null) : null;
  const tabLedger = tab.kind === 'ledger' ? (ledgers.find((l) => l.id === tab.id) ?? null) : null;
  const tabKey = tab.kind === 'ledger' ? tab.id : tab.kind;

  // Hidden imports are persisted on the imports row (server-side), so the URL
  // stays clean and the choice survives reloads and deployments. Hiding drops
  // a batch's header and rows from the view entirely; the strip below the
  // table unhides them. Mutations go through Server Actions + revalidatePath,
  // like every other write here (no URL state, no client optimism).
  const hidden = useMemo(
    () => new Set(imports.filter((imp) => imp.hidden).map((imp) => imp.id)),
    [imports],
  );
  // Hiding moves the group, which is its own confirmation; a failure still
  // shows, on the page result line.
  const { run } = useAction();

  // Local calendar date for the relative ranges; computed once per mount.
  const [today] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  });

  // Filtering and sorting happen here, outside TanStack, so the URL stays
  // the single source of truth and column defs never need rebuilding.
  const { visible, hiddenMatch } = useMemo(() => {
    const matched = applyExpenseFilters(filterByTab(data, tab), filters, {
      today,
      hasSplit: (id) => id in splitsByTransaction,
      hasReceipt: (id) => id in receiptsByTransaction,
      // Offered Move and not kept raised: what the band's line counts.
      convertible: (id) => conversions[id] === null && !(id in keptRaised),
      pointedOut: (id) => pointOut.find((p) => p.ruleId === filters.pointOut)?.rowIds.includes(id) ?? false,
    });
    // Rows of a hidden import drop out of the view (and thus the summary and
    // selection), not just its group header; under a question the band asks,
    // they stay (withHiddenImports).
    const { rows: filtered, hidden: hiddenMatch } = withHiddenImports(matched, filters, (id) => hidden.has(id));
    const accessors: Record<string, (row: TransactionRow) => unknown> = {
      date: (row) => row.date,
      descriptionRaw: (row) => row.descriptionRaw,
      category: (row) => row.categoryName,
      source: (row) => row.source,
      split: (row) => splitsByTransaction[row.id]?.shares.length ?? 0,
      amountCents: (row) => row.amountCents,
    };
    return { visible: sortRows(filtered, accessors[sort.sort] ?? accessors.date, sort.dir), hiddenMatch };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    data,
    splitsByTransaction,
    receiptsByTransaction,
    sort.sort,
    sort.dir,
    today,
    params,
    hidden,
    ledgers,
  ]);

  const summary = useMemo(() => summarizeView(visible), [visible]);

  // Paid alongside (PAID-ALONGSIDE.md): each row's charge, and each charge's
  // purchases, from every live row (not just the filtered view).
  const alongsideLinks = useMemo(() => {
    const byId = new Map(data.map((r) => [r.id, { id: r.id, descriptionRaw: r.descriptionRaw, amountCents: r.amountCents }]));
    const byAnchor = new Map<string, { id: string; descriptionRaw: string; amountCents: number }[]>();
    for (const r of data) {
      if (!r.alongsideOfId) continue;
      byAnchor.set(r.alongsideOfId, [...(byAnchor.get(r.alongsideOfId) ?? []), byId.get(r.id)!]);
    }
    return { byId, byAnchor };
  }, [data]);

  // By calendar month while sorted by date; any other sort is one list, since
  // months would scatter. An account's page groups by statement period.
  const months = useMemo(
    () => (account || sort.sort !== 'date' ? null : groupByMonth(visible, today)),
    [account, sort.sort, visible, today],
  );
  const periods = useMemo(
    () =>
      ledger
        ? foldEmptyPeriods(
            groupByPeriod({
              all: filterByTab(data, tab),
              visible,
              statements: ledger.statements,
              purchaseDatedCsv: ledger.purchaseDatedCsv,
              inHiddenImport: (r) => r.importId !== null && hidden.has(r.importId),
            }),
          )
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, visible, ledger, tabKey, hidden],
  );

  // Groups open or closed. All opens with every group closed, an account's
  // tab with only its current period open, and with a filter or search
  // active every group opens, so a match is never hidden behind a header.
  // A click overrides the default until the tab changes.
  const filtering = hasActiveFilters(filters);
  const [toggled, setToggled] = useState<{ tab: string; keys: Map<string, boolean> }>(() => ({ tab: tabKey, keys: new Map() }));
  const overrides = toggled.tab === tabKey ? toggled.keys : new Map<string, boolean>();
  // An account's page opens its current period; Expenses its latest month.
  const collapsedByDefault = (key: string) => !filtering && (account ? key !== 'current' : key !== months?.[0]?.key);
  const isCollapsed = (key: string) => overrides.get(key) ?? collapsedByDefault(key);
  const toggleGroup = (key: string) =>
    setToggled(() => {
      const keys = new Map(overrides);
      keys.set(key, !isCollapsed(key));
      return { tab: tabKey, keys };
    });

  // Bulk selection (fork 1): React state, not the URL. Tab or filter
  // changes clear it because the visible set changes; sorting and
  // scrolling do not. selectedIds is derived against the visible rows so
  // a server refresh (e.g. after a bulk delete) can never leave stale ids
  // acting on rows that are no longer in view.
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const viewKey = JSON.stringify([tabKey, filters]);
  useEffect(() => {
    setSelected(new Set());
  }, [viewKey]);
  const selectedIds = useMemo(
    () => visible.filter((row) => selected.has(row.id)).map((row) => row.id),
    [visible, selected],
  );
  const clearSelection = () => setSelected(new Set());
  const toggleRow = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  // "Select all in view" toggles exactly the filtered/tabbed rows.
  const toggleAll = () =>
    setSelected(
      selectedIds.length === visible.length
        ? new Set()
        : new Set(visible.map((row) => row.id)),
    );

  // One row expands at a time; clicking it again (or another row) collapses.
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Deep link (?tx=<id>, e.g. from a share on /people): expand the row and
  // bring it into view. Manual toggles clear the param so a later reload
  // reflects what is actually open.
  const txParam = params.get('tx');
  const [allColumns, setAllColumns] = useState(false);
  const directSplit = params.get('split') === 'item' && txParam && receiptsByTransaction[txParam]
    ? data.find((row) => row.id === txParam && row.isSplittable) : undefined;
  useEffect(() => {
    if (!txParam) return;
    setExpandedId(txParam);
    requestAnimationFrame(() => {
      document
        .getElementById(`tx-${txParam}`)
        ?.scrollIntoView({ block: 'center' });
    });
  }, [txParam]);

  const toggleExpanded = (id: string) => {
    setExpandedId((current) => (current === id ? null : id));
    if (txParam) apply({ tx: null });
  };

  const table = useReactTable({
    data: visible,
    columns: COLUMNS,
    getCoreRowModel: getCoreRowModel(),
    getRowId: (row) => row.id,
    meta: {
      categories,
      persons,
      splitsByTransaction,
      defaultParticipantIds,
      receiptsByTransaction,
      sort,
      onSort: (columnId) =>
        apply(sortPatch(nextSort(sort, columnId, EXPENSES_SORT), EXPENSES_SORT)),
      selection: {
        has: (id) => selected.has(id),
        toggleRow,
        allChecked: visible.length > 0 && selectedIds.length === visible.length,
        anyChecked: selectedIds.length > 0,
        toggleAll,
      },
    } satisfies TableMeta,
  });

  // Grouped rendering pulls rows out of flat order, so look them up by id.
  const rowById = new Map(table.getRowModel().rows.map((row) => [row.id, row]));

  const renderRow = (row: Row<TransactionRow>) => {
    const expanded = expandedId === row.id;
    const toggle = () => toggleExpanded(row.original.id);
    return (
      <Fragment key={row.id}>
        <tr
          id={`tx-${row.original.id}`}
          tabIndex={0}
          aria-expanded={expanded}
          onClick={(e) => {
            // The row is the expansion affordance, but embedded
            // controls (category select, split badge) and text
            // selection must keep their own behavior.
            const target = e.target as HTMLElement;
            // [role="checkbox"] covers the Base UI Checkbox, which renders
            // a span, not a button.
            if (
              target.closest(
                'button, a, input, select, textarea, label, [role="checkbox"]',
              )
            ) {
              return;
            }
            if (window.getSelection()?.toString()) return;
            toggle();
          }}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return;
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              toggle();
            }
          }}
          className={cn(
            'group/row cursor-pointer border-b transition-colors last:border-0 hover:bg-muted/40',
            expanded && 'border-0 bg-muted/40',
            // Non-splittable rows (refunds/credits, Rent, Income) read
            // as ledger context, not splittable spending.
            !row.original.isSplittable && 'opacity-55 hover:opacity-100',
          )}
        >
          {row.getVisibleCells().map((cell) => (
            <td
              key={cell.id}
              data-column={cell.column.id}
              className={cn(
                'px-3 py-1.5 align-middle',
                (cell.column.columnDef.meta as ColMeta | undefined)?.td,
              )}
            >
              {flexRender(cell.column.columnDef.cell, cell.getContext())}
            </td>
          ))}
        </tr>
        {expanded && (
          <tr className="border-b last:border-0">
            <td colSpan={COLUMNS.length} className="p-0">
              <TransactionDetailPanel
                row={row.original}
                split={splitsByTransaction[row.original.id] ?? null}
                receipt={receiptsByTransaction[row.original.id] ?? null}
                persons={persons}
                defaultParticipantIds={defaultParticipantIds}
                replacementCandidates={replacementCandidates[row.original.id] ?? []}
                creditByPerson={creditByPerson}
                alongsideOf={alongsideLinks.byId.get(row.original.alongsideOfId ?? '') ?? null}
                alongside={alongsideLinks.byAnchor.get(row.original.id) ?? []}
                conversion={conversions[row.original.id]}
                kept={keptRaised[row.original.id] ?? null}
              />
            </td>
          </tr>
        )}
      </Fragment>
    );
  };

  if (data.length === 0) {
    return <EmptyState categories={categories} />;
  }

  return (
    <div className="space-y-2">
      {directSplit && <SplitDialog key={directSplit.id} openReceipt transactionId={directSplit.id}
        description={directSplit.descriptionRaw} date={directSplit.date} amountCents={directSplit.amountCents}
        persons={persons} defaultParticipantIds={defaultParticipantIds} existing={splitsByTransaction[directSplit.id] ?? null}
        receipt={receiptsByTransaction[directSplit.id]} onClosed={() => {
          apply({ split: null });
          requestAnimationFrame(() => document.getElementById('tx-' + directSplit.id)?.focus({ preventScroll: true }));
        }} />}
      {!account && (
        <AccountTabs
          tabs={tabs}
          active={tab}
          labels={Object.fromEntries(ledgers.map((l) => [l.id, l.label]))}
          onChange={(next) => apply(tabPatch(next))}
        />
      )}
      {filters.pointOut !== null && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs text-muted-foreground">
          <span>
            {(() => {
              const rule = pointOut.find((p) => p.ruleId === filters.pointOut);
              return rule
                ? `Rows your "${rule.pattern}" rule points out for ${rule.categoryName}: they have no category. Select them and set one, or another category where it is something else.`
                : 'That rule no longer points anything out.';
            })()}
          </span>
          <button type="button" onClick={() => apply({ point: null })} className="min-h-8 text-blue-700 underline-offset-2 hover:underline dark:text-blue-400">
            Show all rows
          </button>
        </p>
      )}
      {!account && tabLedger && (
        <p className="px-1 text-xs">
          <a href={`/accounts/${tabLedger.id}`} className="text-blue-700 hover:underline dark:text-blue-400">
            {tabLedger.label}&apos;s statement periods, statements and uploads →
          </a>
        </p>
      )}
      {/* Rows held in a hidden import that match the view, said above the
          table: a hidden row is never silently absent. */}
      {!account && hiddenMatch.rows > 0 && hiddenMatch.shown && <p className="px-1 text-xs text-muted-foreground">{hiddenImportText(hiddenMatch, visible.length)}</p>}
      {!account && hiddenMatch.rows > 0 && !hiddenMatch.shown && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs text-muted-foreground">
          <span>{hiddenImportText(hiddenMatch, visible.length)}</span>
          <button type="button" onClick={() => run(showAllImports)} className="min-h-8 text-blue-700 underline-offset-2 hover:underline dark:text-blue-400">
            Show them
          </button>
        </p>
      )}
      <ExpenseFilterBar
        filters={filters}
        categories={categories}
        onChange={(next) => apply(filterPatch(next))}
      />
      <SummaryStrip
        scope={account ? (filtering ? 'Filtered account totals' : hiddenMatch.rows ? 'Visible account totals · all time' : 'Account totals · all time') : undefined}
        summary={summary}
        reviewActive={filters.review === 'flagged'}
        onToggleReview={() =>
          apply(filterPatch({ ...filters, review: filters.review === 'flagged' ? 'all' : 'flagged' }))
        }
      />
      <button className="ledger-columns" type="button" aria-pressed={allColumns}
        onClick={() => setAllColumns(!allColumns)}>{allColumns ? 'Show compact view' : 'Show all columns'}</button>
      <div className="ledger-table rounded-xl border bg-card" data-full={allColumns || undefined}>
        {/* table-fixed so the sized columns keep their widths and the
            description column absorbs only the remaining space (truncating
            instead of pushing the amount column past the card's right edge). */}
        <table className="w-full table-fixed text-[13px]">
          <thead>
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => (
                  <th
                    key={header.id}
                    data-column={header.column.id}
                    aria-sort={
                      sort.sort === header.column.id
                        ? sort.dir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : undefined
                    }
                    className={cn(
                      // Sticky under the h-12 site header; bg-card keeps rows
                      // from showing through while scrolled.
                      'sticky top-12 z-10 border-b bg-card px-3 py-2 text-left text-[11px] font-medium uppercase tracking-wider text-muted-foreground first:rounded-tl-xl last:rounded-tr-xl',
                      (header.column.columnDef.meta as ColMeta | undefined)?.th,
                    )}
                  >
                    {header.isPlaceholder
                      ? null
                      : flexRender(
                          header.column.columnDef.header,
                          header.getContext(),
                        )}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody>
            {visible.length === 0 && periods === null && (
              <tr>
                <td
                  colSpan={COLUMNS.length}
                  className="px-3 py-12 text-center text-sm text-muted-foreground"
                >
                  {hasActiveFilters(filters)
                    ? 'No rows match the current filters.'
                    : 'No rows in this view.'}
                </td>
              </tr>
            )}
            {periods
              ? periods.map((period) =>
                  period.kind === 'folded' ? (
                    <FoldedPeriodsRow key={period.key} folded={period} colSpan={COLUMNS.length} today={today} />
                  ) : (
                  <Fragment key={period.key}>
                    <PeriodHeader
                      group={period}
                      collapsed={isCollapsed(period.key)}
                      onToggle={() => toggleGroup(period.key)}
                      colSpan={COLUMNS.length}
                      kind={ledger!.kind}
                      statements={ledger!.statements}
                      today={today}
                      ledgerId={ledger!.id}
                      note={period.statement ? periodNotes[period.statement.closingDate] : undefined}
                    />
                    {!isCollapsed(period.key) && period.rows.length === 0 && (
                      <tr className="border-b last:border-0">
                        <td colSpan={COLUMNS.length} className="px-8 py-3 text-xs text-muted-foreground">
                          {period.count > 0 ? 'No rows in this period are shown.' : 'No rows in this period yet.'}
                        </td>
                      </tr>
                    )}
                    {!isCollapsed(period.key) &&
                      period.rows.map((dataRow) => {
                        const row = rowById.get(dataRow.id);
                        return row ? renderRow(row) : null;
                      })}
                  </Fragment>
                  ),
                )
              : months === null
                ? table.getRowModel().rows.map(renderRow)
                : months.map((month) => (
                    <Fragment key={month.key}>
                      <tr className="border-b bg-muted/25">
                        <td colSpan={COLUMNS.length} className="px-2 py-1">
                          <button
                            type="button"
                            onClick={() => toggleGroup(month.key)}
                            aria-expanded={!isCollapsed(month.key)}
                            className="flex min-h-8 w-full items-center gap-1.5 rounded px-1 text-left hover:bg-muted/70"
                          >
                            {isCollapsed(month.key) ? (
                              <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
                            ) : (
                              <ChevronDown className="size-4 text-muted-foreground" aria-hidden />
                            )}
                            <span className="text-[13px] font-semibold">{month.label}</span>
                            <span className="text-xs text-muted-foreground">
                              · {month.rows.length} {month.rows.length === 1 ? 'row' : 'rows'}
                            </span>
                          </button>
                        </td>
                      </tr>
                      {!isCollapsed(month.key) &&
                        month.rows.map((dataRow) => {
                          const row = rowById.get(dataRow.id);
                          return row ? renderRow(row) : null;
                        })}
                    </Fragment>
                  ))}
          </tbody>
        </table>
      </div>
      {selectedIds.length > 0 && (
        <BulkActionBar
          selectedIds={selectedIds}
          categories={categories}
          onClear={clearSelection}
        />
      )}
      <details className="px-1 text-xs text-muted-foreground">
        <summary className="w-fit cursor-pointer py-1">Table key</summary>
        <ul className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
          <li className="flex items-center gap-1"><Zap className="size-3" aria-hidden />Set by rule</li>
          <li className="flex items-center gap-1"><span className="size-2 rounded-full bg-muted-foreground" aria-hidden />Set manually</li>
          <li className="flex items-center gap-1"><SplitIcon className="size-3" aria-hidden />Split · number of people</li>
          <li className="flex items-center gap-1"><ReceiptText className="size-3" aria-hidden />Receipt attached</li>
          <li>Dimmed rows can’t be split.</li>
        </ul>
      </details>
    </div>
  );
}
