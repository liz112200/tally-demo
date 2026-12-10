'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireUser } from '@/app/_lib/session';
import { setCardholder } from '@/db/cardholders';
import type { ActionResult } from '@/lib/action-result';
import { attempt } from './attempt';

export async function saveCardholder(ledger: string, ending: string, personId: string | null): Promise<ActionResult> {
  await requireUser();
  const input = z.object({ ledger: z.uuid(), ending: z.string().regex(/^[0-9]{4}$/), personId: z.uuid().nullable() }).safeParse({ ledger, ending, personId });
  if (!input.success) return { error: 'Invalid cardholder assignment.' };
  return attempt('saveCardholder', async () => {
    const result = await setCardholder(ledger, ending, personId);
    if ('ok' in result) {
      revalidatePath(`/accounts/${ledger}`);
      revalidatePath('/insights');
    }
    return result;
  });
}
