import { googleClientId } from '../../../google-identity';

export const dynamic = 'force-dynamic';
export function GET() {
  return Response.json({ ready: !!googleClientId() }, { headers: { 'Cache-Control': 'no-store' } });
}
