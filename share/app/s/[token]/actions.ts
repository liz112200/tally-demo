'use server';

import { cookies, headers } from 'next/headers';
import { runPortal } from '../../../portal-server';
import type { Command, PortalResult } from '../../../../lib/portal';

export async function portalAction(token: string, command: Command): Promise<PortalResult> {
  if (!(await headers()).get('origin')) return { locked: true };
  return runPortal(token, command, await cookies(), false);
}
