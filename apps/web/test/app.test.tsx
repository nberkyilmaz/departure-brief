/**
 * The page, driven the way a visitor drives it.
 *
 * The claim the published site makes is that it briefs in the browser: the
 * reports are carried, and changing a personal minimum rebuilds the verdict
 * here rather than fetching a different picture of one. That is not a claim
 * a build can check, so it is checked here — render the app, change a
 * minimum, and watch the verdict move.
 *
 * `fetch` is served from the files the build wrote, so this exercises the
 * same bundle the site loads.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/App.js';
import { StartPage } from '../src/StartPage.js';

const DEMO = join(__dirname, '..', 'public', 'demo');

beforeAll(() => {
  // Nothing carried over from another visit: each test starts as a stranger would.
  window.localStorage.clear();
  // The published site is static files; so is this.
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const name = url.slice(url.indexOf('demo/') + 'demo/'.length);
    try {
      return new Response(readFileSync(join(DEMO, name), 'utf8'), { status: 200, headers: { 'content-type': 'application/json' } });
    } catch {
      return new Response('not found', { status: 404 });
    }
  }) as typeof fetch;
});

// Each test arrives at the application fresh, as a visitor would.
beforeEach(() => {
  window.location.hash = '#/brief';
});

afterEach(cleanup);

/** The flight categories the briefing is showing, one per field card, in route order. */
function categories(): string[] {
  return [...document.querySelectorAll('#verdict .field-card .category')].map((e) => e.textContent ?? '');
}

/** How many lines under "Worth a look" are asking to be read, at each level. */
function attentionCounts(): { alert: number; caution: number } {
  return {
    alert: document.querySelectorAll('#verdict .concern.alert').length,
    caution: document.querySelectorAll('#verdict .concern.caution').length,
  };
}

/** Waits for the briefing to be on the page. */
async function briefed(): Promise<void> {
  await waitFor(() => expect(document.querySelector('#verdict .field-card')).not.toBeNull(), { timeout: 10_000 });
}

/** Opens the flight form from the line above the briefing. */
async function changeFlight(): Promise<HTMLFormElement> {
  fireEvent.click(screen.getByRole('button', { name: /Change flight/i }));
  return (await screen.findByRole('heading', { name: /Change the flight/i })).closest('form')!;
}

