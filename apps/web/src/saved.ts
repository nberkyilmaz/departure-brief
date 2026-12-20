/**
 * Saving a briefing, and the briefings this browser has saved.
 *
 * The page judges a flight by itself, from the relay's copy of the reports,
 * and nothing it makes leaves the browser. A briefing meant for somebody
 * else is made by the server instead: it fetches its own copy of the
 * reports, judges the flight with the same code, and keeps the result under
 * its content hash. So a link can only ever open what the server made from
 * reports it fetched, never something a page posted to it.
 *
 * A saved briefing is frozen. The weather moves on; the briefing says when
 * it was made and stays as it was.
 */
import type { AircraftInput, BriefingDiff, FlightPlanInput, ProfileInput, RoutePicture, StoredBriefing } from './types.js';

/** The API's address in the published build; null where there is none, and saving is not offered. */
export const API: string | null = import.meta.env.VITE_API?.trim().replace(/\/+$/, '') || null;

/** One briefing this browser saved: enough to list it without asking the server. */
export interface SavedEntry {
  readonly sha256: string;
  readonly flightKey: string;
  readonly departure: string;
  readonly destination: string;
  readonly alternate: string | null;
  readonly route: readonly string[];
  readonly departureTime: string;
  /** When the server made it. */
  readonly asOf: string;
}

/** What `useStored` keeps: an object, because it merges what it reads into the default. */
export interface SavedList {
  readonly entries: readonly SavedEntry[];
}

export const NO_SAVED: SavedList = { entries: [] };

/** Enough to come back to a season of flights, not so many the list stops being read. */
const KEEP = 50;

export interface Opened {
  readonly briefing: StoredBriefing;
  readonly picture: RoutePicture | null;
}

/** A briefing just saved is opened straight away; there is no reason to ask the server for what it has just sent. */
const opened = new Map<string, Opened>();

async function call<T>(path: string, init?: RequestInit): Promise<{ status: number; body: T }> {
  if (!API) throw new Error('this page has no server to save briefings on');
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, init);
  } catch {
    throw new Error("the server couldn't be reached. Nothing else on this page needs it");
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (res.status === 404) return { status: 404, body: body as T };
  if (!res.ok || body === null) throw new Error(body?.error ? `the server said: ${body.error}` : `the server answered ${res.status}`);
  return { status: res.status, body };
}

/**
 * The flight, the minimums and the aircraft, as the server needs them. The
 * dates a pilot keeps under Minimums are promised to stay in the browser,
 * so they are taken out here, before anything is sent.
 */
export function requestFor(plan: FlightPlanInput, profile: ProfileInput, aircraft: AircraftInput): string {
  const { papers: _pilot, ...minimums } = profile;
  const { papers: _aircraft, ...type } = aircraft;
  return JSON.stringify({ plan, profile: minimums, aircraft: type, fetch: true });
}

/** Have the server brief the flight and keep it. Takes a few seconds: it is fetching the reports itself. */
export async function saveBriefing(plan: FlightPlanInput, profile: ProfileInput, aircraft: AircraftInput): Promise<Opened> {
  const { status, body } = await call<StoredBriefing & { picture?: RoutePicture | null }>('/api/briefings', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: requestFor(plan, profile, aircraft),
  });
  if (status === 404) throw new Error('the server has no place to save briefings');
  const { picture = null, ...briefing } = body;
  const o: Opened = { briefing, picture };
  opened.set(briefing.sha256, o);
  return o;
}

/** A saved briefing by its hash; null when the server does not hold it. */
export async function openSaved(sha256: string): Promise<Opened | null> {
  const held = opened.get(sha256);
  if (held) return held;
  const { status, body } = await call<StoredBriefing & { picture?: RoutePicture | null }>(`/api/briefings/${encodeURIComponent(sha256)}`);
  if (status === 404) return null;
  const { picture = null, ...briefing } = body;
  const o: Opened = { briefing, picture };
  opened.set(sha256, o);
  return o;
}

/** What changed between an earlier saved briefing of the same flight and this one; null when the server has nothing to say. */
export async function diffSaved(sha256: string, against: string): Promise<BriefingDiff | null> {
  const { status, body } = await call<BriefingDiff>(`/api/briefings/${encodeURIComponent(sha256)}/diff?against=${encodeURIComponent(against)}`);
  return status === 404 ? null : body;
}

export function entryOf(b: StoredBriefing): SavedEntry {
  const p = b.document.plan;
  return {
    sha256: b.sha256,
    flightKey: b.flightKey,
    departure: p.departure,
    destination: p.destination,
    alternate: p.alternate,
    route: p.route,
    departureTime: p.departureTime,
    asOf: b.asOf,
  };
}

/** The list with this one at the top: saved again, the same briefing moves up rather than appearing twice. */
export function withEntry(list: SavedList, entry: SavedEntry): SavedList {
  return { entries: [entry, ...list.entries.filter((e) => e.sha256 !== entry.sha256)].slice(0, KEEP) };
}

export function withoutEntry(list: SavedList, sha256: string): SavedList {
  return { entries: list.entries.filter((e) => e.sha256 !== sha256) };
}

/**
 * The briefing of the same flight this browser saved just before this one,
 * so opening a briefing can say what changed since. Never a later one: the
 * difference would read backwards in time.
 */
export function earlierOf(list: SavedList, b: StoredBriefing): SavedEntry | null {
  return (
    list.entries
      .filter((e) => e.flightKey === b.flightKey && e.sha256 !== b.sha256 && e.asOf < b.asOf)
      .sort((x, y) => (x.asOf < y.asOf ? 1 : -1))[0] ?? null
  );
}

/** The address of a saved briefing, on whichever copy of the site this is. */
export function shareUrl(sha256: string): string {
  const u = new URL(window.location.href);
  u.hash = `#/b/${sha256}`;
  return u.toString();
}
