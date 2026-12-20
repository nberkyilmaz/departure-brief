import { useEffect, useState } from 'react';
import { CHART_NAME, FRESH_BRIEFING_MS, framesNear, GFA_PAGE, gfaAsks, REGION_NAME, touchesUS, US_GFA_PAGE, type GfaFrame } from './gfa.js';
import { hhmmZ, local } from './time.js';
import type { StoredBriefing } from './types.js';

type GfaState =
  | { readonly state: 'none' }
  | { readonly state: 'old' }
  | { readonly state: 'elsewhere' }
  | { readonly state: 'loading' }
  | { readonly state: 'failed' }
  | { readonly state: 'shown'; readonly frames: readonly GfaFrame[] };

/** One picture of each chart for each region the flight touches, in the order the fields come. */
function useGfa(stored: StoredBriefing, relay: string | null): GfaState {
  const asks = gfaAsks(stored);
  const key = asks.map((a) => `${a.site}@${a.at}`).join(' ');
  const old = Date.now() - Date.parse(stored.asOf) > FRESH_BRIEFING_MS;
  const [state, setState] = useState<GfaState>(asks.length === 0 ? { state: 'none' } : { state: 'loading' });

  useEffect(() => {
    if (asks.length === 0) return setState({ state: 'none' });
    if (old) return setState({ state: 'old' });
    if (relay === null) return setState({ state: 'elsewhere' });
    let live = true;
    setState({ state: 'loading' });
    const base = relay.replace(/\/+$/, '');
    Promise.all(
      asks.map(async (a) => {
        const res = await fetch(`${base}/cfps/?site=${encodeURIComponent(a.site)}&image=gfa`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return framesNear(await res.json(), a.at);
      }),
    ).then(
      (lists) => {
        if (!live) return;
        const seen = new Set<string>();
        const frames = lists.flat().filter((f) => {
          const k = `${f.region} ${f.chart}`;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
        setState({ state: 'shown', frames });
      },
      () => {
        if (live) setState({ state: 'failed' });
      },
    );
    return () => {
      live = false;
    };
    // The asks are made again each render; what they ask is the key.
  }, [key, old, relay]);

  return state;
}

const atTime = (iso: string): string => `${hhmmZ(iso)} (${local(iso)} local)`;

function Chart({ f }: { f: GfaFrame }) {
  const name = `${CHART_NAME[f.chart]}, ${REGION_NAME[f.region] ?? f.region}`;
  return (
    <figure className="gfa-chart">
      <a href={f.url} target="_blank" rel="noreferrer">
        <img src={f.url} width={758} height={609} loading="lazy" alt={`NAV CANADA's graphic area forecast: ${name}, for ${hhmmZ(f.validAt)}.`} />
      </a>
      <figcaption>
        <b>{CHART_NAME[f.chart]}</b> · {f.region} {REGION_NAME[f.region] ?? ''}
        <br />
        For {atTime(f.validAt)}. {f.amended ? 'Amended' : 'Issued'} {hhmmZ(f.madeAt)}.
      </figcaption>
    </figure>
  );
}

/**
 * NAV CANADA's area forecast charts for the time of the flight, beside the
 * briefing and not part of it: the rules never read them. Where they cannot
 * be shown, a link to where they are.
 */
export function GfaPanel({ stored, relay }: { stored: StoredBriefing; relay: string | null }) {
  const gfa = useGfa(stored, relay);
  const us = touchesUS(stored);
  if (gfa.state === 'none' && !us) return null;

  const nav = (
    <a href={GFA_PAGE} target="_blank" rel="noreferrer">
      NAV CANADA’s weather site
    </a>
  );
  const usLine = us && (
    <>
      {' '}
      For the American part of the flight, the{' '}
      <a href={US_GFA_PAGE} target="_blank" rel="noreferrer">
        Aviation Weather Center’s graphic forecasts
      </a>
      .
    </>
  );

  let body;
  switch (gfa.state) {
    case 'none':
      body = <p className="explain">The area forecast charts are not shown here for American fields.{usLine}</p>;
      break;
    case 'old':
      body = (
        <p className="explain">
          This briefing was made at {hhmmZ(stored.asOf)}, and the charts here would be newer than it. The ones for now are on {nav}.{usLine}
        </p>
      );
      break;
    case 'elsewhere':
      body = (
        <p className="explain">
          NAV CANADA’s area forecast charts for the time you fly are on {nav}.{usLine}
        </p>
      );
      break;
    case 'loading':
      body = (
        <p className="explain" role="status">
          Fetching NAV CANADA’s charts…
        </p>
      );
      break;
    case 'failed':
      body = (
        <p className="explain">
          The charts could not be fetched here. They are on {nav}.{usLine}
        </p>
      );
      break;
    case 'shown':
      body =
        gfa.frames.length === 0 ? (
          <p className="explain">
            No chart from the latest issue is within three hours of your flight yet. The ones out now are on {nav}.{usLine}
          </p>
        ) : (
          <>
            <p className="explain">
              NAV CANADA’s graphic area forecast from the latest issue, the picture nearest the time you fly. The briefing does not read these: they are
              here for what lies between the stations. Tap one for the full size, or see every issue on {nav}.{usLine}
            </p>
            <div className="gfa-charts">
              {gfa.frames.map((f) => (
                <Chart key={`${f.region}-${f.chart}`} f={f} />
              ))}
            </div>
          </>
        );
  }

  return (
    <section className="gfa" aria-labelledby="gfa-title">
      <h3 id="gfa-title">Area forecast</h3>
      {body}
    </section>
  );
}
