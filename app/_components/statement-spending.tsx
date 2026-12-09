'use client';

import { createContext, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ArrowLeft, ChartPie, ChevronRight, X } from 'lucide-react';
import { formatUSD, toCents } from '@/lib/money';
import type { CategorySpend, StatementSpend } from '@/lib/statement-spending';

const money = (amount: number) => formatUSD(toCents(amount));
const dates = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const date = (iso: string) => new Date(iso + 'T00:00:00Z');
const percent = (share: number) => share < 0.0005 ? '<0.1%' : new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 }).format(share);
const nameOf = (c: CategorySpend) => c.name ?? 'Uncategorized';
const charges = (n: number) => n + (n === 1 ? ' charge' : ' charges');
const SpendingContext = createContext<{ periods: Map<string, StatementSpend>; active: string | null; open: (key: string, trigger: HTMLButtonElement) => void } | null>(null);

export function ViewSpending({ period }: { period: string }) {
  const context = useContext(SpendingContext);
  if (!context?.periods.has(period)) return null;
  return <button type="button" className="view-spending" data-spend-period={period} aria-label={`View spending for ${period === 'current' ? 'this cycle' : 'statement ending ' + period}`}
    aria-expanded={context.active === period} aria-controls={context.active === period ? 'statement-spending' : undefined}
    onClick={e => context.open(period, e.currentTarget)}><ChartPie size={14} aria-hidden />View spending</button>;
}

