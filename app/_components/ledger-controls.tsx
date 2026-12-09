'use client';

import { ViewSpending } from './statement-spending';

import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  adoptAccount,
  answerHeldRow,
  declineReissued,
  editRecordedStatement,
  finishBoundaryReview,
  recordClosingDates,
  recordStatement,
  removeStatement,
  setUpAccountSync,
} from '@/app/_actions/ledger';
import { parseClosingDates, type StatementRecord } from '@/lib/statement-cycles';
import { formatCents, formatUSD, toCents } from '@/lib/money';
import type { ActionResult } from '@/lib/action-result';
import { resultMessage } from './action-message';
import { useOptionalLoginResult } from './login-result';
import { useAction } from './page-result';

// Controls for one account's ledger account, cutover, statements and boundary
// review (REAL-ACCOUNTS.md). On Bank logins results go to the login's result
// slot; on an account's own page, which has no login, to the page result
// line (2026-11-05: the account page threw for want of a login slot).

export type LedgerOption = {
  id: string;
  displayName: string;
  // The last CSV row (undone imports included) and the cutover it implies.
  lastCsvDate: string | null;
  defaultCutover: string | null;
  // The cutover confirmed for it, shown when Change reopens the account's
  // own choice.
  cutoverDate: string | null;
};

function useRun() {
  const slot = useOptionalLoginResult();
  const page = useAction();
  const [pending, startTransition] = useTransition();
  if (!slot) return page;
  const report = slot;
  const run = (action: () => Promise<ActionResult>, after?: (r: ActionResult) => void) =>
    startTransition(async () => {
      report(null);
      let result: ActionResult;
      try {
        result = await action();
      } catch {
        result = { error: 'Something went wrong. Reload to see what was saved.' };
      }
      report(resultMessage(result));
      after?.(result);
    });
  return { run, pending };
}

