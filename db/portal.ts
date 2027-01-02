import 'server-only';
import { sql, eq, and, isNull, desc } from 'drizzle-orm';
import { db } from './index';
import { contributions, persons, recipientPortals, recipientSessions, googleRequests } from './schema';
import { recordExternalShare, recordIncomingOrOutgoing, type Tx } from './queries';
import { receiptDescription } from '@/lib/bill-display';
import { readEntry, type Entry, type EntryEvent, type PortalMode } from '@/lib/portal';

export const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export async function portalCounts() {
  return db.execute<{ id: string; n: number }>(sql`
    select id,count(*)::int as n from (
      select c.person_id as id from contributions c join persons p on p.id=c.person_id
      where c.state='pending' and p.deleted_at is null
      union all
      select r.person_id from portal_google_requests r join portal_receipts b on b.id=r.bill_id and b.person_id=r.person_id
      join recipient_portals p on p.person_id=r.person_id and p.generation=r.generation
      where r.expires_at>now() and p.google_approval and p.google_subject is null
      union all
      select p.person_id from recipient_portals p join portal_receipts b on b.id=p.code_bill and b.person_id=p.person_id
      where p.request_hash is not null and p.code_expires>now()
    ) requests group by id`);
}

export async function getTotals(id: string, tx: Tx | typeof db = db) {
  const [b] = await tx.execute(sql`select * from portal_totals(${id}::uuid)`);
  return {
    incoming: Number(b.incoming),
    outgoing: Number(b.outgoing),
    credit: Number(b.credit),
    prepaid: Number(b.prepaid),
  };
}

export async function configurePortal(
  id: string,
  enabled: boolean,
  email: string | null,
  expected: string,
  mode: PortalMode = email ? 'email' : 'approval',
) {
  return db.transaction(async (tx) => {
    const [person] = await tx.execute(
      sql`select id from persons where id=${id} and not is_owner and deleted_at is null for update`,
    );
    if (!person) return false;
    const [old] = await tx
      .select()
      .from(recipientPortals)
      .where(eq(recipientPortals.personId, id))
      .for('update');
    if ((old?.generation ?? '') !== expected) return false;
    const googleApproval = mode === 'approval';
    const address =
      !enabled || mode === 'manual'
        ? null
        : googleApproval
          ? old?.googleApproval && old.googleSubject
            ? old.email
            : null
          : email;
    if (enabled && mode === 'email' && !address) return false;
    await tx.delete(googleRequests).where(eq(googleRequests.personId, id));
    await tx
      .insert(recipientPortals)
      .values({ personId: id, enabled, email: address, googleApproval })
      .onConflictDoUpdate({
        target: recipientPortals.personId,
        set: {
          enabled,
          email: address,
          googleApproval,
          generation: sql`gen_random_uuid()`,
          googleSubject: address && old?.email === address ? old.googleSubject : null,
          requestHash: null,
          codeHash: null,
          attempts: 0,
          sentAt: null,
          windowAt: null,
          sends: 0,
          codeBill: null,
          codeExpires: null,
        },
      });
    await tx.delete(recipientSessions).where(eq(recipientSessions.personId, id));
    return true;
  });
}

async function matches(tx: Tx | typeof db, person: string, id: string, e: Entry) {
  const payment = e.kind === 'payment';
  const range = sql`between ${e.date}::date-3 and ${e.date}::date+3`;
  const records = payment
    ? sql`
    select 'settlement' as kind,s.id,s.date,coalesce(s.note,'Payment') as label from settlements s
    where s.person_id=${person} and s.direction='incoming' and not s.is_offset and s.date ${range} and s.amount_cents=${e.amount}
    union all
    select 'bank',t.id,t.date,t.description_raw from transactions t
    where t.date ${range} and not t.pending and t.deleted_at is null and t.amount_cents=${-e.amount}
      and not exists (select 1 from contributions c where c.bank_id=t.id)`
    : sql`select 'share' as kind,ss.id,sp.date,coalesce(sp.description,'Expense') as label from split_shares ss
      join splits sp on sp.id=ss.split_id join persons p on p.id=ss.person_id and p.is_owner
      where sp.payer_person_id=${person} and sp.date ${range} and ss.amount_cents=${e.amount}`;
  const candidates = await tx.execute<{ kind: string; id: string; date: string; label: string }>(sql`
    ${records}
    union all
    select 'pending',c.id,(c.entry->>'date')::date,c.entry->>'name' from contributions c
      where c.person_id=${person} and c.id<>${id} and c.state='pending'
      and c.entry->>'kind'=${e.kind} and (c.entry->>'amount')::int=${e.amount}
      and (c.entry->>'date')::date ${range}
    order by date desc,id`);
  return candidates.map((c) => ({
    value: c.kind + ':' + c.id,
    label: c.date + ' · ' + receiptDescription(c.label).slice(0, 80),
    kind: c.kind,
  }));
}

