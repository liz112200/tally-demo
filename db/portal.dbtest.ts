import { accessRequests, decideGoogleAccess, decideAccess } from './portal-access';
import { db } from './index';
import { recipientPortals, googleRequests } from './schema';
import { eq } from 'drizzle-orm';
import { SignJWT, generateKeyPair } from 'jose';
import { randomUUID } from 'node:crypto';
import { it, expect, vi } from 'vitest';
import { configurePortal, decide, getTotals, inbox } from './portal';
import { insertShareLink, getShareLinkByToken, revokeSharedBill } from './queries';
import { account, person, owner, ptxn, row, split, sync } from './test/fixtures';
import { cookieStore } from './test/request';
import { runPortal, hasPortal } from '@/share/portal-server';
import { demoAccount, type PortalMode, net, project, type Command, type Entry } from '@/lib/portal';

// Use a local issuer for these fixtures. Keep JOSE's signature and claim checks.
const signing = vi.hoisted(() => ({ publicKey: undefined as CryptoKey | undefined }));
vi.mock('jose', async (importOriginal) => ({
  ...(await importOriginal<typeof import('jose')>()),
  createRemoteJWKSet: () => async () => signing.publicKey,
}));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));

async function sample(name: string, mode: PortalMode = 'email') {
  await owner();
  const id = await person(name);
  const requestId = randomUUID();
  const { token } = await insertShareLink({
    review: { personId: id, requestId, sources: [] },
    personName: name,
    groupedByCategory: false,
    owed: [{ date: '2025-01-01', description: 'Original', category: null, outstandingCents: 300000 }],
    owing: [],
  });
  expect(await hasPortal(token, true)).toBe(false);
  expect(await configurePortal(id, true, mode === 'email' ? demoAccount : null, '', mode)).toBe(true);
  const act = (cmd: Command) => runPortal(token, cmd, cookieStore, true);
  return { id, token, act, requestId };
}
const expense: Entry = {
  kind: 'expense',
  name: 'Dinner',
  date: '2025-01-08',
  amount: 40000,
  total: 100000,
  note: 'For two',
};
const payment: Entry = {
  kind: 'payment',
  name: 'Zelle',
  date: expense.date,
  total: 150000,
  amount: 150000,
  note: '',
};

it('keeps replies separate from the report and pages history without losing pending amounts', async () => {
  const { id, act } = await sample('Portal paging');
  await act({ action: 'demoSignIn' });
  const report = { action: 'submit', id: randomUUID(), revision: 0, entry: expense } as const;
  await act(report);
  const reply = { action: 'reply', id: report.id, revision: 2, note: 'Tip included' } as const;
  expect((await act({ ...reply, revision: 1 })).error).toBeTruthy();
  expect(
    await decide({
      id: report.id,
      person: id,
      revision: 1,
      decision: 'changes',
      note: 'Tip?',
      received: false,
      match: 'auto',
      balance: '',
    }),
  ).toBe('');
  expect((await act({ ...reply, note: ' ' })).error).toBeTruthy();
  expect((await act({ ...reply, revision: 1 })).error).toBeTruthy();
  const updated = (await act(reply)).tab!.updates[0];
  expect(updated.entry).toEqual(expense);
  expect(updated.events[2]).toMatchObject({ note: 'Tip included', state: 'pending' });
  expect(updated.revision).toBe(3);
  expect((await act(reply)).error).toBeTruthy();
  expect(net(await getTotals(id))).toBe(0);
  for (let n = 0; n < 10; n++) await act({ ...report, id: randomUUID() });
  const page = (await act({ action: 'read' })).tab!;
  expect(page.count).toBe(11);
  expect(page.updates).toHaveLength(10);
  const next = (await act({ action: 'read', page: 1 })).tab!;
  expect(next.updates[0].id).toBe(report.id);
  expect(next.active).toHaveLength(11);
  const filtered = (await act({ action: 'read', filter: 'approved' })).tab!;
  expect(filtered.count).toBe(0);
  expect(net(project(filtered.totals, filtered.active))).toBe(-440000);
});

