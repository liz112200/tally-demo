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
  googleEmail: string | null;
  at: string;
};

export function accessRequests(person?: string) {
  return db.execute<AccessRequest>(sql`
    select person,name,request,issued,stamp::text as at, email as "googleEmail" from (
      select p.person_id as person, b.name, p.request_hash as request,
        p.code_hash is not null as issued, p.sent_at as stamp, null::text as email
      from recipient_portals p join portal_receipts b on b.id=p.code_bill and b.person_id=p.person_id
      where p.request_hash is not null and p.code_expires>now()
      union all
      select r.person_id, b.name, r.hash, false, r.created_at, r.email
      from portal_google_requests r join portal_receipts b on b.id=r.bill_id and b.person_id=r.person_id
      join recipient_portals p on p.person_id=r.person_id and p.generation=r.generation
      where p.google_approval and p.google_subject is null and r.expires_at>now()
    ) requests
    ${person ? sql`where person=${person}` : sql``}
    order by stamp desc`);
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

// The form carries only the request hash. The verified identity comes from the locked request.
export async function decideGoogleAccess(
  person: string,
  request: string,
  approve: boolean,
): Promise<AccessDecision> {
  return db.transaction(async (tx) => {
    const [portal] = await tx.execute(sql`select generation from recipient_portals
      where person_id=${person} and enabled and google_approval and google_subject is null for update`);
    const [match] = portal
      ? await tx.execute<{ email: string; subject: string }>(sql`
      select r.email,r.subject from portal_google_requests r
      join portal_receipts b on b.id=r.bill_id and b.person_id=r.person_id
      join share_links l on l.id=b.id and l.revoked_at is null
      where r.person_id=${person} and r.generation=${portal.generation} and r.hash=${request}
      and r.expires_at>now() for share of l`)
      : [];
    if (!match) return { error: 'Request expired or already reviewed.' };
    if (approve) {
      await tx.execute(sql`update recipient_portals set email=${match.email},google_subject=${match.subject}
        where person_id=${person}`);
      // Keep only the approved browser's short-lived proof until it is redeemed.
      await tx.execute(
        sql`delete from portal_google_requests where person_id=${person} and hash<>${request}`,
      );
    } else {
      await tx.execute(
        sql`delete from portal_google_requests where person_id=${person} and hash=${request}`,
      );
    }
    return { closed: true };
  });
}
