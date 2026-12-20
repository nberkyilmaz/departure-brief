import { useEffect, useState } from 'react';
import { BriefingView } from './BriefingView.js';
import { DiffPanel } from './DiffPanel.js';
import { hrefFor } from './router.js';
import { diffSaved, earlierOf, openSaved, shareUrl, type Opened, type SavedEntry, type SavedList } from './saved.js';
import { hhmmZ, localClock } from './time.js';
import type { BriefingDiff, FlightPlanInput } from './types.js';

/** "3 h ago", "2 days ago": how far the weather has moved on since. */
function ago(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, (now - Date.parse(iso)) / 60_000);
  if (minutes < 2) return 'just now';
  if (minutes < 90) return `${Math.round(minutes)} min ago`;
  if (minutes < 36 * 60) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / 1440)} days ago`;
}

/** "Sat 20 Dec": a day, the way it is said, in this device's zone. */
function day(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

const routeOf = (e: { departure: string; destination: string; route: readonly string[] }) => [e.departure, ...e.route, e.destination].join(' → ');

/**
 * The link, and a way to pass it on. A phone has a share sheet, which is
 * where a pilot sends things from; elsewhere the link is copied.
 */
function ShareBox({ sha256 }: { sha256: string }) {
  const url = shareUrl(sha256);
  const [done, setDone] = useState<string | null>(null);
  async function share() {
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Departure Brief', url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setDone('Copied');
    } catch {
      // Cancelled, or the browser would not let the page write to the clipboard: the link is there to select by hand.
      setDone(null);
    }
  }
  return (
    <div className="share-box">
      <label className="share-link">
        <span>Link to this briefing</span>
        <input type="text" readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
      </label>
      <button type="button" onClick={() => void share()}>
        {done ?? 'Share the link'}
      </button>
    </div>
  );
}

/**
 * A briefing saved on the server, as its link opens it: for the pilot who
 * saved it, and for whoever they sent it to. Said first, before anything
 * else, is that it is a briefing from a moment that has passed.
 */
export function SharedBriefing({
  sha256,
  saved,
  nameOf,
  aerodromes,
  onBriefNow,
}: {
  sha256: string;
  saved: SavedList;
  nameOf: (id: string) => string | null;
  aerodromes?: readonly { id: string; lat: number; lon: number }[] | undefined;
  /** Brief the same flight with the reports the page holds now. */
  onBriefNow: (plan: FlightPlanInput) => void;
}) {
  const [opened, setOpened] = useState<Opened | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [diff, setDiff] = useState<{ d: BriefingDiff; since: SavedEntry } | null>(null);

  useEffect(() => {
    let live = true;
    setOpened(null);
    setMissing(false);
    setError(null);
    setDiff(null);
    if (!/^[0-9a-f]{64}$/.test(sha256)) {
      setMissing(true);
      return;
    }
    openSaved(sha256)
      .then((o) => {
        if (!live) return;
        if (!o) return setMissing(true);
        setOpened(o);
        const since = earlierOf(saved, o.briefing);
        if (since)
          diffSaved(sha256, since.sha256)
            .then((d) => live && d && setDiff({ d, since }))
            // What changed is worth having and not worth an error over.
            .catch(() => undefined);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
    // The list changing under an open briefing does not change the briefing.
  }, [sha256]);

  if (missing)
    return (
      <section className="saved-head">
        <h2>No such briefing</h2>
        <p className="explain">
          The server holds no briefing at this address. Check the link was copied whole; it ends in a code 64 characters long.{' '}
          <a href={hrefFor({ name: 'brief' })}>Brief a flight</a>
        </p>
      </section>
    );
  if (error)
    return (
      <section className="saved-head">
        <h2>Saved briefing</h2>
        <p className="error" role="alert">
          It couldn't be opened: {error}.
        </p>
      </section>
    );
  if (!opened)
    return (
      <p className="explain" role="status">
        Opening the saved briefing…
      </p>
    );

  const b = opened.briefing;
  const plan = b.document.plan;
  const departed = !(Date.parse(plan.departureTime) > Date.now());
  return (
    <>
      <section className="saved-head" aria-labelledby="saved-title">
        <p className="eyebrow">Saved briefing</p>
        <h2 id="saved-title">
          {routeOf(plan)}
          {plan.alternate ? <span className="muted"> · alternate {plan.alternate}</span> : null}
        </h2>
        <p className="saved-when">
          Departing {day(plan.departureTime)}, {hhmmZ(plan.departureTime)} ({localClock(plan.departureTime)}). Made {ago(b.asOf)}, at {hhmmZ(b.asOf)} on{' '}
          {day(b.asOf)}, from the reports the server fetched then.
        </p>
        <p className="saved-frozen" role="note">
          It stays as it was made. The weather has moved on since, so brief the flight again before you go.
        </p>
        <ShareBox sha256={b.sha256} />
        <p className="field-note">
          Anyone with the link can open it. It holds the flight, the minimums and the aircraft it was judged against, never the dates kept under
          Minimums.
        </p>
        <div className="actions">
          <button type="button" className="quiet" onClick={() => onBriefNow(plan)}>
            {departed ? 'Brief this route with today’s weather' : 'Brief this flight with the latest weather'}
          </button>
          <a href={hrefFor({ name: 'saved' })}>Your saved briefings</a>
        </div>
      </section>
      {diff && <DiffPanel d={diff.d} title={`Since you saved it at ${hhmmZ(diff.since.asOf)}`} />}
      <BriefingView stored={b} picture={opened.picture} nameOf={nameOf} aerodromes={aerodromes} saved />
    </>
  );
}

/**
 * The briefings this browser has saved, newest first. Kept here and nowhere
 * else, because there are no accounts: the server holds the briefings, and
 * only this list knows which of them were yours.
 */
export function SavedBriefings({ saved, onForget }: { saved: SavedList; onForget: (sha256: string) => void }) {
  return (
    <section className="saved-page">
      <h2>Saved briefings</h2>
      <p className="explain">
        Every briefing you save is kept on the server under its own link, and listed here, in this browser only. Save the same flight again later and
        its page shows what changed since.
      </p>
      {saved.entries.length === 0 ? (
        <p className="empty">
          Nothing saved yet. Brief a flight, then press <b>Save and share</b>. <a href={hrefFor({ name: 'brief' })}>Brief a flight</a>
        </p>
      ) : (
        <>
          <ul className="saved-list">
            {saved.entries.map((e) => (
              <li key={e.sha256}>
                <a href={hrefFor({ name: 'shared', sha256: e.sha256 })}>
                  <b>{routeOf(e)}</b>
                  <span className="muted">
                    departs {day(e.departureTime)} {hhmmZ(e.departureTime)} · made {ago(e.asOf)}
                  </span>
                </a>
                <button type="button" className="quiet" onClick={() => onForget(e.sha256)} aria-label={`Take ${routeOf(e)} off this list`}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
          <p className="field-note">Removing one takes it off this list. The server keeps it, so a link you sent still opens.</p>
        </>
      )}
    </section>
  );
}

/** The last few, under the flight form, so a pilot coming back finds what they saved. */
export function RecentSaved({ saved }: { saved: SavedList }) {
  if (saved.entries.length === 0) return null;
  return (
    <section className="recent-saved">
      <h3>Saved before</h3>
      <ul className="saved-list">
        {saved.entries.slice(0, 3).map((e) => (
          <li key={e.sha256}>
            <a href={hrefFor({ name: 'shared', sha256: e.sha256 })}>
              <b>{routeOf(e)}</b>
              <span className="muted">
                departs {day(e.departureTime)} {hhmmZ(e.departureTime)} · made {ago(e.asOf)}
              </span>
            </a>
          </li>
        ))}
      </ul>
      {saved.entries.length > 3 && <a href={hrefFor({ name: 'saved' })}>All {saved.entries.length}</a>}
    </section>
  );
}