it('isolates reports, keeps the receipt frozen and posts an approval exactly once', async () => {
  const { id, token, act, requestId } = await sample('Guest A');
  const acc = await account();
  const txn = ptxn(acc, { amountCents: 300000 });
  await sync(acc, { added: [txn] });
  await split((await row(acc, txn.providerTransactionId)).id, 300000, [
    { personId: id, amountCents: 300000 },
  ]);
  const other = await sample('Guest B');
  const frozen = await getShareLinkByToken(token);
  const report = { action: 'submit', id: randomUUID(), revision: 0, entry: expense } as const;
  expect(await act(report)).toMatchObject({ locked: true });
  const signed = await act({ action: 'demoSignIn' });
  expect(signed.tab?.totals.incoming).toBe(300000);
  expect((await other.act({ action: 'read' })).locked).toBe(true);
  expect((await act(report)).tab?.updates[0].entry).toEqual(expense);
  expect((await act(report)).tab?.updates).toHaveLength(1);
  const rev = {
    id: report.id,
    person: id,
    decision: 'changes',
    note: 'Add date',
    match: 'auto',
    revision: 1,
    received: false,
    balance: JSON.stringify(signed.tab!.totals),
  };
  expect(await decide(rev)).toBe('');
  expect((await act({ ...report, revision: 1 })).error).toBeTruthy();
  expect((await act({ ...report, revision: 2 })).tab?.updates[0].events).toHaveLength(3);
  const pay = { ...report, id: randomUUID(), entry: payment };
  const tab = (await act(pay)).tab!;
  expect(
    net(
      project(
        tab.totals,
        tab.updates.map((u) => u.entry),
      ),
    ),
  ).toBe(110000);
  expect(net(await getTotals(id))).toBe(300000);
  const approve = { ...rev, decision: 'approve', revision: 3, note: 'Thanks' };
  expect((await Promise.all([decide(approve), decide(approve)])).filter((r) => r === '')).toHaveLength(1);
  const receive = { ...approve, id: pay.id, revision: 1, balance: JSON.stringify(await getTotals(id)) };
  expect(await decide(receive)).toMatch(/arrived/);
  expect(await decide({ ...receive, received: true })).toBe('');
  expect(net(await getTotals(id))).toBe(110000);
  expect(await getShareLinkByToken(token)).toEqual(frozen);
  const repeat = { ...pay, id: randomUUID() };
  const guest = await act(repeat);
  expect(JSON.stringify(guest)).not.toMatch(/settlementId|candidates|bankId/);
  const [candidate] = await inbox(id);
  expect(candidate.candidates[0].kind).toBe('settlement');
  expect(
    await decide({
      ...receive,
      id: repeat.id,
      received: true,
      match: candidate.candidates[0].value,
      balance: JSON.stringify(await getTotals(id)),
    }),
  ).toBe('');
  expect(net(await getTotals(id))).toBe(110000);
  expect((await act({ action: 'read' })).tab?.updates.every((u) => u.state === 'approved')).toBe(true);
  await revokeSharedBill(requestId);
  expect((await act({ action: 'read' })).locked).toBe(true);
});

const clientId = '123-demo.apps.googleusercontent.com';