export async function inbox(person?: string) {
  const rows = await db
    .select({ update: contributions, name: persons.name })
    .from(contributions)
    .innerJoin(persons, eq(persons.id, contributions.personId))
    .where(and(isNull(persons.deletedAt), person ? eq(contributions.personId, person) : undefined))
    .orderBy(sql`${contributions.state}='pending' desc`, desc(contributions.updatedAt));
  const totals = new Map<string, ReturnType<typeof getTotals>>();
  return Promise.all(
    rows.map(async ({ update: u, name }) => {
      const pending = u.state === 'pending';
      if (pending && !totals.has(u.personId)) totals.set(u.personId, getTotals(u.personId));
      const candidates = pending ? await matches(db, u.personId, u.id, u.entry) : [];
      return { update: u, name, candidates, totals: pending ? await totals.get(u.personId) : undefined };
    }),
  );
}

export type Review = {
  id: string;
  person: string;
  revision: number;
  decision: string;
  note: string;
  received: boolean;
  match: string;
  balance: string;
};
const stale = 'This update or balance changed. Refresh to review it again.';
export async function decide(r: Review) {
  if (!uuid.test(r.id) || !uuid.test(r.person) || !['approve', 'changes', 'declined'].includes(r.decision))
    return stale;
  if (r.note.length > 300 || (!r.note && r.decision !== 'approve')) return 'Add a short note.';
  return db.transaction(async (tx) => {
    const [p] = await tx.execute(
      sql`select id from persons where id=${r.person} and not is_owner and deleted_at is null for update`,
    );
    if (!p) return stale;
    await tx.execute(sql`select person_id from recipient_portals where person_id=${r.person} for update`);
    const [u] = await tx
      .select()
      .from(contributions)
      .where(and(eq(contributions.id, r.id), eq(contributions.personId, r.person)))
      .for('update');
    if (!u || u.state !== 'pending' || u.revision !== r.revision) return stale;
    const e = readEntry(u.entry);
    if (!e) return stale;
    let state = r.decision;
    let shareId: string | null = null,
      settlementId: string | null = null,
      bankId: string | null = null;
    if (state === 'approve') {
      if (e.kind === 'payment' && !r.received) return 'Confirm the payment arrived.';
      if (JSON.stringify(await getTotals(r.person, tx)) !== r.balance) return stale;
      const candidates = await matches(tx, r.person, r.id, e);
      const selected = candidates.find((c) => c.value === r.match);
      if (
        selected?.kind === 'pending' ||
        (!selected && r.match !== 'new' && (r.match !== 'auto' || candidates.length))
      )
        return 'Review the possible matches first.';
      const target = selected?.value.split(':')[1];
      state = 'approved';
      if (target && selected?.kind !== 'bank') {
        if (e.kind === 'payment') settlementId = target;
        else shareId = target;
        state = 'linked';
      } else if (e.kind === 'payment') {
        bankId = target ?? null;
        settlementId = await recordIncomingOrOutgoing(tx, {
          personId: r.person,
          direction: 'incoming',
          amountCents: e.amount,
          date: e.date,
          note: e.name,
        });
      } else {
        const [owner] = await tx.select({ id: persons.id }).from(persons).where(eq(persons.isOwner, true));
        ({ shareId } = await recordExternalShare(tx, {
          payerPersonId: r.person,
          ownerId: owner.id,
          amountCents: e.amount,
          date: e.date,
          description: e.name,
        }));
      }
    }
    const event: EntryEvent = { state, at: new Date().toISOString(), note: receiptDescription(r.note) };
    await tx
      .update(contributions)
      .set({
        state,
        shareId,
        settlementId,
        bankId,
        events: [...u.events, event],
        revision: u.revision + 1,
        updatedAt: new Date(),
      })
      .where(eq(contributions.id, r.id));
    return '';
  });
}