// Choose the ledger account an account syncs into. Onto one with CSV
// history, the cutover is shown, editable, and confirmed here; it may not be
// on or before the last CSV row (the server refuses that too).
export function SetUpSyncButton({
  accountId,
  accountLabel,
  options,
  current = null,
}: {
  accountId: string;
  accountLabel: string;
  // What this account may choose (choicesFor): the free ledger accounts and
  // its own.
  options: LedgerOption[];
  // Mapped but not yet synced: the ledger account it is mapped onto. The
  // same dialog, as Change, corrects the choice or its cutover.
  current?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const free = options;
  const withCsv = free.filter((o) => o.lastCsvDate !== null);
  const cutoverOf = (o: LedgerOption | undefined) => (o === undefined ? '' : (o.id === current ? o.cutoverDate : null) ?? o.defaultCutover ?? '');
  const initial = free.find((o) => o.id === current) ?? withCsv[0];
  const [choice, setChoice] = useState<string>(initial?.id ?? 'new');
  const chosen = free.find((o) => o.id === choice) ?? null;
  const [cutover, setCutover] = useState<string>(cutoverOf(initial));
  const [newName, setNewName] = useState(accountLabel);
  const [noCsv, setNoCsv] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { run, pending } = useRun();

  const pick = (id: string) => {
    setChoice(id);
    setProblem(null);
    setCutover(cutoverOf(free.find((o) => o.id === id)));
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" size="sm">{current ? 'Change…' : 'Set up…'}</Button>} />
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Where does {accountLabel} sync into?</DialogTitle>
          <DialogDescription>
            If this is an account you already have CSV history for, choose it: the bank then adds only purchases from the
            cutover on, and your CSV rows stay exactly as they are. Nothing syncs until you confirm.
          </DialogDescription>
        </DialogHeader>
        <fieldset className="grid max-h-[40vh] gap-2 overflow-y-auto text-sm">
          {free.map((o) => (
            <label key={o.id} className="flex items-start gap-2">
              <input type="radio" name="ledger" checked={choice === o.id} onChange={() => pick(o.id)} className="mt-1" />
              <span>
                {o.displayName}
                <span className="block text-xs text-muted-foreground">
                  {o.lastCsvDate ? `CSV history to ${o.lastCsvDate}` : 'No CSV history'}
                </span>
              </span>
            </label>
          ))}
          <label className="flex items-start gap-2">
            <input type="radio" name="ledger" checked={choice === 'new'} onChange={() => pick('new')} className="mt-1" />
            <span>
              A new ledger account
              <span className="block text-xs text-muted-foreground">No CSV history: its full bank history is added.</span>
            </span>
          </label>
        </fieldset>
        {chosen?.lastCsvDate && (
          <div className="grid gap-1">
            <Label htmlFor="cutover">Sync from</Label>
            <Input id="cutover" type="date" value={cutover} min={chosen.defaultCutover ?? undefined} onChange={(e) => setCutover(e.target.value)} />
            <p className="text-xs text-muted-foreground">
              The day after the last CSV row ({chosen.lastCsvDate}, rows in undone imports included). Bank rows before it are never added. A later date leaves
              the days between in neither source; an earlier one would count purchases twice and is refused.
            </p>
          </div>
        )}
        {choice === 'new' && (
          <div className="grid gap-2">
            <div className="grid gap-1">
              <Label htmlFor="ledger-name">Name</Label>
              <Input id="ledger-name" value={newName} onChange={(e) => setNewName(e.target.value)} />
            </div>
            {withCsv.length > 0 && (
              <label className="flex items-start gap-2 text-xs text-muted-foreground">
                <input type="checkbox" checked={noCsv} onChange={(e) => setNoCsv(e.target.checked)} className="mt-0.5" />
                This account has no CSV history here (not {withCsv.map((o) => o.displayName).join(', ')}).
              </label>
            )}
          </div>
        )}
        {problem && (
          <p role="alert" className="text-xs text-destructive">
            {problem}
          </p>
        )}
        <DialogFooter>
          <Button
            disabled={pending || (choice === 'new' && (!newName.trim() || (withCsv.length > 0 && !noCsv)))}
            onClick={() =>
              run(
                () =>
                  setUpAccountSync(
                    accountId,
                    choice === 'new'
                      ? { kind: 'new', displayName: newName.trim(), noCsvHistory: noCsv || withCsv.length === 0 }
                      : { kind: 'existing', ledgerAccountId: choice, cutoverDate: chosen?.lastCsvDate ? cutover : null },
                  ),
                (r) => ('error' in r ? setProblem(r.error) : setOpen(false)),
              )
            }
          >
            {pending ? 'Confirming…' : 'Confirm and turn sync on'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ReissuedChoice({ accountId, replaces }: { accountId: string; replaces: string }) {
  const { run, pending } = useRun();
  return (
    <div className="mt-1 space-y-1 text-xs">
      <p className="text-amber-700 dark:text-amber-400">
        This looks like {replaces} under a new id. Adopting it continues that account after its last synced row, so nothing is
        counted twice.
      </p>
      <div className="flex gap-2">
        <Button size="sm" disabled={pending} onClick={() => run(() => adoptAccount(accountId))}>
          Adopt
        </Button>
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => declineReissued(accountId))}>
          It is a different account
        </Button>
      </div>
    </div>
  );
}

// A held row's answer. Unanswered: the two answers. Answered "same purchase":
// not the same two buttons again (2026-11-06: an answered row still offered
// both, as though nothing had happened), but a way to change the answer, the
// one change the server allows, worded for what it does. Answered "different"
// offers nothing: the row is in the ledger, and is deleted there if wrong.
export function HeldRowAnswer({
  accountId,
  providerTransactionId,
  answered,
}: {
  accountId: string;
  providerTransactionId: string;
  answered: 'same' | null;
}) {
  const { run, pending } = useRun();
  const [changing, setChanging] = useState(false);
  if (answered === 'same' && !changing) {
    return (
      <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px] text-muted-foreground" onClick={() => setChanging(true)}>
        Change this answer
      </Button>
    );
  }
  if (answered === 'same') {
    return (
      <span className="flex flex-wrap items-center gap-1">
        <span className="text-muted-foreground">It is a different purchase after all: the bank row is added as its own.</span>
        <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={pending} onClick={() => run(() => answerHeldRow(accountId, providerTransactionId, 'released'))}>
          Add it as a different purchase
        </Button>
        <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px]" disabled={pending} onClick={() => setChanging(false)}>
          Cancel
        </Button>
      </span>
    );
  }
  return (
    <span className="flex gap-1">
      <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={pending} onClick={() => run(() => answerHeldRow(accountId, providerTransactionId, 'same'))}>
        Same purchase
      </Button>
      <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px]" disabled={pending} onClick={() => run(() => answerHeldRow(accountId, providerTransactionId, 'released'))}>
        Different: add it
      </Button>
    </span>
  );
}

