'use server';

import { requireUser } from '@/app/_lib/session';
import { cookies, headers } from 'next/headers';
import { runPortal } from '@/share/portal-server';
import type { Command, PortalResult } from '@/lib/portal';
import { isDemoMode } from '@/lib/demo-mode';
import { assertSafeEnvironment } from '@/lib/deploy-guard';

export async function portalAction(token: string, command: Command): Promise<PortalResult> {
  await requireUser();
  if (!isDemoMode()) return { locked: true };
  assertSafeEnvironment(process.env, 'access demo portal');
  if (!(await headers()).get('origin')) return { locked: true };
  return runPortal(token, command, await cookies(), true);
}
