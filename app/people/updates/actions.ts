'use server';

import { revalidatePath } from 'next/cache';
import { requireUser } from '@/app/_lib/session';
import { portalReady } from '@/app/_lib/portal-ready';
import { isDemoMode } from '@/lib/demo-mode';
import { decideAccess, type AccessDecision } from '@/db/portal-access';
import { configurePortal, decide, uuid } from '@/db/portal';

function refresh() {
  for (const path of ['/people', '/people/updates', '/insights']) revalidatePath(path);
  return '';
}

export async function accessAction(_: string, data: FormData) {
  await requireUser();
  const id = String(data.get('person'));
  const enabled = data.get('mode') === 'enable';
  const email = String(data.get('email') ?? '')
    .trim()
    .toLowerCase();
  if (!uuid.test(id)) return 'Select a person.';
  if (enabled) {
    if (!data.has('consent')) return 'Confirm what you want to share.';
    if (!(await portalReady())) return 'Set up Google Sign-In on the viewer first.';
    if (
      !isDemoMode() &&
      email &&
      (email.length > 254 || !/^[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+$/.test(email))
    )
      return 'Check the email address.';
  }
  const ok = await configurePortal(
    id,
    enabled,
    enabled && !isDemoMode() && email ? email : null,
    String(data.get('generation') ?? ''),
  );
  if (!ok) return 'Settings changed. Refresh to continue.';
  return refresh();
}

export async function accessRequestAction(_: AccessDecision, data: FormData): Promise<AccessDecision> {
  await requireUser();
  const person = String(data.get('person')),
    request = String(data.get('request')),
    mode = data.get('mode');
  if (
    !uuid.test(person) ||
    !/^[a-f0-9]{64}$/.test(request) ||
    (mode !== 'issue' && mode !== 'deny') ||
    !(await portalReady())
  )
    return { error: 'Access request unavailable.' };
  const result = await decideAccess(person, request, mode === 'issue');
  revalidatePath('/people/updates');
  return result;
}

export async function reviewAction(_: string, data: FormData) {
  await requireUser();
  const get = (key: string) => String(data.get(key) ?? '').trim();
  try {
    const error = await decide({
      id: get('id'),
      person: get('person'),
      revision: Number(get('revision')),
      note: get('note'),
      decision: get('decision'),
      received: data.has('received'),
      match: get('match'),
      balance: get('balance'),
    });
    if (error) return error;
  } catch {
    return 'Could not save. Refresh and check your matches.';
  }
  return refresh();
}