export function FinishReviewButton({ accountId }: { accountId: string }) {
  const { run, pending } = useRun();
  return (
    <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => finishBoundaryReview(accountId))}>
      Done reviewing
    </Button>
  );
}

// The statements recorded for a ledger account (STATEMENT-CYCLES.md), and the
// two ways to add one: a single statement with its printed dates, or a list of
// closing dates pasted from the bank, read back before anything is saved.
type RecordedStatementView = StatementRecord & { source: 'verification' | 'owner'; chargesCents: number | null; creditsCents: number | null };

const totalLabels = (kind: 'card' | 'checking') =>
  kind === 'card' ? (['Purchases + fees + interest', 'Payments + credits'] as const) : (['Withdrawals', 'Deposits'] as const);

// One recorded statement, edited in place (2026-11-11). The closing date is
// the statement and stays; to move it, remove the statement and record it.
// From a statement check, the period and totals are the check's and are shown,
// not offered: the check matched them to the rows to the cent.
function StatementEditForm({
  ledgerAccountId,
  statement: st,
  kind,
  onClose,
}: {
  ledgerAccountId: string;
  statement: RecordedStatementView;
  kind: 'card' | 'checking';
  onClose: () => void;
}) {
  const { run, pending } = useRun();
  const fromCheck = st.source === 'verification';
  const [start, setStart] = useState(st.periodStart ?? '');
  const [next, setNext] = useState(st.nextClosingDate ?? '');
  const [changed, setChanged] = useState(st.startsNewCycle);
  const [charges, setCharges] = useState(st.chargesCents === null ? '' : formatCents(toCents(st.chargesCents)));
  const [credits, setCredits] = useState(st.creditsCents === null ? '' : formatCents(toCents(st.creditsCents)));
  const [chargesLabel, creditsLabel] = totalLabels(kind);
  const id = `${ledgerAccountId}-${st.closingDate}`;
  return (
    <div className="mt-1 w-full space-y-2 rounded-lg border px-3 py-2 text-foreground">
      <p className="font-medium">Statement closing {st.closingDate}</p>
      <div className="flex flex-wrap items-end gap-2">
        {!fromCheck && (
          <div className="grid gap-1">
            <Label htmlFor={`edit-start-${id}`} className="text-xs">
              Period from (optional)
            </Label>
            <Input id={`edit-start-${id}`} type="date" className="h-7" value={start} onChange={(e) => setStart(e.target.value)} />
          </div>
        )}
        <div className="grid gap-1">
          <Label htmlFor={`edit-next-${id}`} className="text-xs">
            Next closing date, if printed
          </Label>
          <Input id={`edit-next-${id}`} type="date" className="h-7" value={next} onChange={(e) => setNext(e.target.value)} />
        </div>
        {!fromCheck && (
          <>
            <div className="grid gap-1">
              <Label htmlFor={`edit-charges-${id}`} className="text-xs">
                {chargesLabel}
              </Label>
              <Input id={`edit-charges-${id}`} inputMode="decimal" className="h-7 w-28" placeholder="0.00" value={charges} onChange={(e) => setCharges(e.target.value)} />
            </div>
            <div className="grid gap-1">
              <Label htmlFor={`edit-credits-${id}`} className="text-xs">
                {creditsLabel}
              </Label>
              <Input id={`edit-credits-${id}`} inputMode="decimal" className="h-7 w-28" placeholder="0.00" value={credits} onChange={(e) => setCredits(e.target.value)} />
            </div>
          </>
        )}
      </div>
      <p className="text-muted-foreground">
        {fromCheck
          ? `From a statement check: its period (${st.periodStart ?? 'not recorded'} to ${st.closingDate}) and totals (${
              st.chargesCents === null || st.creditsCents === null ? 'none' : `${formatUSD(toCents(st.chargesCents))} / ${formatUSD(toCents(st.creditsCents))}`
            }) matched the rows to the cent, so they are not edited here.`
          : 'A blank total is cleared. With both totals, the statement is compared with its period’s rows; a review of an earlier difference lapses if the difference moves.'}
      </p>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={changed} onChange={(e) => setChanged(e.target.checked)} />
        The closing day changed with this statement (earlier ones stop counting toward the next date)
      </label>
      <div className="flex gap-2">
        <Button
          size="sm"
          className="h-7"
          disabled={pending}
          onClick={() =>
            run(
              () =>
                editRecordedStatement({
                  ledgerAccountId,
                  closingDate: st.closingDate,
                  // From a check, the stored period and totals go back as they are.
                  periodStart: fromCheck ? (st.periodStart ?? '') : start,
                  nextClosingDate: next,
                  startsNewCycle: changed,
                  charges: fromCheck ? (st.chargesCents === null ? '' : formatCents(toCents(st.chargesCents))) : charges,
                  credits: fromCheck ? (st.creditsCents === null ? '' : formatCents(toCents(st.creditsCents))) : credits,
                }),
              (r) => {
                if (!('ok' in r)) return;
                onClose();
                // Opened from the band (?statement=): drop it, so a reload
                // does not open the form again.
                if (new URLSearchParams(window.location.search).has('statement')) {
                  window.history.replaceState(null, '', `${window.location.pathname}#statements`);
                }
              },
            )
          }
        >
          Save
        </Button>
        <Button size="sm" variant="ghost" className="h-7" disabled={pending} onClick={onClose}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export function StatementsControl({
  ledgerAccountId,
  statements,
  today,
  kind,
  editDate = null,
  recordOpen = false,
}: {
  ledgerAccountId: string;
  statements: RecordedStatementView[];
  today: string;
  // The statement's own words for its two totals.
  kind: 'card' | 'checking';
  // A statement to open for editing: the band's "Add totals" lands on it.
  editDate?: string | null;
  // The record form open: the band's "Record it" and "Record one" land on it.
  recordOpen?: boolean;
}) {
  const { run, pending } = useRun();
  const [editing, setEditing] = useState<string | null>(statements.some((st) => st.closingDate === editDate) ? editDate : null);
  // Opened for the band's statement: the list starts open and stays so after
  // the save, to show the statement as it now is.
  const [openForEdit] = useState(editing !== null);
  const [mode, setMode] = useState<'closed' | 'one' | 'list'>(recordOpen ? 'one' : 'closed');
  const [closing, setClosing] = useState('');
  const [start, setStart] = useState('');
  const [next, setNext] = useState('');
  const [changed, setChanged] = useState(false);
  const [charges, setCharges] = useState('');
  const [credits, setCredits] = useState('');
  const [text, setText] = useState('');
  const [chargesLabel, creditsLabel] = totalLabels(kind);
  const read = text.trim() === '' ? null : parseClosingDates(text, today);
  const done = (r: ActionResult) => {
    if ('ok' in r) {
      setMode('closed');
      setClosing('');
      setStart('');
      setNext('');
      setChanged(false);
      setCharges('');
      setCredits('');
      setText('');
      // Opened from the band (?record=): drop it, so a reload does not open
      // the form again.
      if (new URLSearchParams(window.location.search).has('record')) {
        window.history.replaceState(null, '', `${window.location.pathname}#statements`);
      }
    }
  };
  const newest = [...statements].reverse();
  return (
    <div className="space-y-1">
      {statements.length > 0 && (
        <details open={openForEdit || undefined}>
          <summary className="cursor-pointer text-muted-foreground">
            {statements.length} statement{statements.length === 1 ? '' : 's'} recorded
          </summary>
          <ul className="mt-1 space-y-0.5 text-muted-foreground">
            {newest.map((st) => (
              <li key={st.closingDate} className="flex flex-wrap items-center gap-x-2">
                <span className="font-mono">
                  {st.periodStart ? `${st.periodStart} – ` : ''}
                  {st.closingDate}
                </span>
                {st.nextClosingDate && <span>next {st.nextClosingDate}</span>}
                {st.chargesCents !== null && st.creditsCents !== null && (
                  <span>
                    {formatUSD(toCents(st.chargesCents))} / {formatUSD(toCents(st.creditsCents))}
                  </span>
                )}
                {st.startsNewCycle && <span>new closing day from here</span>}
                {st.chargesCents === null && st.creditsCents === null && <span>no totals</span>}
                <span>{st.source === 'verification' ? 'from a statement check' : ''}</span>
                <ViewSpending period={st.closingDate} />
                <button
                  type="button"
                  className="underline underline-offset-2 disabled:opacity-50"
                  disabled={pending || editing === st.closingDate}
                  onClick={() => setEditing(st.closingDate)}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="underline underline-offset-2 disabled:opacity-50"
                  disabled={pending}
                  onClick={() => run(() => removeStatement(ledgerAccountId, st.closingDate))}
                >
                  Remove
                </button>
                {editing === st.closingDate && (
                  <StatementEditForm key={st.closingDate} ledgerAccountId={ledgerAccountId} statement={st} kind={kind} onClose={() => setEditing(null)} />
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {mode === 'closed' && (
        <div className="flex gap-3 text-muted-foreground">
          <button type="button" className="underline underline-offset-2" onClick={() => setMode('one')}>
            Record a statement
          </button>
          <button type="button" className="underline underline-offset-2" onClick={() => setMode('list')}>
            Paste closing dates
          </button>
        </div>
      )}
      {mode === 'one' && (
        <div className="space-y-2 rounded-lg border px-3 py-2">
          <div className="flex flex-wrap items-end gap-2">
            <div className="grid gap-1">
              <Label htmlFor={`closing-${ledgerAccountId}`} className="text-xs">
                Closing date
              </Label>
              <Input id={`closing-${ledgerAccountId}`} type="date" className="h-7" value={closing} max={today} onChange={(e) => setClosing(e.target.value)} />
            </div>
            <div className="grid gap-1">
              <Label htmlFor={`start-${ledgerAccountId}`} className="text-xs">
                Period from (optional)
              </Label>
              <Input id={`start-${ledgerAccountId}`} type="date" className="h-7" value={start} onChange={(e) => setStart(e.target.value)} />
            </div>
            <div className="grid gap-1">
              <Label htmlFor={`next-${ledgerAccountId}`} className="text-xs">
                Next closing date, if printed
              </Label>
              <Input id={`next-${ledgerAccountId}`} type="date" className="h-7" value={next} onChange={(e) => setNext(e.target.value)} />
            </div>
            <div className="grid gap-1">
              <Label htmlFor={`charges-${ledgerAccountId}`} className="text-xs">
                {chargesLabel} (optional)
              </Label>
              <Input id={`charges-${ledgerAccountId}`} inputMode="decimal" className="h-7 w-28" placeholder="0.00" value={charges} onChange={(e) => setCharges(e.target.value)} />
            </div>
            <div className="grid gap-1">
              <Label htmlFor={`credits-${ledgerAccountId}`} className="text-xs">
                {creditsLabel} (optional)
              </Label>
              <Input id={`credits-${ledgerAccountId}`} inputMode="decimal" className="h-7 w-28" placeholder="0.00" value={credits} onChange={(e) => setCredits(e.target.value)} />
            </div>
          </div>
          <p className="text-muted-foreground">With its totals, Expenses compares the statement with its period&apos;s rows.</p>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={changed} onChange={(e) => setChanged(e.target.checked)} />
            The closing day changed with this statement (earlier ones stop counting toward the next date)
          </label>
          <div className="flex gap-2">
            <Button
              size="sm"
              className="h-7"
              disabled={pending || closing === ''}
              onClick={() =>
                run(
                  () => recordStatement({ ledgerAccountId, closingDate: closing, periodStart: start, nextClosingDate: next, startsNewCycle: changed, charges, credits }),
                  done,
                )
              }
            >
              Record
            </Button>
            <Button size="sm" variant="ghost" className="h-7" disabled={pending} onClick={() => setMode('closed')}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {mode === 'list' && (
        <div className="space-y-2 rounded-lg border px-3 py-2">
          <Label htmlFor={`list-${ledgerAccountId}`} className="text-xs">
            Closing dates, as the bank lists them (a date without a year is its latest one)
          </Label>
          <textarea
            id={`list-${ledgerAccountId}`}
            className="h-20 w-full rounded-md border bg-transparent px-2 py-1 font-mono text-xs"
            placeholder="Oct 6, Sep 7, Aug 6"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          {read && (
            <p className={read.unread.length > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}>
              {read.dates.length > 0 ? `Reads as ${read.dates.length} date${read.dates.length === 1 ? '' : 's'}: ${read.dates.join(', ')}.` : 'No dates read.'}
              {read.unread.length > 0 && ` Could not read: ${read.unread.join(', ')}.`}
            </p>
          )}
          <div className="flex gap-2">
            <Button
              size="sm"
              className="h-7"
              disabled={pending || !read || read.dates.length === 0 || read.unread.length > 0}
              onClick={() => run(() => recordClosingDates(ledgerAccountId, text), done)}
            >
              Record {read?.dates.length ?? 0} date{read?.dates.length === 1 ? '' : 's'}
            </Button>
            <Button size="sm" variant="ghost" className="h-7" disabled={pending} onClick={() => setMode('closed')}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
