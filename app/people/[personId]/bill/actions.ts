'use server';

import { z } from 'zod';
import { and, eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { paperSettingsSchema } from '@/app/_lib/schema';
import { requireUser } from '@/app/_lib/session';
import { getBillLinkBase } from '@/app/_lib/bill-links';
import { billHref } from '@/lib/share-summary';
import { compareBills, composeBill } from '@/lib/bill-review';
import { billDesigns, type BillDesign } from '@/lib/bill-design';
import { db } from '@/db';
import { readBillReview } from '@/db/bill-review';
import { insertShareLink } from '@/db/queries';
import { shareLinks } from '@/db/schema';

const inputSchema = z.object({
  personId: z.uuid(), requestId: z.uuid(), compareId: z.union([z.uuid(), z.literal('')]),
  preferences: z.object({
    format: z.enum(['running', 'outstanding']).optional(),
    showPrevious: z.boolean(), showItems: z.boolean(), showPayments: z.boolean(),
    showLink: z.boolean(), showAllocations: z.boolean(),
    // A stale editor that never previewed products must not disclose them.
    showProducts: z.boolean().default(false), expandProducts: z.boolean().default(false),
  }).optional(), // Already-open editors from before format selection.
  selected: z.array(z.uuid()).max(1000), version: z.string().length(64),
  paperSettings: paperSettingsSchema.optional(),
  paper: z.enum(Object.keys(billDesigns) as [BillDesign, ...BillDesign[]]), grouped: z.boolean(),
});

export async function publishReviewedBill(input: unknown) {
  await requireUser();
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { error: 'Check the bill settings and choose up to 1,000 items.' };
  const base = await getBillLinkBase();
  if (base === null) return { error: 'Bill site unavailable.' };
  const draft = parsed.data;
  const existing = () => db.select({ token: shareLinks.token }).from(shareLinks)
    .where(and(eq(shareLinks.id, draft.requestId), eq(shareLinks.reviewPersonId, draft.personId))).limit(1);
  const saved = async (token: string) => {
    revalidatePath('/people/shared-bills');
    return { href: billHref(base, token) };
  };
  try {
    const [prior] = await existing();
    if (prior) return saved(prior.token);
    const result = await db.transaction(async tx => {
      const latest = await readBillReview(tx, draft.personId);
      if (!latest || latest.version !== draft.version) return { stale: true as const };
      const comparison = compareBills(latest.data, draft.compareId);
      const selected = new Set(draft.selected);
      if (draft.preferences?.format === 'running' && (!comparison.previous || comparison.previous !== latest.data.bills[0])) {
        return { stale: true as const };
      }
      const { snapshot, sources, reviewState, canPublish } = composeBill(latest.data, comparison, selected, draft.paper, draft.grouped, new Date(), draft.preferences);
      if (!canPublish) return { empty: true as const };
      if (sources.length !== selected.size || (draft.compareId && !comparison.previous)) return { stale: true as const };
      return insertShareLink({ ...snapshot, paperSettings: draft.paperSettings, reviewState, review: { personId: draft.personId, sources, requestId: draft.requestId } }, tx);
    }, { isolationLevel: 'repeatable read' });
    if ('empty' in result) return { error: 'Include items or new payment activity to create a bill.' };
    if ('stale' in result) return { stale: true as const, error: 'The balance or bill history changed. Refresh the draft to review it.' };
    return saved(result.token);
  } catch {
    const [retry] = await existing();
    if (retry) return saved(retry.token);
    return { error: 'Couldn’t create the link. Your selection is still here.' };
  }
}

const matchSchema = z.object({
  personId: z.uuid(), billId: z.uuid(), line: z.int().nonnegative(),
  shareId: z.union([z.uuid(), z.literal('reopen')]).nullable(), version: z.string().length(64),
});

export async function confirmOlderBillItem(input: unknown) {
  await requireUser();
  const parsed = matchSchema.safeParse(input);
  if (!parsed.success) return { error: 'This match is unavailable.' };
  const { personId, billId, line, shareId, version } = parsed.data;
  try {
    return await db.transaction(async tx => {
      const latest = await readBillReview(tx, personId);
      const bill = latest?.data.bills.find(b => b.id === billId);
      const entry = bill?.items[line];
      const candidates = entry?.candidates ?? entry?.alternatives ?? [];
      const reopen = shareId === 'reopen';
      const canDismiss = shareId === null && Boolean(entry?.source);
      const canReopen = reopen && Boolean(entry?.source || entry?.skipped);
      if (!latest || latest.version !== version || !bill || !entry?.editableMatch ||
          !(canReopen || canDismiss || (!reopen && candidates.length))) {
        return { stale: true, error: 'The bill history changed. Refresh to review the latest matches.' };
      }
      const match = candidates.find(candidate => candidate.shareId === shareId);
      if (!reopen && shareId !== null && !match) return { error: 'Choose an expense from this list.' };
      const sources = bill.items.map((item, i) => {
        if (i === line && reopen) return { reconsider: true as const };
        if (i === line) return match ?? { skipped: true as const };
        return item.source ?? (item.skipped ? { skipped: true as const } : item.reconsider ? { reconsider: true as const } : null);
      });
      // Owner-only metadata. Published amounts, line text and tokens stay frozen.
      await tx.update(shareLinks).set({ reviewPersonId: personId, reviewSources: sources }).where(eq(shareLinks.id, billId));
      const review = await readBillReview(tx, personId);
      if (!review) throw new Error('Person unavailable');
      return { review };
    }, { isolationLevel: 'repeatable read' });
  } catch {
    return { stale: true, error: 'Couldn’t save this match. Refresh to try again.' };
  }
}
