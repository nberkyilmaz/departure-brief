/**
 * Brief real flights over the live weather, every night, with the code the
 * published page runs.
 *
 * The test suite replays recorded responses, so it says nothing about the
 * report that arrived this morning in a shape nobody had seen. This loads
 * the page's own engine in Node, fills it from the relay exactly as a
 * visitor's browser does, and then:
 *
 *   - decodes every METAR and TAF the relay holds, and fails if the share of
 *     body groups the decoders could not read is far above what it has been;
 *   - briefs a fixed list of flights across both countries, and as many
 *     again picked at random from the aerodrome list, seeded by the date so a
 *     failure can be run again;
 *   - asks "when can I go" of a few of them, and opens a field page for
 *     every aerodrome it briefed.
 *
 * Any exception, or a briefing that breaks the rule that every line cites
 * what it came from, fails the run, which is how GitHub tells the owner.
 *
 * NOTAMs and single-field METARs are asked of NAV CANADA through the relay,
 * which allows itself twenty a minute for everybody; this keeps to a third
 * of that so a visitor at the same moment still gets theirs.
 *
 *   RELAY=https://… npx tsx apps/web/scripts/canary.ts [--flights N] [--seed YYYY-MM-DD]
 */
import { appendFileSync } from 'node:fs';
import { decodeMetar, decodeTaf, tokenize } from '@depbrief/core/judge';
import { loadEngine, type Aerodrome, type LocalEngine } from '../src/engine.js';
import type { FlightPlanInput } from '../src/types.js';

const SITE = (process.env['SITE'] ?? 'https://nberkyilmaz.com/departure-brief/').replace(/\/?$/, '/');
const RELAY = process.env['RELAY'];
const args = process.argv.slice(2);
const opt = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const RANDOM_FLIGHTS = Number(opt('--flights') ?? 30);
const SEED = opt('--seed') ?? new Date().toISOString().slice(0, 10);

/**
 * Far above what the decoders leave today (0.02% of METAR body groups,
 * 0.15% of TAF), so that what trips it is a new shape of report and not the
 * ordinary long tail.
 */
const UNREAD_LIMIT = { metar: 0.005, taf: 0.015 } as const;

/** Upstream asks through the relay: seven a minute, a third of what it allows itself. */
const UPSTREAM_GAP_MS = 60_000 / 7;

/** Flights that cover the kinds of place the page has to cope with, by hand. Departure, destination, alternate. */
const FIXED: readonly [string, string, string | null][] = [
  ['CYSN', 'CYKF', 'CYHM'],
  ['CYTZ', 'CYOO', null],
  ['CYOW', 'CYND', null],
  ['CYUL', 'CYQB', null],
  ['CYHZ', 'CYQM', 'CYFC'],
  ['CYYT', 'CYQX', null],
  ['CYWG', 'CYBR', null],
  ['CYXE', 'CYQR', null],
  ['CYYC', 'CYQF', null],
  ['CYVR', 'CYYJ', 'CYCD'],
  ['CYLW', 'CYKA', null],
  ['CYXY', 'CYDB', null],
  ['CYZF', 'CYHY', null],
  ['CYQG', 'KDTW', null],
  ['CYXX', 'KBLI', null],
  ['KTEB', 'KHPN', 'KJFK'],
  ['KBOS', 'KPVD', null],
  ['KBWI', 'KDCA', null],
  ['KATL', 'KAHN', null],
  ['KMIA', 'KFLL', null],
  ['KORD', 'KMKE', null],
  ['KMSP', 'KRST', null],
  ['KDFW', 'KACT', null],
  ['KDEN', 'KCOS', null],
  ['KSLC', 'KOGD', null],
  ['KPHX', 'KTUS', null],
  ['KSFO', 'KMRY', 'KSJC'],
  ['KLAX', 'KSBA', null],
  ['KSEA', 'KPDX', null],
  ['PANC', 'PAEN', null],
  ['PAJN', 'PASI', null],
  ['PHNL', 'PHOG', null],
];

interface Problem {
  readonly what: string;
  readonly error: string;
}

