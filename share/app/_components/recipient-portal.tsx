'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { notifyPortal, watchPortal } from '../../../lib/portal-refresh';
import { tryParseDollars } from '../../../lib/money';
import { paperStyle } from '../../../lib/bill-design';
import type { BillSnapshot } from '../../../lib/bill-snapshot';
import {
  activityFilters,
  demoAccount,
  pageSize,
  type ActivityFilter,
  direction,
  draftEntry,
  editable,
  methods,
  money,
  net,
  project,
  statusLabel,
  type Command,
  type Draft,
  type PortalAction,
  type PortalResult,
  type Tab,
  type Totals,
  type Update,
} from '../../../lib/portal';
import { GoogleSignIn } from './google-sign-in';
import { entryDate, EntrySummary, timestamp, UpdateHistory } from './update-history';

function start(update?: Update): Draft {
  const now = new Date();
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const e = update?.entry;
  return {
    id: update?.id ?? crypto.randomUUID(),
    original: update?.id,
    revision: update?.revision ?? 0,
    kind: e?.kind ?? 'expense',
    name: e?.kind === 'expense' ? e.name : '',
    method: e?.kind === 'payment' ? e.name : methods[0],
    date: e?.date ?? today,
    total: e ? String(e.total / 1000) : '',
    share: e ? String(e.amount / 1000) : '',
    split: !e || e.amount === Math.round(e.total / 2) ? 'half' : e.total === e.amount ? 'all' : 'other',
    note: e?.note ?? '',
  };
}
function draftsFor(scope: string): Draft[] {
  try {
    const list = JSON.parse(localStorage.getItem('tally:drafts:' + scope) || '[]');
    return Array.isArray(list)
      ? list.filter(
          (d) =>
            d &&
            typeof d.id === 'string' &&
            ['expense', 'payment'].includes(d.kind) &&
            ['half', 'all', 'other'].includes(d.split) &&
            [d.name, d.date, d.method, d.total, d.share, d.note].every((v) => typeof v === 'string'),
        )
      : [];
  } catch {
    return [];
  }
}

function Balance({ totals, owner, label }: { totals: Totals; owner: string; label: string }) {
  const amount = net(totals);
  return (
    <div className="portal-balance">
      <small>{label}</small>
      <div className="portal-line">
        {direction(amount, owner)}
        <b>{money(amount)}</b>
      </div>
      {totals.credit > 0 && <p>Your credit · {money(totals.credit)}</p>}
      {totals.prepaid > 0 && (
        <p>
          {owner}’s credit · {money(totals.prepaid)}
        </p>
      )}
    </div>
  );
}

