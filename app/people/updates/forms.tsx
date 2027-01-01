'use client';

import { notifyPortal, watchPortal } from '@/lib/portal-refresh';
import { useActionState, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { direction, money, project, net, type Totals, type Update } from '@/lib/portal';
import { accessAction, reviewAction } from './actions';

export function RefreshInbox() {
  const router = useRouter();
  useEffect(
    () =>
      watchPortal(() => {
        // Keep in-progress review forms in place while the owner types.
        if (!document.activeElement?.matches('form textarea,form input,form select')) router.refresh();
      }),
    [router],
  );
  return (
    <button className="text" onClick={() => router.refresh()}>
      Refresh
    </button>
  );
}

export function Access({
  person,
  generation,
  email,
  enabled,
  demo,
  ready,
}: {
  person: string;
  generation: string;
  email: string;
  enabled: boolean;
  demo: boolean;
  ready: boolean;
}) {
  const [error, action, busy] = useActionState(accessAction, '');
  return (
    <form action={action}>
      <div className="portal-line">
        <h2>Private portal</h2>
        <b>{enabled && ready ? 'On' : 'Off'}</b>
      </div>
      <input type="hidden" name="person" value={person} />
      <input type="hidden" name="generation" value={generation} />
      {!ready ? (
        <p>Set up email delivery on the receipt viewer to enable access.</p>
      ) : (
        <>
          {demo ? (
            <small>Public demo · Verification uses sample codes.</small>
          ) : (
            <label>
              Recipient email
              <input name="email" type="email" required defaultValue={email} autoComplete="off" />
            </label>
          )}
          <label>
            <input type="checkbox" name="consent" required /> Share the live balance including unbilled
            items, credits, update history and all active receipts linked to this person.
          </label>
          <button className="solid" name="mode" value="enable" disabled={busy}>
            {enabled ? 'Save and sign out all devices' : 'Enable access'}
          </button>
        </>
      )}
      {enabled && (
        <button formNoValidate name="mode" value="disable" disabled={busy}>
          Revoke access
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

export function ReviewForm({
  u,
  name,
  totals,
  candidates,
}: {
  u: Update & { personId: string };
  name: string;
  totals: Totals;
  candidates: { value: string; kind: string; label: string }[];
}) {
  const [error, action, busy] = useActionState(async (previous: string, data: FormData) => {
    const result = await reviewAction(previous, data);
    if (!result) notifyPortal();
    return result;
  }, '');
  const [match, setMatch] = useState(candidates.length ? '' : 'auto');
  const linked = match.startsWith('share:') || match.startsWith('settlement:');
  const after = project(totals, [u.entry]);
  return (
    <form action={action}>
      <input type="hidden" name="id" value={u.id} />
      <input type="hidden" name="person" value={u.personId} />
      <input type="hidden" name="revision" value={u.revision} />
      <input type="hidden" name="balance" value={JSON.stringify(totals)} />
      {candidates.length ? (
        <>
          <strong>Possible match · {money(u.entry.amount)}</strong>
          {candidates
            .filter((c) => c.kind === 'pending')
            .map((c) => (
              <p key={c.value}>Also pending · {c.label}</p>
            ))}
          <label>
            Record as
            <select name="match" value={match} onChange={(e) => setMatch(e.target.value)}>
              <option value="">Choose a record</option>
              {candidates
                .filter((c) => c.kind !== 'pending')
                .map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.kind === 'bank' ? 'New payment with deposit' : 'Match existing'} · {c.label}
                  </option>
                ))}
              <option value="new">New, separate record</option>
            </select>
          </label>
        </>
      ) : (
        <input type="hidden" name="match" value="auto" />
      )}
      {linked ? (
        <p>Balance unchanged</p>
      ) : (
        <small>
          After approval · {direction(net(after), name, true)} {money(net(after))}
          {after.credit > 0 && ' · ' + money(after.credit) + ' credit for ' + name}
        </small>
      )}
      {u.entry.kind === 'payment' && (
        <label>
          <input type="checkbox" name="received" /> Payment received
        </label>
      )}
      <label>
        Note to {name}
        <textarea name="note" maxLength={300} rows={2} placeholder="Optional for approval" />
      </label>
      <div className="review-buttons">
        <button className="solid" disabled={busy || !match} name="decision" value="approve">
          {linked ? 'Match and approve' : 'Approve'}
        </button>
        <button disabled={busy} name="decision" value="changes">
          Request changes
        </button>
        <button disabled={busy} name="decision" value="declined">
          Decline
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
