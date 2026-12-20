/**
 * The area forecast charts, read from what NAV CANADA answered for St.
 * Catharines and Vancouver on the morning of 20 December 2026: three
 * issues each, the latest made at 0525Z for 06Z, 12Z and 18Z, and an
 * older one with two of its turbulence pictures amended.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { framesNear, gfaAsks, GFA_IMAGES, GFA_PAGE, touchesUS, US_GFA_PAGE } from '../src/gfa.js';
import { GfaPanel } from '../src/GfaPanel.js';
import type { StoredBriefing } from '../src/types.js';

const FIXTURES = join(__dirname, '..', '..', '..', 'packages', 'core', 'test', 'fixtures', 'fetch', 'navcanada', 'gfa', '2026-12-20');
const answer = (site: string): { data: { text: string }[] } => JSON.parse(readFileSync(join(FIXTURES, `${site}.json`), 'utf8'));
const at = (iso: string): number => Date.parse(iso);
const RELAY = 'https://relay.example';
const NOW = '2026-12-20T11:30:00Z';

/** The recorded briefing, moved to this morning: St. Catharines to Buttonville with Hamilton as the alternate. */
function briefing(over: { asOf?: string; points?: [string, string][]; alternate?: [string, string] | null } = {}): StoredBriefing {
  const recorded = JSON.parse(readFileSync(join(__dirname, '..', 'public', 'demo', 'briefing.json'), 'utf8')) as StoredBriefing;
  const b = recorded.document.briefing;
  const point = ([waypoint, time]: [string, string]) => ({ ...b.points[0]!, waypoint, at: time });
  const points = (over.points ?? [
    ['CYSN', '2026-12-20T15:00:00.000Z'],
    ['CYKF', '2026-12-20T15:30:00.000Z'],
  ]).map(point);
  const alternate = over.alternate === null ? null : point(over.alternate ?? ['CYHM', '2026-12-20T15:45:00.000Z']);
  return { ...recorded, asOf: over.asOf ?? '2026-12-20T11:20:00.000Z', document: { ...recorded.document, briefing: { ...b, points, alternate } } };
}

describe('the picture nearest a time', () => {
  it('takes the latest issue and the frame nearest the time, for each chart', () => {
    const frames = framesNear(answer('CYSN'), at('2026-12-20T16:10:00Z'));
    expect(frames).toEqual([
      { region: 'GFACN33', chart: 'CLDWX', validAt: '2026-12-20T18:00:00.000Z', madeAt: '2026-12-20T05:25:47.564Z', amended: false, url: `${GFA_IMAGES}74165374.image` },
      { region: 'GFACN33', chart: 'TURBC', validAt: '2026-12-20T18:00:00.000Z', madeAt: '2026-12-20T05:25:47.315Z', amended: false, url: `${GFA_IMAGES}74165372.image` },
    ]);
    expect(framesNear(answer('CYSN'), at('2026-12-20T07:00:00Z')).map((f) => f.url)).toEqual([`${GFA_IMAGES}74165342.image`, `${GFA_IMAGES}74165347.image`]);
  });

  it('never goes back to an older issue for a time the latest one covers', () => {
    // The 00Z issue has a picture for 12Z too, made six hours earlier.
    const twelve = framesNear(answer('CYSN'), at('2026-12-20T12:00:00Z'));
    expect(twelve.map((f) => f.url)).toEqual([`${GFA_IMAGES}74165362.image`, `${GFA_IMAGES}74165364.image`]);
  });

  it('shows the amendment of a picture, not the picture it replaced', () => {
    // Without the 06Z issue, the 00Z issue is the latest, and its turbulence chart for 00Z was drawn three times.
    const cysn = answer('CYSN');
    const older = {
      ...cysn,
      data: cysn.data.map((d) => {
        const t = JSON.parse(d.text) as { frame_lists: { sv: string }[] };
        return { ...d, text: JSON.stringify({ ...t, frame_lists: t.frame_lists.filter((l) => l.sv !== '2026-12-20T06:00:00') }) };
      }),
    };
    const turbulence = framesNear(older, at('2026-12-20T01:00:00Z')).find((f) => f.chart === 'TURBC');
    expect(turbulence).toMatchObject({ url: `${GFA_IMAGES}74160629.image`, madeAt: '2026-12-20T01:44:11.529Z', amended: true });
  });

  it('shows nothing for a time more than three hours past the last picture', () => {
    expect(framesNear(answer('CYSN'), at('2026-12-20T21:00:00Z'))).toHaveLength(2);
    expect(framesNear(answer('CYSN'), at('2026-12-20T21:01:00Z'))).toEqual([]);
  });

  it('knows the region from the answer, not from the aerodrome', () => {
    expect(framesNear(answer('CYVR'), at('2026-12-20T12:00:00Z')).map((f) => `${f.region} ${f.chart}`)).toEqual(['GFACN31 CLDWX', 'GFACN31 TURBC']);
  });

  it('makes nothing of an answer it does not recognise', () => {
    expect(framesNear(null, 0)).toEqual([]);
    expect(framesNear({ meta: {}, data: [], messages: [{ type: 'error', message: 'alpha.geomInvalid' }] }, 0)).toEqual([]);
    expect(framesNear({ data: [{ text: 'not json' }, { text: '{"sub_product":"SIGWX","geography":"X","frame_lists":[]}' }] }, 0)).toEqual([]);
  });
});

