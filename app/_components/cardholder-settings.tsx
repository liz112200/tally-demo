'use client';

import { useState } from 'react';
import { saveCardholder } from '@/app/_actions/cardholders';
import type { HolderCard, HolderPerson, HolderSetup } from '@/lib/statement-spending';
import { useAction } from './page-result';

function CardEnding({ ledger, card, people }: { ledger: string; card: HolderCard; people: HolderPerson[] }) {
  const { run, pending } = useAction();
  const [value, setValue] = useState(card.personId ?? '');
  return <form className="flex flex-wrap items-center gap-2 py-1" onSubmit={e => {
    e.preventDefault();
    run(() => saveCardholder(ledger, card.ending, value || null));
  }}>
    <label htmlFor={'holder-' + card.ending} className="min-w-20 font-mono">••{card.ending}</label>
    <select id={'holder-' + card.ending} className="min-h-9 max-w-full rounded-md border bg-background px-2" disabled={pending}
      value={value} onChange={e => setValue(e.target.value)}>
      <option value="">Unassigned</option>
      {people.filter(p => !p.archived || p.id === card.personId).map(p =>
        <option key={p.id} value={p.id} disabled={p.archived}>{p.name}{p.isOwner ? ' (me)' : p.archived ? ' (archived)' : ''}</option>)}
    </select>
    <button type="submit" aria-label={'Save assignment for ' + card.ending} disabled={pending || value === (card.personId ?? '')}
      className="min-h-9 rounded-md border px-3 font-medium disabled:opacity-40">{pending ? 'Saving…' : 'Save'}</button>
  </form>;
}

export function CardholderSettings({ ledger, setup }: { ledger: string; setup: HolderSetup }) {
  return <section id="cardholders" className="scroll-mt-4 space-y-2 rounded-xl border bg-card p-4 text-sm">
    <h2 className="text-base font-semibold">Cardholders</h2>
    <p className="text-muted-foreground">Assign each card ending to the person who uses it. This applies to past and future charges. Insights excludes another cardholder’s purchases from My share unless a saved split gives you a share. Your splits and balances stay unchanged.</p>
    {setup.cards.map(card => <CardEnding key={card.ending + ':' + card.personId} ledger={ledger} card={card} people={setup.people} />)}
    <a href="/people" className="inline-block py-1 text-xs underline">Manage people</a>
  </section>;
}
