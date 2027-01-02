import 'server-only';
import { randomInt } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { codeVerifier } from '@/lib/portal-code';
import { db } from './index';

export type AccessRequest = {
  person: string;
  name: string;
  request: string;
  issued: boolean;
  at: string;
};

export function accessRequests(person?: string) {
  return db.execute<AccessRequest>(sql`
    select p.person_id as person, b.name, p.request_hash as request,
      p.code_hash is not null as issued, p.sent_at::text as at
    from recipient_portals p join portal_receipts b on b.id=p.code_bill and b.person_id=p.person_id
    where p.request_hash is not null and p.code_expires>now()
      ${person ? sql`and p.person_id=${person}` : sql``}
    order by p.sent_at desc`);
}

export type AccessDecision = { error?: string; code?: string; expires?: number; closed?: boolean };

export async function decideAccess(
  person: string,
  request: string,
  issue: boolean,
): Promise<AccessDecision> {
  return db.transaction(async (tx) => {
    const [row] = await tx.execute(sql`select p.code_hash from recipient_portals p
      join portal_receipts b on b.id=p.code_bill and b.person_id=p.person_id
      where p.person_id=${person} and p.request_hash=${request} and p.code_expires>now()
      for update of p`);
    if (!row) return { error: 'Request expired. Refresh to continue.' };
    if (!issue) {
      await tx.execute(sql`update recipient_portals set request_hash=null,code_hash=null,code_bill=null,
        code_expires=null where person_id=${person}`);
      return { closed: true };
    }
    if (row.code_hash) return { error: 'A code has already been issued.' };
    const code = randomInt(100000, 1000000).toString();
    const verifier = (await codeVerifier(code, request)).toString('hex');
    const [updated] = await tx.execute(sql`update recipient_portals set code_hash=${verifier},
      code_expires=now()+interval '5 minutes',attempts=0 where person_id=${person}
      returning extract(epoch from code_expires)*1000 as expires`);
    return { code, expires: Number(updated.expires) };
  });
}