describe('which fields to ask about, and for when', () => {
  it('asks about each Canadian field at the middle of the flight, and the alternate at its own time', () => {
    const middle = at('2026-12-20T15:15:00Z');
    expect(gfaAsks(briefing())).toEqual([
      { site: 'CYSN', at: middle },
      { site: 'CYKF', at: middle },
      { site: 'CYHM', at: at('2026-12-20T15:45:00Z') },
    ]);
  });

  it('leaves the American fields to the Aviation Weather Center', () => {
    const across = briefing({ points: [['CYSN', '2026-12-20T15:00:00.000Z'], ['KBUF', '2026-12-20T15:40:00.000Z']], alternate: ['KIAG', '2026-12-20T15:55:00.000Z'] });
    expect(gfaAsks(across).map((a) => a.site)).toEqual(['CYSN']);
    expect(touchesUS(across)).toBe(true);
    expect(touchesUS(briefing())).toBe(false);
  });
});

describe('the area forecast panel', () => {
  let asked: string[];

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW));
    asked = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      asked.push(url);
      const site = /site=([A-Z0-9]{4})&image=gfa$/.exec(url)?.[1];
      if (!url.startsWith(`${RELAY}/cfps/?`) || !site) return new Response('{"error":"not something this relay carries"}', { status: 404 });
      return new Response(readFileSync(join(FIXTURES, `${site === 'CYVR' ? 'CYVR' : 'CYSN'}.json`), 'utf8'));
    }) as typeof fetch;
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('shows one picture of each chart for the region, at the time of the flight', async () => {
    render(<GfaPanel stored={briefing()} relay={RELAY} />);
    expect(screen.getByRole('status').textContent).toMatch(/Fetching NAV CANADA/);
    const pictures = await screen.findAllByRole('img');
    // Three fields, one region: two pictures, not six.
    expect(pictures.map((p) => p.getAttribute('src'))).toEqual([`${GFA_IMAGES}74165374.image`, `${GFA_IMAGES}74165372.image`]);
    expect(pictures[0]!.getAttribute('alt')).toBe("NAV CANADA's graphic area forecast: Clouds and weather, Ontario and Quebec, for 18:00Z.");
    expect(pictures[0]!.closest('a')?.getAttribute('href')).toBe(`${GFA_IMAGES}74165374.image`);
    expect(screen.getByText(/Icing, turbulence and freezing level/).closest('figcaption')?.textContent).toMatch(/For 18:00Z .*Issued 05:25Z\./);
    expect(asked).toEqual(['CYSN', 'CYKF', 'CYHM'].map((s) => `${RELAY}/cfps/?site=${s}&image=gfa`));
  });

  it('shows each region a flight is in', async () => {
    render(<GfaPanel stored={briefing({ points: [['CYVR', '2026-12-20T14:00:00.000Z'], ['CYSN', '2026-12-20T20:00:00.000Z']], alternate: null })} relay={RELAY} />);
    const pictures = await screen.findAllByRole('img');
    expect(pictures.map((p) => p.getAttribute('alt')?.replace("NAV CANADA's graphic area forecast:", ''))).toEqual([
      ' Clouds and weather, Pacific, for 18:00Z.',
      ' Icing, turbulence and freezing level, Pacific, for 18:00Z.',
      ' Clouds and weather, Ontario and Quebec, for 18:00Z.',
      ' Icing, turbulence and freezing level, Ontario and Quebec, for 18:00Z.',
    ]);
  });

  it('links to NAV CANADA when the relay does not carry the charts', async () => {
    render(<GfaPanel stored={briefing()} relay="https://old-relay.example" />);
    await waitFor(() => expect(screen.getByText(/could not be fetched here/)).toBeTruthy());
    expect(screen.queryAllByRole('img')).toEqual([]);
    expect(screen.getByRole('link', { name: /NAV CANADA’s weather site/ }).getAttribute('href')).toBe(GFA_PAGE);
  });

  it('does not put the charts for now beside a briefing made hours ago', () => {
    render(<GfaPanel stored={briefing({ asOf: '2026-12-20T06:00:00.000Z' })} relay={RELAY} />);
    expect(screen.getByText(/This briefing was made at 06:00Z/)).toBeTruthy();
    expect(asked).toEqual([]);
  });

  it('only links to the charts where the page has no relay', () => {
    render(<GfaPanel stored={briefing()} relay={null} />);
    expect(screen.getByRole('link', { name: /NAV CANADA’s weather site/ }).getAttribute('href')).toBe(GFA_PAGE);
    expect(asked).toEqual([]);
  });

  it('says where it has no charts for the time of the flight yet', async () => {
    render(<GfaPanel stored={briefing({ points: [['CYSN', '2026-12-21T09:00:00.000Z'], ['CYKF', '2026-12-21T09:30:00.000Z']], alternate: null })} relay={RELAY} />);
    await waitFor(() => expect(screen.getByText(/No chart from the latest issue is within three hours of your flight yet/)).toBeTruthy());
  });

  it('sends the American part of a flight to the Aviation Weather Center, and asks nothing for an American flight', () => {
    render(<GfaPanel stored={briefing({ points: [['KBUF', '2026-12-20T15:00:00.000Z'], ['KROC', '2026-12-20T15:30:00.000Z']], alternate: null })} relay={RELAY} />);
    expect(screen.getByRole('link', { name: /Aviation Weather Center’s graphic forecasts/ }).getAttribute('href')).toBe(US_GFA_PAGE);
    expect(asked).toEqual([]);
  });
});
