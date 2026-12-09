'use client';

import { useState } from 'react';
import { formatUSD, toCents } from '@/lib/money';
import type { StatementSpend } from '@/lib/statement-spending';
import { categoryColorVar } from './category-tag';

const money = (amount: number) => formatUSD(toCents(amount));
const dates = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const date = (iso: string) => new Date(iso + 'T00:00:00Z');
const pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

export function StatementSpending({ periods }: { periods: StatementSpend[] }) {
  const [closing, setClosing] = useState<string | null>(null);
  const period = periods.find(p => p.closingDate === closing) ?? periods[0];
  return (
    <section aria-labelledby="statement-spend-heading" className="space-y-4 rounded-xl border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="statement-spend-heading" className="text-base font-semibold">Statement spending by category</h2>
        {period && <label className="flex max-w-full flex-wrap items-center gap-2 text-xs text-muted-foreground">
          Statement
          <select className="min-h-9 max-w-full rounded-md border bg-background px-2 text-sm text-foreground"
            value={period.closingDate} onChange={e => setClosing(e.target.value)}>
            {periods.map(p => <option key={p.closingDate} value={p.closingDate}>
              {p.from ? dates.formatRange(date(p.from), date(p.closingDate)) : 'Closing ' + dates.format(date(p.closingDate))}
            </option>)}
          </select>
        </label>}
      </div>
      {!period || !period.from || !period.count ? (
        <p className="text-sm text-muted-foreground">
          {!period ? 'Record a statement to see its spending by category.'
            : !period.from ? 'Add the start date to this statement to see which transactions belong to it.'
            : !period.rowCount ? 'No transactions are recorded for this statement.'
            : 'No posted spending to chart for this statement. Payments, credits, transfers and unverified transactions are excluded.'}
        </p>
      ) : (
        <div className="grid gap-5 border-t pt-4 sm:grid-cols-[minmax(10rem,1fr)_2fr] sm:gap-8">
          <div>
            <p className="text-xs font-medium text-muted-foreground">Total spending</p>
            <p className="mt-1 text-3xl font-semibold tracking-tight tabular-nums">{money(period.total)}</p>
            <p className="mt-1 text-sm text-muted-foreground">{period.count} posted {period.count === 1 ? 'charge' : 'charges'}</p>
            <p className="mt-3 max-w-xs text-xs text-muted-foreground">
              Includes the full amount of each spending charge before splits. Payments, credits, transfers and unverified transactions are excluded.
            </p>
          </div>
          <ol aria-label="Categories ranked by spending" className="space-y-3">
            {period.categories.map((c, i) => {
              const share = c.amount / period.total;
              return <li key={JSON.stringify(c.name)} className="grid grid-cols-[1.5rem_1fr_auto] items-baseline gap-x-2 gap-y-1 text-sm">
                <span aria-hidden className="text-xs tabular-nums text-muted-foreground">{i + 1}.</span>
                <span className="min-w-0 break-words font-medium">{c.name ?? 'Uncategorized'} <small className="ml-1 inline-block font-normal text-muted-foreground">{c.count} {c.count === 1 ? 'charge' : 'charges'}</small></span>
                <span className="whitespace-nowrap text-right tabular-nums">{money(c.amount)} <span className="ml-1 text-xs text-muted-foreground">{share < 0.0005 ? '<0.1%' : pct.format(share)}</span></span>
                <span aria-hidden className="col-span-2 col-start-2 h-1.5 overflow-hidden rounded-full bg-muted">
                  <span className="block h-full rounded-full" style={{ width: share * 100 + '%', backgroundColor: c.name ? categoryColorVar(c.name) : 'var(--muted-foreground)' }} />
                </span>
              </li>;
            })}
          </ol>
        </div>
      )}
    </section>
  );
}
