'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { paperStyle } from '../../../lib/bill-design';
import type { BillSnapshot } from '../../../lib/bill-snapshot';
import {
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
  type Tab,
  type Totals,
  type Update,
} from '../../../lib/portal';
import { EntrySummary, timestamp, UpdateHistory } from './update-history';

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
  const [sent, setSent] = useState(false);
  const [sample, setSample] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [undo, setUndo] = useState<Draft>();
  const [initial, setInitial] = useState<Draft>();
  const [draft, setDraft] = useState<Draft>();
  const [closing, setClosing] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const inflight = useRef(false);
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
      if (inflight.current) return false;
      inflight.current = true;
      if (!background) {
        setBusy(true);
        setError('');
      }
      try {
        const r = await action(token, command);
        if (r.locked) {
          setTab(undefined);
          setDrafts([]);
          setUndo(undefined);
          close();
          setScreen(command.action === 'logout' || r.error ? 'Receipt' : 'Verify');
          setSent(false);
          setCode('');
          setSample('');
        }
        if (r.error) {
          setError(r.error);
          return false;
        }
        if (r.tab) {
          setTab(r.tab);
          if (add !== undefined) {
            setDrafts(draftsFor(r.tab.scope));
            setScreen('Balance');
            if (add) open(start());
          }
        } else if (!r.locked && command.action === 'request') {
          setSent(true);
          setSample(r.demoCode ?? '');
          setCode('');
        }
        return !!r.tab;
      } catch {
        setError('Connection lost. Try again.');
        return false;
      } finally {
        inflight.current = false;
        if (!background) setBusy(false);
      }
    },
    [action, token],
  );
  useEffect(() => {
    if (!tab || screen === 'Receipt' || draft) return;
    const refresh = () => {
      if (!document.hidden) void call({ action: 'read' }, undefined, true);
    };
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [tab, screen, draft, call]);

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
        <h1>{sent ? 'Enter your code' : 'Verify your email'}</h1>
        {demo && <p>Public demo · Use sample data only.</p>}
        {sent ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void call({ action: 'verify', code }, intent);
            }}
          >
            {sample ? (
              <button type="button" onClick={() => setCode(sample)}>
                Use demo code {sample}
              </button>
            ) : (
              <p>Check your email. The code expires in 5 minutes.</p>
            )}
            <label>
              6-digit code
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                pattern="[0-9]{6}"
                autoFocus
                value={code}
                maxLength={6}
                onChange={(e) => setCode(e.target.value.trim())}
              />
            </label>
            <button disabled={busy} className="solid">
              Verify
            </button>
            <button type="button" disabled={busy} onClick={() => call({ action: 'request' }, intent)}>
              Resend code
            </button>
          </form>
        ) : (
          <>
            <p>
              {demo ? 'Try verification with a sample code.' : 'We’ll send a code to the email on file.'}
            </p>
            <button className="solid" disabled={busy} onClick={() => call({ action: 'request' }, intent)}>
              Send code
            </button>
          </>
        )}
        {message}
        <small>Stay signed in for 30 days on this device.</small>
      </main>
    );

  const { owner, totals, updates } = tab;
  const share = owner + '’s share';
  const pending = updates
    .filter((u) => u.state === 'pending' && u.id !== draft?.original)
    .map((u) => u.entry);
  const entry = draft && draftEntry(draft);
  const pay = draft?.kind === 'payment';
  const stale =
    draft?.original &&
    !updates.some((u) => u.id === draft.original && editable(u.state) && u.revision === draft.revision);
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
      setScreen('Activity');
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
          <button key={s} aria-pressed={s === screen} onClick={() => setScreen(s)}>
            {s}
          </button>
        ))}
      </nav>
      {screen === 'Balance' && (
        <>
          <Balance totals={totals} owner={owner} label="Confirmed" />
          {pending.length > 0 && (
            <Balance
              totals={project(totals, pending)}
              owner={owner}
              label={'Projected · ' + pending.length + ' pending'}
            />
          )}
        </>
      )}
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
          {drafts.map((d) => (
            <article key={d.id}>
              <small>Private draft · This device</small>
              <strong>{d.kind === 'expense' ? d.name || 'Expense' : d.method + ' payment'}</strong>
              <div className="portal-line">
                <button onClick={() => open(d)}>Continue</button>
                <button
                  onClick={() => {
                    if (store(drafts.filter((x) => x.id !== d.id))) setUndo(d);
                  }}
                >
                  Delete
                </button>
              </div>
            </article>
          ))}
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
          <h2>{screen === 'Activity' ? 'Activity' : 'Latest updates'}</h2>
          {!updates.length && <p>No updates yet.</p>}
          {updates.slice(0, screen === 'Activity' ? undefined : 3).map((u) => (
            <article key={u.id}>
              <small>{statusLabel[u.state]}</small>
              <EntrySummary entry={u.entry} share={share} />
              {u.events.at(-1)?.note && (
                <p>
                  {owner} · {u.events.at(-1)?.note}
                </p>
              )}
              <UpdateHistory update={u} share={share} />
              {editable(u.state) && (
                <div className="portal-line">
                  <button
                    disabled={busy}
                    onClick={() => open(drafts.find((d) => d.id === u.id) ?? start(u))}
                  >
                    Edit
                  </button>
                  <button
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
          {screen === 'Balance' && updates.length > 3 && (
            <button onClick={() => setScreen('Activity')}>All activity</button>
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
                <button type="button" disabled={busy} onClick={askClose}>
                  Close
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
