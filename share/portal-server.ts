import 'server-only';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { receiptDescription } from '../lib/bill-display';
import postgres from 'postgres';
import { googleClientId, googleIdentity } from './google-identity';
import { codeVerifier } from '../lib/portal-code';
import {
  activityFilters,
  demoAccount,
  pageSize,
  editable,
  readEntry,
  type Command,
  type EntryEvent,
  type PortalResult,
  type Tab,
  type Update,
} from '../lib/portal';

const sql = postgres(process.env.DATABASE_URL!, { prepare: false, max: 3, idle_timeout: 20 });
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const age = 30 * 86400;
type Jar = {
  get: (key: string) => { value: string } | undefined;
  set: (
    key: string,
    value: string,
    options: { httpOnly: true; secure: boolean; sameSite: 'lax'; path: string; maxAge: number },
  ) => unknown;
};
const unavailable = { error: 'Portal unavailable.', locked: true };
const stale = { error: 'This update has changed. Refresh and try again.' };
export async function hasPortal(token: string, demo: boolean) {
  if (!demo && !googleClientId()) return false;
  try {
    const [row] = await sql`select 1 from portal_receipts where token=${token}`;
    return !!row;
  } catch {
    // The historical snapshot stays readable if portal storage is unavailable.
    return false;
  }
}
type Tx = postgres.TransactionSql;
async function readTab(tx: Tx, person: string, scope: string, command: Command): Promise<Tab> {
  const [row] = await tx`select * from portal_totals(${person}::uuid)`;
  const totals = {
    incoming: Number(row.incoming),
    outgoing: Number(row.outgoing),
    credit: Number(row.credit),
    prepaid: Number(row.prepaid),
  };
  const bills = await tx`select name,owner_name,token,created_at,net from portal_receipts
    where person_id=${person} order by created_at desc,id desc`;
  // Project every pending update even when its full history is on another page.
  const active = await tx<
    Tab['active']
  >`select id,state,revision,entry->>'kind' as kind,(entry->>'amount')::int as amount
    from contributions where person_id=${person} and state in ('pending','changes')`;
  const requested = command.action === 'read' ? command : undefined;
  const filter =
    requested?.filter &&
    typeof requested.filter === 'string' &&
    Object.hasOwn(activityFilters, requested.filter)
      ? requested.filter
      : 'all';
  const where =
    filter === 'all'
      ? tx`true`
      : filter === 'approved'
        ? tx`state in ('approved','linked')`
        : tx`state=${filter}`;
  const [{ count }] = await tx<{ count: number }[]>`select count(*)::int as count from contributions
    where person_id=${person} and ${where}`;
  const requestedPage = requested?.page ?? 0;
  const page = Number.isSafeInteger(requestedPage)
    ? Math.max(0, Math.min(requestedPage, Math.ceil(count / pageSize) - 1))
    : 0;
  const updates = await tx<Update[]>`select id,entry,state,events,revision from contributions
    where person_id=${person} and ${where} order by updated_at desc,id limit ${pageSize} offset ${page * pageSize}`;
  const visible = (state: string) => (state === 'linked' ? 'approved' : state);
  return {
    scope,
    active,
    count,
    filter,
    page,
    totals,
    name: bills[0].name,
    owner: bills[0].owner_name,
    bills: bills.map((b) => ({ token: b.token, date: b.created_at.toISOString(), net: Number(b.net) })),
    updates: updates.map((u) => ({
      ...u,
      state: visible(u.state),
      events: u.events.map((e) => ({ ...e, state: visible(e.state) })),
    })),
  };
}
async function update(tx: Tx, person: string, bill: string, command: Extract<Command, { id: string }>) {
  const { id, revision } = command;
  if (
    typeof id !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id) ||
    !Number.isSafeInteger(revision) ||
    revision < 0
  )
    return stale;
  const [before] = await tx<Update[]>`select id,revision,entry,state,events from contributions
    where person_id=${person} and id=${id} for update`;
  const reply = command.action === 'reply';
  if (reply && before?.state !== 'changes') return stale;
  if (reply && (typeof command.note !== 'string' || !command.note.trim() || command.note.length > 300))
    return { error: 'Enter a reply of up to 300 characters.' };
  const entry = command.action === 'submit' ? readEntry(command.entry) : before?.entry;
  if (!entry) return { error: 'Check the date, description and amounts.' };
  if (before && revision === 0 && command.action === 'submit') return; // retry of the same create request
  if (
    (before &&
      (!editable(before.state) || before.revision !== revision || before.entry.kind !== entry.kind)) ||
    (!before && revision !== 0)
  )
    return stale;
  const state = command.action === 'withdraw' ? 'withdrawn' : 'pending';
  const event: EntryEvent = {
    at: new Date().toISOString(),
    state,
    ...(reply ? { note: receiptDescription(command.note.trim()) } : state === 'pending' ? { entry } : {}),
  };
  if (before) {
    await tx`update contributions set entry=${tx.json(entry)}::jsonb, revision=revision+1,
      state=${state},updated_at=now(),events=events || ${tx.json([event])}::jsonb
      where id=${id} and person_id=${person}`;
  } else {
    const [count] = await tx`select count(*)::int as n from contributions
      where person_id=${person} and (updated_at>now()-interval '1 hour' or state='pending')`;
    if (count.n >= 100) return { error: 'Too many recent updates. Try again later.' };
    await tx`insert into contributions (id,person_id,bill_id,state,revision,entry,events)
      values (${id},${person},${bill},'pending',1,${tx.json(entry)}::jsonb,${tx.json([event])}::jsonb)`;
  }
}

