import { randomUUID } from 'node:crypto';
import { it, expect, vi } from 'vitest';
import { configurePortal, decide, getTotals, inbox } from './portal';
import { insertShareLink, getShareLinkByToken, revokeSharedBill } from './queries';
import { account, person, owner, ptxn, row, split, sync } from './test/fixtures';
import { cookieStore } from './test/request';
import { runPortal, hasPortal } from '@/share/portal-server';
import { net, project, type Command, type Entry } from '@/lib/portal';

vi.mock('next/cache', () => ({ revalidatePath: () => {} }));

async function sample(name: string) {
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
  expect(await configurePortal(id, true, null, '')).toBe(true);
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
  const code = (await act({ action: 'request' })).demoCode!;
  await act({ action: 'verify', code });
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
  const { demoCode } = await act({ action: 'request' });
  expect(demoCode).toBeTruthy();
  expect((await act({ action: 'verify', code: '000000' })).error).toBeTruthy();
  const signed = await act({ action: 'verify', code: demoCode! });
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

it('keeps email verification separate, rate limits codes, and revokes sessions', async () => {
  const { id, token, act } = await sample('Guest C');
  const scope = (await act({ action: 'verify', code: (await act({ action: 'request' })).demoCode! })).tab!
    .scope;
  const report = { action: 'submit', id: randomUUID(), revision: 0, entry: payment } as const;
  await act(report);
  const withdrawn = await act({ action: 'withdraw', id: report.id, revision: 1 });
  expect(withdrawn.tab?.updates[0].state).toBe('withdrawn');
  expect(await configurePortal(id, false, null, scope)).toBe(true);
  expect((await act({ action: 'read' })).locked).toBe(true);
  const fetcher = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal('fetch', fetcher);
  vi.stubEnv('RESEND_API_KEY', '');
  try {
    expect(await hasPortal(token, false)).toBe(false);
    const { db } = await import('./index');
    const { recipientPortals } = await import('./schema');
    const { eq } = await import('drizzle-orm');
    const [portal] = await db.select().from(recipientPortals).where(eq(recipientPortals.personId, id));
    expect(await configurePortal(id, true, 'guest@example.invalid', portal.generation)).toBe(true);
    const live = (command: Command) => runPortal(token, command, cookieStore, false);
    expect(await live({ action: 'request' })).toMatchObject({ locked: true });
    vi.stubEnv('RESEND_API_KEY', 'test-only');
    vi.stubEnv('PORTAL_FROM', 'test@example.invalid');
    vi.stubEnv('VERCEL_ENV', 'production');
    await db.update(recipientPortals).set({ sentAt: null }).where(eq(recipientPortals.personId, id));
    expect(await live({ action: 'request' })).toEqual({});
    expect((await live({ action: 'request' })).error).toContain('wait');
    expect(fetcher).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetcher.mock.calls[0][1].body);
    expect(body.to).toEqual(['guest@example.invalid']);
    const code = body.text.match(/\d{6}/)[0];
    expect((await live({ action: 'verify', code })).tab?.name).toBe('Guest C');
    await live({ action: 'logout' });
    expect((await live({ action: 'verify', code })).tab).toBeUndefined();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