const problems: Problem[] = [];
const lines: string[] = [];
const say = (line = ''): void => {
  console.log(line);
  lines.push(line);
};
const fail = (what: string, e: unknown): void => {
  const error = e instanceof Error ? (e.stack ?? e.message) : String(e);
  problems.push({ what, error });
  console.log(`FAIL ${what}\n${error}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The same random flights for the same day, so a failure can be run again with --seed. */
function seeded(seed: string): () => number {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

const nm = (a: Aerodrome, b: Aerodrome): number => {
  const r = Math.PI / 180;
  const d = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 3440.065 * 2 * Math.asin(Math.sqrt(d));
};

/** Pairs between 20 and 150 nm apart, from fields that report the weather, so they are fields people brief. */
function randomFlights(engine: LocalEngine, count: number): [string, string, null][] {
  const reporting = new Set(engine.stations().map((s) => s.id));
  const fields = engine.aerodromes.filter((a) => reporting.has(a.id));
  const random = seeded(SEED);
  const out: [string, string, null][] = [];
  for (let tries = 0; out.length < count && tries < count * 50; tries++) {
    const from = fields[Math.floor(random() * fields.length)]!;
    const near = fields.filter((f) => f !== from && Math.abs(f.lat - from.lat) < 3 && nm(from, f) >= 20 && nm(from, f) <= 150);
    if (near.length === 0) continue;
    out.push([from.id, near[Math.floor(random() * near.length)]!.id, null]);
  }
  return out;
}

/** The share of body groups each decoder could not read, over everything the relay holds. */
function decoderCoverage(engine: LocalEngine): void {
  for (const kind of ['metar', 'taf'] as const) {
    const bodies = engine.reports.filter((r) => r.kind === kind).map((r) => r.body);
    let groups = 0;
    let unread = 0;
    const tally = new Map<string, number>();
    for (const raw of bodies) {
      try {
        const decoded = kind === 'metar' ? decodeMetar(raw) : decodeTaf(raw);
        const tokens = tokenize(raw);
        const rmk = tokens.findIndex((t) => t.text === 'RMK');
        groups += rmk >= 0 ? rmk : tokens.length;
        for (const u of decoded.unparsed) {
          if (u.section !== 'body') continue;
          unread++;
          tally.set(u.text, (tally.get(u.text) ?? 0) + 1);
        }
      } catch (e) {
        fail(`decoding a ${kind.toUpperCase()}: ${raw.slice(0, 80)}`, e);
      }
    }
    const share = groups === 0 ? 0 : unread / groups;
    const top = [...tally.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([t, n]) => `${t} ×${n}`);
    say(`- ${bodies.length.toLocaleString('en')} ${kind.toUpperCase()}s: ${unread} of ${groups.toLocaleString('en')} body groups not read (${(share * 100).toFixed(3)}%)${top.length ? `; most often ${top.join(', ')}` : ''}`);
    if (bodies.length === 0) fail(`${kind.toUpperCase()}s`, new Error('the relay gave none'));
    if (share > UNREAD_LIMIT[kind]) fail(`${kind.toUpperCase()} decoding`, new Error(`${(share * 100).toFixed(3)}% of body groups not read, over the ${(UNREAD_LIMIT[kind] * 100).toFixed(1)}% this run allows`));
  }
}

interface Cited {
  readonly raw: string | null;
  readonly span: { readonly start: number; readonly end: number } | null;
  readonly text: string | null;
}

/** A span of a JSON record, such as a SIGMET's, covers the quoted string; the text is what it says. */
function sameText(slice: string, text: string): boolean {
  if (slice === text) return true;
  try {
    return JSON.parse(slice) === text;
  } catch {
    return false;
  }
}

/**
 * The rules the test suite holds every briefing to, held here to live
 * reports: no point without findings; nothing above a note without what it
 * came from; and a cited span that lies inside its report and, where the
 * text is given too, is that text. A note may cite nothing, and so may the
 * line saying a field has no forecast near it, since what it reports is an
 * absence.
 *
 * Returns the rules whose citations carry a span but leave out the text the
 * span covers. The page then shows the whole report with the span marked,
 * which reads well enough for a line of a forecast but not for a SIGMET that
 * came as a record; and it is not what the citation type promises.
 */
function checkBriefing(id: string, points: readonly { waypoint: string; findings: readonly { rule: string; attention: string; citations: readonly Cited[] }[] }[]): Set<string> {
  const untexted = new Set<string>();
  for (const p of points) {
    if (p.findings.length === 0) throw new Error(`${id}: ${p.waypoint} has no findings at all`);
    const bare = p.findings.filter((f) => f.attention !== 'note' && f.citations.length === 0 && f.rule !== 'forecast.coverage');
    if (bare.length > 0) throw new Error(`${id}: ${p.waypoint} has findings that cite nothing: ${bare.map((f) => f.rule).join(', ')}`);
    for (const f of p.findings) {
      for (const c of f.citations) {
        if (!c.span || !c.raw) continue;
        const { start, end } = c.span;
        if (!(start >= 0 && start <= end && end <= c.raw.length)) throw new Error(`${id}: ${p.waypoint} ${f.rule} cites ${start}-${end} of a report ${c.raw.length} long`);
        if (c.text === null) untexted.add(f.rule);
        else if (!sameText(c.raw.slice(start, end), c.text)) {
          throw new Error(`${id}: ${p.waypoint} ${f.rule} cites "${c.text}" at ${start}-${end}, where the report says "${c.raw.slice(start, end)}"`);
        }
      }
    }
  }
  return untexted;
}

/** Whether briefing this flight asks NAV CANADA for NOTAMs through the relay. */
const canadian = (ids: readonly (string | null)[]): number => ids.filter((id) => id?.startsWith('C')).length;

async function main(): Promise<void> {
  if (!RELAY) throw new Error('RELAY is not set: the canary briefs over the live weather, through the relay');
  const started = Date.now();
  say(`## Live canary, ${new Date().toISOString().slice(0, 16)}Z`);
  say();

  const engine = await loadEngine(SITE, RELAY);
  if (engine.weather.mode !== 'live') throw new Error(`the page fell back to the recorded weather: ${engine.weather.problem ?? 'no reason given'}`);
  say(`Weather from ${engine.weather.at}; ${engine.reports.length.toLocaleString('en')} reports held, ${engine.aerodromes.length.toLocaleString('en')} aerodromes listed.`);
  if (engine.weather.missing.length) say(`Missing: ${engine.weather.missing.join(', ')}.`);
  if (engine.weather.stale.length) say(`Old: ${engine.weather.stale.join(', ')}.`);
  say();
  say('### Decoding');
  decoderCoverage(engine);

  // Departing on the next whole hour but one, so every forecast is in range and the time is never in the past.
  const departure = new Date(Math.ceil(Date.now() / 3_600_000) * 3_600_000 + 3_600_000).toISOString();
  const flights = [...FIXED, ...randomFlights(engine, RANDOM_FLIGHTS)];
  const known = new Set(engine.aerodromes.map((a) => a.id));
  const fields = new Set<string>();
  const untexted = new Set<string>();
  let alerts = 0;
  let briefed = 0;
  let slowest = { id: '', ms: 0 };

  say();
  say(`### ${flights.length} flights, departing ${departure.slice(11, 16)}Z (random ones seeded ${SEED})`);
  for (const [i, [from, to, alternate]] of flights.entries()) {
    const id = `${from}→${to}${alternate ? ` alt ${alternate}` : ''}`;
    const missing = [from, to, alternate].filter((a): a is string => a !== null && !known.has(a));
    if (missing.length > 0) {
      fail(id, new Error(`not in the aerodrome list: ${missing.join(', ')}`));
      continue;
    }
    const plan: FlightPlanInput = { ...engine.plan, departure: from, destination: to, alternate, route: [], departureTime: departure, airspace: null };
    try {
      const t = Date.now();
      const { briefing } = await engine.brief(plan, engine.profile, engine.aircraft);
      const ms = Date.now() - t;
      if (ms > slowest.ms) slowest = { id, ms };
      const b = briefing.document.briefing;
      for (const rule of checkBriefing(id, [...b.points, ...(b.alternate ? [b.alternate] : [])])) untexted.add(rule);
      alerts += b.points.reduce((n, p) => n + p.findings.filter((f) => f.attention === 'alert').length, 0);
      briefed++;
      for (const f of [from, to, alternate]) if (f) fields.add(f);
      if (i < 4) await engine.window(plan, engine.profile, engine.aircraft);
    } catch (e) {
      fail(id, e);
    }
    const asks = canadian([from, to, alternate]);
    if (asks > 0) await sleep(asks * UPSTREAM_GAP_MS);
  }
  say(`- ${briefed} of ${flights.length} briefed; ${alerts} alerts between them; slowest ${slowest.id} in ${slowest.ms} ms`);
  if (untexted.size > 0) say(`- Cited by a span with no text beside it, so the page shows the whole report with the span marked: ${[...untexted].sort().join(', ')}`);

  say();
  say(`### ${fields.size} field pages`);
  let opened = 0;
  const reporting = new Set(engine.stations().map((s) => s.id));
  for (const id of fields) {
    try {
      const report = await engine.aerodrome(id);
      if (report === null) throw new Error(`${id}: no page, though it was just briefed`);
      opened++;
    } catch (e) {
      fail(`field page ${id}`, e);
    }
    // A Canadian field's NOTAMs, and the METAR of one missing from the bulk copy, come out of the relay's budget.
    if (id.startsWith('C') || !reporting.has(id)) await sleep(UPSTREAM_GAP_MS);
  }
  say(`- ${opened} of ${fields.size} opened`);

  say();
  say(problems.length === 0 ? `Nothing failed, in ${Math.round((Date.now() - started) / 1000)} s.` : `### ${problems.length} failed`);
  for (const p of problems) say(`- **${p.what}**: ${p.error.split('\n')[0]}`);
}

try {
  await main();
} catch (e) {
  fail('the run', e);
  say(`- **the run**: ${problems.at(-1)!.error.split('\n')[0]}`);
}
const summary = process.env['GITHUB_STEP_SUMMARY'];
if (summary) appendFileSync(summary, `${lines.join('\n')}\n`);
process.exit(problems.length === 0 ? 0 : 1);