// Both entry points choose the mode on the server. Nothing from the client
// supplies the destination, person, session, or delivery mode.
export async function runPortal(
  token: string,
  command: Command,
  jar: Jar,
  demo: boolean,
): Promise<PortalResult> {
  if (!command || typeof token !== 'string' || token.length > 100 || (!demo && !googleClientId()))
    return unavailable;
  const secure = process.env.NODE_ENV === 'production';
  const clientId = googleClientId();
  const mismatch = { error: 'Use the Google account linked to this bill or request a code.' };
  if (command.action === 'demoSignIn' && !demo) return unavailable;
  // Validate the signed credential before taking a database lock.
  const identity =
    command.action === 'google' && !demo && clientId
      ? await googleIdentity(command.credential, clientId).catch(() => undefined)
      : undefined;
  if (command.action === 'google' && !identity) return mismatch;
  let sessionCookie: { name: string; value: string } | undefined;
  function cookie(name: string, value: string, seconds: number) {
    jar.set(name, value, {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: '/',
      maxAge: value ? seconds : 0,
    });
  }
  try {
    const result: PortalResult = await sql.begin(async (tx) => {
      const [p] =
        await tx`select p.person_id,p.email,p.generation,p.google_approval,p.google_subject,p.request_hash,p.code_hash,p.code_bill,
        p.attempts,p.code_expires>now() as fresh,b.id,
        p.sent_at>now()-interval '45 seconds' as recent,
        exists(select 1 from portal_receipts where id=p.code_bill and person_id=p.person_id) as active_bill,
        p.window_at>now()-interval '1 hour' as hourly,p.sends
        from portal_receipts b join recipient_portals p on p.person_id=b.person_id
        join share_links l on l.id=b.id
        where b.token=${token} and p.enabled and l.revoked_at is null for update of p for share of l`;
      if (!p) return unavailable;
      const person = p.person_id;
      const name = (secure ? '__Host-' : '') + 'tally_tab_' + p.generation;
      const secret = jar.get(name)?.value;
      const challengeName = name + '_google';
      const approvalName = name + '_approval';
      const requestName = name + '_manual';
      const browserKey = jar.get(requestName)?.value;
      const pending = p.fresh && p.active_bill && p.request_hash;
      const ownRequest =
        pending && p.code_bill === p.id && browserKey && hash(browserKey) === p.request_hash;
      const [session] = secret
        ? await tx`select 1 from recipient_sessions where hash=${hash(secret)}
        and person_id=${person} and expires_at>now()`
        : [];
      if (command.action === 'logout') {
        if (secret)
          await tx`delete from recipient_sessions where hash=${hash(secret)} and person_id=${person}`;
        sessionCookie = { name, value: '' };
        return { locked: true };
      }
      if (!session) {
        const key = p.google_approval && jar.get(approvalName)?.value;
        const [proof] = key
          ? await tx`select subject,email from portal_google_requests
          where hash=${hash(key)} and person_id=${person} and generation=${p.generation}
          and bill_id=${p.id} and expires_at>now()`
          : [];
        const checking = command.action === 'approvalStatus' || command.action === 'read';
        const redeem = checking && proof && p.google_subject === proof.subject && p.email === proof.email;
        if (checking && !redeem) {
          const waiting = proof && !p.google_subject;
          if (command.action === 'approvalStatus' && waiting)
            return { approval: 'waiting', manual: ownRequest ? (p.code_hash ? 'issued' : 'waiting') : undefined };
          const result: PortalResult = {
            locked: true,
            mode: p.google_approval && !p.google_subject ? 'approval' : p.email ? 'email' : 'manual',
            approval: waiting ? 'waiting' : command.action === 'approvalStatus' ? 'closed' : undefined,
          };
          if (clientId && !demo && (p.email || p.google_approval) && !waiting) {
            const secret = randomBytes(32).toString('base64url');
            cookie(challengeName, secret, 600);
            result.google = { clientId, nonce: hash(secret + ':' + p.generation + ':' + p.id) };
          }
          if (ownRequest) result.manual = p.code_hash ? 'issued' : 'waiting';
          return result;
        }
        if (command.action === 'requestStatus')
          return { manual: ownRequest ? (p.code_hash ? 'issued' : 'waiting') : 'closed' };
        if (command.action === 'request') {
          if (ownRequest) return { manual: p.code_hash ? 'issued' : 'waiting' };
          if (pending || (!demo && (p.recent || (p.hourly && p.sends >= 5))))
            return { error: 'Please wait before requesting another code.' };
          const key = randomBytes(32).toString('base64url');
          await tx`update recipient_portals set code_bill=${p.id},request_hash=${hash(key)},code_hash=null,attempts=0,
            code_expires=now()+interval '15 minutes',sent_at=now(),sends=${p.hourly ? p.sends + 1 : 1},
            window_at=case when ${!!p.hourly} then window_at else now() end where person_id=${person}`;
          cookie(requestName, key, 1200);
          return { manual: 'waiting' };
        }
        if (!redeem && (command.action === 'google' || (demo && command.action === 'demoSignIn'))) {
          const account = demo ? { email: demoAccount, sub: 'demo-guest' } : identity;
          const challenge = jar.get(challengeName)?.value;
          if (
            !account ||
            (!demo && (!challenge || identity?.nonce !== hash(challenge + ':' + p.generation + ':' + p.id)))
          )
            return mismatch;
          if (p.google_approval && !p.google_subject) {
            if (proof?.subject === account.sub) return { approval: 'waiting' };
            await tx`delete from portal_google_requests where person_id=${person} and expires_at<=now()`;
            const requests = await tx`select subject from portal_google_requests where person_id=${person}`;
            if (requests.some((r) => r.subject === account.sub))
              return { error: 'Already requested. Sign in here after approval.' };
            if (requests.length >= 5) return { error: 'Too many requests. Try again later or use a code.' };
            const proofKey = randomBytes(32).toString('base64url');
            await tx`insert into portal_google_requests(hash,person_id,generation,bill_id,email,subject,expires_at)
              values(${hash(proofKey)},${person},${p.generation},${p.id},${account.email},${account.sub},now()+interval '15 minutes')`;
            cookie(approvalName, proofKey, 900);
            cookie(challengeName, '', 0);
            return { approval: 'waiting' };
          }
          if (
            !p.email ||
            p.email.toLowerCase() !== account.email ||
            (p.google_subject && account.sub !== p.google_subject)
          )
            return mismatch;
          if (!p.google_subject)
            await tx`update recipient_portals set google_subject=${account.sub} where person_id=${person}`;
        } else if (command.action === 'verify') {
          if (!ownRequest || p.attempts >= 5)
            return { error: 'Request a new code from this browser.', manual: 'closed' };
          if (!p.code_hash) return { error: 'Waiting for the sender to generate a code.' };
          if (
            typeof command.code !== 'string' ||
            !/^\d{6}$/.test(command.code) ||
            !timingSafeEqual(
              Buffer.from(p.code_hash, 'hex'),
              await codeVerifier(command.code, p.request_hash),
            )
          ) {
            if (p.attempts >= 4) {
              await tx`update recipient_portals set request_hash=null,code_bill=null,code_hash=null,code_expires=null where person_id=${person}`;
              return { error: 'Too many attempts. Request a new code.', manual: 'closed' };
            }
            await tx`update recipient_portals set attempts=attempts+1 where person_id=${person}`;
            return { error: 'Incorrect code. Try again.' };
          }
        } else if (!redeem) return { locked: true };
        if (proof) {
          await tx`delete from portal_google_requests where hash=${hash(key)} and person_id=${person}`;
          cookie(approvalName, '', 0);
        }
        await tx`update recipient_portals set request_hash=null,code_hash=null,code_bill=null,code_expires=null where person_id=${person}`;
        cookie(requestName, '', 0);
        cookie(challengeName, '', 0);
        const value = randomBytes(32).toString('base64url');
        await tx`delete from recipient_sessions where expires_at<=now() and person_id=${person}`;
        await tx`insert into recipient_sessions(hash,person_id,expires_at) values (${hash(value)},${person},now()+interval '30 days')`;
        sessionCookie = { name, value };
      }
      if (command.action === 'submit' || command.action === 'withdraw' || command.action === 'reply') {
        const problem = await update(tx, person, p.id, command);
        if (problem) return problem;
      }
      return { tab: await readTab(tx, person, p.generation, command) };
    });
    if (sessionCookie) cookie(sessionCookie.name, sessionCookie.value, age);
    return result;
  } catch (error) {
    if (process.env.NODE_ENV === 'test') throw error;
    return { error: 'Could not refresh your tab. Please try again.' };
  }
}