it('requires a configured viewer, a valid Google token and the linked account, and revokes access', async () => {
  const { id, token, act } = await sample('Guest C');
  const scope = (await act({ action: 'demoSignIn' })).tab!.scope;
  const report = { action: 'submit', id: randomUUID(), revision: 0, entry: payment } as const;
  await act(report);
  expect((await act({ action: 'withdraw', id: report.id, revision: 1 })).tab?.updates[0].state).toBe(
    'withdrawn',
  );
  expect(await configurePortal(id, true, 'guest@gmail.com', scope)).toBe(true);
  const live = (command: Command) => runPortal(token, command, cookieStore, false);
  vi.stubEnv('PORTAL_GOOGLE_CLIENT_ID', '');
  try {
    expect(await hasPortal(token, false)).toBe(false);
    expect((await live({ action: 'request' })).locked).toBe(true);
    vi.stubEnv('PORTAL_GOOGLE_CLIENT_ID', clientId);
    vi.stubEnv('VERCEL_ENV', 'preview');
    expect(await hasPortal(token, false)).toBe(false);
    vi.stubEnv('VERCEL_ENV', 'production');
    expect((await live({ action: 'demoSignIn' })).tab).toBeUndefined();
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    signing.publicKey = publicKey;
    const signIn = async (nonce: string, changes: Record<string, unknown> = {}) => {
      const credential = await new SignJWT({
        sub: 'fixture',
        email: 'guest@gmail.com',
        email_verified: true,
        nonce,
        aud: clientId,
        iss: 'https://accounts.google.com',
        ...changes,
      })
        .setProtectedHeader({ alg: 'RS256' })
        .setIssuedAt()
        .setExpirationTime('3m')
        .sign(privateKey);
      return live({ action: 'google', credential });
    };
    const start = await live({ action: 'read' });
    expect(start.locked).toBe(true);
    expect(JSON.stringify(start)).not.toContain('guest@gmail.com');
    const nonce = start.google!.nonce;
    for (const bad of [
      { email: 'wrong@gmail.com' },
      { aud: 'other' },
      { email_verified: false },
      { nonce: 'wrong' },
      { iss: 'other' },
    ]) {
      expect((await signIn(nonce, bad)).tab).toBeUndefined();
    }
    const session = (await signIn(nonce)).tab!;
    expect(session.name).toBe('Guest C');
    await live({ action: 'logout' });
    expect((await signIn(nonce)).tab).toBeUndefined();
    const fresh = (await live({ action: 'read' })).google!.nonce;
    expect((await signIn(fresh, { sub: 'replacement' })).tab).toBeUndefined();
    expect((await signIn(fresh)).tab).toBeTruthy();
    expect(await configurePortal(id, true, null, session.scope)).toBe(true);
    const challenge = async () => (await live({ action: 'read' })).google!.nonce;
    const first = await challenge();
    expect((await signIn(first, { email_verified: false })).error).toBeTruthy();
    expect(await accessRequests(id)).toHaveLength(0);
    expect(await signIn(first)).toEqual({ approval: 'waiting' });
    expect((await live({ action: 'read' })).tab).toBeUndefined();
    const [pending] = await accessRequests(id);
    expect(pending.googleEmail).toBe('guest@gmail.com');
    expect((await decideAccess(id, pending.request, true)).error).toBeTruthy();
    expect((await decideGoogleAccess(randomUUID(), pending.request, true)).error).toBeTruthy();
    expect((await decideGoogleAccess(id, pending.request, false)).closed).toBe(true);
    const denied = await live({ action: 'approvalStatus' });
    expect(denied.approval).toBe('closed');
    expect(await signIn(denied.google!.nonce)).toEqual({ approval: 'waiting' });
    const [next] = await accessRequests(id);
    expect((await decideGoogleAccess(id, pending.request, true)).error).toBeTruthy();
    expect((await decideGoogleAccess(id, next.request, true)).closed).toBe(true);
    expect((await decideGoogleAccess(id, next.request, true)).error).toBeTruthy();
    expect(await accessRequests(id)).toHaveLength(0);
    const status = { action: 'approvalStatus' } as const;
    expect(
      (await runPortal(token, status, { get: () => undefined, set: () => {} }, false)).tab,
    ).toBeUndefined();
    const approved = (await live(status)).tab!;
    expect(approved.name).toBe('Guest C');
    await live({ action: 'logout' });
    expect((await live(status)).tab).toBeUndefined();
    const again = await challenge();
    expect((await signIn(again, { sub: 'replacement' })).tab).toBeUndefined();
    expect((await signIn(again)).tab).toBeTruthy();
    expect(await configurePortal(id, false, null, approved.scope)).toBe(true);
    expect((await live({ action: 'read' })).locked).toBe(true);
  } finally {
    vi.unstubAllEnvs();
  }
});

