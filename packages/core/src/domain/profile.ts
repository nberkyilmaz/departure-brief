import { parseAircraftPapers, parsePilotPapers, type AircraftPapers, type PilotPapers } from './papers.js';
import type { FeetAgl, Knots, StatuteMiles } from './units.js';

/**
 * A pilot's personal minimums. These are the pilot's own numbers, usually
 * stricter than any regulation and always distinct from the aircraft's
 * limits. Versioned so a briefing can say which profile it was judged
 * against.
 */
export interface PilotProfile {
  readonly version: number;
  readonly name: string;
  /** Lowest acceptable ceiling, feet AGL. */
  readonly ceiling: FeetAgl;
  readonly visibility: StatuteMiles;
  /** Highest acceptable crosswind component. */
  readonly crosswind: Knots;
  /** Whether the crosswind limit is judged against the gust speed when one is reported. */
  readonly crosswindIncludesGust: boolean;
  /** Largest acceptable gust spread (gust − sustained); `null` for no limit. */
  readonly maxGustSpread: Knots | null;
  /**
   * Highest total wind, whatever direction it is from — compared against the
   * gust when one is reported. `null` for no limit, in which case the wind
   * is reported and left to the pilot, which is the point of the tool.
   */
  readonly maxWind: Knots | null;
  readonly nightAllowed: boolean;
  /**
   * Added to the handbook's takeoff and landing distances before they are
   * compared with the runway, in percent. 0 compares the handbook's figure
   * as printed.
   */
  readonly runwayMargin: number;
  /**
   * The pilot's medical and how recently they have flown. Absent rather
   * than null when nothing was given, so a profile written before there was
   * anywhere to put them is still the same profile.
   */
  readonly papers?: PilotPapers;
}

/** What the POH says. `null` until the figure is known — never guessed. */
export interface AircraftLimits {
  readonly type: string;
  readonly demonstratedCrosswind: Knots | null;
  /**
   * Fuel burn at cruise, US gallons an hour. `null` until somebody supplies
   * it: the handbook prints it against power setting and altitude, and a
   * figure invented here would come back as a fuel plan.
   */
  readonly cruiseFuelGph: number | null;
  /**
   * Where the demonstrated crosswind was read, when it came out of the
   * aircraft handbook rather than being typed in. Null means the owner
   * stated it, and the finding cites the aircraft file instead.
   */
  readonly demonstratedCrosswindSource: { readonly filename: string; readonly page: number; readonly citedText: string; readonly sha256: string | null } | null;
  /** When it was last inspected and tested; absent when nothing was given. */
  readonly papers?: AircraftPapers;
}

function positive(o: Record<string, unknown>, key: string): number {
  const v = o[key];
  if (typeof v !== 'number' || !(v > 0)) throw new Error(`profile: "${key}" must be a positive number`);
  return v;
}

export function parsePilotProfile(input: unknown): PilotProfile {
  if (input === null || typeof input !== 'object') throw new Error('profile must be a JSON object');
  const o = input as Record<string, unknown>;
  const spread = o['maxGustSpreadKt'];
  const margin = o['runwayMarginPercent'];
  if (margin !== undefined && margin !== null && !(typeof margin === 'number' && margin >= 0)) {
    throw new Error('profile: "runwayMarginPercent" must be a number of percent, 0 or more');
  }
  const papers = parsePilotPapers(o['papers']);
  return {
    version: typeof o['version'] === 'number' ? o['version'] : 1,
    name: typeof o['name'] === 'string' ? o['name'] : 'unnamed',
    ceiling: positive(o, 'ceilingAglFt') as FeetAgl,
    visibility: positive(o, 'visibilitySm') as StatuteMiles,
    crosswind: positive(o, 'crosswindKt') as Knots,
    crosswindIncludesGust: o['crosswindIncludesGust'] !== false,
    maxGustSpread: typeof spread === 'number' && spread > 0 ? (spread as Knots) : null,
    maxWind: typeof o['maxWindKt'] === 'number' && (o['maxWindKt'] as number) > 0 ? (o['maxWindKt'] as Knots) : null,
    nightAllowed: o['nightAllowed'] !== false,
    runwayMargin: typeof margin === 'number' ? margin : 0,
    ...(papers ? { papers } : {}),
  };
}

export function parseAircraftLimits(input: unknown): AircraftLimits {
  if (input === null || typeof input !== 'object') throw new Error('aircraft must be a JSON object');
  const o = input as Record<string, unknown>;
  if (typeof o['type'] !== 'string' || o['type'].trim() === '') throw new Error('aircraft: "type" is required');
  const x = o['demonstratedCrosswindKt'];
  const gph = o['cruiseFuelGph'];
  if (gph !== undefined && gph !== null && !(typeof gph === 'number' && gph > 0)) {
    throw new Error('aircraft: "cruiseFuelGph" must be a positive number of gallons an hour');
  }
  const papers = parseAircraftPapers(o['papers']);
  return {
    type: o['type'].trim(),
    demonstratedCrosswind: typeof x === 'number' && x > 0 ? (x as Knots) : null,
    demonstratedCrosswindSource: null,
    cruiseFuelGph: typeof gph === 'number' && gph > 0 ? gph : null,
    ...(papers ? { papers } : {}),
  };
}
