import { emailReady } from '../../../portal-server';

export const dynamic = 'force-dynamic';
export function GET() {
  return Response.json({ ready: emailReady() }, { headers: { 'Cache-Control': 'no-store' } });
}
