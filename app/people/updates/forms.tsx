'use client';

import { notifyPortal, watchPortal } from '@/lib/portal-refresh';
import { useActionState, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  demoAccount,
  type PortalMode,
  direction,
  money,
  project,
  net,
  type Totals,
  type Update,
} from '@/lib/portal';
import type { AccessRequest, AccessDecision } from '@/db/portal-access';
import { accessAction, accessRequestAction, reviewAction } from './actions';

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
  mode,
  enabled,
  demo,
  ready,
}: {
  person: string;
  generation: string;
  email: string;
  mode: PortalMode;
  enabled: boolean;
  demo: boolean;
  ready: boolean;
}) {
  const [method, setMethod] = useState(mode);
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
        <p>Set up Google Sign-In on the receipt viewer to enable access.</p>
      ) : (
        <>
          <label>
            Sign-in method
            <select name="method" value={method} onChange={(e) => setMethod(e.target.value as PortalMode)}>
              <option value="approval">Approve Google account</option>
              <option value="email">Enter email in advance</option>
              <option value="manual">Manual codes only</option>
            </select>
          </label>
          {demo && <small>Demo · Simulated sign-in and codes.</small>}
          {method === 'approval' &&
            (mode === 'approval' && email ? (
              <small>Linked to {email}. Revoke access to unlink.</small>
            ) : (
              <small>Approve their Google account here the first time they sign in.</small>
            ))}
          {method === 'email' &&
            (demo ? (
              <small>Sample account · {demoAccount}</small>
            ) : (
              <label>
                Google account email
                <input name="email" type="email" required defaultValue={email} autoComplete="off" />
                <small>Gmail or Google Workspace</small>
              </label>
            ))}
          {method !== 'manual' && <small>One-time codes are available as a backup.</small>}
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

export function AccessCard({ item, demo }: { item: AccessRequest; demo: boolean }) {
  const [state, action, busy] = useActionState(async (prev: AccessDecision, data: FormData) => {
    const result = await accessRequestAction(prev, data);
    if (!result.error) notifyPortal();
    return result;
  }, {});
  const [expired, setExpired] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [canShare, setCanShare] = useState(false);
  useEffect(() => {
    setCanShare(!!navigator.share);
    if (!state.expires) return;
    const timer = window.setTimeout(() => setExpired(true), Math.max(0, state.expires - Date.now()));
    return () => window.clearTimeout(timer);
  }, [state.expires]);
  const code = state.code;
  async function send(share: boolean) {
    if (!code || expired) return;
    try {
      if (share)
        await navigator.share({
          text: 'Your Tally code is ' + code + '. It expires in 5 minutes. Don’t forward it.',
        });
      else {
        await navigator.clipboard.writeText(code);
        setFeedback('Copied');
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setFeedback('Select the code to copy it.');
    }
  }
  if (state.closed) return null;
  if (item.googleEmail)
    return (
      <article className="access-request">
        <div className="portal-line">
          <strong>{item.name}</strong>
          <small>Google Sign-In</small>
        </div>
        <p style={{ overflowWrap: 'anywhere' }}>
          <strong>{item.googleEmail}</strong>
        </p>
        <p>
          {demo
            ? 'Sample request. Approve to open the portal in the receipt tab.'
            : 'Anyone with the receipt can request access. Confirm this email with ' +
              item.name +
              ' before approving.'}
        </p>
        <form action={action}>
          <input type="hidden" name="person" value={item.person} />
          <input type="hidden" name="request" value={item.request} />
          <div className="portal-line">
            <button className="solid" name="mode" value="approveGoogle" disabled={busy}>
              Approve access
            </button>
            <button name="mode" value="denyGoogle" disabled={busy}>
              Deny
            </button>
          </div>
          {state.error && <p role="alert">{state.error}</p>}
        </form>
      </article>
    );
  return (
    <article className="access-request">
      <div className="portal-line">
        <strong>{item.name}</strong>
        <small suppressHydrationWarning>
          {new Date(item.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
        </small>
      </div>
      {expired ? (
        <p>Code expired.</p>
      ) : code ? (
        <>
          <output aria-label="Access code">{code}</output>
          <small>
            {demo
              ? 'Demo only · Enter this in the receipt tab.'
              : 'Send only in your trusted conversation with ' + item.name + '.'}{' '}
            Expires in 5 minutes.
          </small>
          <div className="card-actions">
            {canShare && !demo && (
              <button className="solid" onClick={() => send(true)}>
                Share code
              </button>
            )}
            <button onClick={() => send(false)}>Copy code</button>
            <small role="status">{feedback}</small>
          </div>
        </>
      ) : item.issued ? (
        <p>Code issued. Cancel it to allow a new request.</p>
      ) : (
        <small>
          {demo
            ? 'Try a manual code in the receipt tab.'
            : 'Confirm this request with ' + item.name + ' before sharing a code.'}
        </small>
      )}
      <form action={action}>
        <input type="hidden" name="person" value={item.person} />
        <input type="hidden" name="request" value={item.request} />
        <div className="card-actions">
          {!item.issued && !code && (
            <button className="solid" name="mode" value="issue" disabled={busy}>
              Generate code
            </button>
          )}
          <button name="mode" value="deny" disabled={busy}>
            {item.issued || code ? 'Cancel code' : 'Deny'}
          </button>
        </div>
        {state.error && <p role="alert">{state.error}</p>}
      </form>
    </article>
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
