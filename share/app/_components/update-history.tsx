'use client';

import { useSyncExternalStore } from 'react';
import { money, statusLabel, type Entry, type Update } from '../../../lib/portal';

export function timestamp(value: string) {
  return new Date(value).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
}

const subscribe = () => () => {};
function LocalTime({ at }: { at: string }) {
  const local = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  return <time dateTime={at}>{local ? timestamp(at) : at.slice(0, 16).replace('T', ' ') + ' UTC'}</time>;
}
export function entryDate(date: string) {
  return new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}
export function EntrySummary({ entry: e, share }: { entry: Entry; share: string }) {
  return (
    <>
      <div className="portal-line">
        <strong>{e.name}</strong>
        <b>{money(e.amount)}</b>
      </div>
      <small>
        {entryDate(e.date)} · {e.kind === 'payment' ? 'Payment' : share + ' of ' + money(e.total)}
      </small>
      {e.note && <p>{e.note}</p>}
    </>
  );
}

export function UpdateHistory({ update, share }: { update: Update; share: string }) {
  return (
    <details className="updates-log">
      <summary>History ({update.events.length})</summary>
      <ol>
        {update.events.map((event, i) => (
          <li key={i}>
            <div className="portal-line">
              <strong>
                {event.state === 'pending'
                  ? event.note
                    ? 'Replied'
                    : i === 0
                      ? 'Submitted'
                      : 'Resubmitted'
                  : statusLabel[event.state]}
              </strong>
              <LocalTime at={event.at} />
            </div>
            {event.entry && (
              <>
                <p>
                  {event.entry.name} · {money(event.entry.amount)}
                  {event.entry.kind === 'expense'
                    ? ' (' + share + ' of ' + money(event.entry.total) + ')'
                    : ' payment'}{' '}
                  · {entryDate(event.entry.date)}
                </p>
                {event.entry.note && <p>{event.entry.note}</p>}
              </>
            )}
            {event.note && <p>{event.note}</p>}
          </li>
        ))}
      </ol>
    </details>
  );
}
