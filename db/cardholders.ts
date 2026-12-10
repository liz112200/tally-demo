import { and, eq, isNull, sql } from 'drizzle-orm';
import { db } from './index';
import { bankAccounts, cardholderAssignments, persons, transactions } from './schema';

// Never send raw bank metadata or use the account-level mask as a fallback.
// Only a four-digit per-transaction card identifier is usable here.
export const transactionCardEnding = sql<string>`btrim(${transactions.providerRaw}->>'account_owner')`;
const observed = (ledger: string) => and(eq(bankAccounts.ledgerAccountId, ledger), eq(bankAccounts.type, 'credit'),
  isNull(transactions.deletedAt), sql`${transactionCardEnding} ~ '^[0-9]{4}$'`);

export async function getCardholders(ledger: string) {
  const [rows, saved] = await Promise.all([
    db.select({ id: transactions.id, ending: transactionCardEnding }).from(transactions)
      .innerJoin(bankAccounts, eq(transactions.bankAccountId, bankAccounts.id)).where(observed(ledger)),
    db.select({ ending: cardholderAssignments.ending, personId: persons.id, name: persons.name, archivedAt: persons.deletedAt })
      .from(cardholderAssignments).innerJoin(persons, eq(persons.id, cardholderAssignments.personId))
      .where(eq(cardholderAssignments.ledgerAccountId, ledger)),
  ]);
  const mapping = new Map(saved.map(r => [r.ending, r]));
  return {
    byRow: new Map(rows.map(r => [r.id, r.ending])),
    cards: [...new Set([...rows.map(r => r.ending), ...mapping.keys()])].sort().map(ending => ({
      ending, personId: mapping.get(ending)?.personId ?? null,
    })),
    archived: saved.filter(r => r.archivedAt !== null).map(r => ({ id: r.personId, name: r.name, isOwner: false, archived: true })),
  };
}

export async function setCardholder(ledger: string, ending: string, personId: string | null) {
  return db.transaction(async tx => {
    const key = and(eq(cardholderAssignments.ledgerAccountId, ledger), eq(cardholderAssignments.ending, ending));
    if (personId === null) {
      await tx.delete(cardholderAssignments).where(key);
    } else {
      const [known] = await tx.select({ id: transactions.id }).from(transactions)
        .innerJoin(bankAccounts, eq(transactions.bankAccountId, bankAccounts.id)).where(and(observed(ledger), eq(transactionCardEnding, ending))).limit(1);
      if (!known) {
        const [saved] = await tx.select({ ending: cardholderAssignments.ending }).from(cardholderAssignments).where(key);
        if (!saved) return { error: 'This card ending has not been seen on this account.' } as const;
      }
      const [person] = await tx.select({ id: persons.id }).from(persons).where(and(eq(persons.id, personId), isNull(persons.deletedAt)));
      if (!person) return { error: 'Choose a current Tally person.' } as const;
      await tx.insert(cardholderAssignments).values({ ledgerAccountId: ledger, ending, personId })
        .onConflictDoUpdate({ target: [cardholderAssignments.ledgerAccountId, cardholderAssignments.ending], set: { personId } });
    }
    return { ok: true, message: `Cardholder assignment for ••${ending} saved.` } as const;
  });
}