it('expires approval requests and invalidates them on revocation', async () => {
  const { id, act } = await sample('Waiting', 'approval');
  expect(await act({ action: 'demoSignIn' })).toEqual({ approval: 'waiting' });
  const [pending] = await accessRequests(id);
  await db
    .update(googleRequests)
    .set({ expiresAt: new Date(0) })
    .where(eq(googleRequests.personId, id));
  expect((await decideGoogleAccess(id, pending.request, true)).error).toBeTruthy();
  expect((await act({ action: 'approvalStatus' })).approval).toBe('closed');
  expect(await act({ action: 'demoSignIn' })).toEqual({ approval: 'waiting' });
  const [next] = await accessRequests(id);
  const [p] = await db.select().from(recipientPortals).where(eq(recipientPortals.personId, id));
  expect(await configurePortal(id, false, null, p.generation)).toBe(true);
  expect((await decideGoogleAccess(id, next.request, true)).error).toBeTruthy();
  expect((await act({ action: 'approvalStatus' })).tab).toBeUndefined();
});

it('binds a single-use code to one browser and rejects stale decisions, expiry, denial and repeated guesses', async () => {
  const { id, token, act } = await sample('Manual');
  const request = async () => {
    expect(await act({ action: 'request' })).toEqual({ manual: 'waiting' });
    return (await accessRequests(id))[0].request;
  };
  const first = await request();
  expect((await decideAccess(id, first, false)).closed).toBe(true);
  expect((await act({ action: 'requestStatus' })).manual).toBe('closed');
  const second = await request();
  expect((await decideAccess(id, first, true)).error).toBeTruthy();
  const { code } = await decideAccess(id, second, true);
  expect(code).toMatch(/^\d{6}$/);
  expect((await decideAccess(id, second, true)).code).toBeUndefined();
  const check = { action: 'verify', code: code! } as const;
  expect(
    (await runPortal(token, check, { get: () => undefined, set: () => {} }, true)).tab,
  ).toBeUndefined();
  expect(await act({ action: 'requestStatus' })).toEqual({ manual: 'issued' });
  expect((await act(check)).tab?.name).toBe('Manual');
  await act({ action: 'logout' });
  expect((await act(check)).tab).toBeUndefined();
  const old = await decideAccess(id, await request(), true);
  await db
    .update(recipientPortals)
    .set({ codeExpires: new Date(0) })
    .where(eq(recipientPortals.personId, id));
  expect((await act({ action: 'verify', code: old.code! })).tab).toBeUndefined();
  const next = await decideAccess(id, await request(), true);
  for (let i = 0; i < 5; i++) await act({ action: 'verify', code: '000000' });
  expect((await act({ action: 'verify', code: next.code! })).tab).toBeUndefined();
  expect(await accessRequests(id)).toHaveLength(0);
});

it('throttles live manual requests and supports people without Google accounts', async () => {
  const { id, token } = await sample('No Google', 'manual');
  expect((await runPortal(token, { action: 'demoSignIn' }, cookieStore, true)).tab).toBeUndefined();
  vi.stubEnv('PORTAL_GOOGLE_CLIENT_ID', clientId);
  vi.stubEnv('VERCEL_ENV', 'production');
  try {
    const live = (command: Command) => runPortal(token, command, cookieStore, false);
    expect((await live({ action: 'read' })).google).toBeUndefined();
    expect(await live({ action: 'request' })).toEqual({ manual: 'waiting' });
    const { request } = (await accessRequests(id))[0];
    await decideAccess(id, request, false);
    expect((await live({ action: 'request' })).error).toMatch(/wait/);
  } finally {
    vi.unstubAllEnvs();
  }
});
