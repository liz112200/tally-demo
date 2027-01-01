import { money, statusLabel, type Entry, type Update } from '../../../lib/portal';

export function timestamp(value: string) {
  return new Date(value).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
}

export function EntrySummary({ entry: e, share }: { entry: Entry; share: string }) {
  return (
    <>
      <div className="portal-line">
        <strong>{e.name}</strong>
        <b>{money(e.amount)}</b>
      </div>
      <small>
        {e.date} · {e.kind === 'payment' ? 'Payment' : share + ' of ' + money(e.total)}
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
            <strong>
              {event.state === 'pending'
                ? i === 0
                  ? 'Submitted'
                  : 'Resubmitted'
                : statusLabel[event.state]}
            </strong>
            <time suppressHydrationWarning dateTime={event.at}>
              {timestamp(event.at)}
            </time>
            {event.entry && <EntrySummary entry={event.entry} share={share} />}
            {event.note && <p>{event.note}</p>}
          </li>
        ))}
      </ol>
    </details>
  );
}
