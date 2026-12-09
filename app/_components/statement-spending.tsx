'use client';

import { createContext, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ArrowLeft, ChartPie, ChevronRight, X } from 'lucide-react';
import { formatUSD, toCents } from '@/lib/money';
import { chargeOrder, holderSpending, type HolderSetup, type CategorySpend, type StatementSpend } from '@/lib/statement-spending';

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

export function StatementSpending({ periods, accountName, holderSetup, children }: { holderSetup: HolderSetup | null; periods: StatementSpend[]; accountName: string; children: ReactNode }) {
  const [holder, setHolder] = useState('all');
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
      {period && <SpendingPanel key={period.key} period={period} accountName={accountName} colors={colors} close={close} setup={holderSetup} holder={holder} onHolder={setHolder} />}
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

function SpendingPanel({ period, accountName, colors, close, setup, holder, onHolder }: {
  setup: HolderSetup | null; holder: string; onHolder: (id: string) => void; period: StatementSpend; accountName: string; colors: Map<string, string>; close: () => void }) {
  const people = setup?.people.filter(p => setup.cards.some(c => c.personId === p.id)) ?? [];
  const labels = new Map(setup?.cards.map(c => [c.ending, people.find(person => person.id === c.personId)?.name ?? 'Unassigned']));
  const scope = setup && (holder === 'unassigned' || people.some(p => p.id === holder)) ? holder : 'all';
  const p = useMemo(() => holderSpending(period, setup?.cards ?? [], scope), [period, setup, scope]);
  const [showAllCharges, setShowAllCharges] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const categoryButtons = useRef(new Map<string | null, HTMLButtonElement>());
  const [selected, setSelected] = useState<CategorySpend['name'] | undefined>();
  const category = p.categories.find(c => c.name === selected);
  const allButton = useRef<HTMLButtonElement>(null);
  const shownItems = useMemo(() => showAllCharges ? p.categories.flatMap(c => c.items).sort(chargeOrder) : category?.items, [p, showAllCharges, category]);
  const color = (c: CategorySpend) => (c.name !== null && colors.get(c.name)) || 'var(--muted-foreground)';
  const range = p.closingDate ? p.from ? dates.formatRange(date(p.from), date(p.closingDate)) : 'Closing ' + dates.format(date(p.closingDate)) : p.from ? 'Since ' + dates.format(date(p.from)) : 'All recorded activity';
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
    setShowAllCharges(false);
    requestAnimationFrame(() => (showAllCharges ? allButton.current : categoryButtons.current.get(selected ?? null))?.focus());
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
    {setup && <div className="border-b bg-muted/40 px-5 py-2 text-sm">
      <label className="flex items-center justify-between gap-2">Cardholder
        <select className="min-h-9 min-w-0 max-w-[72%] rounded-md border bg-background px-2" value={scope}
          onChange={e => { onHolder(e.target.value); body.current?.scrollTo(0, 0); }}>
          <option value="all">{p.closingDate ? 'Full statement' : 'All activity'}</option>
          {people.map(person => <option key={person.id} value={person.id}>{person.isOwner ? 'My spending' : person.name}{person.archived && ' (archived)'}</option>)}
          <option value="unassigned">Unassigned</option>
        </select>
      </label>
      <p className="mt-1 text-xs text-muted-foreground">{people.length
        ? 'Based on the card used, before expense splits.'
        : 'Choose a person for each ending under Cardholders on this account.'}</p>
    </div>}
    <div ref={body} className="spend-body">
      {selected !== undefined && !category ? <>
        <button type="button" className="spend-back" onClick={goBack}><ArrowLeft size={15} /> All categories</button>
        <p className="spend-empty">No {selected ?? 'Uncategorized'} charges for this selection.</p>
      </> : (p.closingDate && !p.from) || !p.count ? <p className="spend-empty">{p.closingDate && !p.from ? 'Add the statement start date to see its spending.' : !p.rowCount ? 'No transactions are recorded for this period.' : scope !== 'all' ? 'No posted spending for this cardholder selection in this period.' : 'No posted spending in this period.'}</p> :
        shownItems ? <>
          <button type="button" ref={back} className="spend-back" onClick={goBack}><ArrowLeft size={15} /> All categories</button>
          {category && <section className="spend-detail" style={{ '--slice': color(category) } as CSSProperties}>
            <p className="spend-kicker">Category detail</p><h3>{nameOf(category)}</h3>
            <strong>{money(category.amount)}</strong><p>{percent(category.amount / p.total)} of spending · {charges(category.items.length)}</p>
          </section>}
          {showAllCharges && <div className="spend-detail"><h3>All charges</h3><strong>{money(p.total)}</strong><p>{charges(p.count)}</p></div>}
          <div className="spend-list-head"><h3>Charges</h3><span>Largest first ↓</span></div>
          <ol aria-label="Charges, largest first" className="spend-charges">
            {shownItems.map((item, i) => <li key={item.id}><span className="spend-rank">{i + 1}</span>
              <div><span>{item.description}</span><time dateTime={item.date}>{dates.format(date(item.date))}{setup && (item.ending ? ` · ••${item.ending} · ${labels.get(item.ending) ?? 'Unassigned'}` : ' · Unassigned (no ending)')}</time></div>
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
            <div className="spend-center"><span>{scope === 'all' ? 'Period spending' : scope === 'unassigned' ? 'Unassigned' : 'Card spending'}</span><strong>{money(p.total)}</strong><small>{charges(p.count)}</small></div>
          </div>
          {setup && <button type="button" ref={allButton} className="view-spending mb-3" onClick={() => {
            setShowAllCharges(true);
            requestAnimationFrame(() => { body.current?.scrollTo(0, 0); back.current?.focus({ preventScroll: true }); });
          }}>View all {charges(p.count)} <ChevronRight size={14} aria-hidden /></button>}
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