function BalanceOverview({ tab }: { tab: Tab }) {
  const { totals, owner } = tab;
  const pending = tab.active.filter((u) => u.state === 'pending');
  const projected = project(totals, pending);
  const amount = net(totals),
    after = net(projected);
  const sum = (kind: 'payment' | 'expense') =>
    pending.reduce((total, u) => total + (u.kind === kind ? u.amount : 0), 0);
  const payments = sum('payment'),
    expenses = sum('expense');
  return (
    <div className="balance-overview">
      <small>Confirmed balance</small>
      <div className="portal-line balance-now">
        <span>{direction(amount, owner)}</span>
        <b>{money(amount)}</b>
      </div>
      {totals.credit > 0 && <p>Your credit · {money(totals.credit)}</p>}
      {totals.prepaid > 0 && (
        <p>
          {owner}’s credit · {money(totals.prepaid)}
        </p>
      )}
      {pending.length > 0 && (
        <div className="balance-preview">
          <details>
            <summary>
              {pending.length} pending {pending.length === 1 ? 'update' : 'updates'}
            </summary>
            {expenses > 0 && (
              <div className="portal-line">
                <span>{owner}’s share of expenses</span>
                <b>{money(expenses)}</b>
              </div>
            )}
            {payments > 0 && (
              <div className="portal-line">
                <span>Payments sent</span>
                <b>{money(payments)}</b>
              </div>
            )}
          </details>
          <div className="portal-line">
            <span>
              After approval{Math.sign(amount) !== Math.sign(after) ? ' · ' + direction(after, owner) : ''}
            </span>
            <b>{money(after)}</b>
          </div>
          {projected.credit !== totals.credit && <p>Your credit · {money(projected.credit)}</p>}
          {projected.prepaid !== totals.prepaid && (
            <p>
              {owner}’s credit · {money(projected.prepaid)}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function DraftSummary({ d, owner }: { d: Draft; owner: string }) {
  const total = tryParseDollars(d.total);
  const amount =
    d.kind === 'payment' || d.split === 'all'
      ? total
      : d.split === 'half' && total
        ? Math.round(total / 2)
        : tryParseDollars(d.share);
  return (
    <>
      <div className="portal-line">
        <strong>{d.kind === 'expense' ? d.name.trim() || 'Expense' : d.method}</strong>
        {amount && amount > 0 && Number.isSafeInteger(amount) ? <b>{money(amount)}</b> : null}
      </div>
      <small>
        {d.date && Number.isFinite(Date.parse(d.date)) ? entryDate(d.date) + ' · ' : ''}
        {d.kind === 'payment'
          ? 'Payment'
          : total && total > 0 && Number.isSafeInteger(total)
            ? owner + '’s share of ' + money(total)
            : 'Expense'}
      </small>
    </>
  );
}

function Reply({
  name,
  busy,
  send,
}: {
  name: string;
  busy: boolean;
  send: (text: string) => Promise<void>;
}) {
  const [text, setText] = useState('');
  return (
    <form
      className="reply-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (text.trim()) void send(text.trim());
      }}
    >
      <textarea
        rows={2}
        aria-label={'Reply to ' + name}
        placeholder={'Reply to ' + name + '…'}
        maxLength={300}
        value={text}
        disabled={busy}
        onChange={(e) => setText(e.target.value)}
      />
      <button className="solid" disabled={busy || !text.trim()}>
        Reply &amp; resubmit
      </button>
    </form>
  );
}

type Props = Pick<BillSnapshot, 'paper'> & {
  settings: BillSnapshot['paperSettings'];
  action: PortalAction;
  token: string;
  children: ReactNode;
  demo: boolean;
};
type Screen = 'Receipt' | 'Verify' | 'Balance' | 'Activity' | 'Receipts';
export function RecipientPortal({ action, token, children, demo, paper, settings }: Props) {
  const [screen, setScreen] = useState<Screen>('Receipt');
  const [tab, setTab] = useState<Tab>();
  const [intent, setIntent] = useState(false);
  const [approval, setApproval] = useState<PortalResult['approval']>();
  const [mode, setMode] = useState<PortalResult['mode']>();
  const [manual, setManual] = useState<PortalResult['manual']>();
  const [google, setGoogle] = useState<PortalResult['google']>();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [undo, setUndo] = useState<Draft>();
  const [initial, setInitial] = useState<Draft>();
  const [draft, setDraft] = useState<Draft>();
  const [closing, setClosing] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const inflight = useRef<'background' | 'action' | null>(null);
  const version = useRef(0);
  // Focus and broadcast events may fire before React removes the verification watcher.
  const verified = useRef(false);
  function open(d: Draft) {
    setInitial(d);
    setDraft(d);
    setClosing(false);
    setError('');
    setUndo(undefined);
  }
  function close() {
    setDraft(undefined);
    setClosing(false);
    setError('');
  }
  function askClose() {
    if (busy) return;
    if (JSON.stringify(initial) === JSON.stringify(draft)) close();
    else setClosing(true);
  }
  useEffect(() => {
    if (draft) dialog.current?.showModal();
  }, [draft?.id]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [screen]);
  const call = useCallback(
    async (command: Command, add?: boolean, background = false) => {
      if (verified.current && (command.action === 'approvalStatus' || command.action === 'requestStatus'))
        return false;
      if (inflight.current && (background || inflight.current === 'action')) return false;
      const request = ++version.current;
      inflight.current = background ? 'background' : 'action';
      if (!background) {
        setBusy(true);
        setError('');
      }
      try {
        const r = await action(token, command);
        if (request !== version.current) return false;
        if (r.tab || r.locked) verified.current = !!r.tab;
        if (
          r.tab &&
          ['submit', 'withdraw', 'reply', 'verify', 'google', 'demoSignIn'].includes(command.action)
        )
          notifyPortal();
        if (r.locked) {
          setTab(undefined);
          setDrafts([]);
          setUndo(undefined);
          close();
          setScreen(command.action === 'logout' || r.error ? 'Receipt' : 'Verify');
          setApproval(r.approval);
          setMode(r.mode);
          setManual(r.manual);
          setGoogle(r.google);
          setCode('');
        }
        if (r.approval) {
          setApproval(r.approval);
          if (r.approval === 'closed') setError('Request expired or declined. Try again or use a code.');
          else if (command.action === 'google' || command.action === 'demoSignIn') notifyPortal();
        }
        if (r.manual) {
          setManual(r.manual);
          if (command.action === 'request') {
            setCode('');
            notifyPortal();
          }
          if (r.manual === 'closed') setError('Request expired or declined. Ask for a new code.');
        }
        if (r.error) {
          setError(r.error);
          return false;
        }
        if (r.tab) {
          setTab(r.tab);
          setApproval(undefined);
          if (add !== undefined) setError('');
          setCode('');
          setManual(undefined);
          setGoogle(undefined);
          if (add !== undefined) {
            setDrafts(draftsFor(r.tab.scope));
            setScreen('Balance');
            if (add) open(start());
          }
        }
        return !!r.tab;
      } catch {
        if (request === version.current) setError('Connection lost. Try again.');
        return false;
      } finally {
        if (request === version.current) inflight.current = null;
        if (!background) setBusy(false);
      }
    },
    [action, token],
  );
  useEffect(() => {
    if (!tab || screen === 'Receipt' || draft) return;
    return watchPortal(() => {
      if (!document.activeElement?.closest('.reply-form'))
        void call({ action: 'read', filter: tab.filter, page: tab.page }, undefined, true);
    });
  }, [tab, screen, draft, call]);

  useEffect(() => {
    if (screen !== 'Verify') return;
    if (approval === 'waiting')
      return watchPortal(() => void call({ action: 'approvalStatus' }, intent, true));
    if (!manual || manual === 'closed') return;
    return watchPortal(() => void call({ action: 'requestStatus' }, intent, true));
  }, [approval, manual, screen, call, intent]);

  function enter(add: boolean) {
    setIntent(add);
    void call({ action: 'read' }, add);
  }
  const message = error && <p role="alert">{error}</p>;
  if (screen === 'Receipt')
    return (
      <>
        {children}
        <div className="portal portal-launch">
          <button onClick={() => enter(false)} disabled={busy}>
            View live balance
          </button>
          <button className="solid" onClick={() => enter(true)} disabled={busy}>
            Add expense or payment
          </button>
          {message}
        </div>
      </>
    );
  const header = (
    <div className="portal-line">
      <button
        className="text"
        disabled={busy}
        onClick={() => {
          setScreen('Receipt');
          setError('');
        }}
      >
        ← Receipt
      </button>
      {tab && (
        <button className="text" disabled={busy} onClick={() => call({ action: 'logout' })}>
          Sign out
        </button>
      )}
    </div>
  );
  if (!tab)
    return (
      <main className="shared-check bill-paper portal" data-paper={paper} style={paperStyle(settings)}>
        {header}
        <h1>Private portal</h1>
        {approval === 'waiting' ? (
          <>
            <p role="status">Waiting for approval</p>
            <small>This page opens automatically when approved. Requests expire after 15 minutes.</small>
            {demo && <small>In another tab, open People → Recipient updates → Approve access.</small>}
            <button
              className="solid"
              disabled={busy}
              onClick={() => call({ action: 'approvalStatus' }, intent)}
            >
              Check status
            </button>
          </>
        ) : (
          mode !== 'manual' &&
          (demo || google) && (
            <>
              <p>
                {mode === 'approval'
                  ? 'Request access with Google. The sender will see your email for approval.'
                  : 'Use the Google account linked to this bill.'}
              </p>
              {demo ? (
                <>
                  <small>Demo · Sample account {demoAccount}</small>
                  <button
                    className="solid"
                    disabled={busy}
                    onClick={() => call({ action: 'demoSignIn' }, intent)}
                  >
                    Continue with Google (demo)
                  </button>
                </>
              ) : (
                google && (
                  <GoogleSignIn
                    {...google}
                    signIn={(credential) => void call({ action: 'google', credential }, intent)}
                  />
                )
              )}
            </>
          )
        )}
        {manual && manual !== 'closed' ? (
          <form
            className="manual-entry"
            onSubmit={(e) => {
              e.preventDefault();
              void call({ action: 'verify', code }, intent);
            }}
          >
            <p aria-live="polite">
              {manual === 'issued'
                ? 'Code ready. Check with the sender.'
                : 'Request sent. The sender will share a code with you directly.'}
            </p>
            {demo && <small>In another tab, open People → Recipient updates → Generate code.</small>}
            <label>
              6-digit code
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                pattern="[0-9]{6}"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              />
            </label>
            <button className="solid" disabled={busy || code.length !== 6}>
              Verify
            </button>
            <small>Codes expire 5 minutes after issue. Use this browser.</small>
          </form>
        ) : (
          <>
            {mode === 'manual' && <p>Ask the sender for a one-time code.</p>}
            <button
              className={mode !== 'manual' ? '' : 'solid'}
              disabled={busy}
              onClick={() => call({ action: 'request' }, intent)}
            >
              Request access code
            </button>
          </>
        )}
        {message}
        <small>Stay signed in for 30 days on this device.</small>
      </main>
    );

  const { owner, totals, updates } = tab;
  const share = owner + '’s share';
  const pending = tab.active.filter((u) => u.state === 'pending' && u.id !== draft?.original);
  const changes = tab.active.filter((u) => u.state === 'changes').length;
  const { filter, page, count } = tab;
  const activity = screen === 'Activity';
  async function navigate(target: Screen, nextFilter: ActivityFilter = 'all', nextPage = 0) {
    if (
      target !== 'Receipts' &&
      (filter !== nextFilter || page !== nextPage) &&
      !(await call({ action: 'read', filter: nextFilter, page: nextPage }))
    )
      return;
    setScreen(target);
    window.scrollTo(0, 0);
  }
  const visibleDrafts = activity ? (filter === 'all' && !page ? drafts : []) : drafts.slice(0, 1);
  const entry = draft && draftEntry(draft);
  const pay = draft?.kind === 'payment';
  const stale =
    draft?.original &&
    !tab.active.some((u) => u.id === draft.original && editable(u.state) && u.revision === draft.revision);
  function change(part: Partial<Draft>) {
    if (draft) setDraft({ ...draft, ...part });
  }
  function store(next: Draft[]) {
    try {
      localStorage.setItem('tally:drafts:' + tab!.scope, JSON.stringify(next));
      setDrafts(next);
      return true;
    } catch {
      setError('Can’t save on this device. Check browser storage.');
      return false;
    }
  }
  const saved = drafts.some((d) => d.id === draft?.id);
  const save = () => {
    if (draft && store([draft, ...drafts.filter((d) => d.id !== draft.id)])) {
      close();
      void navigate('Activity');
    }
  };
  async function submit() {
    if (!draft || !entry || stale) return;
    if (await call({ action: 'submit', id: draft.id, revision: draft.revision, entry })) {
      close();
      setScreen('Activity');
      if (saved) store(drafts.filter((d) => d.id !== draft.id));
    }
  }
  return (
    <main className="shared-check bill-paper portal" data-paper={paper} style={paperStyle(settings)}>
      {header}
      <h1>
        {tab.name} &amp; {owner}
      </h1>
      {demo && <small>Public demo · Use sample data only.</small>}
      <nav>
        {(['Balance', 'Activity', 'Receipts'] as const).map((s) => (
          <button key={s} aria-pressed={s === screen} disabled={busy} onClick={() => navigate(s)}>
            {s}
          </button>
        ))}
      </nav>
      {screen === 'Balance' && <BalanceOverview tab={tab} />}
      {screen === 'Receipts' ? (
        <>
          <h2>Shared receipts</h2>
          {tab.bills.map((b) => (
            <a className="portal-line" key={b.token} href={'/s/' + encodeURIComponent(b.token)}>
              <span>
                {timestamp(b.date)}
                <small>
                  {b.token === token ? 'This receipt · ' : ''}
                  {direction(b.net, owner)}
                </small>
              </span>
              <b>{money(b.net)} ↗</b>
            </a>
          ))}
        </>
      ) : (
        <>
          <button className="solid" disabled={busy} onClick={() => open(start())}>
            ＋ Add expense or payment
          </button>
          {activity && (
            <div className="portal-line activity-heading">
              <h2>Activity</h2>
              <span className="activity-filter">
                <select
                  aria-label="Filter activity"
                  disabled={busy}
                  value={filter}
                  onChange={(e) => navigate('Activity', e.target.value as ActivityFilter)}
                >
                  {Object.entries(activityFilters).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </span>
            </div>
          )}
          {!activity && changes > 0 && (
            <button className="changes-link" onClick={() => navigate('Activity', 'changes')}>
              Changes requested ({changes}) →
            </button>
          )}
          {visibleDrafts.map((d) => (
            <article className="draft-card" key={d.id}>
              <div className="portal-line">
                <span className="portal-state">Private draft</span>
                <small>This device only</small>
              </div>
              <DraftSummary d={d} owner={owner} />
              <div className="card-actions">
                <button onClick={() => open(d)}>Continue</button>
                <button
                  className="subtle"
                  onClick={() => {
                    if (store(drafts.filter((x) => x.id !== d.id))) setUndo(d);
                  }}
                >
                  Delete
                </button>
              </div>
            </article>
          ))}
          {!activity && drafts.length > 1 && (
            <button className="text" onClick={() => navigate('Activity')}>
              All drafts ({drafts.length})
            </button>
          )}
          {undo && (
            <p>
              Draft deleted.{' '}
              <button
                className="text"
                onClick={() => {
                  if (store([undo, ...drafts])) setUndo(undefined);
                }}
              >
                Undo
              </button>
            </p>
          )}
          {!activity && (
            <div className="portal-line">
              <h2>Latest updates</h2>
              {count > 3 && (
                <button className="text" onClick={() => navigate('Activity')}>
                  All activity ({count})
                </button>
              )}
            </div>
          )}
          {!updates.length && (!activity || !visibleDrafts.length) && (
            <small>{filter === 'all' ? 'No updates yet.' : 'No matching updates.'}</small>
          )}
          {updates.slice(0, screen === 'Activity' ? undefined : 3).map((u) => (
            <article key={u.id}>
              <span className="portal-state" data-state={u.state}>
                {statusLabel[u.state]}
              </span>
              <EntrySummary entry={u.entry} share={share} />
              {u.events.at(-1)?.note && (
                <p className="portal-note">
                  <span>{u.state === 'pending' ? 'Your reply' : owner}</span>
                  {u.events.at(-1)?.note}
                </p>
              )}
              {u.state === 'changes' && (
                <Reply
                  key={u.revision}
                  name={owner}
                  busy={busy}
                  send={async (note) => {
                    if (await call({ action: 'reply', id: u.id, revision: u.revision, note })) {
                      setScreen('Activity');
                    }
                  }}
                />
              )}
              <UpdateHistory update={u} share={share} />
              {editable(u.state) && (
                <div className="card-actions">
                  <button
                    disabled={busy}
                    onClick={() => open(drafts.find((d) => d.id === u.id) ?? start(u))}
                  >
                    Edit
                  </button>
                  <button
                    className="subtle"
                    disabled={busy}
                    onClick={async () => {
                      if (
                        confirm('Withdraw this update?') &&
                        (await call({ action: 'withdraw', id: u.id, revision: u.revision }))
                      )
                        store(drafts.filter((d) => d.id !== u.id));
                    }}
                  >
                    Withdraw
                  </button>
                </div>
              )}
            </article>
          ))}
          {activity && count > pageSize && (
            <div className="portal-line">
              <button disabled={busy || !page} onClick={() => navigate('Activity', filter, page - 1)}>
                Newer
              </button>
              <small>
                {page * pageSize + 1}–{Math.min(count, (page + 1) * pageSize)} of {count}
              </small>
              <button
                disabled={busy || (page + 1) * pageSize >= count}
                onClick={() => navigate('Activity', filter, page + 1)}
              >
                Older
              </button>
            </div>
          )}
        </>
      )}
      {!draft && message}
      {draft && (
        <dialog
          ref={dialog}
          aria-label="Quick entry"
          onCancel={(e) => {
            e.preventDefault();
            askClose();
          }}
        >
          {closing ? (
            <div className="portal-stack">
              <h2>Save {saved ? 'changes' : 'draft'}?</h2>
              <p>Only on this device.</p>
              <button className="solid" onClick={save}>
                {saved ? 'Save changes' : 'Save draft'}
              </button>
              <button onClick={close}>{saved ? 'Discard changes' : 'Discard'}</button>
              <button className="text" onClick={() => setClosing(false)}>
                Keep editing
              </button>
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submit();
              }}
            >
              <div className="portal-line">
                <h2>Quick entry</h2>
                <button
                  type="button"
                  className="entry-close"
                  aria-label="Close"
                  disabled={busy}
                  onClick={askClose}
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    width="20"
                    height="20"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                  >
                    <path d="M6 6l12 12M18 6 6 18" />
                  </svg>
                </button>
              </div>
              <fieldset disabled={busy} className="portal-stack">
                {!draft.original && (
                  <nav>
                    {(['expense', 'payment'] as const).map((kind) => (
                      <button
                        type="button"
                        key={kind}
                        aria-pressed={draft.kind === kind}
                        onClick={() => change({ kind })}
                      >
                        {kind === 'expense' ? 'Expense' : 'Payment'}
                      </button>
                    ))}
                  </nav>
                )}
                {pay ? (
                  <label>
                    Method
                    <select value={draft.method} onChange={(e) => change({ method: e.target.value })}>
                      {methods.map((m) => (
                        <option key={m}>{m}</option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <label>
                    Expense
                    <input
                      placeholder="Dinner"
                      maxLength={100}
                      value={draft.name}
                      onChange={(e) => change({ name: e.target.value })}
                    />
                  </label>
                )}
                <div className="portal-fields">
                  <label>
                    {pay ? 'Amount sent' : 'Total paid'}
                    <input
                      inputMode="decimal"
                      placeholder="$0.00"
                      value={draft.total}
                      onChange={(e) => change({ total: e.target.value })}
                    />
                  </label>
                  <label>
                    Date
                    <input
                      type="date"
                      value={draft.date}
                      onChange={(e) => change({ date: e.target.value })}
                    />
                  </label>
                </div>
                {!pay && (
                  <>
                    <div className="portal-line">
                      {share}
                      <b>{entry && money(entry.amount)}</b>
                    </div>
                    <nav>
                      {(['half', 'all', 'other'] as const).map((split) => (
                        <button
                          type="button"
                          key={split}
                          aria-pressed={draft.split === split}
                          onClick={() => change({ split })}
                        >
                          {split === 'half' ? 'Half' : split === 'all' ? 'All' : 'Other'}
                        </button>
                      ))}
                    </nav>
                    {draft.split === 'other' && (
                      <label>
                        Share amount
                        <input
                          inputMode="decimal"
                          value={draft.share}
                          onChange={(e) => change({ share: e.target.value })}
                        />
                      </label>
                    )}
                  </>
                )}
                <details open={!!initial?.note}>
                  <summary>Note</summary>
                  <textarea
                    aria-label="Note"
                    maxLength={300}
                    value={draft.note}
                    onChange={(e) => change({ note: e.target.value })}
                  />
                </details>
                {stale ? (
                  <p role="alert">Update changed. Delete this draft and reopen the update.</p>
                ) : entry ? (
                  <Balance
                    label="If approved"
                    totals={project(totals, [...pending, entry])}
                    owner={owner}
                  />
                ) : (
                  draft.total && <small>Check the date, description and amounts.</small>
                )}
                <button className="solid" disabled={!entry || !!stale}>
                  {draft.original ? 'Resubmit' : 'Submit'}
                </button>
              </fieldset>
            </form>
          )}
          {message}
        </dialog>
      )}
    </main>
  );
}
