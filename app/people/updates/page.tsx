import Link from 'next/link';
import { notFound } from 'next/navigation';
import { eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { recipientPortals } from '@/db/schema';
import { getAllPersons } from '@/db/queries';
import { accessRequests } from '@/db/portal-access';
import { getTotals, inbox, uuid } from '@/db/portal';
import { requireUser } from '@/app/_lib/session';
import { getBillLinkBase } from '@/app/_lib/bill-links';
import { portalReady } from '@/app/_lib/portal-ready';
import { isDemoMode } from '@/lib/demo-mode';
import { billHref } from '@/lib/share-summary';
import { direction, net, money, statusLabel } from '@/lib/portal';
import { EntrySummary, UpdateHistory } from '@/share/app/_components/update-history';
import { Access, AccessCard, RefreshInbox, ReviewForm } from './forms';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Recipient updates · tally' };

export default async function UpdatesPage({
  searchParams,
}: {
  searchParams: Promise<{ person?: string }>;
}) {
  await requireUser();
  const { person } = await searchParams;
  const people = (await getAllPersons()).filter((p) => !p.deleted && !p.isOwner);
  const selected = people.find((p) => p.id === person);
  if (person && (!uuid.test(person) || !selected)) notFound();
  const updates = await inbox(person || undefined);
  const demo = isDemoMode();
  const ready = await portalReady();
  const requests = ready ? await accessRequests(person) : [];
  const [access] = person
    ? await db.select().from(recipientPortals).where(eq(recipientPortals.personId, person))
    : [];
  const totals = person ? await getTotals(person) : undefined;
  const base = await getBillLinkBase();
  const [latest] =
    person && ready && access?.enabled
      ? await db.execute<{ token: string }>(sql`
    select token from portal_receipts where person_id=${person} order by created_at desc,id desc limit 1`)
      : [];
  return (
    <main className="portal portal-admin">
      <div className="portal-line">
        <Link href={person ? '/people/updates' : '/people'}>
          ← {person ? 'Recipient updates' : 'People'}
        </Link>
        <RefreshInbox />
      </div>
      <h1>{selected?.name ?? 'Recipient updates'}</h1>
      <div className="inbox-columns">
        <aside className="portal-stack">
          {selected && totals ? (
            <>
              <div className="portal-line owner-total">
                {direction(net(totals), selected.name, true)}
                <b>{money(net(totals))}</b>
              </div>
              {totals.credit > 0 && <p>Their credit · {money(totals.credit)}</p>}
              {totals.prepaid > 0 && <p>Your credit · {money(totals.prepaid)}</p>}
              {latest && base !== null ? (
                <a href={billHref(base, latest.token)}>Open latest receipt ↗</a>
              ) : (
                ready && access?.enabled && <p>Share a new bill to give access.</p>
              )}
              <Access
                key={(access?.generation ?? selected.id) + (access?.email ?? '')}
                mode={
                  !access?.enabled || access.googleApproval ? 'approval' : access.email ? 'email' : 'manual'
                }
                person={selected.id}
                generation={access?.generation ?? ''}
                enabled={!!access?.enabled}
                email={access?.email ?? ''}
                ready={ready}
                demo={demo}
              />
            </>
          ) : (
            <>
              {!ready && <p>Live access is off. Set up Google Sign-In on the receipt viewer.</p>}
              <details className="portal-people" open>
                <summary>Manage access</summary>
                {people.map((p) => (
                  <Link key={p.id} className="portal-line" href={'/people/updates?person=' + p.id}>
                    {p.name} <span>Portal →</span>
                  </Link>
                ))}
              </details>
            </>
          )}
        </aside>
        <div className="portal-stack">
          {requests.length > 0 && (
            <section className="portal-stack" aria-label="Access requests">
              <h2>Access requests · {requests.length}</h2>
              {requests.map((r) => (
                <AccessCard key={r.request} item={r} demo={demo} />
              ))}
            </section>
          )}
          <h2>For review · {updates.filter((x) => x.update.state === 'pending').length}</h2>
          {!updates.some((x) => x.update.state === 'pending') && (
            <p className="inbox-empty">No updates to review.</p>
          )}
          {updates.map(({ update: u, name, candidates, totals }, i) => (
            <div className="portal-stack" key={u.id}>
              {u.state !== 'pending' && (!i || updates[i - 1].update.state === 'pending') && (
                <h2>History</h2>
              )}
              <article>
                <div className="portal-line">
                  <Link href={'/people/updates?person=' + u.personId}>{name}</Link>
                  <span className="portal-state" data-state={u.state}>
                    {statusLabel[u.state]}
                  </span>
                </div>
                <EntrySummary entry={u.entry} share="Your share" />
                {u.events.at(-1)?.note && (
                  <p className="portal-note">
                    <span>{u.state === 'pending' ? name + ' replied' : 'Your note'}</span>
                    {u.events.at(-1)?.note}
                  </p>
                )}
                <UpdateHistory update={u} share="Your share" />
                {totals && (
                  <ReviewForm
                    key={u.revision + ':' + candidates.map((c) => c.value).join()}
                    u={u}
                    name={name}
                    totals={totals}
                    candidates={candidates}
                  />
                )}
              </article>
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
