/**
 * The dates a flight rests on that no weather service knows: the pilot's
 * medical and how recently they have flown, and when the aircraft was last
 * inspected and tested.
 *
 * Only the pilot has these, so they are typed in, and every one of them is
 * optional. A date that is not given is said to be not given; it is never
 * taken to be fine. They are the dates things were *done*, which is what a
 * logbook and a technical log show. When each one runs out is worked out
 * here, from the regulation of the country that issued the licence or
 * registered the aircraft, because that is the part people get wrong.
 */

/** A day with no time of day: `2026-12-04`. */
export type Day = string;

/**
 * Whose rules a date is worked out by: Canada's or the United States'. For
 * the pilot it is the country that issued the licence, for the aircraft the
 * one it is registered in, and the two need not be the same.
 */
export type Rules = 'CA' | 'US';

export interface PilotPapers {
  /** Canada when not said, which is all there was before there was a choice. */
  readonly rules: Rules;
  /**
   * What the medical is for: a licence or a certificate, a recreational
   * permit or certificate, or a student's. In Canada a student pilot
   * permit's medical lasts the same at any age; in the United States it
   * does not.
   */
  readonly holds: 'student-permit' | 'recreational-permit' | 'licence';
  /** An American pilot flies on a medical certificate or under BasicMed. Always a certificate in Canada. */
  readonly medical: 'certificate' | 'basicmed';
  /** The day of the medical examination or declaration; under BasicMed, of the doctor's comprehensive examination. */
  readonly medicalExam: Day | null;
  /** Whether the pilot was 40 or older on that day, which is what the length of the certificate turns on. */
  readonly fortyOrOver: boolean;
  /**
   * In Canada the last recurrent training: a flight review, a seminar, the
   * self-paced questionnaire, or a flight test. In the United States the
   * last flight review, or a checkride, proficiency check or WINGS phase,
   * which stand in for one.
   */
  readonly recurrentTraining: Day | null;
  /** BasicMed's online course. */
  readonly basicMedCourse: Day | null;
  /** Canada: the fifth most recent takeoff and landing, by day or by night, in the class of aircraft being flown. */
  readonly fifthLanding: Day | null;
  /** The same, counting only those at night. */
  readonly fifthNightLanding: Day | null;
  /** United States: the third most recent takeoff and landing, in the same category, class and type. */
  readonly thirdLanding: Day | null;
  /** The same, counting only those to a full stop between an hour after sunset and an hour before sunrise. */
  readonly thirdNightLanding: Day | null;
}

export interface AircraftPapers {
  readonly rules: Rules;
  /** The last annual inspection. */
  readonly annual: Day | null;
  /** The last calibration of the altimeter and what else reads static pressure. */
  readonly altimeter: Day | null;
  readonly transponder: Day | null;
  /** The last operational test of the emergency locator transmitter. */
  readonly eltOperational: Day | null;
  /** The last performance test, which a 406 MHz one has as well; Canada only. */
  readonly eltPerformance: Day | null;
  /** The day printed on its battery, which is a day it runs out and not a day something was done. */
  readonly eltBattery: Day | null;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Whether a string is a day there is: `2026-02-30` is not one. */
export function isDay(v: unknown): v is Day {
  if (typeof v !== 'string' || !DAY.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

export function addDays(day: Day, n: number): Day {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** The same day of the month `n` months on, or that month's last day when it has no such day. */
export function addMonths(day: Day, n: number): Day {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last))).toISOString().slice(0, 10);
}

/** The last day of the `n`th month after the one a day is in. */
export const endOfMonthAfter = (day: Day, n: number): Day => addDays(addMonths(`${day.slice(0, 7)}-01`, n + 1), -1);

export const daysBetween = (from: Day, to: Day): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/**
 * The calendar day where the aeroplane is. An evening takeoff in Ontario is
 * already tomorrow in Zulu, and a medical that ends today is still good.
 * The sun is fifteen degrees an hour, which is close enough to the clock on
 * the wall to say which day it is, except for an hour or so around midnight.
 */
export function localDay(position: { readonly lon: number }, at: Date): Day {
  return new Date(at.getTime() + (position.lon / 15) * 3_600_000).toISOString().slice(0, 10);
}

function day(o: Record<string, unknown>, key: string, where: string): Day | null {
  const v = o[key];
  if (v === undefined || v === null || v === '') return null;
  if (!isDay(v)) throw new Error(`${where}: "${key}" must be a day as YYYY-MM-DD, or omitted`);
  return v;
}

function rulesOf(o: Record<string, unknown>, where: string): Rules {
  const rules = o['rules'] ?? 'CA';
  if (rules !== 'CA' && rules !== 'US') throw new Error(`${where}: "papers.rules" must be CA or US`);
  return rules;
}

/** Null when nothing was given, so that an empty form and no form are the same thing. */
export function parsePilotPapers(input: unknown): PilotPapers | null {
  if (input === undefined || input === null) return null;
  if (typeof input !== 'object') throw new Error('profile: "papers" must be an object');
  const o = input as Record<string, unknown>;
  const rules = rulesOf(o, 'profile');
  const holds = o['holds'] ?? 'licence';
  if (holds !== 'student-permit' && holds !== 'recreational-permit' && holds !== 'licence') {
    throw new Error('profile: "papers.holds" must be student-permit, recreational-permit or licence');
  }
  const medical = o['medical'] ?? 'certificate';
  if (medical !== 'certificate' && medical !== 'basicmed') throw new Error('profile: "papers.medical" must be certificate or basicmed');
  const at = 'profile papers';
  const dates = {
    medicalExam: day(o, 'medicalExam', at),
    recurrentTraining: day(o, 'recurrentTraining', at),
    basicMedCourse: day(o, 'basicMedCourse', at),
    fifthLanding: day(o, 'fifthLanding', at),
    fifthNightLanding: day(o, 'fifthNightLanding', at),
    thirdLanding: day(o, 'thirdLanding', at),
    thirdNightLanding: day(o, 'thirdNightLanding', at),
  };
  return Object.values(dates).some((d) => d !== null)
    ? { rules, holds, medical: rules === 'US' ? medical : 'certificate', fortyOrOver: o['fortyOrOver'] === true, ...dates }
    : null;
}

export function parseAircraftPapers(input: unknown): AircraftPapers | null {
  if (input === undefined || input === null) return null;
  if (typeof input !== 'object') throw new Error('aircraft: "papers" must be an object');
  const o = input as Record<string, unknown>;
  const rules = rulesOf(o, 'aircraft');
  const at = 'aircraft papers';
  const dates = {
    annual: day(o, 'annual', at),
    altimeter: day(o, 'altimeter', at),
    transponder: day(o, 'transponder', at),
    eltOperational: day(o, 'eltOperational', at),
    eltPerformance: day(o, 'eltPerformance', at),
    eltBattery: day(o, 'eltBattery', at),
  };
  return Object.values(dates).some((d) => d !== null) ? { rules, ...dates } : null;
}
