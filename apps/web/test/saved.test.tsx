/**
 * Saving a briefing and opening it from its link.
 *
 * The server is stood in for by `fetch`, answering the way the API does.
 * The API's address is a build-time setting, so it is set before the
 * modules that read it are loaded.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredBriefing } from '../src/types.js';

const API = 'https://api.example.test';
vi.stubEnv('VITE_API', `${API}/`);

const saved = await import('../src/saved.js');
const { SharedBriefing, SavedBriefings } = await import('../src/SavedPages.js');

const recorded = JSON.parse(readFileSync(join(__dirname, '..', 'public', 'demo', 'briefing.json'), 'utf8')) as StoredBriefing;
/** The same flight saved an hour earlier, as a second briefing to compare with. */
const earlier = { ...recorded, sha256: 'e'.repeat(64), asOf: '2026-09-18T23:52:00.000Z' };

let asked: { url: string; init?: RequestInit }[] = [];

beforeAll(() => {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    asked.push({ url, ...(init ? { init } : {}) });
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (url === `${API}/api/briefings/${recorded.sha256}`) return json({ ...recorded, picture: null });
    if (url === `${API}/api/briefings/${recorded.sha256}/diff?against=${earlier.sha256}`)
      return json({ from: { sha256: earlier.sha256, asOf: earlier.asOf }, to: { sha256: recorded.sha256, asOf: recorded.asOf }, quiet: true, warnings: [], points: [], alternate: null, enroute: [], notams: [] });
    if (url === `${API}/api/briefings` && init?.method === 'POST') return json({ ...recorded, picture: null }, 201);
    return json({ error: 'no such briefing' }, 404);
  }) as typeof fetch;
});

beforeEach(() => {
  asked = [];
});
afterEach(cleanup);

describe('what is sent', () => {
  it('is the flight, the minimums and the aircraft, never the dates kept under Minimums', () => {
    const body = JSON.parse(
      saved.requestFor(
        recorded.document.plan,
        {
          name: 'default',
          version: 1,
          ceilingAglFt: 3000,
          visibilitySm: 5,
          crosswindKt: 10,
          crosswindIncludesGust: true,
          nightAllowed: false,
          runwayMarginPercent: 50,
          papers: { holds: 'licence', medicalExam: '2026-03-02', fortyOrOver: true, recurrentTraining: '', fifthLanding: '', fifthNightLanding: '' },
        },
        {
          type: 'C172',
          demonstratedCrosswindKt: 15,
          cruiseFuelGph: null,
          papers: { annual: '2026-05-01', altimeter: '', transponder: '', eltOperational: '', eltPerformance: '', eltBattery: '' },
        },
      ),
    );
    expect(JSON.stringify(body)).not.toMatch(/papers|2026-03-02|2026-05-01/);
    expect(body).toMatchObject({ fetch: true, profile: { ceilingAglFt: 3000 }, aircraft: { type: 'C172' }, plan: { departure: 'CYSN' } });
  });

  it('goes to the server named at build time, which keeps it under its hash', async () => {
    const o = await saved.saveBriefing(recorded.document.plan, { name: 'x', version: 1, ceilingAglFt: 3000, visibilitySm: 5, crosswindKt: 10, crosswindIncludesGust: true, nightAllowed: false, runwayMarginPercent: 0 }, { type: 'C172', demonstratedCrosswindKt: null, cruiseFuelGph: null });
    expect(asked[0]!.url).toBe(`${API}/api/briefings`);
    expect(o.briefing.sha256).toBe(recorded.sha256);
    expect(saved.shareUrl(o.briefing.sha256)).toMatch(new RegExp(`#/b/${recorded.sha256}$`));
  });
});

describe('the list this browser keeps', () => {
  it('puts a briefing saved again at the top rather than twice, and finds the earlier one of the same flight', () => {
    let list = saved.withEntry(saved.NO_SAVED, saved.entryOf(earlier));
    list = saved.withEntry(list, saved.entryOf(recorded));
    list = saved.withEntry(list, saved.entryOf(earlier));
    expect(list.entries.map((e) => e.sha256)).toEqual([earlier.sha256, recorded.sha256]);
    expect(saved.earlierOf(list, recorded)?.sha256).toBe(earlier.sha256);
    // Never a later one: the difference would read backwards.
    expect(saved.earlierOf(list, earlier)).toBeNull();
  });

  it('removes one from the list only, and says the link still opens', () => {
    const onForget = vi.fn();
    render(<SavedBriefings saved={saved.withEntry(saved.NO_SAVED, saved.entryOf(recorded))} onForget={onForget} />);
    expect(screen.getByRole('link', { name: /CYSN → CYKF/ }).getAttribute('href')).toBe(`#/b/${recorded.sha256}`);
    fireEvent.click(screen.getByRole('button', { name: /Take CYSN → CYKF off this list/ }));
    expect(onForget).toHaveBeenCalledWith(recorded.sha256);
    expect(screen.getByText(/a link you sent still opens/)).toBeTruthy();
  });
});

describe('a saved briefing, opened from its link', () => {
  it('says when it was made, that the weather has moved on, and what changed since the last one saved', async () => {
    const list = saved.withEntry(saved.NO_SAVED, saved.entryOf(earlier));
    render(<SharedBriefing sha256={recorded.sha256} saved={list} nameOf={() => null} onBriefNow={() => undefined} />);
    expect(await screen.findByText(/It stays as it was made/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: /CYSN → CYKF/ })).toBeTruthy();
    expect((screen.getByLabelText('Link to this briefing') as HTMLInputElement).value).toMatch(new RegExp(`#/b/${recorded.sha256}$`));
    // The briefing itself, with its fields.
    await waitFor(() => expect(document.querySelector('#verdict .field-card')).not.toBeNull());
    // The pilot's dates were never sent, and the briefing says so rather than "none were given".
    expect(document.querySelector('.gaps')!.textContent).toMatch(/stay in the pilot's browser and are never saved/);
    expect(await screen.findByRole('heading', { name: /Since you saved it at 23:52Z/ })).toBeTruthy();
  });

  it('says plainly when the server holds nothing at the address', async () => {
    render(<SharedBriefing sha256={'0'.repeat(64)} saved={saved.NO_SAVED} nameOf={() => null} onBriefNow={() => undefined} />);
    expect(await screen.findByRole('heading', { name: 'No such briefing' })).toBeTruthy();
    render(<SharedBriefing sha256="not-a-hash" saved={saved.NO_SAVED} nameOf={() => null} onBriefNow={() => undefined} />);
    expect(await screen.findAllByRole('heading', { name: 'No such briefing' })).toHaveLength(2);
  });

  it('briefs the same flight again with the reports the page holds now', async () => {
    const onBriefNow = vi.fn();
    render(<SharedBriefing sha256={recorded.sha256} saved={saved.NO_SAVED} nameOf={() => null} onBriefNow={onBriefNow} />);
    fireEvent.click(await screen.findByRole('button', { name: /Brief this route with today’s weather/ }));
    expect(onBriefNow).toHaveBeenCalledWith(expect.objectContaining({ departure: 'CYSN', destination: 'CYKF' }));
  });
});
