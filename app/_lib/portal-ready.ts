import 'server-only';
import { isDemoMode } from '@/lib/demo-mode';
import { getBillLinkBase } from './bill-links';

export async function portalReady() {
  if (isDemoMode()) return true;
  const base = await getBillLinkBase();
  if (!base) return false;
  try {
    const response = await fetch(new URL('/api/portal-ready', base), {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(3000),
    });
    return response.ok && (await response.json()).ready === true;
  } catch {
    return false;
  }
}