export function StatementSpending({ periods, accountName, children }: { periods: StatementSpend[]; accountName: string; children: ReactNode }) {
  const byKey = useMemo(() => new Map(periods.map(p => [p.key, p])), [periods]);
  const colors = useMemo(() => {
    const names = [...new Set(periods.flatMap(p => p.categories.flatMap(c => c.name === null ? [] : [c.name])))].sort();
    // Separate adjacent hues and keep a category's color across statements of this account.
    return new Map(names.map((name, i) => [name, `oklch(var(--spend-lightness) 0.14 ${(35 + i * 137.508) % 360})`]));
  }, [periods]);
  const [key, setKey] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const period = key ? byKey.get(key) : undefined;
  // Previously shared chart links still open the latest recorded statement.
  useEffect(() => {
    const openLinked = () => {
      if (window.location.hash !== '#statement-spend-heading') return;
      const latest = periods.find(p => p.closingDate !== null);
      if (latest) {
        trigger.current = document.querySelector<HTMLButtonElement>(`#periods button[data-spend-period="${latest.key}"]`);
        setKey(latest.key);
      }
    };
    openLinked();
    window.addEventListener('hashchange', openLinked);
    return () => window.removeEventListener('hashchange', openLinked);
  }, [periods]);
  function close() {
    setKey(null);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  return <SpendingContext.Provider value={{ periods: byKey, active: period?.key ?? null, open: (k, el) => { trigger.current = el; setKey(k); } }}>
    <div className="spend-workspace" data-open={period ? '' : undefined}>
      {children}
      {period && <SpendingPanel key={period.key} period={period} accountName={accountName} colors={colors} close={close} />}
    </div>
  </SpendingContext.Provider>;
}

// Annular sectors keep the actual angles even for tiny categories. The ranked
// buttons provide a full-size keyboard and touch target for every slice.
function sector(start: number, end: number) {
  const point = (angle: number, radius: number) => [100 + radius * Math.sin(angle * 2 * Math.PI), 100 - radius * Math.cos(angle * 2 * Math.PI)].join(' ');
  const large = end - start > .5 ? 1 : 0;
  return `M ${point(start, 91)} A 91 91 0 ${large} 1 ${point(end, 91)} L ${point(end, 68)} A 68 68 0 ${large} 0 ${point(start, 68)} Z`;
}

function SpendingPanel({ period: p, accountName, colors, close }: { period: StatementSpend; accountName: string; colors: Map<string, string>; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const categoryButtons = useRef(new Map<string | null, HTMLButtonElement>());
  const [selected, setSelected] = useState<CategorySpend['name'] | undefined>();
  const category = p.categories.find(c => c.name === selected);
  const color = (c: CategorySpend) => (c.name !== null && colors.get(c.name)) || 'var(--muted-foreground)';
  const range = p.closingDate ? p.from ? dates.formatRange(date(p.from), date(p.closingDate)) : 'Closing ' + dates.format(date(p.closingDate)) : 'Since ' + dates.format(date(p.from!));
  useEffect(() => {
    const el = dialog.current!;
    const desktop = matchMedia('(min-width: 70rem)');
    const show = () => { if (el.open) el.close(); if (desktop.matches) el.show(); else el.showModal(); };
    show();
    desktop.addEventListener('change', show);
    return () => { desktop.removeEventListener('change', show); el.close(); };
  }, []);
  function choose(c: CategorySpend) {
    setSelected(c.name);
    requestAnimationFrame(() => { body.current?.scrollTo(0, 0); back.current?.focus({ preventScroll: true }); });
  }
  function goBack() {
    setSelected(undefined);
    requestAnimationFrame(() => categoryButtons.current.get(selected ?? null)?.focus());
  }
  let cumulative = 0;
  return <dialog id="statement-spending" className="spend-sheet" ref={dialog} aria-labelledby="spend-title"
    onCancel={e => { e.preventDefault(); close(); }}
    onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}>
    <header className="spend-head">
      <div><p className="spend-kicker"><ChartPie size={15} aria-hidden />{accountName} · {p.closingDate ? 'Statement' : 'Open activity'}</p>
        <h2 id="spend-title">Spending breakdown</h2><p className="spend-range">{range}</p></div>
      <button type="button" aria-label="Close spending breakdown" className="spend-close" onClick={close}><X size={18} /></button>
    </header>
    <div ref={body} className="spend-body">
      {!p.from || !p.count ? <p className="spend-empty">{!p.from ? 'Add the statement start date to see its spending.' : !p.rowCount ? 'No transactions are recorded for this period.' : 'No posted spending in this period.'}</p> :
        category ? <>
          <button type="button" ref={back} className="spend-back" onClick={goBack}><ArrowLeft size={15} /> All categories</button>
          <section className="spend-detail" style={{ '--slice': color(category) } as CSSProperties}>
            <p className="spend-kicker">Category detail</p><h3>{nameOf(category)}</h3>
            <strong>{money(category.amount)}</strong><p>{percent(category.amount / p.total)} of spending · {charges(category.items.length)}</p>
          </section>
          <div className="spend-list-head"><h3>Charges</h3><span>Largest first ↓</span></div>
          <ol aria-label="Charges, largest first" className="spend-charges">
            {category.items.map((item, i) => <li key={item.id}><span className="spend-rank">{i + 1}</span>
              <div><span>{item.description}</span><time dateTime={item.date}>{dates.format(date(item.date))}</time></div>
              <b>{money(item.amount)}</b></li>)}
          </ol>
        </> : <>
          <div className="spend-wheel">
            <svg viewBox="0 0 200 200" aria-label="Spending by category" role="group">
              <circle cx="100" cy="100" r="96" fill="none" stroke="var(--border)" strokeDasharray="1 5" />
              {p.categories.map(c => {
                const start = cumulative / p.total; cumulative += c.amount;
                const label = `${nameOf(c)}, ${percent(c.amount / p.total)}`;
                const props = { role: 'button', tabIndex: -1, 'aria-label': label, onClick: () => choose(c),
                  onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(c); } } };
                return p.categories.length === 1 ? <circle key="only" {...props} cx="100" cy="100" r="79.5" fill="none" stroke={color(c)} strokeWidth="23"><title>{label}</title></circle> :
                  <path key={JSON.stringify(c.name)} {...props} d={sector(start, cumulative / p.total)} fill={color(c)}><title>{label}</title></path>;
              })}
            </svg>
            <div className="spend-center"><span>Period spending</span><strong>{money(p.total)}</strong><small>{charges(p.count)}</small></div>
          </div>
          <div className="spend-list-head"><h3>Categories</h3><span>Largest first ↓</span></div>
          <p className="spend-hint">Select a slice or category to see its charges.</p>
          <ol className="spend-legend" aria-label="Categories ranked by spending">{p.categories.map((c, i) =>
            <li key={JSON.stringify(c.name)}><button type="button" ref={el => { if (el) categoryButtons.current.set(c.name, el); else categoryButtons.current.delete(c.name); }} onClick={() => choose(c)}>
              <span className="spend-rank" style={{ '--slice': color(c) } as CSSProperties}>{i + 1}</span>
              <span className="spend-name">{nameOf(c)}<small>{charges(c.items.length)}</small></span>
              <span className="spend-value">{money(c.amount)}<small>{percent(c.amount / p.total)}</small></span><ChevronRight size={15} aria-hidden />
            </button></li>)}</ol>
        </>}
      <details className="spend-method"><summary>What counts as spending?</summary>
        <p>Full posted charges before splits, including rows hidden by table filters or hidden imports. Payments, credits, transfers, pending or unverified rows, and cash paid alongside a charge are excluded.</p>
      </details>
    </div>
  </dialog>;
}