describe('the published page', () => {
  it('briefs the recorded flight in the browser, with no server', async () => {
    render(<App />);
    await briefed();
    // A classification of what was reported, not a decision about the flight.
    for (const c of categories()) expect(c).toMatch(/^(VFR|MVFR|IFR|LIFR)$/);
    // And nothing anywhere tells the pilot whether to go.
    expect(document.body.textContent).not.toMatch(/\bNO-GO\b/);

    // Not a picture of a briefing: the reports it was judged on are here,
    // and every finding can be opened to the span it cites.
    expect(await screen.findByText(/Reports this briefing was made from/i)).toBeTruthy();
    expect(screen.getByText(/Not for operational use\./i)).toBeTruthy();
  });

  it('flags more when a personal minimum tightens, and the sky is unchanged', async () => {
    render(<App />);
    await briefed();
    const before = attentionCounts();
    const sky = categories();

    // A visibility minimum no forecast is ever going to meet, set on the minimums page.
    window.location.hash = '#/minimums';
    fireEvent.change(await screen.findByLabelText(/Visibility \(SM\)/i), { target: { value: '99' } });

    // The briefing was rebuilt behind it.
    window.location.hash = '#/brief';
    await waitFor(() => expect(attentionCounts().alert).toBeGreaterThan(before.alert), { timeout: 10_000 });
    // The pilot's limit moved; the weather did not, so the category cannot.
    expect(categories()).toEqual(sky);
    // And the line above the briefing says what it is now judged against.
    expect(document.querySelector('.limits-line')?.textContent).toMatch(/visibility 99 SM/);

    // Put it back, and the flag goes with it: nothing is sticky.
    window.location.hash = '#/minimums';
    fireEvent.change(await screen.findByLabelText(/Visibility \(SM\)/i), { target: { value: '5' } });
    window.location.hash = '#/brief';
    await waitFor(() => expect(attentionCounts().alert).toBe(before.alert), { timeout: 10_000 });
  });

  it('puts the briefing first, with the flight one line above it and its form one tap away', async () => {
    render(<App />);
    await briefed();
    // A flight that briefs needs no form in the way.
    expect(document.querySelector('.plan-card')).toBeNull();
    expect(document.querySelector('.flight-line')?.textContent).toMatch(/CYSN → CYKF/);
    const form = await changeFlight();
    // Three questions: from, to and when. The rest waits under "more".
    expect(within(form).getByRole('combobox', { name: 'From' })).toBeTruthy();
    expect(within(form).getByRole('combobox', { name: 'To' })).toBeTruthy();
    expect(within(form).getByLabelText(/Departing/i)).toBeTruthy();
    // While the form is open, the briefing below it is not of a flight half typed.
    expect(document.querySelector('#verdict')).toBeNull();
    fireEvent.click(within(form).getByRole('button', { name: /Cancel/i }));
    await briefed();
  });

  it('skips to the verdict without leaving the briefing', async () => {
    render(<App />);
    await briefed();
    fireEvent.click(screen.getByRole('link', { name: 'Skip to the verdict' }));
    expect(window.location.hash).toBe('#/brief');
    expect(document.activeElement?.id).toBe('verdict');
    // Elsewhere there is no verdict, and the page itself is next.
    window.location.hash = '#/about';
    fireEvent.click(await screen.findByRole('link', { name: 'Skip to the page' }));
    expect(document.activeElement?.id).toBe('main');
  });

  it('finds a field by name, and briefs the flight only when asked', async () => {
    render(<App />);
    await briefed();
    const form = await changeFlight();
    const to = within(form).getByRole('combobox', { name: 'To' });
    fireEvent.focus(to);
    fireEvent.change(to, { target: { value: 'Hamilton' } });
    const list = await within(form).findByRole('listbox');
    const option = within(list)
      .getAllByRole('option')
      .find((o) => o.textContent?.startsWith('CYHM'))!;
    fireEvent.mouseDown(option);
    expect((to as HTMLInputElement).value).toBe('CYHM');
    // Nothing changes until the flight is asked for.
    expect(document.querySelector('#verdict')).toBeNull();
    fireEvent.click(within(form).getByRole('button', { name: /Brief this flight/i }));
    await briefed();
    expect(document.querySelector('.flight-line')?.textContent).toMatch(/CYSN → CYHM/);
    expect(screen.getByRole('article', { name: 'Destination CYHM' })).toBeTruthy();
  });

  it('will not brief a field half typed', async () => {
    render(<App />);
    await briefed();
    const form = await changeFlight();
    const to = within(form).getByRole('combobox', { name: 'To' });
    const brief = within(form).getByRole('button', { name: /Brief this flight/i }) as HTMLButtonElement;
    fireEvent.change(to, { target: { value: 'CYK' } });
    // "CYK" is on its way to somewhere, not a place.
    expect(brief.disabled).toBe(true);
    expect(form.textContent).toMatch(/Still needs where you are going/);
    // A whole identifier is taken as typed, either kind.
    fireEvent.change(to, { target: { value: 'cykf' } });
    expect(brief.disabled).toBe(false);
  });

  it('will not pretend to know an aerodrome it does not carry', async () => {
    render(<App />);
    await briefed();
    // Heathrow is well formed, and outside Canada and the United States.
    const form = await changeFlight();
    fireEvent.change(within(form).getByRole('combobox', { name: 'To' }), { target: { value: 'EGLL' } });
    expect(form.textContent).toMatch(/no aerodrome in Canada or the US matches “EGLL”/);
    expect((within(form).getByRole('button', { name: /Brief this flight/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows a different example in each aerodrome box, so From and To do not read alike', async () => {
    render(<App />);
    await briefed();
    const form = await changeFlight();
    const example = (name: string) => within(form).getByRole('combobox', { name, hidden: true }).getAttribute('placeholder');
    expect(['From', 'To', 'Alternate'].map(example)).toEqual(['CYSN or Niagara', 'CYKF or Waterloo', 'CYHM or Hamilton']);
    // And each finds its field first: one that reports weather comes before a private strip of the same name.
    const to = within(form).getByRole('combobox', { name: 'To' });
    for (const [typed, field] of [['Niagara', 'CYSN'], ['Waterloo', 'CYKF'], ['Hamilton', 'CYHM']] as const) {
      fireEvent.change(to, { target: { value: typed } });
      expect(within(form).getAllByRole('option')[0]!.textContent).toMatch(new RegExp(`^${field}`));
    }
  });

  it('says whose forecast a field is borrowing, and what it could not see there', async () => {
    render(<App />);
    await briefed();
    // New York has no TAF among the recorded reports; the nearest one stands in, and says so on the card.
    const form = await changeFlight();
    fireEvent.change(within(form).getByRole('combobox', { name: 'To' }), { target: { value: 'KJFK' } });
    fireEvent.click(within(form).getByRole('button', { name: /Brief this flight/i }));
    await waitFor(() => expect(screen.getByRole('article', { name: 'Destination KJFK' })).toBeTruthy(), { timeout: 10_000 });
    const card = screen.getByRole('article', { name: 'Destination KJFK' });
    expect(card.querySelector('.field-source')!.textContent).toMatch(/^Forecast for your time from the K\w{3} TAF, \d+ nm away\. KJFK has no forecast of its own\.$/);
    // US NOTAMs are not reached yet, and that is said where the gaps are, with where to look instead.
    expect(document.querySelector('.gaps')!.textContent).toMatch(/NOTAMs for KJFK could not be fetched.*notams\.aim\.faa\.gov/);
    // The field is named once in the list, not twice.
    const gaps = [...document.querySelectorAll('.gaps li')].map((li) => li.textContent);
    expect(gaps).toContainEqual(expect.stringMatching(/^KJFK has no TAF; conditions above are from K\w{3}, \d+ nm away$/));
    expect(gaps.join(' ')).not.toMatch(/KJFK: KJFK/);
  });

  it('gives each field a card: the category, the wind and the runway, at the time you are there', async () => {
    render(<App />);
    await briefed();
    const cards = [...document.querySelectorAll('#verdict .field-card')];
    // Departure, destination and the alternate, in that order.
    expect(cards.map((c) => c.getAttribute('aria-label'))).toEqual(['Departure CYSN', 'Destination CYKF', 'Alternate CYHM']);
    for (const c of cards) {
      // A classification of what was forecast, which is a fact about that field.
      expect(c.querySelector('.category')!.textContent).toMatch(/^(VFR|MVFR|IFR|LIFR|—)$/);
      const lines = [...c.querySelectorAll('.field-lines dt')].map((d) => d.textContent);
      expect(lines).toEqual(expect.arrayContaining(['Wind', 'Runway', 'Ceiling', 'Visibility']));
      // Every check behind it, one tap away.
      expect(c.querySelector('details.met summary')!.textContent).toMatch(/Every check here, with its report \(\d+\)/);
    }
    // The takeoff, and each landing, drawn against the runway: the handbook's distance, your margin on top, what is left.
    const bars = cards.map((c) => c.querySelector('.runway-bar'));
    expect(bars[0]!.querySelector('.runway-bar-head')!.textContent).toMatch(/^Takeoff, runway \d{2}[LRC]?[\d,]+ ft of [\d,]+ ft$/);
    expect(bars[1]!.querySelector('.runway-bar-head')!.textContent).toMatch(/^Landing, runway /);
    for (const [i, bar] of bars.entries()) {
      if (!bar) continue;
      expect(bar.querySelector('.runway-bar-note')!.textContent).toMatch(/^[\d,]+ ft by the handbook(, plus your \d+%)?; [\d,]+ ft (to spare|short)/);
      expect(bar.querySelector('[role="img"]')!.getAttribute('aria-label')).toMatch(/runway \w+: [\d,]+ ft needed of [\d,]+ ft$/);
      // The bar says it, so the line above does not say it again.
      expect([...cards[i]!.querySelectorAll('.field-lines dt')].map((d) => d.textContent)).not.toContain(i === 0 ? 'Takeoff' : 'Landing');
    }
    // The legs, from the nav log's own numbers.
    expect(cards[1]!.querySelector('.field-role')!.textContent).toMatch(/Destination · \d+ nm/);
    // Engine internals are not in the reader's way.
    expect(document.querySelector('#verdict h2')!.textContent).not.toMatch(/rules v|profile/);
  });

  it('says plainly that the weather is frozen and it fetches nothing', async () => {
    render(<App />);
    await briefed();
    expect(screen.getByText(/The weather here is frozen/i)).toBeTruthy();
    expect(screen.getByText(/rebuilt in your browser/i)).toBeTruthy();
  });
});

describe('moving around it', () => {
  /*
   * Navigation is by hash, which is what a click on one of these links does
   * in a browser — jsdom does not follow them itself, so the links' targets
   * are checked and the address is then set the way the browser would set
   * it. What is being tested is the application's half: the right target on
   * the link, and the right page for the address.
   */
  function go(name: RegExp): void {
    const link = screen.getByRole('link', { name });
    const href = link.getAttribute('href')!;
    expect(href.startsWith('#/')).toBe(true);
    window.location.hash = href;
  }

  it('opens the reports it was judged on, in the words they arrived in', async () => {
    render(<App />);
    await briefed();

    go(/^Reports$/i);

    expect(await screen.findByRole('heading', { level: 2, name: /The reports/i })).toBeTruthy();
    // It opens on the reports this briefing cited: what somebody arriving from a briefing came to check.
    const cited = document.querySelectorAll('.held').length;
    expect(cited).toBeGreaterThan(0);
    expect(document.querySelector('.reports-page .page-lede')!.textContent).toMatch(/^The reports your briefing was judged on/);

    // Opening one shows the report itself, not a summary of it, and the name the findings cite it by.
    fireEvent.click(document.querySelector('.held-row') as HTMLButtonElement);
    expect(document.querySelector('.held .raw')!.textContent!.length).toBeGreaterThan(10);
    expect(document.querySelector('.held .held-hash code')!.textContent).toMatch(/^[0-9a-f]{12}$/);

    // Everything else the page holds is one choice away, a page at a time rather than a phone-breaking list.
    fireEvent.change(screen.getByLabelText(/^Show/), { target: { value: 'all' } });
    expect(document.querySelectorAll('.held').length).toBeGreaterThan(cited);
    expect(document.querySelectorAll('.held').length).toBeLessThanOrEqual(200);
    expect(screen.getByRole('button', { name: /^Show 200 more/ })).toBeTruthy();

    // And a station is found by typing it, not by scrolling a list of thousands.
    fireEvent.change(screen.getByLabelText(/^Station/), { target: { value: 'cykf' } });
    const rows = [...document.querySelectorAll('.held-station')].map((e) => e.textContent ?? '');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r === 'CYKF' || r.includes('CYKF'))).toBe(true);
  });

  it('works the legs out, and says where a number is missing from', async () => {
    render(<App />);
    await briefed();

    go(/^Nav log$/i);
    expect(await screen.findByRole('heading', { level: 2, name: /Nav log/i })).toBeTruthy();

    const rows = [...document.querySelectorAll('.navlog-table .leg-name')].map((c) => c.textContent);
    // The handbook's allowance and climb come first, as its own sample problem lists them, then the legs.
    expect(rows[0]).toBe('Start, taxi and takeoff');
    expect(rows[1]).toMatch(/^Climb to [\d,]+ ft$/);
    expect(rows[2]).toBe('CYSN → CYKF');
    expect(rows.some((r) => r?.includes('alternate'))).toBe(true);

    // Every leg either has a groundspeed or says why it has not.
    const legRows = [...document.querySelectorAll('.navlog-table tbody tr')]
      .map((row) => ({ row, cells: [...row.querySelectorAll('td')].map((c) => c.textContent ?? '') }))
      .filter((r) => r.cells.length === 13);
    for (const { row, cells } of legRows) {
      const groundspeed = cells[9]!;
      if (groundspeed === '—') expect(row.nextElementSibling?.className).toContain('leg-gaps');
    }

    // Magnetic from the variation where the leg begins: about ten west at St. Catharines, added to true.
    const [, , tc, variation, mc] = legRows[0]!.cells;
    expect(variation).toBe('10°W');
    expect((parseInt(mc!, 10) - parseInt(tc!, 10) + 360) % 360).toBeGreaterThanOrEqual(9);
    expect((parseInt(mc!, 10) - parseInt(tc!, 10) + 360) % 360).toBeLessThanOrEqual(11);
    expect(document.querySelector('.navlog-page')!.textContent).not.toMatch(/courses are true/);

    // No burn rate has been given, so there are no fuel figures, it says so, and it says where to put one.
    const note = screen.getByText(/No fuel figures yet/i);
    expect(note.textContent).toMatch(/Nothing guesses one for you/);
    expect(note.querySelector('a')!.getAttribute('href')).toBe('#/minimums');
  });

  it('carries what is waiting to be read from every page, as a count and not a verdict', async () => {
    render(<App />);
    await briefed();
    const waiting = attentionCounts().alert + attentionCounts().caution;

    go(/^Aircraft$/i);
    await waitFor(() => expect(document.querySelector('.wb')).not.toBeNull());

    const chip = document.querySelector('.nav-attention');
    if (waiting === 0) {
      // Nothing to read is not something to badge.
      expect(chip).toBeNull();
      return;
    }
    // A count of what is waiting, never a word about whether to go.
    expect(chip!.textContent).toMatch(/^\d+ to look at$/);
    expect(chip!.textContent).not.toMatch(/\bGO\b|NO-GO|MARGINAL/);
    expect(chip!.getAttribute('href')).toBe('#/brief');

    window.location.hash = chip!.getAttribute('href')!;
    await waitFor(() => expect(document.querySelector('#verdict .field-card')).not.toBeNull());
  });

  it('lands on the page an address names, and says which one it is on', async () => {
    window.location.hash = '#/about';
    render(<App />);

    expect(await screen.findByRole('heading', { level: 2, name: /What this is/i })).toBeTruthy();
    const current = [...document.querySelectorAll('.nav a[aria-current="page"]')].map((a) => a.textContent);
    expect(current).toEqual(['How it works']);

    // An address that names nothing lands on the way in, not on a blank.
    window.location.hash = '#/nonsense';
    await waitFor(() => expect(document.querySelector('.start')).not.toBeNull());
  });

  it('gives your minimums a page of their own, rather than a blank one', async () => {
    window.location.hash = '#/minimums';
    render(<App />);
    expect(await screen.findByRole('heading', { level: 2, name: /Your minimums/i })).toBeTruthy();
    expect(screen.getByLabelText(/Ceiling \(ft AGL\)/i)).toBeTruthy();
    expect(screen.getByLabelText(/Cruise fuel burn/i)).toBeTruthy();
  });

  it('says the dates were not checked until they are given, and then what ran out', async () => {
    render(<App />);
    await briefed();
    const gaps = () => document.querySelector('.gaps')?.textContent ?? '';
    expect(gaps()).toMatch(/no dates were given, so none were checked/);

    window.location.hash = '#/minimums';
    fireEvent.change(await screen.findByLabelText(/^Medical exam/i), { target: { value: '2020-03-09' } });
    // The arithmetic is shown as it is typed: sixty months from the month after.
    expect(await screen.findByText('ran out on 31 Mar 2025')).toBeTruthy();

    window.location.hash = '#/brief';
    expect(await screen.findByText(/^Your medical ran out on 31 Mar 2025, \d+ days before this flight$/, undefined, { timeout: 10_000 })).toBeTruthy();
    expect(gaps()).not.toMatch(/no dates were given/);

    window.location.hash = '#/minimums';
    fireEvent.change(await screen.findByLabelText(/^Medical exam/i), { target: { value: '' } });
    window.location.hash = '#/brief';
    await waitFor(() => expect(gaps()).toMatch(/no dates were given/), { timeout: 10_000 });
  });

  it('works the dates out by the American rules for an American licence and aircraft', async () => {
    render(<App />);
    await briefed();
    window.location.hash = '#/minimums';
    fireEvent.change(await screen.findByLabelText(/^Your licence is from/i), { target: { value: 'US' } });
    expect(screen.getByRole('option', { name: 'a private pilot certificate or higher' })).toBeTruthy();
    expect(screen.queryByLabelText(/^Fifth landing back/i)).toBeNull();

    // BasicMed is the same length at any age, so the age box goes.
    fireEvent.change(screen.getByLabelText(/^Your medical/i), { target: { value: 'basicmed' } });
    expect(screen.queryByLabelText(/40 or older/i)).toBeNull();
    fireEvent.change(screen.getByLabelText(/^BasicMed course/i), { target: { value: '2020-01-15' } });
    expect(await screen.findByText('ran out on 31 Jan 2022')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Third landing back/i), { target: { value: '2020-09-06' } });
    expect(await screen.findByText('ran out on 4 Dec 2020')).toBeTruthy();

    // An N-registered aircraft has an ELT inspection and no performance test.
    fireEvent.change(screen.getByLabelText(/^Registered in/i), { target: { value: 'US' } });
    expect(screen.queryByLabelText(/ELT performance test/i)).toBeNull();
    fireEvent.change(screen.getByLabelText(/^ELT inspection/i), { target: { value: '2020-05-02' } });
    expect(await screen.findByText('ran out on 31 May 2021')).toBeTruthy();

    // The recorded flight is Niagara to Waterloo, so BasicMed needs Canada's leave as well.
    window.location.hash = '#/brief';
    await waitFor(() => expect(document.body.textContent).toMatch(/BasicMed course ran out on 31 Jan 2022/), { timeout: 10_000 });
    expect(document.body.textContent).toMatch(/outside the United States, and BasicMed counts there only if that country allows it/);
    expect(document.body.textContent).toMatch(/ELT inspection ran out on 31 May 2021/);
  });

  it('opens on the weather: every reporting station on a map, counted by category', async () => {
    window.location.hash = '#/';
    render(<App />);
    // The map's code is fetched on demand, which on a loaded runner takes longer than findBy's one-second default.
    expect(await screen.findByRole('region', { name: /Map of reporting stations/i }, { timeout: 10_000 })).toBeTruthy();
    const legend = screen.getByRole('list', { name: /Flight categories/i });
    const counts = [...legend.querySelectorAll('li')].map((li) => Number(li.querySelector('.muted')?.textContent));
    // The recorded snapshot is a real night in September: most of the country was reporting VFR.
    expect(counts[0]).toBeGreaterThan(100);
    // Every dot on the map is in the legend, the grey ones too.
    const stations = Number(/(\d+) stations/.exec(document.querySelector('.wx-head')?.textContent ?? '')?.[1]);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(stations);
  });

  it("does not tell a first-time visitor that somebody else's field is theirs", () => {
    render(<StartPage engine={null} weather={null} home={null} />);
    const card = [...document.querySelectorAll('.start-card')].find((c) => c.querySelector('b')?.textContent === 'CYSN')!;
    expect(card.textContent).toMatch(/a field to look at first/);
    expect(document.body.textContent).not.toMatch(/your home field/i);
    cleanup();
    render(<StartPage engine={null} weather={null} home="KBUF" />);
    expect(document.body.textContent).toMatch(/KBUFwhere you last left from/);
  });
});

describe('when can I go', () => {
  /** The strip, once it has been worked out behind the briefing. */
  async function strip(): Promise<HTMLElement> {
    return (await screen.findByRole('heading', { name: /When can I go\?/i }, {}, { timeout: 10_000 })).closest('section')!;
  }
  const hours = (s: HTMLElement) => [...s.querySelectorAll('thead th:not(.window-zone)')];
  const departureCells = (s: HTMLElement) => [...s.querySelectorAll<HTMLButtonElement>('tbody tr:first-child .window-cell')];

  it('shows each hour ahead at both ends of the flight, and nothing that says go', async () => {
    render(<App />);
    await briefed();
    const s = await strip();
    // Recorded at 00:52Z: the next twelve whole hours.
    expect(hours(s).map((th) => th.getAttribute('title'))).toEqual(['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'].map((h) => `${h}:00Z`));
    // Toronto Island and Pearson lie within the corridor and publish TAFs, so the way between has a row of its own.
    expect([...s.querySelectorAll('tbody th')].map((th) => th.textContent)).toEqual(['CYSN', 'Along', 'CYKF']);
    for (const b of s.querySelectorAll('.window-cell')) expect(b.textContent).toMatch(/^[VMIL–]$/);
    expect(s.textContent).not.toMatch(/\bGO\b|NO-GO/);
  });

  it('starts on the hour being briefed, and says so', async () => {
    render(<App />);
    await briefed();
    const s = await strip();
    // The recorded flight leaves at 04:00Z, the fourth hour.
    expect(hours(s).findIndex((th) => th.classList.contains('window-current'))).toBe(3);
    expect(departureCells(s)[3]!.getAttribute('aria-pressed')).toBe('true');
    expect(within(s).getByText(/This is the time this briefing is for/)).toBeTruthy();
  });

  it('says what another hour would be judged as, and briefs it when asked', async () => {
    render(<App />);
    await briefed();
    const s = await strip();
    fireEvent.click(departureCells(s)[0]!);
    const detail = s.querySelector('.window-detail')!;
    expect(detail.textContent).toMatch(/Leave .*· 01:00Z/);
    // Both ends and the way between, in the order they are flown, each with its category and what it crosses, in words.
    expect([...detail.querySelectorAll('li')].map((li) => li.querySelector('b')?.textContent)).toEqual(['CYSN', 'Along the way', 'CYKF']);
    expect(detail.textContent).toMatch(/Along the way: (VFR|MVFR|IFR|LIFR) at worst, at CY[A-Z]{2} \(2 stations forecast the time you pass\)/);
    expect(detail.textContent).toMatch(/CYKF at .*: (VFR|MVFR|IFR|LIFR|No forecast)/);

    fireEvent.click(within(s).getByRole('button', { name: /Brief this time/i }));
    // The flight now leaves at 01:00Z, and the briefing is of that.
    await waitFor(() => expect(document.querySelector('.flight-line')?.textContent).toMatch(/01:00Z/), { timeout: 10_000 });
    await waitFor(() => expect(document.querySelector('#verdict .field-card .field-time')?.textContent).toMatch(/01:00Z/), { timeout: 10_000 });
    const after = await strip();
    expect(hours(after).findIndex((th) => th.classList.contains('window-current'))).toBe(0);
    expect(within(after).getByText(/This is the time this briefing is for/)).toBeTruthy();
  });

  it('is one stop for the Tab key, and the arrows go from hour to hour', async () => {
    render(<App />);
    await briefed();
    const s = await strip();
    const stops = () => [...s.querySelectorAll<HTMLButtonElement>('.window-cell')].filter((b) => b.tabIndex === 0);
    // The hour being briefed, in the first row; the other thirty-five are reached by the arrows.
    expect(stops()).toEqual([departureCells(s)[3]]);
    departureCells(s)[3]!.focus();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(departureCells(s)[4]);
    expect(departureCells(s)[4]!.getAttribute('aria-pressed')).toBe('true');
    expect(s.querySelector('.window-detail')!.textContent).toMatch(/· 05:00Z/);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement!.getAttribute('aria-label')).toMatch(/^Leave \d\d:00, along the way/);
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(s.querySelector('.window-detail')!.textContent).toMatch(/· 12:00Z/);
    // Past the end it stays at the end.
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(s.querySelector('.window-detail')!.textContent).toMatch(/· 12:00Z/);
    expect(stops()).toHaveLength(1);
  });
});

describe('along the way', () => {
  it('reads the stations beside the track, and keeps the quiet ones a tap away', async () => {
    // The recorded flight at its recorded hour: an hour picked in the strip above is remembered, as it would be for a visitor.
    window.localStorage.clear();
    render(<App />);
    await briefed();
    const section = (await screen.findByRole('heading', { name: 'Along the way' }, {}, { timeout: 10_000 })).closest('section')!;
    // Toronto Island and Pearson, each about twenty-two miles to the right of St. Catharines to Waterloo.
    expect(section.textContent).toMatch(/2 reporting stations within 25 nm of your track/);
    const quiet = section.querySelector('.along-more > summary')!;
    expect(quiet.textContent).toBe('2 within your limits: 2 VFR');
    const rows = [...section.querySelectorAll('.along-row')];
    expect(rows.map((r) => r.querySelector('.along-what b')?.textContent)).toEqual(['CYTZ', 'CYYZ']);
    expect(rows[0]!.textContent).toMatch(/22 nm right/);
  });
});

describe('fuel', () => {
  it('shows the CARs 602.88 sum, and says what it is missing rather than inventing it', async () => {
    window.location.hash = '#/navlog';
    render(<App />);

    await waitFor(() => expect(document.querySelector('.fuel')).not.toBeNull(), { timeout: 10_000 });
    const table = document.querySelector('.fuel')!.textContent ?? '';
    // The regulation, named, with which subsection and why.
    expect(table).toMatch(/CARs 602\.88\(\d\)/);
    expect(table).toMatch(/Reserve, (30|45) min at cruise/);
    expect(table).toMatch(/Required at departure/);

    /*
     * Neither a power setting nor the fuel aboard is in the recorded plan,
     * so every figure is a dash and the reason is printed underneath. A
     * plausible number here would be the one thing this must never do.
     */
    const section = document.querySelector('.navlog-page')!.textContent ?? '';
    expect(section).toMatch(/no power setting chosen for the Cessna 172M, 1976 cruise table and no cruise burn typed in/i);
    expect(section).toMatch(/no fuel aboard given in the flight plan/i);
  });

  it('takes the burn from the handbook at the power setting chosen, and shows what the trip is made of', async () => {
    render(<App />);
    await briefed();
    const form = await changeFlight();
    const power = within(form).getByLabelText(/Power setting/i) as HTMLSelectElement;
    // At 3,500 ft the table prints 2200 to 2550 at 2,000 ft and 2200 to 2600 at 4,000 ft: only the settings printed at both.
    expect([...power.options].map((o) => o.value)).toEqual(['', '2500', '2400', '2300', '2200']);
    fireEvent.change(power, { target: { value: '2400' } });
    // The lowest speed printed either side, in any temperature column, goes in the airspeed box.
    expect((within(form).getByLabelText(/True airspeed/i) as HTMLInputElement).value).toBe('104');
    expect(form.textContent).toMatch(/6\.7–7\.5 gal\/h by temperature, 104 kt or more, from the handbook/);
    fireEvent.change(within(form).getByLabelText(/Fuel aboard/i), { target: { value: '38' } });
    fireEvent.click(within(form).getByRole('button', { name: /Brief this flight/i }));
    await briefed();

    window.location.hash = '#/navlog';
    await waitFor(() => expect(document.querySelector('.navlog-page .fuel')).not.toBeNull(), { timeout: 10_000 });
    const page = document.querySelector('.navlog-page')!.textContent ?? '';
    expect(page).toMatch(/104 kt true at 3,500 ft, 2400 RPM/);
    // Where the leg's burn came from: the printed figures either side of the flight it was the highest of.
    expect(page).toMatch(/gal\/h: the highest of the handbook's [\d., and]+ for 2400 RPM at 2,000 ft and 4,000 ft/);
    expect(page).toMatch(/Figure 5-6, Time, Fuel, and Distance to Climb \(page 5-15\): note 1's start, taxi and takeoff allowance/);
    const fuel = document.querySelector('.fuel')!.textContent ?? '';
    expect(fuel).toMatch(/start, taxi and takeoff1\.1 gal/);
    expect(fuel).toMatch(/climb[\d.]+ gal/);
    expect(fuel).toMatch(/Aboard, as you entered it38 gal/);
    expect(fuel).toMatch(/To spare[\d.]+ gal/);
    // The plan above is kept for a reload; the tests after this one arrive as strangers.
    window.localStorage.clear();
  });
});

describe('a field of its own', () => {
  it('reports on an aerodrome with no flight plan in existence', async () => {
    window.location.hash = '#/aerodrome/CYSN';
    render(<App />);

    expect(await screen.findByRole('heading', { level: 2, name: /CYSN/ }, { timeout: 10_000 })).toBeTruthy();
    // The classification, the raw report, and the runways — about the place.
    await waitFor(() => expect(document.querySelector('.aerodrome-page .raw')).not.toBeNull(), { timeout: 10_000 });
    expect(document.querySelector('.aerodrome-page .raw')!.textContent).toContain('METAR');
    expect(screen.getByRole('heading', { name: 'Runways' })).toBeTruthy();
    // Each runway end in true and magnetic, with the variation that turns one into the other.
    const runways = screen.getByRole('heading', { name: 'Runways' }).nextElementSibling!;
    expect([...runways.querySelectorAll('th')].map((th) => th.textContent)).toEqual(['Runway', 'True', 'Magnetic', 'Length', 'Width', 'Surface']);
    for (const row of runways.querySelectorAll('tbody tr')) {
      const [end, t, m] = [...row.querySelectorAll('td')].slice(0, 3).map((td) => [...td.querySelectorAll('.runway-end')].map((s) => s.textContent ?? ''));
      expect(end!.length).toBe(t!.length);
      // Each is rounded on its own, so the two can sit a degree further apart than the variation.
      t!.forEach((heading, i) => expect(Math.abs(((parseInt(m![i]!, 10) - parseInt(heading, 10) + 360) % 360) - 10)).toBeLessThanOrEqual(1));
    }
    expect(runways.textContent).toMatch(/Variation here is 10°W/);
    // And the wind resolved onto each of them, which is the first thing a
    // pilot works out about a field and used to be left as an exercise.
    expect(screen.getByRole('heading', { name: /Wind on the runways/i })).toBeTruthy();
    // Never a form: looking a field up does not require planning a flight.
    expect(document.querySelector('.inputs')).toBeNull();
  });

  it('resolves the wind onto every runway, most into wind first', async () => {
    window.location.hash = '#/aerodrome/CYSN';
    render(<App />);

    await waitFor(() => expect(document.querySelector('.runway-wind')).not.toBeNull(), { timeout: 10_000 });
    const table = document.querySelector('.runway-wind')!;
    const rows = [...table.querySelectorAll('tbody tr')];
    expect(rows.length).toBeGreaterThan(1);

    // Ordered, never filtered: every end with a heading is on the page.
    expect(rows[0]!.className).toContain('best');
    expect(rows[0]!.textContent).toContain('most into wind');
    expect(rows.slice(1).every((r) => !r.className.includes('best'))).toBe(true);

    // A component in knots against each one, not a runway heading to subtract.
    expect(table.textContent).toMatch(/\d+ kt/);
  });

  it('reads the observation back in words, pointing at the report it came from', async () => {
    window.location.hash = '#/aerodrome/CYSN';
    render(<App />);

    await waitFor(() => expect(document.querySelector('.decoded')).not.toBeNull(), { timeout: 10_000 });
    const rows = [...document.querySelectorAll('.decoded-row')];
    expect(rows.length).toBeGreaterThan(3);

    // Plain words, not the codes repeated back.
    const text = document.querySelector('.decoded')!.textContent ?? '';
    expect(text).toMatch(/Wind/);
    expect(text).toMatch(/Observed/);

    // The raw report is still there in full: the decode is an aid to
    // reading it, never a replacement for it.
    const raw = document.querySelector('.aerodrome-page .raw')!.textContent ?? '';
    expect(raw).toContain('METAR');

    // Hovering a line lights up the characters it was read from.
    expect(document.querySelector('.aerodrome-page .raw mark')).toBeNull();
    fireEvent.mouseEnter(rows[0]!);
    await waitFor(() => expect(document.querySelector('.aerodrome-page .raw mark')).not.toBeNull());
    const marked = document.querySelector('.aerodrome-page .raw mark')!.textContent!;
    expect(marked.length).toBeGreaterThan(0);
    expect(raw).toContain(marked);

    // And the whole report is still readable with the highlight on it.
    expect(document.querySelector('.aerodrome-page .raw')!.textContent).toBe(raw);
  });

  it('says whose wind it is when the field borrowed one', async () => {
    window.location.hash = '#/aerodrome/CYSN';
    render(<App />);

    await waitFor(() => expect(document.querySelector('.runway-wind')).not.toBeNull(), { timeout: 10_000 });
    const page = document.querySelector('.aerodrome-page')!.textContent ?? '';
    // Either it is this field's own reading, or it names the field it came
    // from and how far away that is. Never an unattributed number.
    expect(/Computed from this field's own observation|Computed from .* nm away/s.test(page.replace(/’/g, "'"))).toBe(true);
  });

  it('folds the checks within your limits under one line, and says a line two products share once', async () => {
    window.location.hash = '#/aerodrome/CYSN';
    render(<App />);
    await waitFor(() => expect(document.querySelector('.routine-checks')).not.toBeNull(), { timeout: 10_000 });
    const folded = document.querySelector('.routine-checks')!;
    expect(folded.tagName).toBe('DETAILS');
    expect(folded.querySelector('summary')!.textContent).toMatch(/^\d+ checks? within your limits$/);
    // Every one is still there, a tap away.
    expect(folded.querySelectorAll('.finding.routine').length).toBeGreaterThan(0);
    // Read from the forecast and again from the observation, "no airspace class given" is one line naming both.
    const airspace = [...document.querySelectorAll('.aerodrome-page .finding .summary')].filter((s) => /airspace class for CYSN not given/.test(s.textContent ?? ''));
    expect(airspace).toHaveLength(1);
  });

  it('offers the neighbours, with the age of each reading', async () => {
    window.location.hash = '#/aerodrome/CYSN';
    render(<App />);
    await waitFor(() => expect(document.querySelector('.nearby li')).not.toBeNull(), { timeout: 10_000 });
    const first = document.querySelector('.nearby li')!;
    expect(first.querySelector('a')!.getAttribute('href')).toMatch(/^#\/aerodrome\/[A-Z0-9]{3,4}$/);
    expect(first.textContent).toMatch(/nm/);
  });

  it('tells a malformed identifier apart from one it does not carry', async () => {
    window.location.hash = '#/aerodrome/ZZZZZZ';
    render(<App />);
    expect((await screen.findByText(/is not an aerodrome identifier/i, {}, { timeout: 10_000 })).textContent).toBeTruthy();
    cleanup();

    // Well formed, and genuinely not in a bundle that carries Canada.
    window.location.hash = '#/aerodrome/EGLL';
    render(<App />);
    expect(await screen.findByText(/is not among the/i, {}, { timeout: 10_000 })).toBeTruthy();
  });
});
